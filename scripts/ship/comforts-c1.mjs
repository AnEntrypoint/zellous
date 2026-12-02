import { startRig, stopRig, spawnPeer, makeServerWithVoice, joinServer, closeAll, evalPoll, wait, report, failures } from './voice-room-rig.mjs';

const waitFor = async (fn, ms = 12000) => { const t0 = Date.now(); while (Date.now() - t0 < ms) { const v = await fn(); if (v) return v; await wait(300); } return null; };
const fakeNotifications = () => {
  window.__notes = [];
  window.Notification = class { constructor(title, opts) { window.__notes.push({ title, body: opts && opts.body }); } close() {} };
  window.Notification.permission = 'default';
  window.Notification.requestPermission = async () => { window.Notification.permission = 'granted'; return 'granted'; };
  let hidden = false;
  Object.defineProperty(document, 'hidden', { configurable: true, get: () => hidden });
  Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => (hidden ? 'hidden' : 'visible') });
  window.__setHidden = (h) => { hidden = h; document.dispatchEvent(new Event('visibilitychange')); };
};

await startRig();
const A = await spawnPeer('A'); const B = await spawnPeer('B');
const S = (p, fn, arg) => evalPoll(p.page, fn, arg);
const go = (p, name) => S(p, async (n) => { const c = window.state.channels.find((x) => x.name === n && x.type !== 'voice'); window.ui.actions.switchChannel(c); await new Promise((r) => setTimeout(r, 2500)); return c.id; }, name);
const composer = (p) => p.page.locator('.ds-g3-box textarea');
const view = (p) => p.page.evaluate(() => ({ title: document.title, notes: window.__notes.slice(), serverPill: [...document.querySelectorAll('.ca-rail-servers a.active .count')].map((e) => e.textContent), homePill: [...document.querySelectorAll('.ca-rail-servers a.ca-rail-home .count')].map((e) => e.textContent), channels: [...document.querySelectorAll('.ca-rail-channels a')].map((a) => ({ name: a.title.split(':')[0], unread: a.classList.contains('unread'), ping: (a.querySelector('.ds-g3-ping') || {}).textContent || null })), pillShown: [...document.querySelectorAll('.ca-rail-servers a .count')].map((e) => getComputedStyle(e).display) }));

