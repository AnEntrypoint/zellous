import fs from 'node:fs';
import path from 'node:path';
import { spawnSync, execFileSync } from 'node:child_process';

const root = new URL('../../', import.meta.url).pathname.replace(/\/$/, '');
const hyperagent = process.env.HYPERAGENT_DIR || path.join(root, '..', 'hyperagent');
const alert = process.env.ALERT_FILE || path.join(hyperagent, 'specs', 'zellous-RED-opt-in-witnesses.md');
const out = path.join(root, '.ship', 'scheduled');
const scratch = process.env.SCHED_SCRATCH || '/config/tmp/zl-scheduled';
const chrome = process.env.CHROME_EXE || '/usr/bin/chromium';
const node22 = process.env.NODE22_BIN || '/config/nvm/versions/node/v22.23.5/bin';
const relayImpl = process.env.RELAY_IMPL_DIR || '/config/.cache/zellous-relay-impl-node22';

const jobs = [];
const add = (name, script, args = [], env = {}, seconds = 900) => jobs.push({ name, script, args, env, seconds });
const both = (script) => { for (const vp of ['desktop', 'phone']) add(script + '-' + vp, script, [], { VP: vp }); };
for (const s of ['reach', 'context-menus', 'screen-share', 'deletions']) both(s);
for (const s of ['guests-ui', 'voice-advanced', 'voice-av', 'camera', 'speaking-ring', 'receipts', 'mentions-e2e', 'bridge-limits']) add(s, s);
for (const s of ['c1', 'c1b', 'c1c', 'c1d', 'c1e', 'c2a', 'c2b', 'c2c', 'c3', 'c4a', 'c4b', 'c4c']) add('comforts-' + s, 'comforts-' + s);
for (const s of ['slow-channels', 'name-e2e', 'avatar-e2e', 'dm-file-e2e', 'tombstone', 'relay-down', 'key-protect', 'hub-election', 'guests-vectors', 'policy-vectors', 'limiter-vectors', 'guests-burst', 'hub-quality', 'audio-quality']) add(s, s);
for (const s of ['account-bunker', 'account-relays']) add(s, s, [], { PATH: node22 + ':' + process.env.PATH, RELAY_IMPL_DIR: relayImpl });
for (const theme of ['Dark', 'Ash', 'Onyx', 'Light']) for (const vp of ['desktop', 'phone']) add('themes-' + theme + '-' + vp, 'themes', [], { THEMES: theme, VP: vp }, 1200);
for (const theme of ['Dark', 'Light']) for (const vp of ['desktop', 'phone']) for (const s of ['dogfood', 'dogfood-owner']) add(s + '-' + theme + '-' + vp, s, [], { THEME: theme, VP: vp });
add('policy-red', 'policy-vectors', ['--red']);
add('demoted', 'demoted');
add('subs-cap', 'subs-cap');
add('subs-cap-notice', 'subs-cap', [], { CAP_MODE: 'notice' });
add('relay-limits', 'relay-limits');
add('relay-limits-red', 'relay-limits', ['--red']);
add('voice-perms', 'voice-perms');
add('chat-perms', 'chat-perms');
add('invites', 'invites');
add('keep-actions', 'keep-actions');
add('bridge-role', 'bridge-role');
add('thread-perms', 'thread-perms');
add('page-share', 'page-share');
add('csp-cdn', 'csp-live', [], { CSP_CDN: '1' });
add('term-pair', 'term-pair');
add('term-pair-red', 'term-pair', ['--red']);
add('atomic', 'atomic');
add('bot-vectors', 'bot-vectors');
add('bot-vectors-red', 'bot-vectors', ['--red'], {}, 600);
add('private-vectors', 'private-vectors');
add('private-vectors-red', 'private-vectors', ['--red'], {}, 600);
add('forward-share', 'forward-share');
add('forward-share-red', 'forward-share', ['--red'], {}, 1200);
add('admission-page', 'admission-page');
add('admission-page-red', 'admission-page', ['--red']);
add('hub-handover', 'hub-handover');
add('hub-handover-long', 'hub-handover', [], { RESTART_MS: '14000' });
add('hub-handover-red', 'hub-handover', ['--red'], {}, 900);
add('terminal-entry', 'terminal-entry');
add('terminal-entry-red', 'terminal-entry', ['--red'], {}, 1200);
add('term-view', 'term-view');
add('term-view-red', 'term-view', ['--red'], {}, 1200);
add('term-guard', 'term-guard');
add('term-guard-red-a', 'term-guard', ['--red=card,consent,bind'], {}, 900);
add('term-guard-red-b', 'term-guard', ['--red=replay,chrome,flood,slice,rejoin'], {}, 1300);
add('report-queue', 'report-queue');
add('report-queue-red', 'report-queue', ['--red'], {}, 1200);
add('turn-settings', 'turn-settings');
add('turn-settings-red', 'turn-settings', ['--red'], {}, 900);
add('member-filters', 'member-filters');
add('member-filters-red', 'member-filters', ['--red'], {}, 900);
add('automod', 'automod');
add('automod-red', 'automod', ['--red'], {}, 1200);
add('verification', 'verification');
add('verification-red', 'verification', ['--red'], {}, 900);
add('audit', 'audit');
add('audit-red', 'audit', ['--red'], {}, 1200);
add('role-editor', 'role-editor');
add('role-editor-red', 'role-editor', ['--red'], {}, 1200);
add('slowmode', 'slowmode');
add('slowmode-red', 'slowmode', ['--red'], {}, 900);
add('screening', 'screening');
add('screening-red', 'screening', ['--red'], {}, 1200);
add('restricted', 'restricted');
add('restricted-red', 'restricted', ['--red']);
add('csp-red', 'csp-live', ['--red']);
add('page-share-red', 'page-share', ['--red']);
for (const mode of ['room3', 'video3', 'failover:close:3', 'failover:crash:3', 'failover:offline:3', 'failover:close:4', 'latejoin:close:3', 'latejoin:crash:3', 'rejoin:close:3', 'rejoin:crash:3', 'scale', 'clip', 'sbui', 'sbplus', 'sbsilence', 'sbblob', 'sbauth', 'sbmobile', 'radioui']) add('voice-' + mode.replace(/:/g, '-'), 'voice-room', [mode]);

