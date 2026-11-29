const wireweaveDir = () => process.env.WIREWEAVE_DIR || new URL('../../../wireweave', import.meta.url).pathname;

export const startBunker = async ({ userSecretKey, signerSecretKey, secret, mapUrl = (u) => u, replayMissed = false }) => {
  const tools = wireweaveDir() + '/node_modules/nostr-tools/lib/esm/';
  const { finalizeEvent, getPublicKey } = await import(tools + 'pure.js');
  const nip44 = await import(tools + 'nip44.js');
  const signerPk = getPublicKey(signerSecretKey);
  const userPk = getPublicKey(userSecretKey);
  const conversation = (pk) => nip44.getConversationKey(signerSecretKey, pk);
  const log = [];
  const sockets = new Map();
  let relays = [];
  let online = false;
  let startedAt = Math.floor(Date.now() / 1000);

  const reply = (ws, clientPk, id, result, error) => {
    const content = nip44.encrypt(JSON.stringify(error ? { id, result: '', error } : { id, result }), conversation(clientPk));
    const event = finalizeEvent({ kind: 24133, created_at: Math.floor(Date.now() / 1000), tags: [['p', clientPk]], content }, signerSecretKey);
    ws.send(JSON.stringify(['EVENT', event]));
  };

  const handle = (ws, event) => {
    let request;
    try { request = JSON.parse(nip44.decrypt(event.content, conversation(event.pubkey))); } catch { return; }
    const { id, method, params = [] } = request;
    const entry = { method, at: Date.now() };
    if (method === 'sign_event') { try { entry.kind = JSON.parse(params[0]).kind; } catch {} }
    log.push(entry);
    try {
      if (method === 'connect') {
        if (secret && params[1] !== secret) return reply(ws, event.pubkey, id, '', 'wrong secret');
        return reply(ws, event.pubkey, id, 'ack');
      }
      if (method === 'ping') return reply(ws, event.pubkey, id, 'pong');
      if (method === 'get_public_key') return reply(ws, event.pubkey, id, userPk);
      if (method === 'switch_relays') return reply(ws, event.pubkey, id, 'null');
      if (method === 'sign_event') {
        const template = JSON.parse(params[0]);
        const signed = finalizeEvent({ kind: template.kind, created_at: template.created_at, tags: template.tags, content: template.content }, userSecretKey);
        return reply(ws, event.pubkey, id, JSON.stringify(signed));
      }
      if (method === 'nip44_encrypt') return reply(ws, event.pubkey, id, nip44.encrypt(params[1], nip44.getConversationKey(userSecretKey, params[0])));
      if (method === 'nip44_decrypt') return reply(ws, event.pubkey, id, nip44.decrypt(params[1], nip44.getConversationKey(userSecretKey, params[0])));
      return reply(ws, event.pubkey, id, '', 'unsupported method ' + method);
    } catch (e) { reply(ws, event.pubkey, id, '', String(e && e.message)); }
  };

  const listen = (url) => new Promise((resolve) => {
    const ws = new WebSocket(mapUrl(url));
    sockets.set(url, ws);
    ws.onopen = () => {
      const since = replayMissed ? startedAt : Math.floor(Date.now() / 1000);
      ws.send(JSON.stringify(['REQ', 'bunker', { kinds: [24133], '#p': [signerPk], since }]));
      resolve(ws);
    };
    ws.onmessage = (e) => { let f; try { f = JSON.parse(e.data); } catch { return; } if (f[0] === 'EVENT' && online) handle(ws, f[2]); };
    ws.onerror = () => resolve(null);
  });

  const start = async (urls = relays) => {
    relays = [...new Set([...relays, ...urls])];
    online = true;
    await Promise.all(relays.map(listen));
  };
  const stop = () => {
    online = false;
    for (const ws of sockets.values()) { try { ws.close(); } catch {} }
    sockets.clear();
  };

  const bunkerUrl = (urls) => 'bunker://' + signerPk + '?' + urls.map((u) => 'relay=' + encodeURIComponent(u)).join('&') + (secret ? '&secret=' + secret : '');

  const answerNostrConnect = async (uri) => {
    const url = new URL(uri);
    const clientPk = url.hostname || url.pathname.replace(/^\/+/, '');
    const urls = url.searchParams.getAll('relay');
    const given = url.searchParams.get('secret');
    await start(urls);
    for (const u of urls) {
      const ws = sockets.get(u);
      if (ws && ws.readyState === 1) reply(ws, clientPk, 'conn-' + Math.random().toString(36).slice(2, 8), given);
    }
    return { clientPk, relays: urls };
  };

  return { signerPk, userPk, log, start, stop, bunkerUrl, answerNostrConnect, isOnline: () => online };
};
