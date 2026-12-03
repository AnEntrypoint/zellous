import { startRig, stopRig, bootRoom, closeAll, evalPoll, wait, report, failures } from './voice-room-rig.mjs';

const waitFor = async (fn, limit = 8000, step = 100) => { const t0 = Date.now(); while (Date.now() - t0 < limit) { if (await fn()) return Date.now() - t0; await wait(step); } return null; };
const publish = (peer, spec) => peer.page.evaluate(async (s) => {
  const ww = window.__zellous.wireweave; const sess = window.nostrVoice.session();
  const created = Math.floor(Date.now() / 1000);
  const tags = s.kind === 20043 ? [['r', sess.roomId], ['u', s.user], ['s', s.on ? '1' : '0'], ['ms', String(Date.now())]] : [['d', 'zellous-voice-guests:' + sess.roomId], ['s', sess.serverId]];
  const content = s.kind === 20043 ? '' : JSON.stringify({ v: 1, ts: Date.now(), guests: s.guests });
  const ev = await ww.auth.sign({ kind: s.kind, created_at: created, tags, content });
  ww.pool.publish(ev);
  return ev.id;
}, spec);
const burst = (peer, user, n, firstOn) => peer.page.evaluate(async (a) => {
  const ww = window.__zellous.wireweave; const sess = window.nostrVoice.session();
  const created = Math.floor(Date.now() / 1000); const base = Date.now();
  const evs = [];
  for (let i = 0; i < a.n; i++) evs.push(await ww.auth.sign({ kind: 20043, created_at: created, tags: [['r', sess.roomId], ['u', a.user], ['s', ((i % 2 === 0) === a.firstOn) ? '1' : '0'], ['ms', String(base + i)]], content: '' }));
  const t = performance.now();
  for (const ev of evs) ww.pool.publish(ev);
  return { publishMs: Math.round(performance.now() - t), last: evs[evs.length - 1].tags.find((x) => x[0] === 's')[1] };
}, { user, n, firstOn });
const record = (peer, name) => peer.page.evaluate((nm) => {
  window.__rec = { name: nm, log: [], t0: performance.now() };
  const tick = () => { const t = [...document.querySelectorAll('.ds-g3-vtile')].find((x) => x.dataset.via === 'discord' && (x.querySelector('.ds-g3-vnm') || {}).textContent === nm); const on = !!(t && t.classList.contains('talk')); const l = window.__rec.log; if (!l.length || l[l.length - 1].on !== on) l.push({ at: Math.round(performance.now() - window.__rec.t0), on }); };
  window.__rec.id = setInterval(tick, 10); tick();
}, name);
const stopRecord = (peer) => peer.page.evaluate(() => { clearInterval(window.__rec.id); return window.__rec.log; });
const settle = async (peer) => { await wait(2000); await waitFor(() => peer.page.evaluate(() => performance.now() - window.__rec.t0 - window.__rec.log[window.__rec.log.length - 1].at > 1200), 6000, 100); };
const talking = (peer, name) => peer.page.evaluate((nm) => { const t = [...document.querySelectorAll('.ds-g3-vtile')].find((x) => x.dataset.via === 'discord' && (x.querySelector('.ds-g3-vnm') || {}).textContent === nm); return !!(t && t.classList.contains('talk')); }, name);

await startRig();
const { peers } = await bootRoom(3);
const [A, B, C] = peers;
const DANA = '111111111111111111';
try {
  await evalPoll(A.page, () => { window.nostrVoice.session().bridge = true; window.nostrVoice.setMuted(true); });
  await wait(16000);
  for (const p of [B, C]) await evalPoll(p.page, () => window.nostrVoice.setMuted(true));
  await wait(3000);
  await publish(A, { kind: 30078, guests: [{ id: DANA, name: 'Dana', avatar: '', selfMute: false, selfDeaf: false, since: Date.now() }] });
  report(await waitFor(async () => (await B.page.evaluate(() => [...document.querySelectorAll('.ds-g3-vtile')].some((t) => t.dataset.via === 'discord'))), 8000) !== null, 'burst: the guest tile shows on B');

  await record(B, 'Dana');
  const b1 = await burst(A, DANA, 50, true);
  await settle(B);
  const log1 = await stopRecord(B);
  report(b1.last === '0' && log1.length <= 3 && !(await talking(B, 'Dana')), 'burst: 50 edges ending in stop (published in ' + b1.publishMs + ' ms) give at most ' + (log1.length - 1) + ' ring change(s) and end off: ' + JSON.stringify(log1));

  await record(B, 'Dana');
  const b2 = await burst(A, DANA, 49, true);
  await settle(B);
  const log2 = await stopRecord(B);
  const on2 = await talking(B, 'Dana');
  report(b2.last === '1' && on2 && log2.length <= 3, 'burst: 49 edges ending in start end with the ring on and at most ' + (log2.length - 1) + ' ring change(s): ' + JSON.stringify(log2));
  const off2 = await waitFor(async () => !(await talking(B, 'Dana')), 6000, 100);
  report(off2 !== null && off2 < 4500, 'burst: the ring a burst left on goes off by the 4 s staleness (' + off2 + ' ms after the ring settled)');

  await wait(1500);
  await record(B, 'Dana');
  const t0 = Date.now();
  await publish(A, { kind: 20043, user: DANA, on: true });
  const lit = await waitFor(() => talking(B, 'Dana'), 3000, 20);
  const log3 = await stopRecord(B);
  report(lit !== null && lit < 1500, 'burst: a single real start after the burst lights the ring in ' + lit + ' ms (relay round trip included)');
  await publish(A, { kind: 20043, user: DANA, on: false });
  const clr = await waitFor(async () => !(await talking(B, 'Dana')), 3000, 20);
  report(clr !== null && clr < 1500, 'burst: and a single stop clears it in ' + clr + ' ms');

  await record(B, 'Dana');
  await burst(A, DANA, 50, true);
  await wait(300);
  const b4 = await burst(A, DANA, 50, false);
  await settle(B);
  const log4 = await stopRecord(B);
  report(b4.last === '1' && log4.length <= 5 && (await talking(B, 'Dana')), 'burst: two bursts 300 ms apart give ' + (log4.length - 1) + ' ring change(s), not 100: ' + JSON.stringify(log4));
  console.log(failures.length ? 'GUESTS_BURST_FAIL ' + failures.length : 'GUESTS_BURST_OK');
} finally { await closeAll(peers); stopRig(); }
process.exit(failures.length ? 1 : 0);
