import fs from 'node:fs';
import path from 'node:path';
import { startRig, stopRig, spawnPeer, makeServerWithVoice, joinServer, joinVoice, closeAll, evalPoll, wait, report, failures, WORK, TONES, RATE, wavFrom } from './voice-room-rig.mjs';

for (const hz of TONES.slice(0, 2)) fs.writeFileSync(path.join(WORK, 'tone-' + hz + '.wav'), wavFrom(new Float32Array(RATE * 2)));

const waitFor = async (fn, ms = 20000) => { const t0 = Date.now(); while (Date.now() - t0 < ms) { const v = await fn(); if (v) return v; await wait(300); } return null; };
await startRig();
const A = await spawnPeer('A'); const B = await spawnPeer('B');
const S = (p, fn, arg) => evalPoll(p.page, fn, arg);
const dismiss = () => Promise.all([A, B].map((p) => p.page.evaluate(() => { const b = document.querySelector('#frSkip'); if (b) b.click(); })));
const go = (p, name) => S(p, async (n) => { const c = window.state.channels.find((x) => x.name === n && x.type !== 'voice'); window.ui.actions.switchChannel(c); await new Promise((r) => setTimeout(r, 2000)); return c.id; }, name);
const here = () => A.page.evaluate(() => window.state.currentChannel && window.state.currentChannel.name);
const box = () => A.page.locator('.ds-g3-box textarea');
const blur = () => A.page.evaluate(() => { if (document.activeElement && document.activeElement.blur) document.activeElement.blur(); });
const menu = async (label) => { await A.page.locator('.shead').click(); await wait(400); return A.page.evaluate((l) => { const items = [...document.querySelectorAll('.ds-g3-smenu [role=menuitem], .ds-g3-smenu > div')]; const hit = items.find((e) => e.textContent.trim().startsWith(l)); if (hit) hit.click(); return hit ? true : items.map((e) => e.textContent.trim()).join(' | '); }, label); };

