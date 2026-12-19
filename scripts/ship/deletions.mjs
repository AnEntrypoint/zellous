import { freshKey } from './rig.mjs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { startRig, stopRig, spawnPeer, closeAll, joinServer, evalPoll, PORT, RELAY_PORT, WORK, wait, WITNESS_BASE } from './voice-room-rig.mjs';
import { openJourney, silentWav, PHONE } from './dogfood-rig.mjs';

if (WITNESS_BASE) { console.log('DELETIONS_NOT_RUN: local rig only'); process.exit(0); }
const wireweaveDir = process.env.WIREWEAVE_DIR || new URL('../../../wireweave', import.meta.url).pathname;
const { generateSecretKey, finalizeEvent } = createRequire(wireweaveDir + '/package.json')('nostr-tools');
const { WebSocket } = await import(wireweaveDir + '/node_modules/ws/wrapper.mjs');
const { hexChannelId } = await import(wireweaveDir + '/src/channel-hex.js');
const OUT = process.env.SHOT_DIR || path.join(WORK, 'shots-deletions');
const APP = 'http://127.0.0.1:' + PORT + '/nostr-chat/?local=1';
await startRig();
const { context, page, step, act, composer, openRail, channel, closeAny, summary } = await openJourney({ out: OUT, silence: silentWav(path.join(WORK, 'deletions-silence.wav')) });

