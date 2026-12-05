import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { marked, stopMarked } from './own-processes.mjs';

// A scheduled run that dies leaves nothing of its own running: a dev server goes with the witness that started it,
// a run told to end stops everything its job started, and what a killed run left is stopped by the next one.
const here = path.dirname(new URL(import.meta.url).pathname);
const root = path.resolve(here, '../..');
const RED = process.argv.includes('--red');
const failed = [];
const check = (name, ok, detail) => { console.log((ok ? 'ok    ' : 'FAIL  ') + name + (detail ? '  ' + detail : '')); if (!ok) failed.push(name); };
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const until = async (fn, ms) => { const end = Date.now() + ms; while (Date.now() < end) { if (await fn()) return true; await wait(250); } return false; };
const answers = (port) => fetch('http://127.0.0.1:' + port + '/nostr-chat/').then(() => true, () => false);
const freePort = () => new Promise((resolve) => { const s = net.createServer(); s.listen(0, () => { const p = s.address().port; s.close(() => resolve(p)); }); });
const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'sched-dies-'));
const own = 'check-' + process.pid;

const witnessKilled = async () => {
  const port = await freePort();
  // The red case starts the server as before: without saying whose death it goes with.
  const script = "import('" + here + "/rig.mjs').then((r) => { r.startDevServer(" + port + (RED ? ", { env: { DIES_WITH: '' } }" : '') + "); setInterval(() => {}, 1000); })";
  const witness = spawn(process.execPath, ['-e', script], { cwd: root, env: { ...process.env, ZL_RUN: own }, stdio: 'ignore' });
  if (!(await until(() => answers(port), 20000))) throw new Error('the dev server never answered');
  witness.kill('SIGKILL');
  const gone = await until(async () => !(await answers(port)), 6000);
  check('dies-server a dev server goes when its witness is killed outright', gone, gone ? 'gone' : 'still answering after 6 s');
  stopMarked((m) => m === own);
};

const runnerEnded = async (signal) => {
  let runner = path.join(here, 'scheduled.mjs');
  const copy = path.join(here, '.scheduled-red-' + process.pid + '.mjs');
  if (RED) {
    const source = fs.readFileSync(runner, 'utf8');
    const safeguard = 'const sweep = (match) => stopMarked(match);';
    if (!source.includes(safeguard)) throw new Error('the safeguard to remove was not found');
    fs.writeFileSync(copy, source.replace(safeguard, 'const sweep = () => [];'));
    runner = copy;
  }
  const env = { ...process.env, SCHED_OUT: path.join(temp, 'out'), SCHED_SCRATCH: path.join(temp, 'scratch'), ALERT_FILE: path.join(temp, 'alert.md'), SCHED_NO_GATE: '1' };
  delete env.ZL_RUN;
  let said = '';
  const run = spawn(process.execPath, [runner, 'term-sealed'], { cwd: root, env, stdio: ['ignore', 'pipe', 'pipe'] });
  for (const stream of [run.stdout, run.stderr]) stream.on('data', (d) => { said = (said + d).slice(-600); });
  const mark = 'zl-' + run.pid;
  const mine = () => marked((m) => m === mark);
  try {
    const up = await until(() => ['dev-server.mjs', 'sharesies.mjs'].every((n) => mine().some((p) => p.command.includes(n))), 120000);
    if (!up) throw new Error('the job never had a dev server and a host running: ' + mine().map((p) => p.command.slice(0, 40)).join(' | ') + ' | runner ' + (run.exitCode === null ? 'running' : 'ended ' + run.exitCode) + ': ' + said.split('\n').join(' / '));
    const before = mine().length;
    run.kill(signal);
    if (signal === 'SIGKILL') {
      // The witness of a killed run is still going: the next run is what stops it.
      await wait(1000);
      spawnSync(process.execPath, [runner, 'inventory'], { cwd: root, env, stdio: 'ignore', timeout: 200000 });
    }
    const gone = await until(() => !mine().some((p) => p.command), 15000);
    check(signal === 'SIGKILL' ? 'dies-next what a killed run left running is stopped by the next run' : 'dies-told a run told to end stops everything its job started', gone, before + ' running before; left: ' + mine().map((p) => p.command.slice(0, 50)).join(' | '));
  } finally {
    run.kill('SIGKILL');
    stopMarked((m) => m === mark);
    fs.rmSync(copy, { force: true });
  }
};

try {
  await witnessKilled();
  await runnerEnded('SIGTERM');
  await runnerEnded('SIGKILL');
} catch (error) {
  check('dies-run reached the end', false, String(error && error.message));
} finally {
  fs.rmSync(temp, { recursive: true, force: true });
}
if (RED) {
  const ok = ['dies-server', 'dies-told', 'dies-next'].every((n) => failed.some((f) => f.startsWith(n))) && !failed.some((f) => f.startsWith('dies-run'));
  console.log(ok ? 'SCHEDULED_DIES_RED_OK 3' : 'SCHEDULED_DIES_RED_FAIL');
  process.exit(ok ? 0 : 1);
}
console.log(failed.length ? 'SCHEDULED_DIES_FAIL ' + failed.length : 'SCHEDULED_DIES_OK');
process.exit(failed.length ? 1 : 0);
