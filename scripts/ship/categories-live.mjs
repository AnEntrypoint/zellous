import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
const require = createRequire(new URL('../../package.json', import.meta.url));
const SERVER_ID = process.env.WATCH_SERVER_ID || '988af764450d7128e20e8d31004efb717fd10abfd79e57224465863d81468711:discord-367741339393327104';
const BASE = process.env.WATCH_BASE || 'https://anentrypoint.github.io/zellous/nostr-chat/';
const OUT = process.env.WATCH_OUT || '/config/workspace/tmp/categories-live';
const PROFILE = path.join(OUT, 'profile-' + Date.now());
fs.mkdirSync(PROFILE, { recursive: true });
const { chromium } = require('playwright');
const ctx = await chromium.launchPersistentContext(PROFILE, { headless: true, args: ['--no-sandbox', '--deny-permission-prompts'], ...(process.env.CHROME_EXE ? { executablePath: process.env.CHROME_EXE } : {}), viewport: { width: 1440, height: 900 }, permissions: [] });
await ctx.addInitScript(() => {
  window.__blocked = 0;
  const send = WebSocket.prototype.send;
  WebSocket.prototype.send = function (d) { if (typeof d === 'string' && d.startsWith('["EVENT"')) { window.__blocked++; return; } return send.call(this, d); };
  if (navigator.mediaDevices) navigator.mediaDevices.getUserMedia = async () => { throw new DOMException('blocked', 'NotAllowedError'); };
  window.RTCPeerConnection = function () { throw new Error('blocked'); };
});
const page = ctx.pages()[0] || await ctx.newPage();
await page.goto(BASE + '?cb=' + Date.now());
await page.waitForFunction(() => window.appReady === true, null, { timeout: 60000 });
await page.evaluate(() => { const b = document.querySelector('#frSkip'); if (b) b.click(); });
await page.evaluate(async (sid) => { await window.__zellous.servers.join(sid, { name: '247420' }); }, SERVER_ID);
await page.waitForFunction(() => document.querySelectorAll('.ca-rail-channels .chans a').length > 3, null, { timeout: 60000, polling: 500 });
await new Promise((r) => setTimeout(r, 6000));
await page.evaluate(() => { const b = document.querySelector('#frSkip'); if (b) b.click(); });
await new Promise((r) => setTimeout(r, 800));
const dump = () => page.evaluate(() => {
  const out = []; let cur = null;
  for (const el of document.querySelector('.ca-rail-channels .chans').children) {
    if (el.classList.contains('group-header')) { cur = { header: el.textContent.trim(), cat: el.dataset.category || null, collapsed: el.classList.contains('collapsed'), expanded: el.getAttribute('aria-expanded'), children: [] }; out.push(cur); }
    else if (el.tagName === 'A') { const row = { name: (el.getAttribute('aria-label') || el.textContent).trim(), glyph: (el.querySelector('.glyph') || {}).className || '' }; if (cur) cur.children.push(row); else out.push({ loose: row }); }
  }
  return out;
});
const state = await page.evaluate(() => ({ channels: window.state.channels.length, categories: (window.state.categories || []).map((c) => c.position + ':' + c.name), types: [...new Set(window.state.channels.map((c) => c.type))], categoryTyped: window.state.channels.filter((c) => c.type === 'category').length, idInCategories: window.state.channels.filter((c) => !c.categoryId && (window.state.categories || []).some((k) => String(k.id) === String(c.id).replace(/^room-/, ''))).length }));
const before = await dump();
const firstCat = page.locator('.ca-rail-channels .cat-header').first();
const nBefore = await page.locator('.ca-rail-channels .chans a').count();
await firstCat.click(); await new Promise((r) => setTimeout(r, 600));
const afterCollapse = await dump(); const nCollapsed = await page.locator('.ca-rail-channels .chans a').count();
await page.locator('.ca-rail-channels .cat-header').first().click(); await new Promise((r) => setTimeout(r, 600));
const nReopened = await page.locator('.ca-rail-channels .chans a').count();
const blocked = await page.evaluate(() => window.__blocked);
const rep = { state, railBefore: before, collapsedFirst: afterCollapse[afterCollapse.findIndex((x) => x.header)] , links: { before: nBefore, collapsed: nCollapsed, reopened: nReopened }, outgoingEventFramesDropped: blocked };
fs.writeFileSync(path.join(OUT, 'report-' + Date.now() + '.json'), JSON.stringify(rep, null, 1));
console.log('STATE ' + JSON.stringify(state));
for (const g of before) console.log(g.loose ? '  (no header) ' + g.loose.name : (g.header + ' [' + g.cat + '] expanded=' + g.expanded + ' children=' + g.children.length + ': ' + g.children.map((c) => c.name).join(', ')));
console.log('COLLAPSE first category: links ' + nBefore + ' -> ' + nCollapsed + ' -> reopened ' + nReopened);
console.log('outgoing EVENT frames dropped ' + blocked);
await ctx.close();
