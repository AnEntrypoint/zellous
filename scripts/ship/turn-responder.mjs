import dgram from 'node:dgram';
import { createHash, createHmac, randomBytes } from 'node:crypto';
import { networkInterfaces } from 'node:os';

const MAGIC = 0x2112a442;
const attr = (type, value) => { const head = Buffer.alloc(4); head.writeUInt16BE(type, 0); head.writeUInt16BE(value.length, 2); return Buffer.concat([head, value, Buffer.alloc((4 - (value.length % 4)) % 4)]); };
const xorAddress = (address, port) => {
  const out = Buffer.alloc(8);
  out.writeUInt8(1, 1);
  out.writeUInt16BE(port ^ (MAGIC >>> 16), 2);
  out.writeUInt32BE((address.split('.').reduce((n, part) => ((n << 8) | Number(part)) >>> 0, 0) ^ MAGIC) >>> 0, 4);
  return out;
};
const message = (type, transaction, attrs, key) => {
  const body = Buffer.concat(attrs);
  const head = Buffer.alloc(20);
  head.writeUInt16BE(type, 0); head.writeUInt16BE(body.length + (key ? 24 : 0), 2); head.writeUInt32BE(MAGIC, 4); transaction.copy(head, 8);
  const signed = Buffer.concat([head, body]);
  return key ? Buffer.concat([signed, attr(0x0008, createHmac('sha1', key).update(signed).digest())]) : signed;
};
const attributes = (buf) => {
  const found = new Map();
  for (let at = 20; at + 4 <= buf.length;) {
    const length = buf.readUInt16BE(at + 2);
    found.set(buf.readUInt16BE(at), { value: buf.subarray(at + 4, at + 4 + length), at });
    at += 4 + length + ((4 - (length % 4)) % 4);
  }
  return found;
};

export const hostAddress = () => Object.values(networkInterfaces()).flat().find((i) => i && i.family === 'IPv4' && !i.internal)?.address || '127.0.0.1';

const unxor = (value) => ({
  port: value.readUInt16BE(2) ^ (MAGIC >>> 16),
  address: [...Buffer.from([0, 1, 2, 3].map((i) => value[4 + i] ^ ((MAGIC >>> (24 - 8 * i)) & 255)))].join('.'),
});

// Answers STUN allocate requests with long-term credentials, enough for a browser to be granted a relay address. It relays
// nothing unless relayIp is given: then each allocation gets a socket on that address and carries data both ways.
export const startTurnResponder = async ({ username, password, address = hostAddress(), relayIp = null }) => {
  const allocations = new Map();
  const socket = dgram.createSocket('udp4');
  const realm = 'witness';
  const nonce = randomBytes(8).toString('hex');
  const key = createHash('md5').update(username + ':' + realm + ':' + password).digest();
  const seen = { challenged: 0, granted: 0, refused: 0, forwarded: 0 };
  const channelData = (channel, data) => { const head = Buffer.alloc(4); head.writeUInt16BE(channel, 0); head.writeUInt16BE(data.length, 2); return Buffer.concat([head, data]); };
  const forward = (held, to, data) => { seen.forwarded += 1; held.socket.send(data, to.port, to.address); };
  const allocate = async (from) => {
    const held = { socket: dgram.createSocket('udp4'), channels: new Map(), peers: new Map() };
    allocations.set(from.address + ':' + from.port, held);
    held.socket.on('message', (data, peer) => {
      const channel = held.peers.get(peer.address + ':' + peer.port);
      socket.send(channel ? channelData(channel, data) : message(0x0017, randomBytes(12), [attr(0x0012, xorAddress(peer.address, peer.port)), attr(0x0013, data)]), from.port, from.address);
    });
    await new Promise((resolve) => held.socket.bind(0, relayIp, resolve));
    return held;
  };
  socket.on('message', async (buf, from) => {
    const held = allocations.get(from.address + ':' + from.port);
    if (buf.length >= 4 && (buf[0] & 0xc0) === 0x40) {
      const to = held?.channels.get(buf.readUInt16BE(0));
      if (to) forward(held, to, buf.subarray(4, 4 + buf.readUInt16BE(2)));
      return;
    }
    if (buf.length < 20 || buf.readUInt32BE(4) !== MAGIC) return;
    const type = buf.readUInt16BE(0);
    const transaction = Buffer.from(buf.subarray(8, 20));
    const say = (out) => socket.send(out, from.port, from.address);
    if (type === 0x0001) return say(message(0x0101, transaction, [attr(0x0020, xorAddress(from.address, from.port))]));
    const found = attributes(buf);
    if (type === 0x0016) {
      const peer = found.get(0x0012); const data = found.get(0x0013);
      if (held && peer && data) forward(held, unxor(peer.value), Buffer.from(data.value));
      return;
    }
    if (type !== 0x0003 && type !== 0x0004 && !(relayIp && (type === 0x0008 || type === 0x0009))) return;
    const integrity = found.get(0x0008);
    let good = false;
    if (integrity && String(found.get(0x0006)?.value) === username) {
      const signed = Buffer.from(buf.subarray(0, integrity.at));
      signed.writeUInt16BE(integrity.at - 20 + 24, 2);
      good = createHmac('sha1', key).update(signed).digest().equals(integrity.value);
    }
    const challenge = [attr(0x0014, Buffer.from(realm)), attr(0x0015, Buffer.from(nonce))];
    const error = Buffer.concat([Buffer.from([0, 0, 4, 1]), Buffer.from('Unauthorized')]);
    if (!good) { seen[integrity ? 'refused' : 'challenged'] += 1; return say(message(type | 0x0110, transaction, [attr(0x0009, error), ...challenge])); }
    const lifetime = Buffer.alloc(4); lifetime.writeUInt32BE(600, 0);
    if (type === 0x0003) {
      seen.granted += 1;
      const relayed = relayIp ? [relayIp, (held || await allocate(from)).socket.address().port] : [address, 49152];
      return say(message(0x0103, transaction, [attr(0x0016, xorAddress(...relayed)), attr(0x0020, xorAddress(from.address, from.port)), attr(0x000d, lifetime)], key));
    }
    if (type === 0x0008) return say(message(0x0108, transaction, [], key));
    if (type === 0x0009) {
      const number = found.get(0x000c); const peer = found.get(0x0012);
      if (held && number && peer) { const to = unxor(peer.value); held.channels.set(number.value.readUInt16BE(0), to); held.peers.set(to.address + ':' + to.port, number.value.readUInt16BE(0)); }
      return say(message(0x0109, transaction, [], key));
    }
    return say(message(0x0104, transaction, [attr(0x000d, lifetime)], key));
  });
  await new Promise((resolve) => socket.bind(0, '0.0.0.0', resolve));
  return { url: 'turn:' + address + ':' + socket.address().port, seen, close: () => { socket.close(); for (const held of allocations.values()) held.socket.close(); } };
};
