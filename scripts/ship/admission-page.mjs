import path from 'node:path';
import { pathToFileURL } from 'node:url';

// Join screening with more admissions than one relay answer holds, read by the real pool from a local relay.
const dir = path.resolve(process.env.WIREWEAVE_DIR || new URL('../../../wireweave', import.meta.url).pathname);
if (process.argv.includes('--red')) {
  const { mutated, redRun } = await import('./term-rig.mjs');
  const { rmSync } = await import('node:fs');
  let ok = true;
  for (const [name, change, expect] of [
    ['with only the first relay answer read', ['src/policy/store.js', 'for (const event of events) this.ingest(serverId, event);', ''], 'admit-page'],
    ['with a bridge decision not counted', ['src/policy/admission.js', "holds(state, author, 'bridge-admit')", 'false'], 'admit-bridge']
  ]) {
    const broken = mutated(dir, [change]);
    ok = redRun(process.argv[1], { name, env: { WIREWEAVE_DIR: broken }, expect }) && ok;
    rmSync(broken, { recursive: true, force: true });
  }
  console.log(ok ? 'ADMISSION_PAGE_RED_OK' : 'ADMISSION_PAGE_RED_FAIL');
  process.exit(ok ? 0 : 1);
}

const load = (file) => import(pathToFileURL(dir + '/' + file).href);
const NT = await load('node_modules/nostr-tools/lib/esm/pure.js');
const { WebSocketServer, WebSocket } = await load('node_modules/ws/wrapper.mjs');
const { EphemeralRelay } = await load('src/ephemeral-relay.js');
const { RelayPool } = await load('src/relay-pool.js');
const { createPolicyStore } = await load('src/policy/store.js');
const { filters } = await load('src/policy/decide.js');
const { dtag } = await load('src/dtag.js');

const COUNT = 2001;
const now = Math.floor(Date.now() / 1000);
const key = () => { const sk = NT.generateSecretKey(); return { sk, pk: NT.getPublicKey(sk) }; };
const owner = key(); const admin = key(); const bridge = key(); const troll = key(); const inviter = key(); const guest = key();
const server = owner.pk + ':paging';
const sign = (who, d, body, at, tags = [['s', server]]) => NT.finalizeEvent({ kind: 30078, created_at: at, tags: [['d', d], ...tags], content: JSON.stringify(body) }, who.sk);
const admissionTags = [['s', server], ['t', 'zellous-admission:' + server]];
const authors = Array.from({ length: COUNT }, (_, i) => i.toString(16).padStart(64, '0'));
const events = [
  sign(owner, dtag('rules', server), { screening: { since: now - 20000 } }, now - 20000),
  sign(owner, dtag('member', server, admin.pk), { roles: ['admin'] }, now - 19000),
  sign(owner, dtag('member', server, bridge.pk), { roles: ['bridge'] }, now - 19000),
  sign(admin, dtag('ban', server, troll.pk), {}, now - 18000),
  sign(owner, dtag('admit', server, inviter.pk), { admitted: true }, now - 17000, admissionTags),
  sign(inviter, dtag('admit', server, guest.pk), { invite: 'ab'.repeat(8) }, now - 16000, admissionTags),
  ...authors.map((pk, i) => sign(bridge, dtag('admit', server, pk), { admitted: true }, now - 10000 + i, admissionTags))
];

const relay = new EphemeralRelay({ WebSocketServer, port: Number(process.env.RELAY_PORT || 0) });
await new Promise((r) => (relay.port ? r() : relay.wss.once('listening', r)));
relay.events.push(...events);
const pool = new RelayPool({ relays: [relay.url], WebSocketImpl: WebSocket, fallbackRelays: [], autoRotate: false });
pool.connect();
const store = createPolicyStore({ relayPool: pool });
const started = Date.now();
store.subscribe(server, 'witness');
const admitted = () => authors.filter((pk) => store.state(server).admitted.has(pk)).length;
let held = 0;
while (Date.now() - started < 40000) {
  await new Promise((r) => setTimeout(r, 250));
  held = admitted();
  const s = store.state(server);
  if (held === COUNT && s.banned.has(troll.pk) && s.admitted.has(guest.pk)) break;
}
const state = store.state(server);
const failed = [];
const check = (name, ok, detail) => { console.log((ok ? 'ok    ' : 'FAIL  ') + name + '  ' + detail); if (!ok) failed.push(name); };
check('admit-bridge a decision signed by a holder of the Bridge role admits', state.admitted.get(authors[COUNT - 1])?.by === bridge.pk, 'newest bridged author admitted by ' + (state.admitted.get(authors[COUNT - 1])?.by === bridge.pk ? 'the bridge key' : 'nobody'));
check('admit-page all ' + COUNT + ' bridged authors are admitted, the oldest too', held === COUNT && state.admitted.has(authors[0]), held + ' of ' + COUNT + ' after ' + (Date.now() - started) + ' ms');
check('admit-crowd records older than the admissions are still read: a ban, a staff admission, an invite ticket', state.banned.has(troll.pk) && state.admitted.has(inviter.pk) && state.admitted.has(guest.pk), 'ban ' + state.banned.has(troll.pk) + ', inviter ' + state.admitted.has(inviter.pk) + ', invited ' + state.admitted.has(guest.pk));
const asked = filters({ server, state });
const size = JSON.stringify(asked).length;
check('admit-ask the request does not name the bridged authors', size < 4000, asked.length + ' filters, ' + size + ' bytes');
console.log(failed.length ? 'ADMISSION_PAGE_FAIL ' + failed.length : 'ADMISSION_PAGE_OK');
process.exit(failed.length ? 1 : 0);
