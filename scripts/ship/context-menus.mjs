import path from 'node:path';
import { startRig, stopRig, chromium, wsInit, PORT, RELAY_PORT, WORK, wait, WITNESS_BASE } from './voice-room-rig.mjs';
import { openJourney, silentWav, PHONE } from './dogfood-rig.mjs';

if (WITNESS_BASE) { console.log('CONTEXT_MENUS_NOT_RUN: local rig only'); process.exit(0); }
const OUT = process.env.SHOT_DIR || path.join(WORK, 'shots-menus');
const silence = silentWav(path.join(WORK, 'menus-silence.wav'));
const APP = 'http://127.0.0.1:' + PORT + '/nostr-chat/?local=1';
await startRig();
const { context, page, step, act, composer, openRail, channel, closeAny, summary } = await openJourney({ out: OUT, silence });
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
  await p.locator('#frSkip').click({ timeout: 4000 }).catch(() => {});
  await p.locator('#joinPreviewConfirm').click({ timeout: 20000 });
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
const hold = async (p, locator) => {
  await locator.scrollIntoViewIfNeeded();
  if (!PHONE || p !== page) return locator.click({ button: 'right', timeout: 6000 });
  const box = await locator.boundingBox();
  const cdp = await context.newCDPSession(p);
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: box.x + Math.min(20, box.width / 2), y: box.y + box.height / 2 }] });
  await wait(800);
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await wait(300);
};
const menu = (p = page) => p.locator('.ds-ep-ctxmenu');
const item = (name, p = page) => menu(p).locator('.ds-ep-ctxmenu-item', { has: p.locator('.ds-ep-ctxmenu-label', { hasText: new RegExp('^' + name + '$') }) });
const items = async (p = page) => { await menu(p).waitFor({ timeout: 5000 }); return menu(p).evaluate((m) => [...m.querySelectorAll('.ds-ep-ctxmenu-item .ds-ep-ctxmenu-label, .ds-ep-ctxmenu-slider .ds-ep-ctxmenu-label')].map((e) => e.textContent)); };
const expectItems = async (want, not = [], p = page) => { const got = await items(p); const missing = want.filter((w) => !got.includes(w)); const extra = not.filter((w) => got.includes(w)); if (missing.length || extra.length) throw new Error('missing ' + missing.join(', ') + ' | should not show ' + extra.join(', ') + ' | got ' + got.join(', ')); return got.join(', '); };
const fits = async (p = page) => { const r = await menu(p).boundingBox(); const v = p.viewportSize(); if (r.x < 0 || r.y < 0 || r.x + r.width > v.width + 1 || r.y + r.height > v.height + 1) throw new Error('menu off screen ' + JSON.stringify(r)); };
const dismiss = async () => { for (let i = 0; i < 3 && await menu().count(); i++) { await page.keyboard.press('Escape'); await wait(200); } if (await menu().count()) throw new Error('menu stays open'); };
const openMembers = async () => { if (!(await page.locator('.ds-g3-mem.open').count())) await act(page.locator('.ds-g3-ibtn[aria-label="Member List"]')); await page.locator('.ds-g3-mem.open').waitFor({ timeout: 5000 }); };
const memberRow = () => page.locator('.ds-g3-mem .ds-g3-mrow', { hasText: bName }).first();
const closeMembers = async () => { if (PHONE && await page.locator('.ds-g3-mem.open').count()) { await act(page.locator('.ds-g3-ibtn[aria-label="Member List"]')); await wait(400); } };
const bTile = () => page.locator('.ds-g3-vtile', { hasText: bName }).first();
const heard = () => page.evaluate((pk) => { const peer = window.nostrVoice.session().peers.get(pk); const el = peer && peer.audioEl; return el ? { volume: Math.round(el.volume * 100) / 100, stored: window.nostrVoice.settings.peerVolume(pk), muted: window.nostrVoice.settings.peerMuted(pk) } : null; }, bKey);
const MOD = ['Roles', 'Timeout', 'Ban', 'Disconnect from voice'];

