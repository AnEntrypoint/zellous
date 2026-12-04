import { createRequire } from 'node:module';
import { createHash, randomBytes } from 'node:crypto';

// What one address gets from a relay in a minute with a page and a shared-terminal host both on it: answer times,
// accepted events, notices. Writes only ephemeral events (and one record that expires) under throwaway keys, and
// stops writing to a relay at its first rate-limit answer.
const wireweaveDir = process.env.WIREWEAVE_DIR || new URL('../../../wireweave', import.meta.url).pathname;
const { generateSecretKey, getPublicKey, finalizeEvent } = createRequire(wireweaveDir + '/package.json')('nostr-tools');
const relays = process.argv.slice(2);
if (!relays.length) { console.log('usage: node scripts/ship/relay-budget.mjs wss://relay ...'); process.exit(2); }
const RUN_MS = 60000;
const EVERY_MS = 2000;
const BURST = 8;
const hex = () => createHash('sha256').update(randomBytes(32)).digest('hex');
const KINDS = [0, 5, 7, 42, 1059, 4400, 4401, 34550, 30315];
const median = (list) => (list.length ? [...list].sort((a, b) => a - b)[Math.floor(list.length / 2)] : null);

const questions = (pk, n) => Array.from({ length: n }, (_, i) => [
  { kinds: [30078], authors: [pk], '#d': ['zellous-probe:' + i] }, { kinds: [42], '#e': [hex()], limit: 20 }, { kinds: [30078], '#t': ['zellous-probe-' + i], limit: 20 },
  { kinds: [5, 7], '#e': [hex()] }, { kinds: [0], authors: [pk] }, { kinds: [20078], '#r': [hex()], limit: 0 },
][i % 6]);

const client = (url, name, subs, meet) => {
  const sk = generateSecretKey();
  const pk = getPublicKey(sk);
  const log = { connectMs: null, answered: [], asked: subs, sent: 0, ok: [], refused: [], unanswered: 0, notices: [], closed: [], stored: null, stoppedAt: null, heard: 0, kinds: {}, wrote: [], readBack: new Set() };
  const asked = new Map();
  const waiting = new Map();
  const t0 = Date.now();
  const at = () => ((Date.now() - t0) / 1000).toFixed(1);
  const ws = new WebSocket(url);
  const limited = (text) => { if (/rate.?limit|too fast|slow down|too many (messages|events|requests)/i.test(text) && log.stoppedAt === null) log.stoppedAt = { s: at(), after: log.sent }; };
  const send = (kind, extra = []) => {
    if (ws.readyState !== 1 || log.stoppedAt) return;
    const now = Math.floor(Date.now() / 1000);
    const event = finalizeEvent({ kind, created_at: now, tags: [['d', 'zellous-probe:' + hex().slice(0, 16)], ['r', meet], ['expiration', String(now + 600)], ...extra], content: kind === 0 ? '{}' : 'relay probe' }, sk);
    waiting.set(event.id, { at: Date.now(), kind });
    log.sent++;
    if (kind !== 20078) log.wrote.push(event.id);
    ws.send(JSON.stringify(['EVENT', event]));
  };
  const timers = [];
  ws.onopen = () => {
    log.connectMs = Date.now() - t0;
    questions(pk, subs).forEach((filter, i) => { asked.set('q' + i, Date.now()); ws.send(JSON.stringify(['REQ', 'q' + i, filter])); });
    ws.send(JSON.stringify(['REQ', 'live', { kinds: [20078], '#r': [meet], limit: 0 }]));
    timers.push(setTimeout(() => send(30078), 1000));
    if (name === 'host') KINDS.forEach((kind, i) => timers.push(setTimeout(() => send(kind), 4000 + i * 1000)));
    if (name === 'host') timers.push(setTimeout(() => ws.send(JSON.stringify(['REQ', 'back', { ids: log.wrote }])), RUN_MS - 8000));
    timers.push(setInterval(() => send(20078), EVERY_MS));
    timers.push(setTimeout(() => { for (let i = 0; i < BURST; i++) send(20078); }, RUN_MS / 3));
  };
  ws.onerror = () => { log.notices.push(at() + 's socket error'); };
  ws.onclose = (e) => { if (Date.now() - t0 < RUN_MS) log.notices.push(at() + 's closed by the relay ' + e.code); };
  ws.onmessage = ({ data }) => {
    let m;
    try { m = JSON.parse(String(data)); } catch { return; }
    if (m[0] === 'EVENT' && m[1] === 'live' && m[2]?.pubkey !== pk) log.heard++;
    if (m[0] === 'EVENT' && m[1] === 'back') log.readBack.add(m[2]?.id);
    if (m[0] === 'EOSE' && asked.has(m[1])) { log.answered.push(Date.now() - asked.get(m[1])); asked.delete(m[1]); }
    if (m[0] === 'CLOSED') { log.closed.push(at() + 's ' + String(m[2]).slice(0, 80)); asked.delete(m[1]); limited(String(m[2])); }
    if (m[0] === 'NOTICE') { log.notices.push(at() + 's ' + String(m[1]).slice(0, 100)); limited(String(m[1])); }
    if (m[0] === 'OK' && waiting.has(m[1])) {
      const w = waiting.get(m[1]);
      waiting.delete(m[1]);
      if (w.kind === 30078) log.stored = m[2] ? 'accepted' : String(m[3]).slice(0, 80);
      if (KINDS.includes(w.kind)) log.kinds[w.kind] = m[2] ? 'ok' : String(m[3]).slice(0, 60);
      if (m[2]) log.ok.push(Date.now() - w.at); else { log.refused.push(at() + 's ' + String(m[3]).slice(0, 80)); limited(String(m[3])); }
    }
  };
  return new Promise((done) => setTimeout(() => {
    timers.forEach((t) => { clearTimeout(t); clearInterval(t); });
    log.unanswered = waiting.size;
    try { ws.close(); } catch {}
    done({ name, ...log });
  }, RUN_MS));
};

