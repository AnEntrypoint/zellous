import { startRig, stopRig, spawnPeer, makeServerWithVoice, joinServer, closeAll, evalPoll, wait, report, failures } from './voice-room-rig.mjs';

const waitFor = async (fn, ms = 20000) => { const t0 = Date.now(); while (Date.now() - t0 < ms) { const v = await fn(); if (v) return v; await wait(400); } return null; };
const fakeNotifications = () => {
  window.__notes = [];
  window.Notification = class { constructor(title, opts) { window.__notes.push({ title, body: opts && opts.body }); } close() {} };
  window.Notification.permission = 'granted';
  window.Notification.requestPermission = async () => 'granted';
  let hidden = false;
  Object.defineProperty(document, 'hidden', { configurable: true, get: () => hidden });
  window.__setHidden = (h) => { hidden = h; document.dispatchEvent(new Event('visibilitychange')); };
};

await startRig();
const A = await spawnPeer('A'); const B = await spawnPeer('B');
const S = (p, fn, arg) => evalPoll(p.page, fn, arg);
const dismiss = () => Promise.all([A, B].map((p) => p.page.evaluate(() => { const b = document.querySelector('#frSkip'); if (b) b.click(); })));
const switchTo = async (p, sid) => { await S(p, (s) => { window.state.homeMode = false; window.serverManager.switchTo(s); }, sid); await wait(3000); };
const send = async (sid, text) => { await switchTo(B, sid); await S(B, async (t) => { const c = window.state.channels.find((x) => x.type === 'text'); window.ui.actions.switchChannel(c); await new Promise((r) => setTimeout(r, 2000)); await window.chat.send(t); }, text); };
const pills = (sid) => A.page.evaluate((s) => { const name = (window.state.servers.find((x) => x.id === s) || {}).name; const a = [...document.querySelectorAll('.ca-rail-servers a')].find((x) => x.getAttribute('aria-label') === name); return a ? { count: (a.querySelector('.count') || {}).textContent || '', dot: !!a.querySelector('.udot'), title: document.title } : null; }, sid);

try {
  const one = await makeServerWithVoice(A);
  await joinServer(B, one);
  const two = await makeServerWithVoice(A);
  await joinServer(B, two);
  await dismiss();
  await S(A, () => window.auth.setDisplayName('alpha tester')); await wait(2500);
  await S(A, fakeNotifications);
  await S(A, () => { window.stateSignals.pref_desktop.value = true; });
  await switchTo(A, one); await wait(4000); await dismiss();

  await send(two, 'quiet words in the second server');
  const d = await waitFor(async () => { const v = await pills(two); return v && v.dot ? v : null; }, 30000);
  report(!!d && d.count === '' && d.title.startsWith('\u2022 '), 'a message in a server that is not open gives that server an unread dot and the title a dot: ' + JSON.stringify(d));
  await A.page.evaluate(() => window.__setHidden(true));
  await send(two, '@alpha tester please look');
  const m = await waitFor(async () => { const v = await pills(two); return v && v.count === '1' ? v : null; }, 30000);
  await wait(800);
  const notes = await A.page.evaluate(() => window.__notes.slice());
  report(!!m && m.title.startsWith('(1) ') && notes.some((n) => /please look/.test(n.body)), 'a mention there gives it a count pill, the title a count and a notification: ' + JSON.stringify(m) + ' ' + JSON.stringify(notes[0]));
  await A.page.evaluate(() => window.__setHidden(false));
  const chanTwo = await S(B, () => window.state.channels.find((x) => x.type === 'text').id);
  await S(A, (id) => { window.stateSignals.mutedChannels.value = [id]; }, chanTwo); await wait(800);
  const muted = await pills(two);
  report(!!muted && muted.count === '' && !muted.dot && !muted.title.startsWith('(') && !muted.title.startsWith('\u2022'), 'muting that channel removes it from the pill and the title: ' + JSON.stringify(muted));
  await S(A, () => { window.stateSignals.mutedChannels.value = []; }); await wait(800);
  await A.page.reload(); await A.page.waitForFunction(() => window.appReady === true, null, { timeout: 60000 }); await wait(3000); await dismiss();
  await switchTo(A, one);
  const after = await waitFor(async () => { const v = await pills(two); return v && v.count === '1' ? v : null; }, 30000);
  report(!!after, 'the count survives a reload: ' + JSON.stringify(after));
  await switchTo(A, two); await wait(2500);
  await switchTo(A, one); await wait(6000);
  const read = await pills(two);
  report(!!read && read.count === '' && !read.dot && !read.title.startsWith('('), 'after opening that server and reading it, its pill stays clear: ' + JSON.stringify(read));
  console.log(failures.length ? 'COMFORTS_C1E_FAIL ' + failures.length : 'COMFORTS_C1E_OK');
} finally { await closeAll([A, B]); stopRig(); }
process.exit(failures.length ? 1 : 0);
