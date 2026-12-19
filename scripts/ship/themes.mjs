import { freshKey } from './rig.mjs';
import fs from 'node:fs';
import path from 'node:path';
import { startRig, stopRig, PORT, WORK, wait, WITNESS_BASE } from './voice-room-rig.mjs';
import { openJourney, silentWav, PHONE } from './dogfood-rig.mjs';
import { auditTheme } from './theme-audit.mjs';

if (WITNESS_BASE) { console.log('THEMES_NOT_RUN: set APP_URL to sweep a deployed page; its sockets still go to the local relay'); process.exit(0); }
const APP = process.env.APP_URL ? process.env.APP_URL + '?cb=' + Date.now() : 'http://127.0.0.1:' + PORT + '/nostr-chat/?local=1';
const OUT = process.env.SHOT_DIR || path.join(WORK, 'shots-themes');
const THEMES = (process.env.THEMES || 'Light,Dark,Ash,Onyx').split(',');
const silence = silentWav(path.join(WORK, 'themes-silence.wav'));
await startRig();
const { context, page, act, openRail, channel, closeAny, composer } = await openJourney({ out: OUT, silence });
const problems = [];
let surfaces = 0;
const failed = [];

const hold = async (locator, top) => {
  await locator.scrollIntoViewIfNeeded({ timeout: 6000 });
  if (!PHONE) return locator.click({ button: 'right', timeout: 6000 });
  const box = await locator.boundingBox();
  const cdp = await context.newCDPSession(page);
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: box.x + Math.min(20, box.width / 2), y: box.y + (top || box.height / 2) }] });
  await wait(800);
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await wait(300);
};
const look = async (theme, name) => {
  await wait(500);
  const got = await auditTheme(page, theme === 'Light');
  surfaces++;
  await page.screenshot({ path: path.join(OUT, theme + '-' + name.replace(/[^a-z0-9]+/gi, '-') + '.png') });
  if (got.text.length || got.surfaces.length) { problems.push({ theme, name, ...got }); console.log('MISMATCH ' + theme + ' | ' + name + ' | text: ' + got.text.slice(0, 8).join(' ; ') + ' | surfaces: ' + got.surfaces.slice(0, 8).join(' ; ')); }
};
const reset = async () => {
  await closeAny();
  for (const close of ['.ds-g3-set-close', '[role=alertdialog] button:has-text("Cancel")', '.modal-overlay.open button:has-text("Cancel")']) { const c = page.locator(close).first(); if (await c.isVisible().catch(() => false)) await act(c).catch(() => {}); }
  await closeAny();
  if (PHONE) { if (await page.locator('.ds-g3-mem.open').count()) { await page.touchscreen.tap(10, 400); await wait(300); } if (await page.locator('.ca-rail.open').count()) { await page.touchscreen.tap(385, 400); await wait(300); } }
};
const surface = async (theme, name, open) => {
  try { await reset(); await open(); await look(theme, name); } catch (e) { failed.push(theme + ' | ' + name + ' | ' + e.message.split('\n')[0].slice(0, 160)); console.log('UNREACHED ' + failed.at(-1)); await page.screenshot({ path: path.join(OUT, 'unreached-' + theme + '-' + failed.length + '.png') }).catch(() => {}); }
};
const shead = async (item) => { await openRail(); await act(page.locator('.ca-rail-channels .shead').first()); const row = page.locator('[role=menuitem]:visible', { hasText: item }).first(); await row.waitFor({ timeout: 5000 }); await act(row); };
const link = (name) => page.locator('.ca-rail-channels a', { hasText: name }).first();
const icon = () => page.locator('.ca-rail-servers a[aria-label="Theme Den"]:visible, .ca-rail-servers a[title="Theme Den"]:visible').first();
const menu = () => page.locator('.ds-ep-ctxmenu');
const entry = (text) => menu().locator('.ds-ep-ctxmenu-item', { hasText: text }).first();
const settings = async () => { await openRail(); await act(page.locator('.ds-g3-ibtn[aria-label="user settings"]').first()); await page.locator('.ds-g3-set').waitFor({ timeout: 5000 }); };
const panes = () => page.evaluate((phone) => (phone ? [...document.querySelectorAll('.ds-g3-setmsel option')].map((o) => o.value) : [...document.querySelectorAll('.ds-g3-set-nav p')].map((p) => p.textContent.trim())), PHONE);
const showPane = async (id) => { if (PHONE) await page.locator('.ds-g3-setmsel').selectOption(id); else await act(page.locator('.ds-g3-set-nav p').filter({ hasText: id }).first()); await wait(500); };
const pick = async (theme) => { await reset(); await settings(); await showPane(PHONE ? 'appearance' : 'Appearance'); await act(page.locator('.ds-g3-themes [title="' + theme + '"]')); await wait(500); await act(page.locator('.ds-g3-set-close')); };
const members = async () => { await channel('general'); const row = page.locator('.ds-g3-mem .ds-g3-mrow').first(); if (PHONE || !(await row.isVisible().catch(() => false))) await act(page.locator('[aria-label*="ember"]:visible').first()); await row.waitFor({ timeout: 8000 }); await wait(500); return row; };
const message = () => page.locator('.ds-g3-msg', { hasText: 'a message with' }).first();
const home = async () => { await openRail(); await act(page.locator('.ca-rail-servers .ca-rail-home:visible').first()); await wait(500); };
const addServer = async () => { await openRail(); await act(page.locator('.ca-rail-server-add:visible').first()); await page.getByRole('dialog').first().waitFor({ timeout: 5000 }); };

