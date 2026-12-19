import { freshKey } from './rig.mjs';
import path from 'node:path';
import { startRig, stopRig, chromium, wsInit, PORT, RELAY_PORT, WORK, wait, WITNESS_BASE } from './voice-room-rig.mjs';
import { openJourney, silentWav, PHONE } from './dogfood-rig.mjs';

if (WITNESS_BASE) { console.log('SCREEN_SHARE_NOT_RUN: local rig only'); process.exit(0); }
const OUT = process.env.SHOT_DIR || path.join(WORK, 'shots-screen');
const silence = silentWav(path.join(WORK, 'screen-silence.wav'));
const APP = 'http://127.0.0.1:' + PORT + '/nostr-chat/?local=1';
await startRig();
const { context, page, step, act, openRail, channel, closeAny, summary } = await openJourney({ out: OUT, silence });
const args = ['--no-sandbox', '--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream', '--use-file-for-fake-audio-capture=' + silence];
const browsers = [];
const guest = async (viewport, before) => {
  const browser = await chromium.launch({ executablePath: process.env.CHROME_EXE || undefined, args });
  browsers.push(browser);
  const ctx = await browser.newContext({ ...viewport, permissions: ['microphone', 'camera'] });
  const p = await ctx.newPage();
  p.on('pageerror', (e) => console.log('GUEST_ERROR ' + e.message));
  await p.addInitScript(wsInit, RELAY_PORT);
  if (before) await p.addInitScript(before);
  return p;
};
const ready = (p) => p.waitForFunction(() => window.appReady === true, null, { timeout: 45000 });
const serverMenu = async (item) => { await openRail(); await act(page.locator('.ca-rail-channels .shead').first()); const row = page.getByRole('menuitem', { name: item }).first(); await row.waitFor({ timeout: 5000 }); await act(row); };
const joinRoom = async (p, invite, phone) => {
  await p.bringToFront();
  await p.goto(APP + '&room=' + encodeURIComponent(invite));
  await ready(p);
  await freshKey(p, { wizard: true });
  await p.locator('#joinPreviewConfirm').waitFor({ timeout: 20000 });
  if (await p.locator('#firstRun').count()) throw new Error('the welcome is stacked on the join dialog');
  await p.locator('#joinPreviewConfirm').click();
  await freshKey(p);
  await p.waitForFunction(() => (window.state.channels || []).some((c) => c.name === 'lounge'), null, { timeout: 20000 });
  await wait(1000);
  const skip = p.getByRole('button', { name: 'Skip setup' }).first();
  if (await skip.waitFor({ timeout: 6000 }).then(() => true, () => false)) await (phone ? skip.tap() : skip.click());
  await wait(500);
  if (phone) await p.locator('.ds-g3-burger').first().tap();
  const link = p.locator('.ca-rail-channels a', { hasText: 'lounge' }).first();
  try { await (phone ? link.tap({ timeout: 8000 }) : link.click({ timeout: 8000 })); } catch (e) { await p.screenshot({ path: path.join(OUT, 'join-fail-' + (phone ? 'phone' : 'desk') + '.png') }); e.long = true; throw e; }
  await p.waitForFunction(() => window.state.voiceConnected === true, null, { timeout: 30000 });
};
const screenButton = () => page.locator('.ds-g3-vctl .ds-g3-vscreen');
const tileOf = (p) => p.locator('.ds-g3-vtile.screen').first();
const watching = async (p) => {
  await p.bringToFront();
  await tileOf(p).waitFor({ timeout: 30000 });
  await p.waitForFunction(() => { const v = document.querySelector('.ds-g3-vtile.screen video'); return v && v.videoWidth > 0 && v.currentTime > 0.5; }, null, { timeout: 30000 });
  return p.evaluate(() => { const t = document.querySelector('.ds-g3-vtile.screen'); const v = t.querySelector('video'); return t.querySelector('.ds-g3-vnm').textContent + ' ' + v.videoWidth + 'x' + v.videoHeight + ' fit=' + getComputedStyle(v).objectFit; });
};
const gone = async (p) => { await p.bringToFront(); await p.waitForFunction(() => !document.querySelector('.ds-g3-vtile.screen') && !document.querySelector('.ds-g3-vtile video'), null, { timeout: 20000 }); };

