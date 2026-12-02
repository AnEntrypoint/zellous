import { startRig, stopRig, chromium, PORT, RELAY_PORT, WITNESS_BASE, wsInit, closeAll, evalPoll, wait, report, failures, spawnPeer } from './voice-room-rig.mjs';

const waitFor = async (fn, ms = 25000) => { const t0 = Date.now(); while (Date.now() - t0 < ms) { const v = await fn().catch(() => null); if (v) return v; await wait(300); } return null; };
const url = () => (WITNESS_BASE ? WITNESS_BASE + '?cb=' + Date.now() : 'http://127.0.0.1:' + PORT + '/nostr-chat/?local=1&cb=' + Date.now());

await startRig();
const browser = await chromium.launch({ executablePath: process.env.CHROME_EXE || undefined, args: ['--no-sandbox', '--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream'] });
const fresh = async (viewport = { width: 1440, height: 900 }, extra = {}) => {
  const context = await browser.newContext({ viewport, permissions: ['microphone'], ...extra });
  const page = await context.newPage();
  page.on('pageerror', (e) => console.log('      pageerror ' + e.message));
  if (!WITNESS_BASE) await page.addInitScript(wsInit, RELAY_PORT);
  await page.addInitScript(() => { window.__mics = []; const gum = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices); navigator.mediaDevices.getUserMedia = async (c) => { const s = await gum(c); window.__mics.push(...s.getAudioTracks()); return s; }; });
  await page.goto(url());
  await page.waitForFunction(() => window.appReady === true, null, { timeout: 45000 });
  return { context, page };
};
const title = (page) => page.evaluate(() => { const d = document.querySelector('#firstRun'); return d ? d.querySelector('.ds-g3-evt2').textContent + ' | ' + d.querySelector('[role=status]').textContent : null; });

try {
  const { context, page } = await fresh();
  const first = await waitFor(() => title(page));
  const legacy = await page.evaluate(() => !!document.querySelector('#firstRunKeyNotice'));
  report(/^Name and picture \| Step 1 of 3/.test(first || '') && !legacy, 'a new identity opens a three step welcome: ' + first);
  await page.locator('#firstRun input[aria-label="display name"]').fill('Welcome Witness');
  await page.locator('#firstRun .ds-g3-evb', { hasText: 'Generate' }).click(); await wait(1200);
  await page.locator('#firstRun button', { hasText: 'Next' }).click();
  const saved = await waitFor(() => page.evaluate(() => { const p = window.nostrAccount.core.publicProfile(); return p.name === 'Welcome Witness' && p.picture ? { name: p.name, picture: p.picture.slice(0, 22) } : null; }), 15000);
  report(!!saved, 'step one saves the display name and a generated picture: ' + JSON.stringify(saved));
  const second = await title(page);
  const offered = await waitFor(() => page.evaluate(() => { const rows = [...document.querySelectorAll('#firstRun .ds-g3-fr-server b')].map((b) => b.textContent); const empty = document.querySelector('#firstRun [role=status] ~ p[role=status]'); return rows.length ? { rows } : empty && Date.now() ? { rows: [], empty: empty.textContent } : null; }), 8000);
  report(/^Find a server \| Step 2 of 3/.test(second || '') && !!offered, 'step two suggests servers or says none answered: ' + JSON.stringify({ second, offered }));
  await page.locator('#firstRun button', { hasText: 'Next' }).click(); await wait(400);
  const third = await title(page);
  await page.locator('#firstRun button', { hasText: 'Test microphone' }).click();
  const level = await waitFor(() => page.evaluate(() => { const m = document.querySelector('#firstRun .vx-mictest-level'); const live = window.__mics.filter((t) => t.readyState === 'live').length; return live === 1 && m.value > 0 ? { level: m.value, live } : null; }), 10000);
  await page.locator('#firstRun button', { hasText: 'Finish' }).click(); await wait(600);
  const after = await page.evaluate(() => ({ open: !!document.querySelector('#firstRun'), mics: window.__mics.map((t) => t.readyState), room: window.state.voiceConnected }));
  report(/^Test your microphone \| Step 3 of 3/.test(third || '') && !!level && !after.open && after.mics.every((s) => s === 'ended') && !after.room, 'step three tests the microphone without joining a room and Finish releases it: ' + JSON.stringify({ third, level, after }));
  await page.reload(); await page.waitForFunction(() => window.appReady === true, null, { timeout: 45000 }); await wait(4000);
  report(!(await title(page)), 'the welcome does not return on the next visit');
  await context.close();

  const skip = await fresh({ width: 390, height: 780 }, { hasTouch: true, isMobile: true });
  await waitFor(() => title(skip.page));
  const fit = await skip.page.evaluate(() => { const box = document.querySelector('#firstRun .ds-g3-evm').getBoundingClientRect(); const s = document.querySelector('#frSkip').getBoundingClientRect(); return { left: Math.round(box.left), right: Math.round(box.right), bottom: Math.round(box.bottom), width: window.innerWidth, height: window.innerHeight, skip: Math.round(s.height) }; });
  await skip.page.screenshot({ path: (process.env.SHOT_DIR || '/tmp') + '/first-run-phone.png' });
  await skip.page.locator('#frSkip').tap(); await wait(600);
  report(fit.left >= 0 && fit.right <= fit.width && fit.bottom <= fit.height && !(await title(skip.page)), 'on a phone the welcome fits and Skip setup closes it: ' + JSON.stringify(fit));
  await skip.context.close();

  const busy = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const page3 = await busy.newPage();
  if (!WITNESS_BASE) await page3.addInitScript(wsInit, RELAY_PORT);
  await page3.addInitScript(() => { const t = setInterval(() => { if (window.ui && window.ui.showFirstRun) { clearInterval(t); document.dispatchEvent(new KeyboardEvent('keydown', { key: 'a' })); } }, 2); });
  await page3.goto(url());
  const toast = await waitFor(() => page3.evaluate(() => { const t = document.getElementById('uiToast'); return t && /Welcome to zellous/.test(t.textContent) && !document.querySelector('#firstRun') ? t.textContent : null; }), 45000);
  report(!!toast, 'if you are already doing something the welcome waits behind a Start button instead of covering the page: ' + String(toast).slice(0, 60));
  await page3.locator('#uiToast button', { hasText: 'Start' }).click(); await wait(500);
  report(!!(await title(page3)), 'Start opens the welcome');
  await page3.keyboard.press('Escape'); await wait(500);
  report(!(await title(page3)), 'Escape closes the welcome');

  console.log(failures.length ? 'COMFORTS_C4B_FAIL ' + failures.length : 'COMFORTS_C4B_OK');
} finally { await browser.close(); stopRig(); }
process.exit(failures.length ? 1 : 0);
