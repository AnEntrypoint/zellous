import { startRig, stopRig, spawnPeer, makeServerWithVoice, joinServer, closeAll, evalPoll, wait, report, failures } from './voice-room-rig.mjs';

const waitFor = async (fn, ms = 25000) => { const t0 = Date.now(); while (Date.now() - t0 < ms) { const v = await fn().catch(() => null); if (v) return v; await wait(300); } return null; };
const ready = async (p) => { await p.page.waitForFunction(() => window.appReady === true, null, { timeout: 40000 }); await wait(1500); await p.page.evaluate(() => { const b = document.querySelector('#frSkip'); if (b) b.click(); window.stateSignals.setupOpen.value = false; }); };
const general = (p) => p.page.locator('.ca-rail-channels a', { hasText: 'general' }).first().click();
const row = (p, text) => p.page.locator('.ds-g3-msg', { hasText: text }).last();
const say = async (p, text) => { await p.page.locator('.ds-g3-comp textarea').fill(text); await p.page.keyboard.press('Enter'); await wait(1200); };
const watch = () => { window.__cues = 0; const start = OscillatorNode.prototype.start; OscillatorNode.prototype.start = function (...a) { window.__cues++; return start.apply(this, a); }; const now = Date.now.bind(Date); window.__skew = 0; Date.now = () => now() + window.__skew; };

await startRig();
const A = await spawnPeer('A', { silent: true }); const B = await spawnPeer('B', { silent: true });
const S = (p, fn, arg, ms) => evalPoll(p.page, fn, arg, ms);

