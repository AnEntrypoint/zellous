import fs from 'node:fs';
import path from 'node:path';
import { startRig, stopRig, spawnPeer, PORT, RELAY_PORT, WORK, WebSocketServer, EphemeralRelay, relay, evalPoll, wait, closeAll, WITNESS_BASE } from './voice-room-rig.mjs';
import { openJourney, silentWav, PHONE } from './dogfood-rig.mjs';
import { startBlossom } from './blossom-local.mjs';

if (WITNESS_BASE) { console.log('DOGFOOD_NOT_RUN: local rig only (it drops its relay and plays room sounds)'); process.exit(0); }
const OUT = process.env.SHOT_DIR || path.join(WORK, 'shots');
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAQAAAAECAIAAAAmkwkpAAAAEElEQVR4nGP8z8DwnwEOAA0RAgGfwTF1AAAAAElFTkSuQmCC', 'base64');
const pic = path.join(WORK, 'pixel.png'); fs.writeFileSync(pic, PNG);
const silence = silentWav(path.join(WORK, 'dogfood-silence.wav'));

const BLOSSOM_PORT = Number(process.env.BLOSSOM_PORT || 7790);
await startRig();
const blossom = startBlossom(BLOSSOM_PORT);
const B = await spawnPeer('B', { silent: true });
const { context, page, step, act, composer, openRail, channel, closeAny, summary } = await openJourney({ out: OUT, silence });
let complete = false;
const row = (text) => page.locator('.ds-g3-msg', { has: page.locator('.ds-g3-tx', { hasText: text }) }).last();
const seenBy = (p, text, ms = 15000) => p.waitForFunction((t) => [...document.querySelectorAll('.ds-g3-msg')].some((m) => m.textContent.includes(t)), text, { timeout: ms });
const send = async (text) => { await composer().fill(text); await composer().press('Enter'); };
const rowMenu = async (text) => { if (PHONE) { const box = await row(text).locator('.ds-g3-tx').boundingBox(); const cdp = await context.newCDPSession(page); await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: box.x + 10, y: box.y + box.height / 2 }] }); await wait(700); await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] }); await wait(400); } else await row(text).hover(); };

