import fs from 'node:fs';
import path from 'node:path';
import { startRig, stopRig, chromium, PORT, RELAY_PORT, WITNESS_BASE, WORK, wsInit, evalPoll, wait, report, failures } from './voice-room-rig.mjs';

const waitFor = async (fn, ms = 25000) => { const t0 = Date.now(); while (Date.now() - t0 < ms) { const v = await fn().catch(() => null); if (v) return v; await wait(300); } return null; };
const url = () => (WITNESS_BASE ? WITNESS_BASE + '?cb=' + Date.now() : 'http://127.0.0.1:' + PORT + '/nostr-chat/?local=1&cb=' + Date.now());
const open = async (tag, options) => {
  const context = await chromium.launchPersistentContext(path.join(WORK, tag), { executablePath: process.env.CHROME_EXE || undefined, args: ['--no-sandbox'], ...options });
  const page = context.pages()[0] || await context.newPage();
  page.on('pageerror', (e) => console.log('      pageerror ' + e.message));
  if (!WITNESS_BASE) await page.addInitScript(wsInit, RELAY_PORT);
  await page.goto(url());
  await page.waitForFunction(() => window.appReady === true, null, { timeout: 45000 });
  await page.locator('#frSkip').click({ timeout: 8000 }).catch(() => {});
  await page.evaluate(() => { window.stateSignals.setupOpen.value = false; });
  await evalPoll(page, async () => { await window.__zellous.servers.create('long-' + Date.now().toString(36)); });
  await waitFor(() => page.evaluate(() => (window.state.channels || []).some((c) => c.name === 'general')));
  await wait(2000);
  await page.evaluate(() => window.ui.actions.switchChannel(window.state.channels.find((c) => c.name === 'general')));
  await wait(2000);
  return { context, page };
};
const fill = (page, n) => page.evaluate((count) => { const me = window.state.nostrPubkey; const now = Date.now(); window.stateSignals.chatMessages.value = Array.from({ length: count }, (_, i) => ({ id: 'long-' + i, userId: i % 3 ? me : 'b'.repeat(64), content: 'row number ' + i + ' with **bold** text', timestamp: now - (count - i) * 60000, reactions: [] })); }, n);
const rows = (page) => page.evaluate(() => { const all = document.querySelectorAll('.ds-g3-msg'); return { n: all.length, first: all[0] ? all[0].id : null, last: all.length ? all[all.length - 1].id : null }; });

