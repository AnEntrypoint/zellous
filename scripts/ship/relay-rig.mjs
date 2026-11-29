import { createRequire } from 'node:module';

const implDir = () => {
  const dir = process.env.RELAY_IMPL_DIR;
  if (!dir) throw new Error('RELAY_IMPL_DIR must name a directory where `npm install @nostr-relay/core @nostr-relay/validator @nostr-relay/event-repository-sqlite ws` was run');
  return dir;
};

const wireweaveDir = () => process.env.WIREWEAVE_DIR || new URL('../../../wireweave', import.meta.url).pathname;

export const loadWs = async () => (await import(wireweaveDir() + '/node_modules/ws/wrapper.mjs')).WebSocketServer;

export const startThirdPartyRelay = async ({ port }) => {
  const req = createRequire(implDir() + '/package.json');
  const { NostrRelay } = req('@nostr-relay/core');
  const { Validator } = req('@nostr-relay/validator');
  const { EventRepositorySqlite } = req('@nostr-relay/event-repository-sqlite');
  const { WebSocketServer } = req('ws');
  const repository = new EventRepositorySqlite(':memory:');
  await repository.init();
  const relay = new NostrRelay(repository, { logLevel: 'error' });
  const validator = new Validator();
  const wss = new WebSocketServer({ port, host: '127.0.0.1' });
  const stored = [];
  wss.on('connection', (ws, request) => {
    relay.handleConnection(ws, request.socket.remoteAddress);
    ws.on('message', async (data) => {
      try {
        const message = await validator.validateIncomingMessage(data);
        if (message[0] === 'EVENT') stored.push(message[1]);
        await relay.handleMessage(ws, message);
      } catch (e) { ws.send(JSON.stringify(['NOTICE', String(e && e.message)])); }
    });
    ws.on('close', () => relay.handleDisconnect(ws));
  });
  await new Promise((resolve) => wss.on('listening', resolve));
  return { port, received: stored, close: () => { for (const c of wss.clients) c.terminate(); wss.close(); } };
};

export const startFaultProxy = async ({ port, upstreamPort, rejectKinds = [], delayMs = 0, dropAcks = false }) => {
  const WebSocketServer = await loadWs();
  const wss = new WebSocketServer({ port, host: '127.0.0.1' });
  const rejected = [];
  const forwarded = [];
  const later = (fn) => (delayMs ? setTimeout(fn, delayMs) : fn());
  wss.on('connection', (client) => {
    const upstream = new WebSocket('ws://127.0.0.1:' + upstreamPort);
    const backlog = [];
    const toUpstream = (data) => { if (upstream.readyState === 1) upstream.send(data); else backlog.push(data); };
    upstream.addEventListener('open', () => { for (const d of backlog.splice(0)) upstream.send(d); });
    upstream.addEventListener('message', (e) => later(() => { if (client.readyState === 1) client.send(String(e.data)); }));
    upstream.addEventListener('close', () => client.close());
    client.on('message', (raw) => {
      const text = raw.toString();
      let frame = null;
      try { frame = JSON.parse(text); } catch {}
      if (Array.isArray(frame) && frame[0] === 'EVENT' && rejectKinds.includes(frame[1] && frame[1].kind)) {
        rejected.push(frame[1]);
        if (!dropAcks) later(() => client.send(JSON.stringify(['OK', frame[1].id, false, 'blocked: kind ' + frame[1].kind + ' is not accepted here'])));
        return;
      }
      if (Array.isArray(frame) && frame[0] === 'EVENT' && frame[1]) forwarded.push(frame[1].kind);
      later(() => toUpstream(text));
    });
    client.on('close', () => { try { upstream.close(); } catch {} });
  });
  await new Promise((resolve) => wss.on('listening', resolve));
  return { port, rejected, forwarded, close: () => { for (const c of wss.clients) c.terminate(); wss.close(); } };
};