try {
  await page.goto(APP);
  console.log('APP ' + APP);
  await page.waitForFunction(() => window.appReady === true, null, { timeout: 45000 });
  await freshKey(page, { wizard: true });
  await page.locator('#firstRun').waitFor({ timeout: 20000 });
  await look('Dark', 'welcome on first visit');
  await freshKey(page);
  await openRail(); await act(page.locator('.ca-rail-server-add:visible').first());
  const box = page.getByRole('dialog', { name: /Create a server/i }).first();
  await box.locator('input').first().fill('Theme Den'); await act(box.getByRole('button', { name: 'Create', exact: true }));
  await page.waitForFunction(() => (window.state.channels || []).some((c) => c.name === 'general'), null, { timeout: 20000 });
  await wait(1500);
  await shead('Create Channel'); await page.selectOption('#ccType', 'voice'); await page.locator('#ccName').fill('lounge'); await page.locator('#ccName').press('Enter');
  await wait(1200);
  await channel('general');
  await composer().fill('a message with code, a link https://example.com and **bold** text'); await composer().press('Enter');
  await page.waitForFunction(() => { const row = [...document.querySelectorAll('.ds-g3-msg')].find((m) => m.textContent.includes('a message with')); return !!row && !/will retry|Sending/.test(row.textContent); }, null, { timeout: 20000 });
  console.log('MESSAGE_ACCEPTED_BY_RELAY');
  await wait(1500);

  for (const theme of THEMES) {
    await pick(theme);
    await surface(theme, 'chat', () => channel('general'));
    await reset(); await settings();
    const all = await panes();
    console.log('SETTINGS_PANES ' + all.join(' | ')); console.log('SETTINGS_BACKGROUND ' + theme + ' ' + await page.locator('.ds-g3-set').evaluate((e) => getComputedStyle(e).backgroundColor));
    for (const id of all.filter((n) => !/log ?out/i.test(n))) await surface(theme, 'settings ' + id, async () => { await settings(); const now = await panes(); if (!now.includes(id)) throw new Error('pane ' + id + ' is not offered on reopening; offered: ' + now.join(' | ')); await showPane(id); });
    await surface(theme, 'settings voice scrolled', async () => { await settings(); await showPane(PHONE ? 'voice' : 'Voice & Audio'); await page.locator('.ds-g3-set-pane').evaluate((e) => { e.scrollTop = e.scrollHeight; }); });
    await surface(theme, 'message actions', async () => { await channel('general'); if (PHONE) { await page.evaluate(() => { document.activeElement?.blur(); document.querySelectorAll('.ds-g3-tapped').forEach((x) => x.classList.remove('ds-g3-tapped')); }); await wait(400); await hold(message().locator('.ds-g3-tx').first(), 10); await page.locator('.ds-g3-mmenu').waitFor({ timeout: 5000 }); } else { await message().hover(); await act(message().locator('.ds-g3-bar [aria-label^="More"], .ds-g3-bar [title^="More"]').first()); await wait(300); } });
    await surface(theme, 'channel menu', async () => { await openRail(); await hold(link('general')); await menu().waitFor({ timeout: 5000 }); });
    await surface(theme, 'channel menu mute submenu', async () => { await openRail(); await hold(link('general')); await act(entry('Mute channel')); });
    await surface(theme, 'server icon menu', async () => { await openRail(); await hold(icon()); await menu().waitFor({ timeout: 5000 }); });
    await surface(theme, 'server header menu', async () => { await openRail(); await act(page.locator('.ca-rail-channels .shead').first()); await wait(300); });
    await surface(theme, 'member list', () => members());
    await surface(theme, 'user menu', async () => { await hold(await members()); await menu().waitFor({ timeout: 5000 }); });
    await surface(theme, 'profile card', async () => { await act(await members()); await page.locator('.ds-g3-pcard').waitFor({ timeout: 5000 }); });
    await surface(theme, 'user panel popout', async () => { await openRail(); await act(page.locator('.ds-g3-me > :first-child').first()); });
    await surface(theme, 'create channel dialog', async () => { await shead('Create Channel'); await page.locator('#ccName').waitFor({ timeout: 5000 }); });
    await surface(theme, 'create category dialog', async () => { await shead('Create Category'); await page.locator('#catName').waitFor({ timeout: 5000 }); });
    await surface(theme, 'channel settings dialog', async () => { await openRail(); await hold(link('general')); await act(entry('Channel settings')); await page.locator('.modal-overlay.open').first().waitFor({ timeout: 5000 }); });
    await surface(theme, 'delete confirm dialog', async () => { await openRail(); await hold(link('lounge')); await act(entry('Delete channel')); await page.locator('[role=alertdialog]').waitFor({ timeout: 5000 }); });
    await surface(theme, 'server settings', async () => { await shead('Server Settings'); await wait(500); });
    await surface(theme, 'add server dialog', addServer);
    await surface(theme, 'join by link dialog', async () => { await addServer(); await act(page.getByRole('button', { name: /invite link or server ID/i }).first()); await wait(500); });
    await surface(theme, 'search results', async () => { await channel('general'); const o = page.locator('.ds-g3-srchbtn'); if (await o.isVisible()) await act(o); const s = page.locator('.ds-g3-srch input'); await s.fill('message'); await s.press('Enter'); await page.locator('.ds-g3-sres').waitFor({ timeout: 8000 }); });
    await page.evaluate(() => window.stateSignals && window.stateSignals.chatSearch && (window.stateSignals.chatSearch.value = ''));
    for (const [label, rx] of [['pins', /pin/i], ['inbox', /inbox/i]]) await surface(theme, label, async () => { await channel('general'); await act(page.locator('.ds-g3-header').getByRole('button', { name: rx }).first()); });
    await surface(theme, 'emoji picker', async () => { await channel('general'); await act(page.locator('.ds-g3-comp [aria-label*="moji"]:visible, .ds-g3-comp [title*="moji"]:visible').first()); });
    await surface(theme, 'attach menu', async () => { await channel('general'); await act(page.locator('.ds-g3-plus').first()); });
    await surface(theme, 'events', () => channel('Events'));
    await surface(theme, 'leaderboard', () => channel('Leaderboard'));
    await surface(theme, 'discover', async () => { await channel('general'); await openRail(); await act(page.locator('.ca-rail-server-explore:visible').first()); await wait(800); });
    await surface(theme, 'direct messages', home);
    await surface(theme, 'new message dialog', async () => { await home(); await openRail(); await act(page.locator('.ds-g3-newdm').first()); await page.locator('#newDmPeer').waitFor({ timeout: 5000 }); });
    await reset(); await openRail(); await act(icon()); await wait(800);
    if (!PHONE) for (const [label, keys] of [['quick switcher', 'Control+p'], ['command palette', 'Control+k'], ['shortcut list', 'Control+/']]) await surface(theme, label, async () => { await channel('general'); await page.keyboard.press(keys); });
    await surface(theme, 'voice room', async () => { await channel('lounge'); await page.waitForFunction(() => window.state.voiceConnected === true, null, { timeout: 20000 }); await wait(1000); });
    await surface(theme, 'voice tile menu', async () => { await hold(page.locator('.ds-g3-vtile').first()); await menu().waitFor({ timeout: 5000 }); });
    await reset();
    const leave = page.locator('[aria-label*="eave"]:visible, [aria-label*="isconnect"]:visible').first();
    if (await leave.count()) await act(leave).catch((e) => console.log('LEAVE_FAILED ' + e.message.split('\n')[0]));
  }
} finally {
  fs.writeFileSync(path.join(OUT, 'report.json'), JSON.stringify({ problems, failed }, null, 1));
  console.log('THEMES ' + (PHONE ? 'phone' : 'desktop') + ' surfaces=' + surfaces + ' mismatched=' + problems.length + ' unreached=' + failed.length + ' shots=' + OUT);
  await context.close();
  stopRig();
}
process.exit(problems.length || failed.length ? 1 : 0);
