import { launchOptions } from './rig.mjs';
import { createRequire } from 'node:module';
const require = createRequire(new URL('../../package.json', import.meta.url));
const { chromium } = require('playwright');
const browser = await chromium.launch(launchOptions);
const page = await (await browser.newContext({ viewport: { width: 1440, height: 900 } })).newPage();
const errs = []; page.on('pageerror', (e) => errs.push(e.message));
const relays = [];
page.on('console', (m) => {
  if (m.type() !== 'error') return;
  if (/^WebSocket connection to 'wss:/.test(m.text())) relays.push(m.text().split("'")[1]);
  else errs.push(m.text() + ' ' + (m.location().url || ''));
});
const SETTLE_MS = Number(process.env.LIVE_SETTLE_MS || 15000);
const build = process.argv[2] || '';
await page.goto('https://anentrypoint.github.io/zellous/nostr-chat/?cb=' + Date.now());
let ready = false;
try { await page.waitForFunction(() => window.appReady === true, null, { timeout: 45000 }); ready = true; } catch {}
if (ready) await page.waitForSelector('.ds-g3-comp textarea', { timeout: 20000 }).catch(() => {});
if (ready) await page.waitForTimeout(SETTLE_MS);
const info = ready ? await page.evaluate(() => {
  const map = JSON.parse(document.querySelector('script[type=importmap]').textContent);
  const link = document.querySelector('link[rel=stylesheet][href*="design@"]');
  return {
    modules: window.zModules.moduleList().length,
    composer: !!document.querySelector('.ds-g3-comp textarea'),
    messages: document.querySelectorAll('.ds-g3-msg').length,
    build: (document.querySelector('script[type=module][src*="/b/"]')?.getAttribute('src').match(/b\/([0-9a-f]{12})\//) || [])[1] || '',
    integrityEntries: Object.keys(map.integrity || {}).length,
    cssIntegrity: link ? link.integrity.startsWith('sha384-') : false,
    cssRules: link && link.sheet ? link.sheet.cssRules.length : 0,
  };
}) : null;
await browser.close();
console.log('LIVE', JSON.stringify({ ready, info, errs: errs.slice(0, 6), relaysDown: [...new Set(relays)] }));
process.exit(ready && info && info.modules > 0 && info.composer && info.integrityEntries > 0 && info.cssIntegrity && info.cssRules > 0 && (!build || info.build === build) && !errs.length ? 0 : 1);