try {
  const sid = await makeServerWithVoice(A);
  await S(A, () => window.channelManager.showCreateModal(null, null)); await wait(400);
  await A.page.selectOption('#ccType', 'text'); await A.page.fill('#ccName', 'side'); await A.page.locator('#ccSubmit').click(); await wait(3500);
  await joinServer(B, sid); await dismiss();
  await S(A, () => window.auth.setDisplayName('keyboard tester')); await wait(2000);
  const general = await S(A, () => window.state.channels.find((c) => c.type === 'text' && c.name !== 'side').name);
  await go(A, general); await go(B, general); await wait(1500); await dismiss();

  await blur(); await A.page.keyboard.press('Control+Slash'); await wait(500);
  const help = await A.page.evaluate(() => { const d = document.querySelector('.ds-g3-shortcuts'); return d ? [...d.querySelectorAll('.ds-shortcut-row')].map((r) => r.textContent) : null; });
  await A.page.keyboard.press('Escape'); await wait(400);
  const closed = await A.page.evaluate(() => !document.querySelector('.ds-g3-shortcuts'));
  report(!!help && help.length >= 15 && help.some((t) => /unread channel/.test(t)) && help.some((t) => /Deafen/.test(t)) && closed, 'Ctrl+/ opens the shortcut list (' + (help && help.length) + ' rows) and Escape closes it');

  await go(B, 'side'); await S(B, () => window.chat.send('something new over here'));
  await waitFor(() => A.page.evaluate(() => [...document.querySelectorAll('.ca-rail-channels a.unread')].some((a) => a.title.startsWith('side'))));
  await blur(); await A.page.keyboard.press('Alt+Shift+ArrowDown'); await wait(1500);
  const jumped = await here();
  await go(A, general);
  await go(B, general); await go(B, 'side'); await S(B, () => window.chat.send('more over here'));
  await waitFor(() => A.page.evaluate(() => [...document.querySelectorAll('.ca-rail-channels a.unread')].some((a) => a.title.startsWith('side'))));
  await box().click(); await A.page.keyboard.press('Alt+Shift+ArrowUp'); await wait(1500);
  const jumpedUp = await here();
  report(jumped === 'side' && jumpedUp === 'side', 'Alt+Shift+Down and Up jump to the unread channel, also from the composer: ' + jumped + ', ' + jumpedUp);

  await go(A, general); await box().fill(''); await box().pressSequentially('see #si', { delay: 30 }); await wait(500);
  const offered = await A.page.evaluate(() => [...document.querySelectorAll('.ds-g3-ac-it')].map((e) => e.textContent.trim()));
  await box().press('Tab'); await waitFor(async () => (await box().inputValue()) !== 'see #si', 3000);
  const completed = await box().inputValue();
  report(offered.join() === '#side' && completed === 'see #side ', '# completes channel names: offered ' + JSON.stringify(offered) + ', Tab gave "' + completed + '"');
  await box().fill('');

  await go(B, 'side');
  const muted = await menu('Mute Server for 1 hour'); await wait(800);
  await S(B, () => window.chat.send('@keyboard tester while the server is muted')); await wait(6000);
  const mentionsInTitle = () => A.page.evaluate(() => { const t = Number((/^\((\d+)\)/.exec(document.title) || [])[1] || 0); const dm = Number((document.querySelector('.ca-rail-servers a.ca-rail-home .count') || {}).textContent || 0); return { total: t, directMessages: dm, mentions: t - dm }; });
  const quiet = await A.page.evaluate(() => ({ pills: [...document.querySelectorAll('.ca-rail-servers a.active .count')].length, stored: Object.keys(JSON.parse(localStorage.getItem('zellous-server-mutes') || '{}')).length }));
  Object.assign(quiet, await mentionsInTitle());
  const unmuted = await menu('Unmute Server'); await wait(1500);
  const loud = await A.page.evaluate(() => ({ pill: (document.querySelector('.ca-rail-servers a.active .count') || {}).textContent || '' }));
  Object.assign(loud, await mentionsInTitle());
  report(muted === true && quiet.stored === 1 && quiet.mentions === 0 && quiet.pills === 0 && unmuted === true && loud.mentions === 1 && loud.pill === '1', 'muting the server for an hour silences title and pill (' + JSON.stringify(quiet) + '), unmuting brings the mention back (' + JSON.stringify(loud) + ')' + (muted === true ? '' : ' menu: ' + muted));

  await joinVoice(A); await wait(1500); await dismiss(); await blur();
  const mic = () => A.page.evaluate(() => ({ muted: !!window.nostrVoice.session().muted, deaf: !!window.nostrVoice.session().deafened }));
  const m0 = await mic(); await A.page.keyboard.press('Control+Shift+KeyM'); await wait(500); const m1 = await mic(); await A.page.keyboard.press('Control+Shift+KeyM'); await wait(500); const m2 = await mic();
  await A.page.keyboard.press('Control+Shift+KeyD'); await wait(500); const d1 = await mic(); await A.page.keyboard.press('Control+Shift+KeyD'); await wait(500); const d2 = await mic();
  report(m1.muted !== m0.muted && m2.muted === m0.muted && d1.deaf === true && d2.deaf === false, 'Ctrl+Shift+M toggles the microphone (' + [m0.muted, m1.muted, m2.muted] + ') and Ctrl+Shift+D deafens and back (' + [d1.deaf, d2.deaf] + ')');
  await S(A, () => { window.nostrVoice.setMuted(true); window.nostrVoice.settings.set({ pttKey: 'KeyV', pttReleaseMs: 0 }); }); await blur();
  await wait(1500); await A.page.evaluate(() => document.activeElement && document.activeElement.blur());
  await S(A, () => { window.nostrVoice.settings.set({ pttKey: 'Space' }); });
  await A.page.keyboard.down('Space'); await wait(300); const spaceHeld = await mic(); await A.page.keyboard.up('Space'); await wait(300);
  const kept = await A.page.evaluate(() => document.activeElement && document.activeElement.tagName);
  report(spaceHeld.muted === false && kept !== 'TEXTAREA', 'the default push to talk key in a voice channel with its chat opens the microphone (' + !spaceHeld.muted + ') and leaves the chat box unfocused (' + kept + ')');
  await S(A, () => { window.nostrVoice.setMuted(true); window.nostrVoice.settings.set({ pttKey: 'KeyV', pttReleaseMs: 0 }); }); await A.page.evaluate(() => document.activeElement && document.activeElement.blur());
  await A.page.keyboard.down('Space'); await wait(300); const space = await mic(); await A.page.keyboard.up('Space'); await A.page.evaluate(() => document.activeElement && document.activeElement.blur());
  await A.page.keyboard.down('KeyV'); await wait(300); const vee = await mic(); await A.page.keyboard.up('KeyV'); await wait(300); const after = await mic();
  report(space.muted === true && vee.muted === false && after.muted === true, 'the push to talk key can be picked: with V chosen Space stays muted (' + space.muted + '), V opens (' + !vee.muted + ') and releases (' + after.muted + ')');
  await S(A, () => window.nostrVoice.settings.reset());
  console.log(failures.length ? 'COMFORTS_C2A_FAIL ' + failures.length : 'COMFORTS_C2A_OK');
} finally { await closeAll([A, B]); stopRig(); }
process.exit(failures.length ? 1 : 0);