try {
  const sid = await makeServerWithVoice(A);
  await S(A, () => window.channelManager.showCreateModal(null, null));
  await wait(400);
  await A.page.selectOption('#ccType', 'text'); await A.page.fill('#ccName', 'side'); await A.page.locator('#ccSubmit').click(); await wait(3500);
  await joinServer(B, sid);
  const textName = await S(A, () => window.state.channels.find((c) => c.type === 'text' && c.name !== 'side').name);
  await S(A, fakeNotifications); 
  await go(A, textName); await go(B, textName);

  const box = composer(A);
  const max = await box.getAttribute('maxlength');
  await box.fill('x'.repeat(250));
  await wait(400);
  const counter = await A.page.evaluate(() => (document.querySelector('.ds-g3-cc') || {}).textContent);
  report(max === '4000' && counter === '250 / 4000', 'composer limit ' + max + ', counter reads "' + counter + '" with 250 characters (limit was 190)');
  await box.fill('draft for the first channel');
  await wait(500);
  await go(A, 'side');
  const sideValue = await composer(A).inputValue();
  await composer(A).fill('side draft');
  await wait(500);
  await go(A, textName);
  const back = await composer(A).inputValue();
  await A.page.reload(); await A.page.waitForFunction(() => window.appReady === true, null, { timeout: 60000 });
  await wait(4000);
  await S(A, fakeNotifications);
  await S(A, (s) => { window.state.homeMode = false; window.serverManager.switchTo(s); }, sid); await wait(3000);
  await go(A, textName);
  const afterReload = await composer(A).inputValue();
  await go(A, 'side');
  const sideAfter = await composer(A).inputValue();
  report(sideValue === '' && back === 'draft for the first channel' && afterReload === 'draft for the first channel' && sideAfter === 'side draft', 'drafts are per channel and survive a reload: first "' + afterReload + '", side "' + sideAfter + '", side before typing "' + sideValue + '"');
  await composer(A).fill(''); await wait(300);

  await S(A, () => { window.stateSignals.gamePrefOpen.value = true; window.stateSignals.gamePrefTab.value = 'notif'; });
  await wait(800);
  const toggled = await A.page.evaluate(() => { const sw = document.querySelector('[role=switch][aria-label="Desktop notifications"]'); if (!sw) return [...document.querySelectorAll('[role=switch]')].map((b) => b.getAttribute('aria-label')).join(','); sw.click(); return true; });
  await wait(800);
  const pref = await A.page.evaluate(() => ({ on: window.state.pref_desktop, perm: window.Notification.permission, stored: localStorage.getItem('zellous-pref-desktop') }));
  report(toggled === true && pref.on === true && pref.perm === 'granted' && pref.stored === '1', 'switching "Desktop notifications" on asks for permission and stores the choice: ' + JSON.stringify(pref) + (toggled === true ? '' : ' switches: ' + toggled));
  await S(A, () => { window.stateSignals.gamePrefOpen.value = false; });

  const myName = await S(A, () => window.chat.resolveProfile(window.state.nostrPubkey));
  await go(A, 'side');
  await A.page.evaluate(() => window.__setHidden(true));
  await S(B, (n) => window.chat.send('@' + n + ' ping one'), myName);
  const v1 = await waitFor(async () => { const v = await view(A); return v.notes.length ? v : null; });
  await wait(800);
  const v1b = await view(A);
  const gen = v1b.channels.find((c) => c.name === textName);
  report(!!v1 && /in #/.test(v1.notes[0].title) && /ping one/.test(v1.notes[0].body) && /^\(1\) /.test(v1b.title) && gen && gen.ping === '1' && v1b.serverPill[0] === '1' && v1b.pillShown.includes('block'), 'a mention in another channel while hidden: notification ' + JSON.stringify(v1 && v1.notes[0]) + ', title "' + v1b.title + '", channel pill ' + (gen && gen.ping) + ', server pill ' + v1b.serverPill + ' (' + v1b.pillShown + ')');

  await go(A, textName); await A.page.evaluate(() => window.__setHidden(false)); await wait(1500);
  const v2 = await view(A);
  report(!/^\(/.test(v2.title) && v2.serverPill.length === 0, 'opening the channel clears it: title "' + v2.title + '", server pills ' + v2.serverPill.length);

  await A.page.evaluate(() => { window.__notes.length = 0; window.__setHidden(true); });
  await S(B, () => window.chat.send('plain words while you are away'));
  const v3 = await waitFor(async () => { const v = await view(A); return v.title.startsWith('\u2022 ') ? v : null; });
  await wait(500);
  const v3b = await view(A);
  report(!!v3 && v3b.notes.length === 0, 'a plain message in the open channel of a hidden tab stays unread (title "' + v3b.title + '") and raises no notification (' + v3b.notes.length + ')');
  await A.page.evaluate(() => window.__setHidden(false)); await wait(1200);
  const v4 = await view(A);
  report(!v4.title.startsWith('\u2022') && !v4.title.startsWith('('), 'looking at the tab again clears it: "' + v4.title + '"');

  const muted = await S(A, () => { const c = window.state.currentChannel; window.stateSignals.mutedChannels.value = [c.id]; return c.id; });
  await go(A, 'side'); await A.page.evaluate(() => { window.__notes.length = 0; window.__setHidden(true); });
  await S(B, (n) => window.chat.send('@' + n + ' ping while muted'), myName);
  await wait(5000);
  const v5 = await view(A);
  report(!!muted && v5.notes.length === 0 && !v5.title.startsWith('(') && !v5.title.startsWith('\u2022'), 'a muted channel stays out of notifications and the title: notes ' + v5.notes.length + ', title "' + v5.title + '"');
  await S(A, () => { window.stateSignals.mutedChannels.value = []; });

  await A.page.evaluate(() => { window.__notes.length = 0; });
  await S(B, (pk) => window.dm.send(pk, 'a private hello'), A.pubkey);
  const v6 = await waitFor(async () => { const v = await view(A); return v.notes.some((n) => /Message from/.test(n.title)) ? v : null; }, 20000);
  await wait(800);
  const v6b = await view(A);
  report(!!v6 && /a private hello/.test(v6.notes.find((n) => /Message from/.test(n.title)).body) && /^\(\d+\) /.test(v6b.title) && v6b.homePill[0] === '1', 'a direct message while hidden: ' + JSON.stringify(v6 && v6.notes[0]) + ', title "' + v6b.title + '", home pill ' + v6b.homePill);
  console.log(failures.length ? 'COMFORTS_C1_FAIL ' + failures.length : 'COMFORTS_C1_OK');
} finally { await closeAll([A, B]); stopRig(); }
process.exit(failures.length ? 1 : 0);
