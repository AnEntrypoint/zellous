import { spawnSync } from 'node:child_process';
import { cpSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { waitFor } from './wait-for.mjs';

const sibling = new URL('../../../wireweave', import.meta.url).pathname.replace(/\/$/, '');
const wireweaveDir = process.env.WIREWEAVE_DIR || sibling;

if (process.argv.includes('--red')) {
  const cases = [
    ['relay-rate', 'with every too-many notice read as a subscription cap', 'if (!SUB_LIMIT_REASON.test(message)) {', 'if (!/too many/i.test(message)) {'],
    ['relay-probe-up', 'with a lowered limit never raised again', 'relay.maxReqs += 1;', ''],
    ['relay-cap', 'with a cap notice ignored', '    this._parkSub(relay, dropped);\n    this._capped(url, relay);', ''],
    ['relay-resend', 'with unanswered requests forgotten after a rate limit', 'if (relay.subIds.has(subId)) relay.deferred.add(subId);', ';'],
  ];
  let all = true;
  for (const [expect, name, from, to] of cases) {
    const dir = mkdtempSync(join(tmpdir(), 'relay-red-'));
    cpSync(join(sibling, 'src'), join(dir, 'src'), { recursive: true });
    cpSync(join(sibling, 'package.json'), join(dir, 'package.json'));
    symlinkSync(join(sibling, 'node_modules'), join(dir, 'node_modules'));
    const file = join(dir, 'src', 'relay-pool.js');
    const source = readFileSync(file, 'utf8');
    if (!source.includes(from)) throw new Error('the safeguard to remove was not found: ' + from);
    writeFileSync(file, source.replace(from, () => to));
    const run = spawnSync(process.execPath, [process.argv[1]], { env: { ...process.env, WIREWEAVE_DIR: dir }, encoding: 'utf8', timeout: 120000 });
    const caught = String(run.stdout).split('\n').find((l) => l.startsWith('FAIL  ' + expect));
    const seen = !!caught && run.status === 1;
    all = seen && all;
    console.log((seen ? 'ok    ' : 'FAIL  ') + name + ': ' + (caught ? caught.slice(6) : 'the ' + expect + ' check passed\n' + run.stdout));
    rmSync(dir, { recursive: true, force: true });
  }
  console.log(all ? 'RELAY_LIMITS_RED_OK' : 'RELAY_LIMITS_RED_FAIL');
  process.exit(all ? 0 : 1);
}

const { WebSocketServer, WebSocket } = await import(sibling + '/node_modules/ws/wrapper.mjs');
const { RelayPool } = await import(wireweaveDir + '/src/relay-pool.js');
const failed = [];
const check = (name, ok, detail) => { console.log((ok ? 'ok    ' : 'FAIL  ') + name + '  ' + detail); if (!ok) failed.push(name); };
const eventually = (fn, ms) => waitFor(fn, { timeout: ms, interval: 50, what: 'condition' }).then(() => true, () => false);

const limits = { cap: 8, perWindow: Infinity, windowMs: 500 };
const seen = { rate: 0, cap: 0, reqs: 0 };
const server = new WebSocketServer({ port: 0, host: '127.0.0.1' });
await new Promise((resolve) => server.once('listening', resolve));
server.on('connection', (ws) => {
  const open = new Set();
  let stamps = [];
  ws.on('message', (raw) => {
    const [type, id] = JSON.parse(String(raw));
    const now = Date.now();
    stamps = stamps.filter((at) => now - at < limits.windowMs);
    if (stamps.length >= limits.perWindow) { seen.rate++; return ws.send(JSON.stringify(['NOTICE', 'rate-limited: too many messages'])); }
    stamps.push(now);
    if (type === 'CLOSE') open.delete(id);
    if (type !== 'REQ') return;
    seen.reqs++;
    if (!open.has(id) && open.size >= limits.cap) { seen.cap++; return ws.send(JSON.stringify(['NOTICE', 'ERROR: too many concurrent REQs'])); }
    open.add(id);
    setTimeout(() => ws.readyState === 1 && ws.send(JSON.stringify(['EOSE', id])), 20);
  });
});
const url = 'ws://127.0.0.1:' + server.address().port;

const start = (count) => {
  const answered = new Set();
  const pool = new RelayPool({ relays: [url], WebSocketImpl: WebSocket, fallbackRelays: [], autoRotate: false, noticePauseMs: 300, capProbeMs: 400 });
  for (let i = 0; i < count; i++) pool.subscribe('chat-' + i, [{ kinds: [1], '#t': ['x' + i] }], () => {}, () => answered.add(i));
  pool.connect();
  return { pool, answered, relay: () => pool.relays.get(url) };
};
const state = (run) => 'answered ' + run.answered.size + ', limit ' + run.relay().maxReqs + ', open ' + run.relay().subIds.size + ', queued ' + run.relay().queue.length + ', rate notices ' + seen.rate + ', cap notices ' + seen.cap;

limits.cap = 1000;
limits.perWindow = 6;
let run = start(20);
const all = await eventually(() => run.answered.size === 20, 20000);
check('relay-rate a rate-limit notice leaves the subscription limit alone and nothing parked', seen.rate > 0 && run.relay().maxReqs === 40 && run.relay().queue.length === 0, state(run));
check('relay-resend every request is answered once the pauses are over', all, state(run));
run.pool.disconnect();

Object.assign(limits, { cap: 8, perWindow: Infinity });
Object.assign(seen, { rate: 0, cap: 0 });
run = start(20);
const capped = await eventually(() => seen.cap > 0 && run.relay().maxReqs <= 8 && run.relay().subIds.size === 8, 10000);
check('relay-cap a subscription-cap notice lowers the limit to what the relay holds', capped, state(run));
limits.cap = 1000;
const raised = await eventually(() => run.answered.size === 20 && run.relay().queue.length === 0, 20000);
check('relay-probe-up when the relay allows more, the limit climbs and the queue empties', raised && run.relay().maxReqs > 8, state(run));
run.pool.disconnect();

Object.assign(limits, { cap: 8, perWindow: 6 });
Object.assign(seen, { rate: 0, cap: 0 });
run = start(14);
const mixed = await eventually(() => run.answered.size >= 8 && seen.cap > 0 && seen.rate > 0, 30000);
const settled = await eventually(() => run.relay().maxReqs >= 8 && run.relay().subIds.size >= 8, 30000);
check('relay-both with both kinds of notice the limit settles at the cap, not below', mixed && settled, state(run));
run.pool.disconnect();

server.close();
console.log(failed.length ? 'RELAY_LIMITS_FAIL ' + failed.length : 'RELAY_LIMITS_OK');
process.exit(failed.length ? 1 : 0);
