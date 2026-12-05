import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { marked, stopMarked } from './own-processes.mjs';

// A scheduled run leaves nothing of its own running: a dev server goes with the witness that started it, what a job
// left is stopped after it and when the run is told to end, and what a killed run left is stopped by the next one.
const here = path.dirname(new URL(import.meta.url).pathname);
const root = path.resolve(here, '../..');
const RED = process.argv.includes('--red');
const failed = [];
const check = (name, ok, detail) => { console.log((ok ? 'ok    ' : 'FAIL  ') + name + (detail ? '  ' + detail : '')); if (!ok) failed.push(name); };
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const until = async (fn, ms) => { const end = Date.now() + ms; while (Date.now() < end) { if (await fn()) return true; await wait(250); } return false; };
const answers = (port) => fetch('http://127.0.0.1:' + port + '/nostr-chat/').then(() => true, () => false);
const freePort = () => new Promise((resolve) => { const s = net.createServer(); s.listen(0, () => { const p = s.address().port; s.close(() => resolve(p)); }); });
// Short: a browser launched under a long temporary directory cannot make its socket and dies.
const temp = fs.mkdtempSync(fs.existsSync('/config/tmp') ? '/config/tmp/zl-dies-' : path.join(os.tmpdir(), 'zl-dies-'));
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

const runnerCase = async (id, what, { stays, signal }) => {
  let runner = path.join(here, 'scheduled.mjs');
  const copy = path.join(here, '.scheduled-red-' + process.pid + '.mjs');
  if (RED) {
    const source = fs.readFileSync(runner, 'utf8');
    const safeguard = 'const sweep = (match) => stopMarked(match);';
    if (!source.includes(safeguard)) throw new Error('the safeguard to remove was not found');
    fs.writeFileSync(copy, source.replace(safeguard, 'const sweep = () => [];'));
    runner = copy;
  }
  const env = { ...process.env, SCHED_OUT: path.join(temp, 'out'), SCHED_SCRATCH: path.join(temp, 'scratch'), ALERT_FILE: path.join(temp, 'alert.md'), SCHED_NO_GATE: '1', SCHED_PROBE: 'scheduled-probe', PROBE_STAYS: stays ? '1' : '' };
  delete env.ZL_RUN;
  let said = '';
  const run = spawn(process.execPath, [runner, 'probe'], { cwd: root, env, stdio: ['ignore', 'pipe', 'pipe'] });
  for (const stream of [run.stdout, run.stderr]) stream.on('data', (d) => { said = (said + d).slice(-600); });
  const ended = new Promise((resolve) => run.on('exit', resolve));
  const mark = 'zl-' + run.pid;
  const left = () => marked((m) => m === mark).filter((p) => p.command.startsWith('sleep'));
  try {
    if (stays) {
      if (!(await until(() => left().length > 0, 60000))) throw new Error('the job never ran: ' + said);
      run.kill(signal);
      await ended;
      if (signal === 'SIGKILL') spawnSync(process.execPath, [runner, 'inventory'], { cwd: root, env: { ...env, PROBE_STAYS: '' }, stdio: 'ignore', timeout: 200000 });
    } else {
      await ended;
      if (!said.includes('SCHEDULED_OK')) throw new Error('the job never ran: ' + said);
    }
    const gone = await until(() => !left().length, 6000);
    check(id + ' ' + what, gone, left().length + ' left');
  } finally {
    run.kill('SIGKILL');
    stopMarked((m) => m === mark);
    fs.rmSync(copy, { force: true });
  }
};

try {
  await witnessKilled();
  await runnerCase('dies-job', 'what a finished job left running is stopped after it', { stays: false });
  await runnerCase('dies-told', 'a run told to end stops what its job started', { stays: true, signal: 'SIGTERM' });
  await runnerCase('dies-next', 'what a killed run left running is stopped by the next run', { stays: true, signal: 'SIGKILL' });
} catch (error) {
  check('dies-run reached the end', false, String(error && error.message));
} finally {
  fs.rmSync(temp, { recursive: true, force: true });
}
if (RED) {
  const ok = ['dies-server', 'dies-job', 'dies-told', 'dies-next'].every((n) => failed.some((f) => f.startsWith(n))) && !failed.some((f) => f.startsWith('dies-run'));
  console.log(ok ? 'SCHEDULED_DIES_RED_OK 4' : 'SCHEDULED_DIES_RED_FAIL');
  process.exit(ok ? 0 : 1);
}
console.log(failed.length ? 'SCHEDULED_DIES_FAIL ' + failed.length : 'SCHEDULED_DIES_OK');
process.exit(failed.length ? 1 : 0);