const results = await Promise.all(relays.map(async (url) => { const meet = hex(); return { url, parts: await Promise.all([client(url, 'page', 18, meet), client(url, 'host', 2, meet)]) }; }));
for (const { url, parts } of results) {
  const sum = (key) => parts.reduce((n, p) => n + p[key].length, 0);
  const sent = parts[0].sent + parts[1].sent;
  const answers = parts.flatMap((p) => p.answered);
  console.log(url + '  connect ' + parts.map((p) => p.connectMs ?? 'never').join('/') + ' ms | questions answered ' + answers.length + ' of ' + parts.reduce((n, p) => n + p.asked, 0) + ', median ' + median(answers) + ' ms, slowest ' + (answers.length ? Math.max(...answers) : null) + ' ms | events accepted ' + sum('ok') + ' of ' + sent + ' sent, refused ' + sum('refused') + ', unanswered ' + parts.reduce((n, p) => n + p.unanswered, 0) + ', median ' + median(parts.flatMap((p) => p.ok)) + ' ms | passed on to the other side ' + (parts[0].heard + parts[1].heard) + ' | kind 30078 ' + parts.map((p) => p.stored ?? 'no answer').join('/') + ' | stored records read back ' + parts[1].readBack.size + ' of ' + parts[1].wrote.length + ' | other kinds ' + KINDS.map((k) => k + ' ' + (parts[1].kinds[k] ?? 'no answer')).join(', ') + ' | notices ' + sum('notices') + ', closed ' + sum('closed'));
  for (const p of parts) {
    if (p.stoppedAt) console.log('  ' + p.name + ' stopped writing at ' + p.stoppedAt.s + ' s after ' + p.stoppedAt.after + ' events (rate limit)');
    for (const line of [...new Set([...p.notices, ...p.closed, ...p.refused])].slice(0, 4)) console.log('  ' + p.name + ' ' + line);
  }
}
process.exit(0);
