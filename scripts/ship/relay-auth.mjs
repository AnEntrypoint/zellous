import { createRequire } from 'node:module';
import { rmSync } from 'node:fs';
import { check, failed, mutated, redRun, wireweaveDir } from './term-rig.mjs';
import { waitFor } from './wait-for.mjs';

const require = createRequire(new URL('../../package.json', import.meta.url));
const { WebSocketServer } = require('ws');
const { generateSecretKey, getPublicKey, finalizeEvent, verifyEvent } = createRequire(wireweaveDir + '/package.json')('nostr-tools');

if (process.argv.includes('--red')) {
  const literal = mutated(wireweaveDir, [['src/relay-pool.js', "String(reason || '').replace(/^error:\\s*/i, '')", "String(reason || '')"]]);
  const red = redRun(process.argv[1], { name: 'with the relay\'s "ERROR: " prefix left in', env: { WIREWEAVE_DIR: literal }, expect: 'relay-auth-read' });
  rmSync(literal, { recursive: true, force: true });
  console.log(red ? 'RELAY_AUTH_RED_OK' : 'RELAY_AUTH_RED_FAILED');
  process.exit(red ? 0 : 1);
}

const { RelayPool } = await import(wireweaveDir + '/src/relay-pool.js');
const mine = generateSecretKey();
const me = getPublicKey(mine);
const stored = finalizeEvent({ kind: 1059, created_at: Math.floor(Date.now() / 1000), tags: [['p', me]], content: 'wrapped' }, generateSecretKey());
const refusal = 'ERROR: auth-required: requested filter requires authentication';
const accepted = [];
const server = new WebSocketServer({ host: '127.0.0.1', port: 0 });
server.on('connection', (socket) => {
  let who = null;
  const send = (...message) => socket.send(JSON.stringify(message));
  const challenge = () => { send('AUTH', 'challenge-1'); };
  socket.on('message', (data) => {
    const [type, a, b] = JSON.parse(String(data));
    if (type === 'AUTH') { who = verifyEvent(a) && a.tags.some((t) => t[1] === 'challenge-1') ? a.pubkey : null; send('OK', a.id, who !== null, ''); }
    if (type === 'REQ') { if (who !== me) { challenge(); send('CLOSED', a, refusal); } else { if (b.kinds.includes(1059)) send('EVENT', a, stored); send('EOSE', a); } }
    if (type === 'EVENT') { if (who !== me) { challenge(); send('OK', a.id, false, refusal); } else { accepted.push(a.id); send('OK', a.id, true, ''); } }
  });
});
await new Promise((done) => server.on('listening', done));
const url = 'ws://127.0.0.1:' + server.address().port;

const run = async (what) => {
  const pool = new RelayPool({ relays: [url], fallbackRelays: [], autoRotate: false, verifyEvent });
  pool.setAuthSigner(async (template) => finalizeEvent(template, mine));
  pool.connect();
  const seen = await what(pool);
  pool.destroy?.();
  pool.close?.();
  return seen;
};
const until = (fn) => waitFor(fn, { timeout: 5000, interval: 50, what: 'relay answer' }).then(() => true, () => false);

const read = await run(async (pool) => { const got = []; let ended = false; pool.subscribe('dm', [{ kinds: [1059], '#p': [me] }], (e) => got.push(e.id), () => { ended = true; }); await until(() => got.length && ended); return { got: got.length, ended }; });
check('relay-auth-read a request refused with "ERROR: auth-required" is asked again after authenticating', read.got === 1 && read.ended, JSON.stringify(read));

const wrote = await run(async (pool) => { const note = finalizeEvent({ kind: 1, created_at: Math.floor(Date.now() / 1000), tags: [], content: 'hello' }, mine); await new Promise((r) => setTimeout(r, 300)); pool.publish(note); return until(() => accepted.includes(note.id)); });
check('relay-auth-publish an event refused the same way is sent again after authenticating', wrote, accepted.length + ' accepted');

server.close();
console.log(failed.length ? 'RELAY_AUTH_FAILED' : 'RELAY_AUTH_OK');
process.exit(failed.length ? 1 : 0);