let invite = '', complete = false;
try {
  await page.goto(APP);
  await ready(page);
  await freshKey(page, { wizard: true });
  await page.locator('#firstRun').waitFor({ timeout: 20000 });
  await freshKey(page);
  await step('create a server from the first screen', async () => { await openRail(); await act(page.locator('.ca-rail-server-add:visible').first()); const box = page.getByRole('dialog', { name: /Create a server/i }).first(); await box.locator('input').first().fill('Screen Den'); await act(box.getByRole('button', { name: 'Create', exact: true })); await page.waitForFunction(() => (window.state.channels || []).some((c) => c.name === 'general'), null, { timeout: 20000 }); await wait(1500); });
  await step('create a voice channel and join it', async () => { await serverMenu('Create Channel'); await page.selectOption('#ccType', 'voice'); await page.locator('#ccName').fill('lounge'); await act(page.locator('#ccSubmit')); await page.locator('#channelCreateModal').waitFor({ state: 'detached', timeout: 8000 }); await wait(800); await channel('lounge'); await page.waitForFunction(() => window.state.voiceConnected === true, null, { timeout: 30000 }); await closeAny(); });
  await step('clicking the room you are in, or the voice bar, keeps you connected', async () => { await channel('lounge'); await wait(800); await channel('general'); await openRail(); await act(page.locator('.ds-g3-vbar-main')); await wait(1500); if (!(await page.evaluate(() => window.state.voiceConnected === true))) throw new Error('disconnected'); await closeAny(); await screenButton().waitFor({ timeout: 5000 }); });
  await step('copy the invite link', async () => { await serverMenu('Invite People'); await page.locator('#uiToast', { hasText: 'Invite link copied' }).waitFor({ timeout: 5000 }); invite = new URL(await page.evaluate(() => navigator.clipboard.readText())).searchParams.get('room'); await closeAny(); await channel('lounge'); });
  await step('the voice room shows a share screen button in view', async () => { await screenButton().waitFor({ timeout: 8000 }); const box = await screenButton().boundingBox(); const size = page.viewportSize(); if (box.x < 0 || box.x + box.width > size.width || box.y + box.height > size.height) throw new Error('button off screen ' + JSON.stringify(box)); const out = await page.evaluate(() => [...document.querySelectorAll('.ds-g3-vctl > *')].filter((el) => { const r = el.getBoundingClientRect(); return r.left < 0 || r.right > innerWidth || r.bottom > innerHeight; }).map((el) => el.getAttribute('aria-label') || el.textContent)); if (out.length) throw new Error('controls off screen: ' + out.join(', ')); return await screenButton().getAttribute('aria-label') + ' at ' + Math.round(box.x) + ',' + Math.round(box.y) + ' ' + Math.round(box.width) + 'px'; });
  await step('pressing it starts sharing', async () => { await act(screenButton()); await page.locator('.ds-g3-vscreen[aria-pressed="true"]').waitFor({ timeout: 10000 }); const own = await watching(page); const covered = await page.evaluate(() => { const t = document.querySelector('.ds-g3-vtile.screen'); const m = t.querySelector('.ds-g3-vmo'); if (!m) return []; const a = m.getBoundingClientRect(); return [...t.querySelectorAll('.ds-g3-vtools button')].filter((b) => { const r = b.getBoundingClientRect(); return r.left < a.right && a.left < r.right && r.top < a.bottom && a.top < r.bottom; }).map((b) => b.textContent); }); if (covered.length) throw new Error('the muted badge covers ' + covered.join(', ')); const cam = await page.locator('.ds-g3-vcam').getAttribute('aria-pressed'); if (cam !== 'false') throw new Error('camera button reads on while sharing'); return own; });
  const B = await guest({ viewport: { width: 1280, height: 860 } });
  await step('a viewer who joins later sees the screen', async () => { await joinRoom(B, invite, false); return watching(B); });
  await step('the viewer pins the screen', async () => { await B.locator('.ds-g3-vtile.screen .ds-g3-vtools button', { hasText: 'Pin' }).click(); await B.locator('.ds-g3-vtile.screen.pinned').waitFor({ timeout: 5000 }); const w = await B.evaluate(() => Math.round(document.querySelector('.ds-g3-vtile.pinned').getBoundingClientRect().width)); await B.screenshot({ path: path.join(OUT, 'viewer-pinned.png') }); await B.locator('.ds-g3-vtile.pinned .ds-g3-vtools button', { hasText: 'Unpin' }).click(); return 'pinned width ' + w; });
  await step('the viewer opens it full screen', async () => { await B.locator('.ds-g3-vtile.screen .ds-g3-vtools button', { hasText: 'Full screen' }).click(); await B.waitForFunction(() => document.fullscreenElement && document.fullscreenElement.classList.contains('screen'), null, { timeout: 5000 }); await B.evaluate(() => document.exitFullscreen()); });
  const C = await guest({ viewport: { width: 390, height: 780 }, hasTouch: true, isMobile: true }, () => { delete MediaDevices.prototype.getDisplayMedia; });
  await step('a phone browser that cannot share says so and still watches', async () => { await joinRoom(C, invite, true); const note = await C.locator('.ds-g3-vnoshare').innerText(); if (await C.locator('.ds-g3-vscreen, .ds-g3-vbar-screen').count()) throw new Error('a share button is shown'); const seen = await watching(C); await C.screenshot({ path: path.join(OUT, 'cannot-share.png') }); const wide = await C.evaluate(() => document.documentElement.scrollWidth - innerWidth); if (wide > 0) throw new Error('wider than screen by ' + wide); return note + ' | ' + seen; });
  await step('pressing it again stops sharing for everyone', async () => { await page.bringToFront(); await act(screenButton()); await page.locator('.ds-g3-vscreen[aria-pressed="false"]').waitFor({ timeout: 10000 }); await gone(page); await gone(B); await gone(C); });
  await step('the sidebar voice bar starts a share from a text channel', async () => { await page.bringToFront(); await channel('general'); await openRail(); await act(page.locator('.ds-g3-vbar-screen')); await page.locator('.ds-g3-vbar-screen[aria-pressed="true"]').waitFor({ state: 'attached', timeout: 10000 }); await closeAny(); return watching(B); });
  await step('the browser stop sharing control ends the share', async () => { await page.bringToFront(); await channel('lounge'); await page.evaluate(() => window.nostrVoice.session().cameraStream.getVideoTracks()[0].dispatchEvent(new Event('ended'))); await page.locator('.ds-g3-vscreen[aria-pressed="false"]').waitFor({ timeout: 10000 }); await gone(B); });
  await step('switching to the camera while sharing replaces the screen', async () => { await page.bringToFront(); await act(screenButton()); await page.locator('.ds-g3-vscreen[aria-pressed="true"]').waitFor({ timeout: 10000 }); await watching(B); await page.bringToFront(); await act(page.locator('.ds-g3-vcam')); await page.locator('.ds-g3-vcam[aria-pressed="true"]').waitFor({ timeout: 10000 }); await page.locator('.ds-g3-vscreen[aria-pressed="false"]').waitFor({ timeout: 5000 }); await B.bringToFront(); await B.waitForFunction(() => !document.querySelector('.ds-g3-vtile.screen') && [...document.querySelectorAll('.ds-g3-vtile video')].some((v) => v.videoWidth > 0), null, { timeout: 20000 }); await page.bringToFront(); await act(page.locator('.ds-g3-vcam')); await gone(B); });
  await step('disconnect', async () => { await page.bringToFront(); await act(page.locator('.ds-g3-vhang')); await page.waitForFunction(() => window.state.voiceConnected !== true, null, { timeout: 10000 }); });
  complete = true;
} finally { for (const b of browsers) await b.close().catch(() => {}); await context.close().catch(() => {}); stopRig(); }
process.exit(summary('SCREEN_SHARE', complete));