const only = process.argv.slice(2);
const wanted = only.length ? jobs.filter((j) => only.some((o) => j.name.startsWith(o))) : jobs;
fs.mkdirSync(out, { recursive: true });
const lock = path.join(out, 'lock');
const holder = Number(fs.existsSync(lock) ? fs.readFileSync(lock, 'utf8') : 0);
if (holder && fs.existsSync('/proc/' + holder)) { console.log('SCHEDULED_SKIPPED: run ' + holder + ' is still going'); process.exit(0); }
fs.writeFileSync(lock, String(process.pid));

const head = (dir) => { try { return execFileSync('git', ['-C', dir, 'rev-parse', '--short', 'HEAD']).toString().trim(); } catch { return '?'; } };
const heads = 'zellous ' + head(root) + ', design ' + head(path.join(root, '..', 'design')) + ', wireweave ' + head(path.join(root, '..', 'wireweave'));
const run = (job, index) => {
  const dir = path.join(scratch, job.name);
  fs.mkdirSync(dir, { recursive: true });
  const env = { CHROME_EXE: chrome, TMPDIR: dir, OUT_DIR: dir, SHOT_DIR: path.join(dir, 'shots'), PORT: 5800 + index, RELAY_PORT: 8500 + index, BLOSSOM_PORT: 8700 + index, CDP_BASE: 12000 + index * 20, RELAY_BASE: 8900 + index * 20, ...job.env };
  const result = spawnSync('node', [path.join(hyperagent, 'scripts', 'gate-ticket.cjs'), 'run', 'zellous-sched-' + job.name, '--', 'env', ...Object.entries(env).map(([k, v]) => k + '=' + v), 'timeout', '--foreground', String(job.seconds), 'node', 'scripts/ship/' + job.script + '.mjs', ...job.args], { cwd: root, env: { ...process.env, GATE_FORCE: '1', GATE_TREE: 'wip' }, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
  const log = (result.stdout || '') + (result.stderr || '');
  fs.writeFileSync(path.join(out, job.name + '.log'), log);
  fs.rmSync(dir, { recursive: true, force: true });
  const bad = log.split('\n').filter((l) => !/^ok\b/.test(l) && /^FAIL\b|^[A-Z0-9_]+_(FAIL|NOT_RUN)\b|"ok":false/.test(l));
  const thrown = log.split('\n').find((l) => /^\s*(\w*Error\b|error:)/.test(l));
  return { ok: result.status === 0 && !bad.length, status: result.status, log, why: (bad[0] || thrown || log.trim().split('\n').slice(-1)[0] || '').slice(0, 200) };
};

const lines = [];
const failed = [];
const started = new Date();
for (const job of wanted) {
  const index = jobs.indexOf(job);
  let result = run(job, index);
  let note = 'ok   ' + job.name;
  if (!result.ok) {
    fs.writeFileSync(path.join(out, job.name + '.first.log'), result.log);
    const again = run(job, index);
    if (again.ok) note = 'FLAKY ' + job.name + ' (failed once: ' + result.why + ')';
    else { note = 'RED  ' + job.name + ' (exit ' + again.status + ': ' + again.why + ')'; failed.push(note); }
  }
  lines.push(note);
  console.log(note);
  fs.writeFileSync(path.join(out, 'result.txt'), [started.toISOString() + ' ' + heads, ...lines].join('\n') + '\n');
}
const verdict = (failed.length ? 'SCHEDULED_FAIL ' + failed.length : 'SCHEDULED_OK') + ' of ' + wanted.length + ', ' + Math.round((Date.now() - started) / 60000) + ' minutes';
fs.appendFileSync(path.join(out, 'result.txt'), verdict + '\n');
console.log(verdict);
if (failed.length) fs.writeFileSync(alert, '# zellous opt-in witnesses RED, ' + started.toISOString() + '\n\n' + heads + '\nLogs: ' + out + '\n\n' + failed.join('\n') + '\n');
else if (!only.length) fs.rmSync(alert, { force: true });
fs.rmSync(lock, { force: true });
process.exit(failed.length ? 1 : 0);