const publish = async (events) => {
  const ws = new WebSocket('ws://127.0.0.1:' + RELAY_PORT);
  await new Promise((resolve, reject) => { ws.once('open', resolve); ws.once('error', reject); });
  let acks = 0;
  const all = new Promise((resolve, reject) => { const timer = setTimeout(() => reject(new Error('relay acknowledged ' + acks + ' of ' + events.length)), 20000); ws.on('message', (raw) => { if (JSON.parse(String(raw))[0] === 'OK' && ++acks === events.length) { clearTimeout(timer); resolve(); } }); });
  for (const e of events) ws.send(JSON.stringify(['EVENT', e]));
  await all;
  ws.close();
};
const author = generateSecretKey(), stranger = generateSecretKey(), noise = generateSecretKey();
const now = () => Math.floor(Date.now() / 1000);
const sign = (key, kind, at, tags, content) => finalizeEvent({ kind, created_at: at, tags, content }, key);
const label = (i) => 'seeded post number ' + String(i).padStart(2, '0') + ' end';
let posts = [];
const remove = (key, indexes, at) => sign(key, 5, at, indexes.map((i) => ['e', posts[i].id]), 'removed');
const shown = () => page.evaluate(() => [...document.querySelectorAll('.ds-g3-msg .ds-g3-tx')].map((e) => (e.textContent.match(/seeded post number (\d\d) end/) || [])[1]).filter(Boolean).map(Number));
const expect = async (present, absent) => { const got = new Set(await shown()); const missing = present.filter((i) => !got.has(i)); const back = absent.filter((i) => got.has(i)); if (missing.length || back.length) throw new Error('missing ' + missing.join() + ' | removed posts shown ' + back.join()); return got.size + ' seeded posts shown'; };
const openDen = async () => { await openRail(); await act(page.locator('.ca-rail-servers a[aria-label="Removal Den"]:visible').first()); await wait(800); await channel('general'); await closeAny(); await page.locator('.ds-g3-msg', { hasText: label(79) }).first().waitFor({ timeout: 20000 }); await wait(3500); };
const jumps = [];
const loadAll = async () => { const more = page.locator('.ds-g3-older-btn'); for (let i = 0; i < 6; i++) { if (!(await more.count())) return i; const anchor = await page.evaluate(() => { const thread = document.querySelector('.chat-thread'); thread.scrollTo({ top: 0, behavior: 'instant' }); const row = [...thread.querySelectorAll('.ds-g3-msg')].find((e) => /seeded post/.test(e.textContent)); return { text: row.querySelector('.ds-g3-tx').textContent, y: Math.round(row.getBoundingClientRect().bottom) }; }); await wait(3500); const after = await page.evaluate((t) => { const row = [...document.querySelectorAll('.ds-g3-msg')].find((e) => e.querySelector('.ds-g3-tx')?.textContent === t); return row ? Math.round(row.getBoundingClientRect().bottom) : null; }, anchor.text); jumps.push({ ...anchor, after }); if (await more.count() && (await page.locator('.ds-g3-msg .ds-g3-tx').filter({ hasText: anchor.text }).count()) && after === anchor.y) await act(more).catch(() => {}); } return 6; };
let complete = false;
try {
  await page.goto(APP);
  await page.waitForFunction(() => window.appReady === true, null, { timeout: 45000 });
  await freshKey(page, { wizard: true });
  await page.locator('#firstRun').waitFor({ timeout: 20000 });
  await freshKey(page);
  await step('create a server', async () => { await openRail(); await act(page.locator('.ca-rail-server-add:visible').first()); const box = page.getByRole('dialog', { name: /Create a server/i }).first(); await box.locator('input').first().fill('Removal Den'); await act(box.getByRole('button', { name: 'Create', exact: true })); await page.waitForFunction(() => (window.state.channels || []).some((c) => c.name === 'general'), null, { timeout: 20000 }); await wait(1500); await closeAny(); });
  await step('seed eighty posts, removals older than three hundred others and a forged one', async () => {
    const { channelId, serverId } = await page.evaluate(() => ({ channelId: window.state.channels.find((c) => c.name === 'general').id, serverId: window.state.currentServerId }));
    const hex = await hexChannelId(channelId, serverId);
    const base = now() - 6000;
    posts = Array.from({ length: 80 }, (_, i) => sign(author, 42, base + i, [['e', hex, '', 'root']], label(i)));
    await publish(posts);
    await publish([remove(author, [10], base + 200), remove(author, [40, 41, 12], base + 201), remove(stranger, [45, 13], base + 202)]);
    await publish(Array.from({ length: 320 }, (_, i) => sign(noise, 5, base + 1000 + i, [['e', (i + 1).toString(16).padStart(64, 'a')]], 'noise')));
  });
  await step('a fresh visit shows no removed post and keeps the forged removal out', async () => { await page.goto(APP); await page.waitForFunction(() => window.appReady === true, null, { timeout: 45000 }); await openDen(); return expect([39, 42, 45, 79], [40, 41]); });
  await step('older pages leave out their removed posts too', async () => { const pages = await loadAll(); const said = await expect([0, 11, 13, 45], [10, 12, 40, 41]); const moved = jumps.filter((j) => j && (j.after === null || Math.abs(j.after - j.y) > 40)); if (moved.length) throw new Error('loading older moved the reading place: ' + JSON.stringify(moved)); return said + ' after ' + pages + ' older pages, kept ' + JSON.stringify(jumps); });
  await step('search does not bring a removed post back', async () => { const opener = page.locator('.ds-g3-srchbtn'); if (await opener.isVisible()) await act(opener); const box = page.locator('.ds-g3-srch input'); await box.fill('seeded post number 41'); await box.press('Enter'); await wait(4000); if (await page.locator('.ds-g3-sr', { hasText: 'seeded post number 41' }).count()) throw new Error('search shows the removed post'); await box.fill('seeded post number 45'); await box.press('Enter'); await page.locator('.ds-g3-sr', { hasText: 'seeded post number 45' }).first().waitFor({ timeout: 10000 }); await closeAny(); });
  await step('a removal arriving while reading takes the post away', async () => { await publish([remove(author, [75], now())]); await page.waitForFunction((t) => ![...document.querySelectorAll('.ds-g3-msg .ds-g3-tx')].some((e) => e.textContent.includes(t)), label(75), { timeout: 10000 }); });
  await step('the owner removes someone else’s post and it stays removed after a reload', async () => { const row = page.locator('.ds-g3-msg', { hasText: label(77) }).first(); await row.scrollIntoViewIfNeeded(); if (PHONE) { const box = await row.locator('.ds-g3-tx').boundingBox(); const cdp = await context.newCDPSession(page); await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: box.x + 10, y: box.y + box.height / 2 }] }); await wait(800); await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] }); await wait(400); await act(page.locator('.ds-g3-mmenu [role=menuitem]', { hasText: /delete/i }).first()); } else { await row.hover(); await act(row.locator('.ds-g3-bar [aria-label="delete message"]')); } const ok = page.locator('[role=alertdialog] button').last(); if (await ok.count()) await act(ok); await wait(9000); await page.goto(APP); await page.waitForFunction(() => window.appReady === true, null, { timeout: 45000 }); await openDen(); return expect([76, 78, 79], [75, 77]); });
  let B = null;
  const menu = (p) => p.locator('.ds-ep-ctxmenu');
  const item = (p, name) => menu(p).locator('.ds-ep-ctxmenu-item', { has: p.locator('.ds-ep-ctxmenu-label', { hasText: new RegExp('^' + name + '$') }) });
  const hold = async (locator) => { if (!PHONE) return locator.click({ button: 'right' }); await locator.scrollIntoViewIfNeeded(); const box = await locator.boundingBox(); const cdp = await context.newCDPSession(page); await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: box.x + 10, y: box.y + box.height / 2 }] }); await wait(700); await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] }); await wait(500); };
  const makeRole = async (name) => { await closeAny(); await channel('general'); await closeAny(); const who = page.locator('.ds-g3-msg', { hasText: 'a line from the second member' }).locator('.ds-g3-who').first(); await who.waitFor({ timeout: 20000 }); await hold(who); await act(item(page, 'Roles')); await act(item(page, name)); await wait(1500); await closeAny(); };
  const theirRow = (i) => B.page.locator('.ds-g3-msg', { hasText: label(i) }).first();
  const offered = async (i) => { const row = theirRow(i); await row.scrollIntoViewIfNeeded(); await row.hover(); const bar = await row.locator('.ds-g3-bar [aria-label="delete message"]').count(); await row.locator('.ds-g3-bar [title="More"]').click(); await wait(400); const items = await B.page.locator('.ds-g3-mmenu [role=menuitem]').allInnerTexts(); await B.page.keyboard.press('Escape'); await wait(300); if (!items.length) throw new Error('the message menu did not open'); return { bar, menu: items.filter((t) => /delete/i.test(t)).length }; };
  await step('a second member joins and the owner makes them a moderator', async () => { const sid = await page.evaluate(() => window.state.currentServerId); B = await spawnPeer('B', { silent: true }); await joinServer(B, sid); await B.page.evaluate(() => document.querySelector('#frSkip')?.click()); await evalPoll(B.page, async () => { window.ui.actions.switchChannel(window.state.channels.find((c) => c.name === 'general')); await new Promise((r) => setTimeout(r, 2000)); await window.chat.send('a line from the second member'); }); await makeRole('Moderator'); await B.page.waitForFunction(() => window.serverRoles.getRole(window.state.currentServerId, window.state.nostrPubkey) === 'moderator', null, { timeout: 20000 }); await theirRow(78).waitFor({ timeout: 20000 }); });
  await step('a moderator is offered no delete on another post and a signed removal by them is ignored', async () => { const got = await offered(78); if (got.bar || got.menu) throw new Error('a moderator is offered delete: ' + JSON.stringify(got)); const refused = await evalPoll(B.page, async (id) => { try { await window.chat.deleteMessage(id); return 'accepted'; } catch (e) { return e.message; } }, posts[78].id); if (!/not author or admin/.test(refused)) throw new Error('the client call said ' + refused); await evalPoll(B.page, async (id) => { const ww = window.__zellous.wireweave; ww.pool.publish(await ww.auth.sign({ kind: 5, created_at: Math.floor(Date.now() / 1000), tags: [['e', id]], content: 'removed by a moderator' })); }, posts[78].id); await wait(6000); await expect([78], []); await page.goto(APP); await page.waitForFunction(() => window.appReady === true, null, { timeout: 45000 }); await openDen(); return expect([76, 78, 79], [75, 77]); });
  await step('made an admin, the same member is offered delete, the removal holds and their earlier signed removal now counts', async () => { await makeRole('Admin'); await B.page.waitForFunction(() => window.serverRoles.isAdmin(window.state.currentServerId), null, { timeout: 20000 }); await wait(1500); const got = await offered(76); if (!got.bar || !got.menu) throw new Error('an admin is not offered delete: ' + JSON.stringify(got)); const row = theirRow(76); await row.hover(); await row.locator('.ds-g3-bar [aria-label="delete message"]').click(); const ok = B.page.locator('[role=alertdialog] button').last(); if (await ok.count()) await ok.click(); await wait(9000); await page.goto(APP); await page.waitForFunction(() => window.appReady === true, null, { timeout: 45000 }); await openDen(); return expect([74, 79], [75, 76, 77, 78]); });
  if (B) await closeAll([B]);
  complete = true;
} finally { await context.close().catch(() => {}); stopRig(); }
process.exit(summary('DELETIONS', complete));