let invite = '', bKey = '', bName = '', aName = '', complete = false;
try {
  await page.goto(APP);
  await ready(page);
  await page.locator('#firstRun').waitFor({ timeout: 20000 });
  await act(page.locator('#frSkip'));
  await step('create a server and a voice room and join it', async () => { await openRail(); await act(page.locator('.ca-rail-server-add:visible').first()); const box = page.getByRole('dialog', { name: /Create a server/i }).first(); await box.locator('input').first().fill('Menu Den'); await act(box.getByRole('button', { name: 'Create', exact: true })); await page.waitForFunction(() => (window.state.channels || []).some((c) => c.name === 'general'), null, { timeout: 20000 }); await wait(1500); await serverMenu('Create Channel'); await page.selectOption('#ccType', 'voice'); await page.locator('#ccName').fill('lounge'); await act(page.locator('#ccSubmit')); await page.locator('#channelCreateModal').waitFor({ state: 'detached', timeout: 8000 }); await wait(800); await channel('lounge'); await page.waitForFunction(() => window.state.voiceConnected === true, null, { timeout: 30000 }); await closeAny(); });
  await step('copy the invite link', async () => { await serverMenu('Invite People'); await page.locator('#uiToast', { hasText: 'Invite link copied' }).waitFor({ timeout: 5000 }); invite = new URL(await page.evaluate(() => navigator.clipboard.readText())).searchParams.get('room'); await closeAny(); await channel('lounge'); });
  const B = await guest({ viewport: { width: 1280, height: 860 } });
  await step('a second member joins the room and talks in general', async () => { await joinRoom(B, invite, false); bKey = await B.evaluate(() => window.state.nostrPubkey); await B.locator('.ca-rail-channels a', { hasText: 'general' }).first().click(); aName = await page.evaluate(() => window.state.nostrPubkey); const box = B.locator('.ds-g3-comp textarea'); await box.fill('hello from the second member'); await box.press('Enter'); await page.bringToFront(); await channel('general'); await page.locator('.ds-g3-msg', { hasText: 'hello from the second member' }).waitFor({ timeout: 20000 }); bName = (await page.locator('.ds-g3-msg', { hasText: 'hello from the second member' }).locator('.ds-g3-who').first().innerText()).trim(); return bName; });
  await step('member list menu offers the user and moderator actions', async () => { await openMembers(); await memberRow().waitFor({ timeout: 20000 }); await hold(page, memberRow()); const got = await expectItems(['Profile', 'Mention', 'Message', 'Copy name', 'Copy public key', 'Add note', 'Invite to server', 'Mute for me', 'Volume for me', 'Block', 'Roles', 'Disconnect from voice', 'Timeout', 'Ban']); await fits(); await page.screenshot({ path: path.join(OUT, 'member-menu.png') }); return got; });
  await step('local mute silences the real audio element at once', async () => { const before = await heard(); if (!before || before.volume !== 1) throw new Error('before ' + JSON.stringify(before)); await act(item('Mute for me')); await wait(500); const muted = await heard(); if (!muted.muted || muted.volume !== 0) throw new Error('muted ' + JSON.stringify(muted)); if (await item('Mute for me').getAttribute('aria-checked') !== 'true') throw new Error('not shown as checked'); await act(item('Mute for me')); await wait(500); const back = await heard(); if (back.muted || back.volume !== 1) throw new Error('back ' + JSON.stringify(back)); return JSON.stringify(muted); });
  await step('the volume slider changes the real audio element and is remembered', async () => { const slide = menu().getByRole('slider', { name: 'Volume for me' }); await slide.fill('40'); await wait(500); const low = await heard(); if (low.stored !== 0.4 || low.volume !== 0.4) throw new Error(JSON.stringify(low)); const text = await menu().locator('.ds-ep-ctxmenu-value').innerText(); await slide.fill('100'); await wait(300); await slide.fill('55'); await dismiss(); await hold(page, memberRow()); const kept = await menu().getByRole('slider', { name: 'Volume for me' }).inputValue(); if (kept !== '55') throw new Error('reopened at ' + kept); await menu().getByRole('slider', { name: 'Volume for me' }).fill('100'); return text + ', reopened at ' + kept; });
  await step('submenus open and go back', async () => { await act(item('Timeout')); await expectItems(['\u2039 Back', '10 minutes', '1 hour', '1 day', '1 week']); await fits(); await act(item('\u2039 Back')); await act(item('Roles')); await expectItems(['Admin', 'Moderator', 'Member']); await act(item('\u2039 Back')); await act(item('Invite to server')); const got = await expectItems(['Menu Den']); await dismiss(); await closeMembers(); return got; });
  await step('the message author name opens the same menu', async () => { await hold(page, page.locator('.ds-g3-msg', { hasText: 'hello from the second member' }).locator('.ds-g3-who').first()); const got = await expectItems(['Profile', 'Mention', 'Message', 'Block', 'Ban']); await act(item('Mention')); await wait(300); const typed = await composer().inputValue(); if (!typed.includes('@' + bName)) throw new Error('composer ' + typed); await composer().fill(''); return got.slice(0, 60); });
  await step('a mention in a message opens the menu', async () => { const box = composer(); await act(box); await box.pressSequentially('hi @' + bName.slice(0, 5), { delay: 30 }); await act(page.locator('.ds-g3-ac-it:visible').first()); await box.press('Enter'); const tag = page.locator('.ds-g3-msg .ds-g3-mention', { hasText: bName.slice(0, 5) }).first(); await tag.waitFor({ timeout: 10000 }); await act(tag); const got = await expectItems(['Profile', 'Message', 'Block']); await act(item('Add note')); const note = page.locator('.ds-g3-pc-note'); await note.waitFor({ timeout: 5000 }); await page.waitForFunction(() => document.activeElement && document.activeElement.classList.contains('ds-g3-pc-note'), null, { timeout: 3000 }); await note.fill('plays bass'); await note.blur(); await act(page.getByRole('button', { name: 'Member actions' })); await expectItems(['Profile', 'Block']); await dismiss(); await closeAny(); return got.slice(0, 40); });
  await step('right click or long press a message opens its actions', async () => { await hold(page, page.locator('.ds-g3-msg', { hasText: 'hello from the second member' }).locator('.ds-g3-tx').first()); await page.locator('.ds-g3-mmenu').waitFor({ timeout: 5000 }); await closeAny(); });
  await step('the voice tile menu works and pins nothing it cannot', async () => { await channel('lounge'); await bTile().waitFor({ timeout: 10000 }); await hold(page, bTile()); const got = await expectItems(['Profile', 'Mute for me', 'Volume for me', 'Disconnect from voice'], ['Pin video', 'Full screen video']); await fits(); await page.screenshot({ path: path.join(OUT, 'tile-menu.png') }); await dismiss(); return got.slice(0, 60); });
  await step('the sidebar voice row opens it', async () => { await openRail(); await hold(page, page.locator('.ca-rail-channels .vu', { hasText: bName }).first()); await expectItems(['Profile', 'Mute for me']); await dismiss(); await closeAny(); });
  await step('the keyboard menu key opens it, arrows move, Escape returns focus', async () => { await channel('lounge'); await bTile().focus(); await page.keyboard.press('Shift+F10'); await expectItems(['Profile', 'Mute for me']); await wait(200); await page.keyboard.press('ArrowDown'); await page.keyboard.press('ArrowDown'); const at = await page.evaluate(() => document.activeElement.textContent); await page.keyboard.press('End'); await page.keyboard.press('ArrowUp'); await page.keyboard.press('ArrowRight'); await wait(300); const sub = await items(); await page.keyboard.press('ArrowLeft'); await wait(300); await page.keyboard.press('Escape'); await wait(500); const focus = await page.evaluate(() => document.activeElement && document.activeElement.className); if (!/ds-g3-vtile/.test(focus)) throw new Error('focus went to ' + focus); await page.keyboard.press('ContextMenu'); await expectItems(['Profile']); await page.keyboard.press('Escape'); return at + ' | sub ' + sub.join('/'); });
  await step('a member without moderation rights sees no moderator actions', async () => { await B.bringToFront(); await B.locator('.ca-rail-channels a', { hasText: 'lounge' }).first().click(); const tile = B.locator('.ds-g3-vtile').filter({ hasNotText: bName }).first(); await tile.click({ button: 'right' }); const got = await expectItems(['Profile', 'Mute for me', 'Block'], MOD, B); await B.keyboard.press('Escape'); await page.bringToFront(); return got; });
  await step('Message opens the conversation and the DM row has the menu', async () => { await channel('general'); await openMembers(); await hold(page, memberRow()); await act(item('Message')); await page.waitForFunction((pk) => window.state.activeDmPeer === pk, bKey, { timeout: 8000 }); const dm = composer(); await dm.fill('private hello'); await dm.press('Enter'); await openRail(); const row = page.locator('.ds-g3-dmrow').first(); await row.waitFor({ timeout: 10000 }); await hold(page, row); const got = await expectItems(['Profile', 'Copy public key', 'Block'], ['Mention', 'Ban']); await dismiss(); await closeAny(); return got; });
  await step('block hides their messages and unblock brings them back', async () => { await openRail(); await openRail(); await act(page.locator('.ca-rail-servers a[aria-label="Menu Den"]:visible').first()); await wait(1500); await channel('general'); await openMembers(); await hold(page, memberRow()); await act(item('Block')); await act(page.getByRole('button', { name: 'Block', exact: true }).last()); await closeMembers(); await page.locator('.ds-g3-msg', { hasText: 'hello from the second member' }).waitFor({ state: 'detached', timeout: 10000 }); await openMembers(); await hold(page, memberRow()); await act(item('Unblock')); await closeMembers(); await page.locator('.ds-g3-msg', { hasText: 'hello from the second member' }).waitFor({ timeout: 15000 }); });
  complete = true;
} finally { for (const b of browsers) await b.close().catch(() => {}); await context.close().catch(() => {}); stopRig(); }
process.exit(summary('CONTEXT_MENUS', complete));