try {
  const sid = await makeServerWithVoice(A);
  await joinServer(B, sid);
  await A.page.emulateMedia({ reducedMotion: 'reduce', contrast: 'more' });
  await A.page.reload(); await ready(A);
  const os = await waitFor(() => A.page.evaluate(() => { const c = document.documentElement.classList; return c.contains('zellous-motion-reduced') && c.contains('zellous-contrast') ? { motion: window.state.pref_motion, contrast: window.state.pref_contrast } : null; }), 8000);
  await A.page.emulateMedia({ reducedMotion: 'no-preference', contrast: 'no-preference' });
  await A.page.reload(); await ready(A);
  const calm = await A.page.evaluate(() => !document.documentElement.classList.contains('zellous-motion-reduced') && !document.documentElement.classList.contains('zellous-contrast'));
  report(!!os && calm, 'reduced motion and higher contrast follow the system until chosen: ' + JSON.stringify({ os, calm }));

  await A.page.evaluate(watch);
  for (const p of [A, B]) await p.page.locator('#frSkip').click({ timeout: 4000 }).catch(() => {});
  await general(A); await general(B); await wait(2000);
  await say(B, 'first words from B');
  await say(A, 'clip https://example.org/clip.mp4');
  await say(A, 'https://example.org/song.mp3');
  await say(A, 'read https://example.org/a/page');
  await waitFor(() => row(A, 'first words from B').count(), 20000);
  const media = await waitFor(() => A.page.evaluate(() => { const v = document.querySelector('.ds-g3-msg video[controls]'); const a = document.querySelector('.ds-g3-msg audio[controls]'); return v && a ? { video: v.src, audio: a.src } : null; }), 8000);
  report(!!media, 'a direct video link and a direct audio link play inline: ' + JSON.stringify(media));
  const card = await A.page.evaluate(() => [...document.querySelectorAll('.ds-g3-lcard')].map((c) => c.title).filter((t) => t === 'Opens example.org').length);
  report(card >= 1, 'a link card names the host it opens on hover: ' + card);
  const stamp = await row(A, 'first words from B').locator('.ds-g3-when').getAttribute('title');
  report(/20\d\d/.test(stamp || ''), 'the timestamp tooltip carries the full date: ' + stamp);
  const log = await A.page.evaluate(() => { const t = document.querySelector('.ca-app [role=log]'); return t ? { live: t.getAttribute('aria-live'), relevant: t.getAttribute('aria-relevant'), rows: t.querySelectorAll('.ds-g3-msg').length } : null; });
  report(!!log && log.live === 'polite' && log.rows > 0, 'the message list is a log with polite announcements: ' + JSON.stringify(log));

  const sizes = () => A.page.evaluate(() => { const m = document.querySelector('.ds-g3-msg .ds-g3-tx'); return Math.round(m.getBoundingClientRect().height); });
  const h100 = await sizes();
  await S(A, () => { window.stateSignals.gamePrefTab.value = 'access'; window.stateSignals.gamePrefOpen.value = true; });
  await A.page.locator('[data-text-scale="130"]').click(); await wait(500);
  await A.page.keyboard.press('Escape'); await wait(500);
  const h130 = await sizes();
  await A.page.reload(); await ready(A); await general(A); await wait(3000);
  const kept = await A.page.evaluate(() => document.documentElement.classList.contains('zellous-text-130'));
  const overflow = await A.page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  report(h130 >= Math.round(h100 * 1.2) && kept && overflow <= 0, 'text size 130 percent enlarges messages, survives reload and does not overflow: ' + JSON.stringify({ h100, h130, kept, overflow }));
  await S(A, () => { window.stateSignals.pref_textscale.value = '100'; localStorage.setItem('zellous-text-scale', '100'); document.documentElement.classList.remove('zellous-text-130'); });
  await A.page.evaluate(watch);

  const target = await waitFor(async () => ((await row(A, 'first words from B').count()) ? row(A, 'first words from B') : null), 20000);
  await target.hover();
  const buttons = await target.evaluate((m) => [...m.querySelectorAll('.ds-g3-bar > *')].map((b) => b.tagName + ':' + b.getAttribute('aria-label')));
  report(buttons.length >= 4 && buttons.every((b) => /^BUTTON:./.test(b)), 'the message action bar is made of labelled buttons: ' + JSON.stringify(buttons));
  await target.locator('.ds-g3-bar [title="Reply"]').focus();
  await A.page.keyboard.press('Enter'); await wait(500);
  const replying = await A.page.evaluate(() => !!document.querySelector('.ds-g3-replyx'));
  report(replying, 'the action bar works from the keyboard');
  await A.page.keyboard.press('Escape'); await wait(300);
  await target.hover(); await target.locator('.ds-g3-bar [title="Pin Message"]').click(); await wait(1500);
  await target.hover();
  const pin = await target.evaluate((m) => { const b = m.querySelector('.ds-g3-bar .ds-g3-on-pin'); return b ? { color: getComputedStyle(b).color, inline: b.getAttribute('style'), token: getComputedStyle(document.documentElement).getPropertyValue('--ds-g3-pin').trim() } : null; });
  report(!!pin && !pin.inline && pin.color === 'rgb(240, 178, 50)' && !!pin.token, 'a pinned message is coloured through the pin token, with no inline style: ' + JSON.stringify(pin));

  await target.locator('.ds-g3-who').click(); await wait(600);
  await A.context.grantPermissions(['clipboard-read', 'clipboard-write']).catch(() => {});
  await A.page.locator('.ds-g3-pc-copy').click(); await wait(500);
  const npub = await A.page.evaluate(async () => navigator.clipboard.readText().catch((e) => 'unreadable ' + e.message));
  await A.page.locator('.ds-g3-pc-note').fill('met at the throwaway server');
  await A.page.locator('.ds-g3-pc-lbl', { hasText: 'Roles' }).click();
  await wait(500);
  await A.page.keyboard.press('Escape'); await wait(500);
  await target.locator('.ds-g3-who').click(); await wait(600);
  const card2 = await A.page.evaluate(() => ({ note: document.querySelector('.ds-g3-pc-note')?.value, labels: [...document.querySelectorAll('.ds-g3-pcard .ds-g3-pc-lbl')].map((l) => l.textContent) }));
  report(/^npub1/.test(npub) && card2.note === 'met at the throwaway server' && ['Roles', 'Member Since', 'Public Key'].every((l) => card2.labels.includes(l)), 'the profile card copies the npub, shows roles and join date and keeps a private note: ' + JSON.stringify({ npub: npub.slice(0, 12), card2 }));
  await A.page.keyboard.press('Escape'); await wait(500);

  const status = () => A.page.evaluate(() => window.nostrPresence.statusOf(window.state.nostrPubkey).status);
  await S(A, () => window.nostrPresence.set('online', '')); await wait(1000);
  await A.page.evaluate(() => { window.__skew = 11 * 60 * 1000; });
  const idle = await waitFor(async () => (await status()) === 'idle' ? 'idle' : null, 12000);
  await A.page.mouse.move(400, 400); await A.page.mouse.move(420, 420);
  const woke = await waitFor(async () => (await status()) === 'online' ? 'online' : null, 8000);
  report(idle === 'idle' && woke === 'online', 'ten minutes without input marks you idle and the next movement brings you back: ' + JSON.stringify({ idle, woke }));

  await A.page.evaluate(() => { window.__cues = 0; });
  await say(B, 'ping one'); await waitFor(() => row(A, 'ping one').count(), 15000); await wait(800);
  const loud = await A.page.evaluate(() => window.__cues);
  await S(A, () => window.nostrPresence.set('dnd', '')); await wait(1000);
  await A.page.evaluate(() => { window.__cues = 0; });
  await say(B, 'ping two'); await waitFor(() => row(A, 'ping two').count(), 15000); await wait(800);
  const quiet = await A.page.evaluate(() => window.__cues);
  report(loud >= 1 && quiet === 0, 'Do Not Disturb silences the message ping: ' + JSON.stringify({ loud, quiet }));

  await B.page.evaluate(() => { const a = window.__zellous.wireweave.auth; const sign = a.sign.bind(a); window.__typing = []; a.sign = (ev) => { if (ev.kind === 20042) window.__typing.push(Date.now()); return sign(ev); }; });
  await B.page.locator('.ds-g3-comp textarea').click();
  const t0 = Date.now(); while (Date.now() - t0 < 7000) { await B.page.keyboard.type('a'); await wait(150); }
  const typing = await B.page.evaluate(() => window.__typing);
  const gaps = typing.slice(1).map((t, i) => t - typing[i]);
  report(typing.length >= 2 && typing.length <= 3 && gaps.every((g) => g >= 2900), 'typing is announced at most once every three seconds: ' + JSON.stringify({ sent: typing.length, gaps }));

  console.log(failures.length ? 'COMFORTS_C4A_FAIL ' + failures.length : 'COMFORTS_C4A_OK');
} finally { await closeAll([A, B]); stopRig(); }
process.exit(failures.length ? 1 : 0);
