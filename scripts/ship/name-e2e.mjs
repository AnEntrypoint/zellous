import { chromium, require } from './voice-room-rig.mjs';
import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path';
const WS = require('ws');
const BASE = process.env.WITNESS_BASE || 'https://anentrypoint.github.io/zellous/nostr-chat/';
const RELAYS = (process.env.NAME_RELAYS || '').split(',').filter(Boolean);
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const ask = (url, filter, ms = 6000) => new Promise((res) => {
  const out = []; let ws; const done = () => { try { ws.close(); } catch {} res(out); };
  try { ws = new WS(url); } catch { return res(out); }
  const t = setTimeout(done, ms);
  ws.on('open', () => ws.send(JSON.stringify(['REQ', 'n', filter])));
  ws.on('message', (m) => { try { const d = JSON.parse(m); if (d[0] === 'EVENT') out.push(d[2]); if (d[0] === 'EOSE') { clearTimeout(t); done(); } } catch {} });
  ws.on('error', done);
});
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'name-e2e-'));
const ctx = await chromium.launchPersistentContext(dir, { executablePath: process.env.CHROME_EXE, headless: true });
const page = ctx.pages()[0] || await ctx.newPage();
page.on('pageerror', (e) => console.log('pageerror', e.message));
await page.goto(BASE, { waitUntil: 'load' });
await page.waitForFunction(() => window.appReady && window.__zellous && window.__zellous.wireweave && window.__zellous.wireweave.auth.pubkey, null, { timeout: 40000 });
const pk = await page.evaluate(() => window.__zellous.wireweave.auth.pubkey);
const relays = RELAYS.length ? RELAYS : await page.evaluate(() => [...window.__zellous.wireweave.pool.relays.keys()]);
const kinds = async () => { const all = []; for (const r of relays) for (const e of await ask(r, { authors: [pk], kinds: [0, 30078], limit: 20 })) all.push({ relay: r, kind: e.kind, d: (e.tags.find((t) => t[0] === 'd') || [])[1] || null, content: e.content, at: e.created_at }); return all; };
console.log('relays ' + relays.join(' '));
await wait(6000);
const fresh = await kinds();
console.log('NAME_E2E fresh identity events on relays: ' + JSON.stringify(fresh.filter((e) => e.kind === 0 || /nick/.test(e.d || ''))));
const shown0 = await page.evaluate(() => ({ resolve: window.chat.resolveProfile(window.__zellous.wireweave.auth.pubkey), user: window.auth.user }));
console.log('NAME_E2E client shows before any name: ' + JSON.stringify(shown0));
const t0 = Date.now();
await page.evaluate(async () => { await window.__zellous.wireweave.account.setPublic({ name: 'Witness Wanda', username: 'wanda_w' }); });
let seen = null;
while (Date.now() - t0 < 20000 && !seen) { await wait(700); const k = await kinds(); seen = k.find((e) => e.kind === 0 && /wanda_w/.test(e.content)) || null; if (seen) { seen.all = k; } }
console.log('NAME_E2E after setPublic appears on a relay in ' + (seen ? (Date.now() - t0) + ' ms' : 'NEVER') + ': ' + JSON.stringify(seen && { kind: seen.kind, content: seen.content, relays: [...new Set(seen.all.filter((e) => e.kind === 0).map((e) => e.relay))] }));
console.log('NAME_E2E client shows after: ' + JSON.stringify(await page.evaluate(() => ({ resolve: window.chat.resolveProfile(window.__zellous.wireweave.auth.pubkey), user: window.auth.user }))));
await page.evaluate(async () => { await window.auth.setDisplayName('Legacy Lou'); });
await wait(3000);
const k2 = await kinds();
const latest = k2.filter((e) => e.kind === 0).sort((x, y) => y.at - x.at)[0];
const keeps = !!latest && /Legacy Lou/.test(latest.content) && /wanda_w/.test(latest.content);
console.log('NAME_E2E legacy setDisplayName newest kind0: ' + (latest && latest.content) + ' ' + (keeps ? 'NAME_E2E_OK keeps username' : 'NAME_E2E_FAIL drops other fields'));
const sid = await page.evaluate(() => window.state.currentServerId || '');
if (sid) {
  await page.evaluate(async (s) => { await window.__zellous.wireweave.account.setServerProfile(s, { nick: 'Server Sam' }); }, sid);
  await wait(2500);
  const k3 = await kinds();
  console.log('NAME_E2E per-server nick event: ' + JSON.stringify(k3.filter((e) => /nick/.test(e.d || '')).slice(0, 1)));
}
await ctx.close();
