import dgram from 'node:dgram';

// Home routers for browsers on one host, in userspace. Each public port is a UDP socket here; a browser sends to
// it, and the datagram leaves by the sender's own public port for the other side to see, if the receiving router
// lets it in. Kinds: 'cone' (one public port; lets in what it has sent to), 'open' (one port; lets anyone in),
// 'steps' (a new port for every destination, counting up), 'random' (a new random port for every destination).
// Each router has its own two STUN addresses, which is how a sender is known.
const COOKIE = 0x2112a442;
const POOL = 700;

export const startNat = async (ip) => {
  const sockets = [];
  const owners = new Map();
  const bind = (port) => new Promise((resolve, reject) => {
    const socket = dgram.createSocket('udp4');
    socket.once('error', (e) => { socket.close(); reject(e); });
    socket.bind(port, ip, () => { socket.removeAllListeners('error'); socket.on('error', () => {}); sockets.push(socket); resolve(socket); });
  });
  const publicPort = async (router, port = 0) => {
    const socket = await bind(port);
    const pub = { router, socket, port: socket.address().port, mapping: null };
    socket.on('message', (msg, from) => { arrived(pub, msg, from).catch((e) => console.log('      nat ' + e.message)); });
    return pub;
  };
  const mappingFor = (router, host, destination) => {
    const key = router.kind === 'cone' || router.kind === 'open' ? String(host.port) : host.port + '>' + destination;
    let found = router.maps.get(key);
    if (!found) {
      const pub = router.kind === 'steps' ? Promise.resolve(router.pool[router.next++]) : publicPort(router);
      found = pub.then((p) => (p.mapping = { host: { address: host.address, port: host.port }, pub: p, allowed: new Set() }));
      router.maps.set(key, found);
    }
    return found;
  };
  async function arrived(pub, msg, from) {
    const sender = owners.get(from.port);
    if (!sender) return;
    const out = await mappingFor(sender, from, pub.port);
    out.allowed.add(pub.port);
    const to = pub.mapping;
    if (!to || (pub.router.kind !== 'open' && !to.allowed.has(out.pub.port))) { pub.router.dropped += 1; return; }
    pub.router.passed += 1;
    out.pub.socket.send(msg, to.host.port, to.host.address);
  }
  const stun = async (router) => {
    const socket = await bind(0);
    const port = socket.address().port;
    socket.on('message', async (msg, from) => {
      if (msg.length < 20 || msg.readUInt16BE(0) !== 1) return;
      owners.set(from.port, router);
      const mapping = await mappingFor(router, from, port);
      mapping.allowed.add(port);
      const reply = Buffer.alloc(32);
      reply.writeUInt16BE(0x0101, 0);
      reply.writeUInt16BE(12, 2);
      msg.copy(reply, 4, 4, 20);
      reply.writeUInt16BE(0x0020, 20);
      reply.writeUInt16BE(8, 22);
      reply.writeUInt16BE(0x0001, 24);
      reply.writeUInt16BE(mapping.pub.port ^ (COOKIE >>> 16), 26);
      reply.writeUInt32BE((ip.split('.').reduce((n, part) => (n << 8) + Number(part), 0) ^ COOKIE) >>> 0, 28);
      socket.send(reply, from.port, from.address);
    });
    return 'stun:' + ip + ':' + port;
  };
  let base = 21000;
  return {
    async router(kind) {
      const router = { kind, maps: new Map(), pool: [], next: 0, passed: 0, dropped: 0 };
      if (kind === 'steps') {
        for (let port = base; router.pool.length < POOL; port += 1) {
          try { router.pool.push(await publicPort(router, port)); } catch (e) { if (e.code !== 'EADDRINUSE') throw e; }
        }
        base += POOL + 200;
      }
      router.stun = [await stun(router), await stun(router)];
      return router;
    },
    stop() { for (const socket of sockets) { try { socket.close(); } catch {} } },
  };
};

// Run in the page before it joins: its connections use the given router's STUN addresses, and no host address of
// the other side reaches them, as when both sit behind routers.
export const behindRouter = (stun) => {
  const Native = window.RTCPeerConnection;
  const host = / typ host/;
  const add = Native.prototype.addIceCandidate;
  Native.prototype.addIceCandidate = function (candidate, ...rest) { return candidate && host.test(candidate.candidate || '') ? Promise.resolve() : add.call(this, candidate, ...rest); };
  const remote = Native.prototype.setRemoteDescription;
  Native.prototype.setRemoteDescription = function (description, ...rest) {
    const sdp = description && description.sdp;
    return remote.call(this, sdp ? { type: description.type, sdp: sdp.split('\n').filter((l) => !(l.startsWith('a=candidate:') && host.test(l))).join('\n') } : description, ...rest);
  };
  window.RTCPeerConnection = function (config) { return new Native({ ...config, iceServers: stun.map((urls) => ({ urls })) }); };
  window.RTCPeerConnection.prototype = Native.prototype;
};