await startRig();
try {
  const desk = await open('desk', { viewport: { width: 1440, height: 900 } });
  const p = desk.page;
  await fill(p, 1500); await wait(2500);
  const capped = await rows(p);
  report(capped.n === 300 && capped.first === 'm-long-1200' && capped.last === 'm-long-1499', 'a list of 1500 messages renders only the newest 300: ' + JSON.stringify(capped));
  const menu = await p.evaluate(async () => { const frame = () => new Promise((r) => requestAnimationFrame(() => setTimeout(r, 0))); const times = []; const all = document.querySelectorAll('.ds-g3-msg'); const row = all[all.length - 3]; for (let k = 0; k < 6; k++) { const t = performance.now(); row.querySelector('.ds-g3-bar [title="More"]').click(); await frame(); times.push(Math.round(performance.now() - t)); } return times.sort((a, b) => a - b); });
  report(menu[3] < 300, 'opening a message menu in that list takes a median of ' + menu[3] + ' ms: ' + JSON.stringify(menu));
  const before = await p.evaluate(() => { const t = document.querySelector('.chat-thread'); t.scrollTo({ top: 0, behavior: 'instant' }); return Math.round(document.getElementById('m-long-1200').getBoundingClientRect().top); });
  const grown = await waitFor(async () => { const r = await rows(p); return r.n >= 400 ? r : null; }, 10000);
  await wait(800);
  const anchor = await p.evaluate(() => { const row = document.getElementById('m-long-1200'); const t = document.querySelector('.chat-thread').getBoundingClientRect(); const box = row.getBoundingClientRect(); return { top: Math.round(box.top), inView: box.bottom > t.top && box.top < t.bottom }; });
  report(!!grown && grown.first === 'm-long-1100' && anchor.inView, 'scrolling to the top reveals the next 100 and keeps your place: ' + JSON.stringify({ grown, before, anchor }));
  await p.evaluate(() => document.querySelector('.ca-app').dispatchEvent(new CustomEvent('ds-show-message', { bubbles: true, detail: { id: 'long-7' } })));
  const found = await waitFor(() => p.evaluate(() => !!document.getElementById('m-long-7')), 15000);
  report(!!found, 'a jump to an old message brings it into the list');
  await p.locator('.chat-jump-latest').click({ timeout: 5000 }).catch(() => {});
  await p.evaluate(() => { const t = document.querySelector('.chat-thread'); t.scrollTop = t.scrollHeight; t.dispatchEvent(new Event('scroll')); }); await wait(800);
  await p.evaluate(() => { const list = window.stateSignals.chatMessages.value; window.stateSignals.chatMessages.value = [...list, { id: 'long-new', userId: window.state.nostrPubkey, content: 'newest', timestamp: Date.now(), reactions: [] }]; });
  const shrunk = await waitFor(async () => { const r = await rows(p); return r.n === 300 && r.last === 'm-long-new' ? r : null; }, 10000);
  report(!!shrunk, 'back at the bottom the list returns to 300 rows: ' + JSON.stringify(shrunk || await rows(p)));

  const manifest = await (await desk.context.newCDPSession(p)).send('Page.getAppManifest');
  const installable = await (await desk.context.newCDPSession(p)).send('Page.getInstallabilityErrors');
  report(manifest.errors.length === 0 && /manifest\.webmanifest/.test(manifest.url) && installable.installabilityErrors.length === 0, 'the browser finds the app installable: ' + JSON.stringify({ errors: manifest.errors, installable: installable.installabilityErrors }));
  const controlled = await waitFor(() => p.evaluate(async () => { if (!navigator.serviceWorker.controller) return null; const cache = await caches.open('zellous-shell-v1'); const keys = (await cache.keys()).map((r) => r.url); return keys.length > 60 && keys.some((k) => k.includes('247420.js')) && keys.some((k) => k.endsWith('/nostr-chat/')) ? keys.length : null; }), 30000);
  await desk.context.setOffline(true);
  await p.reload({ waitUntil: 'domcontentloaded' }).catch((e) => console.log('      reload ' + e.message.split('\n')[0]));
  const offline = await waitFor(() => p.evaluate(() => (window.appReady === true && document.querySelector('.ds-g3-comp textarea') ? { online: navigator.onLine, banner: document.body.textContent.includes('ffline') } : null)), 45000);
  report(!!controlled && !!offline, 'with the network off the installed shell still starts: ' + JSON.stringify({ cached: controlled, offline }));
  await desk.context.setOffline(false);
  await desk.context.close();

  const phone = await open('phone', { viewport: { width: 390, height: 780 }, hasTouch: true, isMobile: true });
  const m = phone.page;
  const cdp = await phone.context.newCDPSession(m);
  const touch = (type, x, y) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: type === 'touchEnd' ? [] : [{ x, y }] });
  const swipe = async (x0, x1, y = 420) => { await touch('touchStart', x0, y); for (let i = 1; i <= 6; i++) { await touch('touchMove', x0 + (x1 - x0) * i / 6, y); await wait(16); } await touch('touchEnd'); await wait(700); };
  const drawers = () => m.evaluate(() => ({ rail: !!document.querySelector('.ca-rail.open'), members: !!window.state.memberListOpen }));
  if ((await drawers()).members) await m.evaluate(() => window.ui.actions.toggleMembers());
  await fill(m, 12); await wait(1500);
  const d0 = await drawers();
  await swipe(8, 240); const d1 = await drawers();
  await swipe(300, 60); const d2 = await drawers();
  await swipe(384, 150); const d3 = await drawers();
  await swipe(60, 300); const d4 = await drawers();
  report(!d0.rail && d1.rail && !d2.rail && d3.members && !d4.members, 'swiping from an edge opens a drawer and swiping back closes it: ' + JSON.stringify({ d0, d1, d2, d3, d4 }));
  const box = await m.locator('#m-long-6 .ds-g3-tx').boundingBox();
  await touch('touchStart', box.x + 20, box.y + box.height / 2); await wait(800); await touch('touchEnd'); await wait(700);
  const held = await m.evaluate(() => { const menu = document.querySelector('.ds-g3-mmenu'); if (!menu) return null; const r = menu.getBoundingClientRect(); return { items: menu.querySelectorAll('[role=menuitem]').length, left: Math.round(r.left), right: Math.round(r.right), top: Math.round(r.top), bottom: Math.round(r.bottom) }; });
  await m.screenshot({ path: (process.env.SHOT_DIR || '/tmp') + '/long-press.png' });
  report(!!held && held.items >= 4 && held.left >= 0 && held.right <= 390 && held.top >= 0 && held.bottom <= 780, 'a long press on a message opens its menu on screen: ' + JSON.stringify(held));
  await m.touchscreen.tap(200, 60); await wait(500);
  const box2 = await m.locator('#m-long-6 .ds-g3-tx').boundingBox();
  await swipe(200, 205, box2.y);
  report(!(await m.evaluate(() => !!document.querySelector('.ds-g3-mmenu'))), 'a tap elsewhere closes it and a short touch does not reopen it');
  await phone.context.close();

  console.log(failures.length ? 'COMFORTS_C4C_FAIL ' + failures.length : 'COMFORTS_C4C_OK');
} finally { stopRig(); }
process.exit(failures.length ? 1 : 0);
