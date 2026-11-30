import { spawn } from 'node:child_process';
import { startRig, stopRig, spawnPeer, closeAll, evalPoll, wait, report, failures, WITNESS_BASE } from './voice-room-rig.mjs';
if (!WITNESS_BASE) { console.log('GUESTS_WATCH_SELFTEST_NOT_RUN: set WITNESS_BASE (deployed page, throwaway server, test bridge key, no voice)'); process.exit(0); }
await startRig();
const A = await spawnPeer('A', {});
let child;
try {
  await A.page.waitForFunction(() => window.appReady === true, null, { timeout: 40000 });
  const sid = await evalPoll(A.page, async () => { await window.__zellous.servers.create('watch-' + Date.now().toString(36)); return window.state.currentServerId; });
  await wait(3000);
  await evalPoll(A.page, () => window.channelManager.showCreateModal(null, null));
  await wait(400);
  await A.page.selectOption('#ccType', 'voice'); await A.page.fill('#ccName', 'voice-one'); await A.page.locator('#ccSubmit').click();
  await wait(4000);
  const roomId = await A.page.evaluate(async (s) => 'zellous' + Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s + ':voice:voice-one'))), (b) => b.toString(16).padStart(2, '0')).join('').slice(0, 16), sid);
  const pub = (spec) => A.page.evaluate(async (a) => {
    const ww = window.__zellous.wireweave;
    const tags = a.kind === 20043 ? [['r', a.roomId], ['u', a.user], ['s', a.on ? '1' : '0'], ['ms', String(Date.now())]] : [['d', 'zellous-voice-guests:' + a.roomId], ['s', a.sid]];
    const ev = await ww.auth.sign({ kind: a.kind, created_at: Math.floor(Date.now() / 1000) + (a.bump || 0), tags, content: a.kind === 20043 ? '' : JSON.stringify({ v: 1, ts: Date.now(), guests: a.guests }) });
    ww.pool.publish(ev);
  }, { ...spec, roomId, sid });
  const D = '111111111111111111'; const E = '222222222222222222';
  const g = (id, name, o = {}) => ({ id, name, avatar: id === D ? 'https://cdn.discordapp.com/embed/avatars/1.png' : '', selfMute: false, selfDeaf: false, since: Date.now(), ...o });
  let out = '';
  child = spawn('node', ['scripts/ship/guests-watch.mjs'], { env: { ...process.env, WATCH_SERVER_ID: sid, WATCH_SECONDS: '44', WATCH_OUT: process.env.OUT_DIR || '/tmp/guests-watch-selftest' }, cwd: new URL('../..', import.meta.url).pathname });
  const done = new Promise((r) => child.on('exit', r));
  let ready; const rooms = new Promise((r) => { ready = r; });
  child.stdout.on('data', (d) => { out += d; if (/ rooms \[/.test(out)) ready(); });
  await rooms;
  console.log('selftest: watcher is up on the throwaway server ' + sid.slice(0, 12) + '...');
  await wait(3000);
  await pub({ kind: 30078, guests: [g(D, 'Dana'), g(E, 'Eli', { selfMute: true })] });
  await wait(1000);
  for (let i = 0; i < 4; i++) { await pub({ kind: 20043, user: D, on: true }); await wait(3000); }
  await pub({ kind: 20043, user: D, on: false });
  await wait(2000);
  await pub({ kind: 30078, guests: [g(D, 'Dana', { selfMute: true }), g(E, 'Eli', { selfMute: true })], bump: 1 });
  await wait(5000);
  await pub({ kind: 30078, guests: [g(E, 'Eli', { selfMute: true })], bump: 2 });
  await wait(4000);
  await pub({ kind: 30078, guests: [], bump: 3 });
  await done;
  console.log(out.split('\n').filter((l) => !/^GUESTS_WATCH/.test(l)).join('\n'));
  report(/GUEST Dana/.test(out) && /GUEST Eli/.test(out), 'watch: both guests appear in the evidence table');
  report(/GUEST Dana[\s\S]*badge yes, avatar https:\/\/cdn.discordapp.com/.test(out), 'watch: badge and avatar recorded for Dana');
  report(/ring ON/.test(out) && /first start edge to ring on: \d+ ms/.test(out), 'watch: ring on matched to the first start edge');
  report(/last stop edge to ring off: \d+ ms/.test(out), 'watch: ring off matched to the stop edge');
  report(/muted: .*mute ON/.test(out), 'watch: the mute state change is recorded');
  report(/GUEST Dana[\s\S]*?removed/.test(out), 'watch: Dana removal is recorded');
  report(/ring on while muted: 0/.test(out), 'watch: no ring while muted');
  report(/outgoing EVENT frames dropped by the watcher: \d+/.test(out) && /microphone requests 0, peer connections 0/.test(out), 'watch: nothing published, no microphone, no peer connection');
  console.log(failures.length ? 'GUESTS_WATCH_SELFTEST_FAIL ' + failures.length : 'GUESTS_WATCH_SELFTEST_OK');
} finally { try { child && child.kill(); } catch {} await closeAll([A]); stopRig(); }
process.exit(failures.length ? 1 : 0);