let sid;
try {
  sid = await evalPoll(B.page, async () => { await window.__zellous.servers.create('Dogfood Den'); return window.state.currentServerId; });
  await wait(2500);
  await evalPoll(B.page, () => window.channelManager.showCreateModal(null, null)); await wait(400);
  await B.page.selectOption('#ccType', 'voice'); await B.page.fill('#ccName', 'voice-one'); await B.page.locator('#ccSubmit').click(); await wait(3000);

  await step('first load', async () => { await page.goto('http://127.0.0.1:' + PORT + '/nostr-chat/?local=1'); await page.waitForFunction(() => window.appReady === true, null, { timeout: 45000 }); });
  await step('welcome appears', async () => { await page.locator('#firstRun').waitFor({ timeout: 20000 }); });
  await step('welcome name and picture', async () => { await page.locator('#firstRun input[aria-label="display name"]').fill('Dana Dogfood'); await act(page.locator('#firstRun .ds-g3-evb', { hasText: 'Generate' })); await act(page.locator('#firstRun button', { hasText: 'Next' })); });
  await step('welcome servers', async () => { await wait(1500); return (await page.locator('#firstRun .ds-g3-evl').innerText()).replace(/\n+/g, ' | '); });
  await step('welcome microphone and finish', async () => { await act(page.locator('#firstRun button', { hasText: 'Next' })); await act(page.locator('#firstRun button', { hasText: 'Test microphone' })); await wait(800); await act(page.locator('#firstRun button', { hasText: 'Finish' })); await page.locator('#firstRun').waitFor({ state: 'detached', timeout: 5000 }); });
  await step('open invite link', async () => { await page.goto('http://127.0.0.1:' + PORT + '/nostr-chat/?local=1&room=' + encodeURIComponent(sid)); await page.waitForFunction(() => window.appReady === true, null, { timeout: 45000 }); await page.locator('#serverJoinPreviewModal').waitFor({ timeout: 20000 }); return (await page.locator('#serverJoinPreviewModal').innerText()).replace(/\n+/g, ' | '); });
  await step('join server', async () => { await act(page.locator('#serverJoinPreviewModal button', { hasText: /join/i }).last()); await page.waitForFunction((s) => window.state.currentServerId === s && (window.state.channels || []).some((c) => c.name === 'general'), sid, { timeout: 20000 }); });
  await step('open general', async () => { await channel('general'); await composer().waitFor({ timeout: 8000 }); });
  await evalPoll(B.page, () => window.ui.actions.switchChannel(window.state.channels.find((c) => c.name === 'general'))); await wait(1500);
  await step('send first message', async () => { await send('hello from dana'); await seenBy(page, 'hello from dana'); });
  await step('friend receives it', async () => { await seenBy(B.page, 'hello from dana'); });
  await step('friend message arrives', async () => { await evalPoll(B.page, () => window.chat.send('welcome dana, grab a seat')); await seenBy(page, 'welcome dana'); });
  await step('reply', async () => { await rowMenu('welcome dana'); await act(PHONE ? page.locator('.ds-g3-mmenu [role=menuitem]', { hasText: /^Reply↩/ }) : row('welcome dana, grab').locator('.ds-g3-bar [title="Reply"]')); await send('thanks, glad to be here'); await seenBy(page, 'glad to be here'); });
  await step('react', async () => { await rowMenu('welcome dana'); if (PHONE) { await act(page.locator('.ds-g3-mmenu [role=menuitem]', { hasText: 'Add Reaction' })); await act(page.locator('.ds-g3-rxpick button, .ds-g3-rxpick [role=button]').first()); } else await act(row('welcome dana, grab').locator('.ds-g3-bar [aria-label^="react "]').first()); await row('welcome dana, grab').locator('.ds-g3-rx').first().waitFor({ timeout: 8000 }); });
  await closeAny();
  await step('upload a picture', async () => { await page.evaluate((port) => { window.__zellous.wireweave.media.servers = ['http://127.0.0.1:' + port]; }, BLOSSOM_PORT); await page.locator('.ds-g3-plus input[type=file]').setInputFiles(pic); await page.locator('.ds-g3-pstage').waitFor({ timeout: 5000 }); await act(page.locator('.ds-g3-pstage-s')); await page.locator('.ds-g3-msg img.ds-g3-pic').last().waitFor({ timeout: 15000 }); });
  await step('edit own message', async () => { await send('this has a tpyo'); await seenBy(page, 'tpyo'); await composer().press('ArrowUp'); await wait(300); const editing = await page.evaluate(() => (document.activeElement && document.activeElement.value) || ''); await page.keyboard.press('Control+a'); await page.keyboard.type('this has no typo'); await page.keyboard.press('Enter'); await seenBy(page, 'no typo', 8000); return 'arrow up put: ' + editing; });
  await step('delete own message', async () => { await rowMenu('no typo'); if (PHONE) { const items = await page.locator('.ds-g3-mmenu [role=menuitem]').allInnerTexts(); const del = page.locator('.ds-g3-mmenu [role=menuitem]', { hasText: /delete/i }); if (!(await del.count())) throw new Error('no Delete in the long press menu: ' + items.join(', ').replace(/\n/g, '')); await act(del); } else await act(row('no typo').locator('.ds-g3-bar [aria-label="delete message"]')); const ok = page.locator('[role=alertdialog] button').last(); if (await ok.count()) await act(ok); await page.waitForFunction(() => ![...document.querySelectorAll('.ds-g3-msg')].some((m) => m.textContent.includes('no typo')), null, { timeout: 8000 }); });
  await closeAny();
  await step('search', async () => { const opener = page.locator('.ds-g3-srchbtn'); if (await opener.isVisible()) await act(opener); const box = page.locator('.ds-g3-srch input'); if (!(await box.isVisible())) throw new Error('no search box reachable at this width'); await box.fill('seat'); await box.press('Enter'); await page.locator('.ds-g3-sres').filter({ hasText: 'seat' }).waitFor({ timeout: 10000 }); await wait(500); const top = await page.evaluate(() => Math.round(document.querySelector('.ds-g3-header').getBoundingClientRect().top)); if (top < 0) { const who = await page.evaluate(() => [...document.querySelectorAll('*')].filter((e) => e.scrollTop > 0).map((e) => e.tagName + '.' + e.className + ' ' + e.scrollTop).join(' | ')); throw new Error('the header scrolled off (top ' + top + ') ' + who.slice(0, 150)); } });
  await closeAny();
  await page.evaluate(() => window.stateSignals && window.stateSignals.chatSearch && (window.stateSignals.chatSearch.value = ''));
  await step('mention with autocomplete', async () => { await composer().fill(''); await composer().pressSequentially('@np', { delay: 40 }); await page.locator('.ds-g3-acpop').waitFor({ timeout: 4000 }); const picked = () => page.locator('.ds-g3-ac-it[aria-selected="true"]').innerText(); const first = await picked(); const many = await page.locator('.ds-g3-ac-it').count(); if (many > 1) { await page.keyboard.press('ArrowDown'); if (await picked() === first) throw new Error('ArrowDown did not move the choice'); await page.keyboard.press('ArrowUp'); } await page.keyboard.press('Escape'); if (await page.locator('.ds-g3-acpop:visible').count()) throw new Error('Escape did not close the list'); await composer().pressSequentially('u', { delay: 40 }); await page.locator('.ds-g3-acpop').waitFor({ timeout: 4000 }); await page.keyboard.press('Enter'); const draft = await composer().inputValue(); if (!/^@npub\S+\s/.test(draft)) throw new Error('Enter did not pick a name, the composer holds ' + JSON.stringify(draft)); await page.keyboard.type(' ping'); await page.keyboard.press('Enter'); await seenBy(page, 'ping'); });
  await step('open friend profile', async () => { await act(row('grab a seat').locator('.ds-g3-who').last()); await page.locator('.ds-g3-pcard').waitFor({ timeout: 5000 }); });
  await step('send a direct message', async () => { await act(page.locator('.ds-g3-pcard .ds-g3-btnp', { hasText: 'Message' })); await composer().waitFor({ timeout: 8000 }); await send('psst, a private hello'); await seenBy(page, 'private hello'); });
  await step('back to the server', async () => { await openRail(); await act(page.locator('.ca-rail-servers a[title="Dogfood Den"]:visible, .ca-rail-servers a[aria-label="Dogfood Den"]:visible').first()); await channel('general'); await seenBy(page, 'hello from dana'); });
  await step('join voice', async () => { await channel('voice-one'); await page.waitForFunction(() => window.state.voiceConnected === true, null, { timeout: 20000 }); });
  await B.page.evaluate(() => { const a = [...document.querySelectorAll('.ca-rail-channels a')].find((x) => x.textContent.includes('voice-one')); a && a.click(); }); await wait(5000);
  await step('see the friend in voice', async () => { await page.waitForFunction(() => document.querySelectorAll('.ds-g3-vtile').length >= 2, null, { timeout: 15000 }); });
  await step('mute and unmute', async () => { const b = page.locator('.ds-g3-vctl button[aria-label*="microphone"]'); await act(b); await wait(500); await act(b); return await b.getAttribute('aria-label'); });
  await step('soundboard clip', async () => { await act(page.locator('[aria-label^="play applause"]').first()); await wait(800); });
  await step('radio hidden from members', async () => { if (await page.getByText('Start radio').count()) throw new Error('a member is offered Start radio'); });
  await step('leave voice', async () => { await act(page.locator('[aria-label*="eave"]:visible, [aria-label*="isconnect"]:visible').first()); await page.waitForFunction(() => window.state.voiceConnected !== true, null, { timeout: 8000 }); });
  await step('after leaving, the room offers to rejoin', async () => { await page.locator('.ds-g3-vjoin').waitFor({ timeout: 8000 }); return (await page.locator('.ds-g3-voice').innerText()).replace(/\n+/g, ' | '); });
  await step('rejoin and leave again', async () => { await act(page.locator('.ds-g3-vjoin')); await page.waitForFunction(() => window.state.voiceConnected === true, null, { timeout: 20000 }); await act(page.locator('.ds-g3-vhang')); await page.locator('.ds-g3-vjoin').waitFor({ timeout: 8000 }); });
  const contrast = async () => { const bad = await page.evaluate((root) => {
    const rgb = (c) => { const m = /rgba?\(([^)]+)\)/.exec(c); if (!m) return null; const p = m[1].split(/[ ,\/]+/).filter(Boolean).map(Number); return { r: p[0], g: p[1], b: p[2], a: p.length > 3 ? p[3] : 1 }; };
    const over = (top, base) => ({ r: top.r * top.a + base.r * (1 - top.a), g: top.g * top.a + base.g * (1 - top.a), b: top.b * top.a + base.b * (1 - top.a), a: 1 });
    const bgOf = (el) => { const stack = []; for (let x = el; x; x = x.parentElement) { const c = rgb(getComputedStyle(x).backgroundColor); if (c && c.a > 0) { stack.push(c); if (c.a === 1) break; } } return stack.reverse().reduce((base, c) => over(c, base), { r: 255, g: 255, b: 255, a: 1 }); };
    const lum = (c) => { const f = (v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }; return 0.2126 * f(c.r) + 0.7152 * f(c.g) + 0.0722 * f(c.b); };
    const out = new Map();
    for (const el of document.querySelectorAll(root + ' *')) {
      if (![...el.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim().length > 1)) continue;
      const box = el.getBoundingClientRect(); if (!box.width || box.right < 0 || box.left > innerWidth || el.closest('[inert]')) continue;
      const fg = rgb(getComputedStyle(el).color); if (!fg) continue;
      const bg = bgOf(el); const a = lum(over(fg, bg)); const b = lum(bg); const ratio = (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
      const key = el.tagName.toLowerCase() + '.' + String(el.className).split(' ')[0] + ' in .' + String(el.parentElement.className).split(' ')[0];
      if (ratio < 3 && !out.has(key)) out.set(key, ratio.toFixed(1) + ' ' + el.textContent.trim().slice(0, 20));
    }
    return [...out].map(([k, v]) => k + ' ' + v);
  }, (await page.locator('.ds-g3-set').count()) ? '.ds-g3-set' : '.ca-app'); if (bad.length) throw Object.assign(new Error(bad.length + ' low contrast: ' + bad.join(' ; ')), { long: true }); return ''; };
  await step('open settings', async () => { await openRail(); await act(page.locator('.ds-g3-ibtn[aria-label="user settings"]').first()); await page.locator('.ds-g3-set').waitFor({ timeout: 5000 }); });
  await step('change theme', async () => { if (PHONE) await page.locator('.ds-g3-setm').selectOption('appearance'); else await act(page.locator('.ds-g3-set-nav [role=button]', { hasText: 'Appearance' })); await act(page.locator('.ds-g3-themes [title="Light"]')); await wait(500); });
  await step('light settings are readable', contrast);
  await step('close settings', async () => { await act(page.locator('.ds-g3-set-close')); await page.locator('.ds-g3-set').waitFor({ state: 'detached', timeout: 5000 }); });
  await channel('general');
  await step('light theme is readable', async () => { await wait(800); await contrast(); });
  await step('relay goes away', async () => { await relay.close(); await page.getByText(/Reconnecting:|You are offline/).first().waitFor({ timeout: 20000 }); return (await page.evaluate(() => [...document.querySelectorAll('[role=status], [role=alert]')].map((e) => e.textContent.trim()).filter(Boolean).join(' | '))).slice(0, 300); });
  await step('send while offline', async () => { await send('written while the relay was down'); await seenBy(page, 'relay was down', 8000); return (await row('relay was down').innerText()).replace(/\n+/g, ' | '); });
  let back;
  await step('relay returns', async () => { back = new EphemeralRelay({ WebSocketServer, port: RELAY_PORT }); await row('relay was down').locator('.ds-g3-sendst').waitFor({ state: 'detached', timeout: 45000 }); return (await row('relay was down').innerText()).replace(/\n+/g, ' | '); });
  await step('offline message reaches the friend', async () => { await B.page.evaluate(() => window.ui.actions.switchChannel(window.state.channels.find((c) => c.name === 'general'))); await seenBy(B.page, 'relay was down', 20000); });
  if (back) await back.close();
  complete = true;
} finally { await context.close().catch(() => {}); await closeAll([B]); blossom.close(); stopRig(); }
process.exit(summary('DOGFOOD', complete));
