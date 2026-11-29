import { createRequire } from 'node:module';
const wireweaveDir = process.env.WIREWEAVE_DIR || new URL('../../../wireweave', import.meta.url).pathname;
const require = createRequire(wireweaveDir + '/package.json');
const { generateSecretKey, getPublicKey } = require('nostr-tools');
const { createHash } = require('node:crypto');

const pool = await import(wireweaveDir + '/src/relay-pool.js');
const urls = [...new Set([...new pool.RelayPool().defaultRelays(), 'wss://relay.nostr.band', 'wss://nostr.wine', 'wss://relay.current.fyi', 'wss://relay.0xchat.com'])];

const pk = getPublicKey(generateSecretKey());
const hex = createHash('sha256').update('probe-' + pk).digest('hex');
const FILTERS = [
  ['kind 0 and 10002 by author', { kinds: [0, 10002], authors: [pk] }],
  ['kind 30078 by author and #d', { kinds: [30078], authors: [pk], '#d': ['zellous-account:self'] }],
  ['kind 34550 by author and #d', { kinds: [34550], authors: [pk], '#d': ['probe'] }],
  ['kind 42 by #e', { kinds: [42], '#e': [hex], limit: 5 }],
  ['kind 7 and 5 by #e', { kinds: [5, 7], '#e': [hex] }],
  ['kind 1059 by #p', { kinds: [1059], '#p': [pk], limit: 5 }],
  ['kind 24133 by #p', { kinds: [24133], '#p': [pk], limit: 0 }]
];

const nip11 = async (url) => {
  const http = url.replace(/^wss:/, 'https:');
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), 8000);
  try {
    const res = await fetch(http, { headers: { Accept: 'application/nostr+json' }, signal: ctl.signal });
    if (!res.ok) return { error: 'HTTP ' + res.status };
    const doc = await res.json();
    return { software: doc.software, version: doc.version, nips: doc.supported_nips, limitation: doc.limitation };
  } catch (e) { return { error: e.name === 'AbortError' ? 'timeout' : e.message }; } finally { clearTimeout(timer); }
};

const probe = (url) => new Promise((resolve) => {
  const result = { connected: false, notices: [], filters: {} };
  let ws;
  const t0 = Date.now();
  const finish = () => { try { ws.close(); } catch {} resolve(result); };
  const overall = setTimeout(finish, 20000);
  try { ws = new WebSocket(url); } catch (e) { clearTimeout(overall); result.error = e.message; return resolve(result); }
  ws.onerror = () => { if (!result.connected) { result.error = 'connect failed'; clearTimeout(overall); finish(); } };
  ws.onopen = () => {
    result.connected = true; result.connectMs = Date.now() - t0;
    FILTERS.forEach(([name, filter], i) => { result.filters[name] = { sentAt: Date.now() }; ws.send(JSON.stringify(['REQ', 'p' + i, filter])); });
  };
  ws.onmessage = (e) => {
    let f; try { f = JSON.parse(e.data); } catch { return; }
    if (f[0] === 'AUTH') { result.auth = true; return; }
    if (f[0] === 'NOTICE') { result.notices.push(String(f[1]).slice(0, 120)); return; }
    const m = /^p(\d+)$/.exec(f[1] || '');
    if (!m) return;
    const slot = result.filters[FILTERS[Number(m[1])][0]];
    if (f[0] === 'EOSE') slot.eose = Date.now() - slot.sentAt;
    if (f[0] === 'CLOSED') slot.closed = String(f[2]).slice(0, 100);
    if (f[0] === 'EVENT') slot.events = (slot.events || 0) + 1;
    const all = Object.values(result.filters);
    if (all.every((s) => s.eose !== undefined || s.closed !== undefined)) { clearTimeout(overall); finish(); }
  };
});

const rows = await Promise.all(urls.map(async (url) => ({ url, info: await nip11(url), live: await probe(url) })));
for (const { url, info, live } of rows) {
  const nips = info.nips ? ' nips ' + info.nips.filter((n) => [1, 9, 11, 40, 42, 44, 46, 50, 65, 78].includes(n)).join(',') : '';
  console.log(url + '  ' + (info.error ? 'nip11 ' + info.error : (info.software || '?').replace(/^https?:\/\/(github\.com\/)?/, '') + ' ' + (info.version || '') + nips));
  if (!live.connected) { console.log('   websocket: ' + live.error); continue; }
  console.log('   connect ' + live.connectMs + ' ms' + (live.auth ? ', sent AUTH challenge' : '') + (live.notices.length ? ', notices: ' + live.notices.join(' | ') : ''));
  for (const [name, s] of Object.entries(live.filters)) console.log('   ' + name + ': ' + (s.closed ? 'CLOSED ' + s.closed : s.eose !== undefined ? 'EOSE ' + s.eose + ' ms' + (s.events ? ' events ' + s.events : '') : 'no answer'));
}
process.exit(0);
