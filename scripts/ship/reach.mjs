import { freshKey } from './rig.mjs';
import path from 'node:path';
import { startRig, stopRig, chromium, wsInit, PORT, RELAY_PORT, WORK, wait, WITNESS_BASE } from './voice-room-rig.mjs';
import { openJourney, silentWav, PHONE } from './dogfood-rig.mjs';

if (WITNESS_BASE) { console.log('REACH_NOT_RUN: local rig only (it creates and moderates servers)'); process.exit(0); }
const OUT = process.env.SHOT_DIR || path.join(WORK, 'shots-reach');
const silence = silentWav(path.join(WORK, 'reach-silence.wav'));
const APP = 'http://127.0.0.1:' + PORT + '/nostr-chat/?local=1';
await startRig();
const { context, page, step, act, composer, openRail, channel, closeAny, summary } = await openJourney({ out: OUT, silence });
const browser = await chromium.launch({ executablePath: process.env.CHROME_EXE || undefined, args: ['--no-sandbox', '--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream', '--use-file-for-fake-audio-capture=' + silence] });
const guest = await browser.newContext({ viewport: { width: 1280, height: 860 }, permissions: ['microphone', 'clipboard-read', 'clipboard-write'] });
const B = await guest.newPage();
await B.addInitScript(wsInit, RELAY_PORT);
const guestErrors = []; B.on('pageerror', (e) => guestErrors.push(e.message));

const press = async (locator) => { if (!PHONE) return locator.click({ button: 'right', timeout: 6000 }); const box = await locator.boundingBox(); const cdp = await context.newCDPSession(page); await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: box.x + 20, y: box.y + box.height / 2 }] }); await wait(800); await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] }); await wait(300); };
const ready = (p) => p.waitForFunction(() => window.appReady === true, null, { timeout: 45000 });
const serverMenu = async (item) => { await openRail(); await act(page.locator('.ca-rail-channels .shead').first()); const row = page.getByRole('menuitem', { name: item }).first(); await row.waitFor({ timeout: 5000 }); await act(row); };
const newChannel = async (type, name) => { await page.locator('#ccName').waitFor({ timeout: 5000 }); await page.selectOption('#ccType', type); await page.locator('#ccName').fill(name); await act(page.locator('#ccSubmit')); await page.locator('#channelCreateModal').waitFor({ state: 'detached', timeout: 8000 }); await wait(800); };
const menuItem = (name) => page.locator('[role=menuitem]:visible, [role=menuitemcheckbox]:visible', { hasText: name }).first();
const category = (name) => page.locator('.ca-rail-channels .cat-header', { hasText: name }).first();
const members = async () => { await closeAny(); const row = page.locator('.ds-g3-mem .ds-g3-mrow', { hasText: 'Guest Gil' }).first(); if (!(await row.isVisible().catch(() => false)) || PHONE) { if (!(await page.locator('.ds-g3-mem.open').count())) await act(page.locator('[aria-label*="ember"]:visible').first()); } await row.waitFor({ timeout: 10000 }); await wait(600); return row; };
const card = async () => { await act(await members()); await page.locator('.ds-g3-pcard').waitFor({ timeout: 5000 }); };
const memberActions = async () => { await card(); await act(page.locator('.ds-g3-pcard button', { hasText: 'Member actions' })); await menuItem('Ban').waitFor({ timeout: 5000 }); };
const dialog = (name) => page.getByRole('dialog', { name }).first();
const guestSend = async (text) => { await B.locator('.ds-g3-comp textarea').fill(text); await B.locator('.ds-g3-comp textarea').press('Enter'); };
const sees = (p, text, ms = 15000) => p.locator('.ds-g3-msg', { hasText: text }).first().waitFor({ timeout: ms });

let invite = '', serverId = '', guestNpub = '', complete = false;
try {
  await page.goto(APP);
  await ready(page);
  await freshKey(page, { wizard: true });
  await page.locator('#firstRun').waitFor({ timeout: 20000 });
  await freshKey(page);
  await step('the add server button opens the create dialog', async () => { await openRail(); await act(page.locator('.ca-rail-server-add:visible').first()); await dialog(/Create a server/i).waitFor({ timeout: 5000 }); });
  await step('create a server', async () => { const box = dialog(/Create a server/i); await box.locator('input').first().fill('Reach Den'); await act(box.getByRole('button', { name: 'Create', exact: true })); await page.waitForFunction(() => (window.state.channels || []).some((c) => c.name === 'general'), null, { timeout: 20000 }); await wait(1500); });
  await step('copy an invite link from the server menu', async () => { await serverMenu('Invite People'); await page.locator('#uiToast', { hasText: 'Invite link copied' }).waitFor({ timeout: 5000 }); invite = await page.evaluate(() => navigator.clipboard.readText()); serverId = new URL(invite).searchParams.get('room'); if (!serverId) throw new Error('no room in ' + invite); });

  await step('the owner names themselves from the user panel', async () => { await closeAny(); await openRail(); await act(page.locator('.ds-g3-men').first()); const box = page.locator('.ds-g3-rename'); await box.fill('Owner Olive'); await box.press('Enter'); await page.locator('.ds-g3-men', { hasText: 'Owner Olive' }).waitFor({ timeout: 8000 }); await wait(1500); await closeAny(); });
  await B.goto(APP + '&room=' + encodeURIComponent(serverId));
  await ready(B);
  await step('invite link in a fresh browser: the key choice comes first, and a key is made there', async () => { await B.bringToFront(); await B.locator('.ov-auth-panel').waitFor({ timeout: 20000 }); if (await B.locator('#serverJoinPreviewModal.open, .modal-overlay.open').count()) throw new Error('the join preview is over the key choice'); await freshKey(B, { wizard: true }); });
  await step('invite link in a fresh browser: the preview names the server and who runs it', async () => { await page.bringToFront(); await B.bringToFront(); await B.locator('#serverJoinPreviewModal').waitFor({ timeout: 20000 }); await wait(1000); if (await B.locator('#firstRun').count()) throw new Error('the welcome is stacked on the join dialog'); await B.waitForFunction(() => document.getElementById('joinPreviewName')?.textContent === 'Reach Den', null, { timeout: 15000 }); await B.waitForFunction(() => document.getElementById('joinPreviewAbout')?.textContent === 'Run by Owner Olive', null, { timeout: 8000 }); await page.bringToFront(); return (await B.locator('#serverJoinPreviewModal').innerText()).replace(/\n+/g, ' | '); });
  await step('invite link in a fresh browser: join and write', async () => {
    try {
      await B.locator('#joinPreviewConfirm').click({ timeout: 8000 });
      const welcome = B.locator('#firstRun');
      if (await welcome.waitFor({ timeout: 8000 }).then(() => true, () => false)) {
        await B.locator('#firstRun input[aria-label="display name"]').fill('Guest Gil', { timeout: 5000 });
        await B.locator('#firstRun button', { hasText: 'Next' }).click({ timeout: 5000 });
        await freshKey(B);
      }
      await B.waitForFunction((s) => window.state.currentServerId === s && (window.state.channels || []).some((c) => c.name === 'general'), serverId, { timeout: 20000 });
      await B.locator('.ca-rail-channels a', { hasText: 'general' }).first().click({ timeout: 8000 });
      await B.locator('.ds-g3-comp textarea').waitFor({ timeout: 8000 });
      await wait(1500);
      await guestSend('hello from the guest');
      await channel('general');
      await sees(page, 'hello from the guest');
    } catch (e) { await B.screenshot({ path: path.join(OUT, 'guest-fail.png') }); throw e; }
  });
  await step('right click or long press a member opens the moderation menu', async () => { const row = await members(); await press(row); await menuItem('Ban').waitFor({ timeout: 5000 }); const items = await page.locator('[role=menuitem]:visible').allInnerTexts(); await page.keyboard.press('Escape'); return items.join(' | '); });
  await step('the profile card offers member actions and a role can be set', async () => { await memberActions(); await act(menuItem('Roles')); await act(menuItem('Moderator')); await page.locator('.ds-g3-mem .ds-g3-mcat', { hasText: /^Moderators/ }).waitFor({ state: 'attached', timeout: 15000 }); await card(); const shown = await page.locator('.ds-g3-pcard .ds-g3-role').allInnerTexts(); await closeAny(); if (!shown.some((t) => /Moderator/.test(t))) throw new Error('the card lists ' + shown.join(', ')); return shown.join(', '); });
  await step('the member card copies a public key', async () => { await card(); await act(page.locator('.ds-g3-pcard .ds-g3-pc-npub button')); await wait(500); guestNpub = await page.evaluate(() => navigator.clipboard.readText()); if (!/^npub1/.test(guestNpub)) throw new Error('clipboard holds ' + guestNpub.slice(0, 30)); await closeAny(); });
  await step('new message by public key reaches that person', async () => { await openRail(); await act(page.locator('.ca-rail-servers .ca-rail-home:visible').first()); await openRail(); await act(page.locator('.ds-g3-newdm')); await page.locator('#newDmPeer').fill(guestNpub); await act(page.locator('#newDmModal button[type=submit]')); await composer().waitFor({ timeout: 8000 }); await composer().fill('written by key'); await composer().press('Enter'); await sees(page, 'written by key'); await B.locator('.ca-rail-servers .ca-rail-home').first().click(); await B.locator('.ds-g3-dmrow').first().click({ timeout: 15000 }); await sees(B, 'written by key'); await B.locator('.ca-rail-servers a[title="Reach Den"], .ca-rail-servers a[aria-label="Reach Den"]').first().click(); });
  await step('back to the server', async () => { await openRail(); await act(page.locator('.ca-rail-servers a[title="Reach Den"]:visible, .ca-rail-servers a[aria-label="Reach Den"]:visible').first()); await channel('general'); });
  await step('create a category from the server menu', async () => { await serverMenu('Create Category'); await page.locator('#catName').fill('Ops'); await page.locator('#catName').press('Enter'); await openRail(); await category('Ops').waitFor({ timeout: 8000 }); });
  await step('the category menu creates a channel inside it', async () => { await openRail(); await press(category('Ops')); await act(menuItem('Create channel')); await newChannel('text', 'ops-chat'); await openRail(); await page.locator('.ca-rail-channels a', { hasText: 'ops-chat' }).first().waitFor({ timeout: 8000 }); });
  await step('the category menu renames it', async () => { await openRail(); await press(category('Ops')); await act(menuItem('Rename category')); const box = page.locator('.modal-overlay.open input').first(); await box.fill('Operations'); await box.press('Enter'); await openRail(); await category('Operations').waitFor({ timeout: 8000 }); });
  await step('the category menu deletes it and keeps the channel', async () => { await openRail(); await press(category('Operations')); await act(menuItem('Delete category')); await act(page.locator('[role=alertdialog] button', { hasText: /delete/i }).last()); await openRail(); await category('Operations').waitFor({ state: 'detached', timeout: 8000 }); await page.locator('.ca-rail-channels a', { hasText: 'ops-chat' }).first().waitFor({ timeout: 5000 }); });
  await step('join by pasting an invite link from the add server dialog', async () => { await openRail(); await act(page.locator('.ca-rail-server-add:visible').first()); await act(dialog(/Create a server/i).getByRole('button', { name: /invite link or server ID/i })); await act(page.locator('#createOrJoinCreateBtn')).catch(() => {}); await closeAny(); await openRail(); await act(page.locator('.ca-rail-server-add:visible').first()); await act(dialog(/Create a server/i).getByRole('button', { name: /invite link or server ID/i })); await page.locator('#joinServerId').fill(invite); await page.locator('#joinServerId').press('Enter'); await page.waitForFunction(() => document.getElementById('joinPreviewName')?.textContent === 'Reach Den', null, { timeout: 15000 }); await page.waitForFunction(() => document.getElementById('joinPreviewAbout')?.textContent === 'Run by Owner Olive', null, { timeout: 8000 }); await act(page.locator('#joinPreviewCancel')); });
  await step('create a voice channel and join it', async () => { await serverMenu('Create Channel'); await newChannel('voice', 'lounge'); await channel('lounge'); await page.waitForFunction(() => window.state.voiceConnected === true, null, { timeout: 20000 }); await wait(2000); });
  await step('hold to talk opens the microphone only while held', async () => { const hold = page.locator('.ds-g3-vptt'); await hold.waitFor({ timeout: 8000 }); const mic = () => page.evaluate(() => window.nostrVoice.session().localStream.getAudioTracks()[0].enabled); const box = await hold.boundingBox(); await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2); const before = await mic(); await page.mouse.down(); await wait(500); const held = await mic(); const label = await page.locator('.ds-g3-vctl button[aria-label$="microphone"]').getAttribute('aria-label'); await page.mouse.up(); await wait(700); const after = await mic(); if (before || !held || after) throw new Error('track enabled before=' + before + ' held=' + held + ' after=' + after); await page.keyboard.down('Enter'); await wait(500); const keyHeld = await mic(); await page.keyboard.up('Enter'); await wait(700); if (!keyHeld || await mic()) throw new Error('keyboard hold: ' + keyHeld + ' then ' + await mic()); return label; });
  await step('leave voice', async () => { await act(page.locator('.ds-g3-vhang')); await page.waitForFunction(() => window.state.voiceConnected !== true, null, { timeout: 10000 }); });
  const sig = () => page.evaluate(() => [...document.querySelectorAll('[role=dialog], [role=alertdialog], [role=menu], .modal-overlay.open, .context-menu.open, .ds-g3-set, .ds-g3-pop-wrap, .ds-g3-sw, .ds-g3-shpanel, #uiToast, .ds-g3-statusmenu, .ds-g3-pagecol, #app-main h1, .ds-g3-epick, .ds-g3-stkpop, .ds-g3-statusmenu, .ds-g3-um, .cmdk, .ds-g3-scrim, .ds-g3-split')].filter((e) => e.getClientRects().length).map((e) => (e.id || e.getAttribute('aria-label') || '') + ':' + e.innerText.slice(0, 60)).join(' ; '));
  const opens = async (fn) => { await closeAny(); const before = await sig(); await fn(); await wait(900); const after = await sig(); await page.screenshot({ path: path.join(OUT, 'opened.png') }); if (after === before) throw new Error('nothing opened'); return after.replace(/\s+/g, ' ').slice(0, 90); };
  const settle = async () => { await closeAny(); for (const x of await page.locator('[aria-label="close"]:visible, [aria-label="Close"]:visible').all()) await act(x).catch(() => {}); await channel('general'); await closeAny(); };
  const entries = await (async () => { await settle(); await openRail(); await act(page.locator('.ca-rail-channels .shead').first()); await page.getByRole('menuitem').first().waitFor(); const items = await page.getByRole('menuitem').allInnerTexts(); await page.keyboard.press('Escape'); return items.map((x) => x.split('\n').map((p) => p.trim()).filter((p) => p.length > 2)[0]).filter(Boolean); })();
  console.log('SERVER_MENU ' + JSON.stringify(entries));
  for (const entry of entries.filter((x) => !/^(Leave|Mute|Unmute|Mark As Read|Invite People)/.test(x))) {
    await step('server menu: ' + entry, async () => { await settle(); return opens(() => serverMenu(entry)); });
  }
  for (const [name, sel] of [['pinned messages', '[aria-label*="inned"]'], ['inbox', '[aria-label="Inbox"]'], ['member list', '[aria-label*="ember"][class*=ibtn]'], ['search', '.ds-g3-srchbtn']]) {
    if (name === 'search' && !PHONE) continue;
    await step('header button: ' + name, async () => { await settle(); if (name === 'member list') { const was = await page.evaluate(() => !!window.state.memberListOpen); await act(page.locator(sel + ':visible').first()); await wait(500); if (was === await page.evaluate(() => !!window.state.memberListOpen)) throw new Error('nothing changed'); return; } if (name === 'search') { await act(page.locator(sel)); await page.locator('.ds-g3-srch input').waitFor({ state: 'visible', timeout: 4000 }); return; } return opens(() => act(page.locator(sel + ':visible').first())); });
  }
  await step('right click or long press a channel opens its settings', async () => { await settle(); await openRail(); await press(page.locator('.ca-rail-channels a', { hasText: 'general' }).first()); await act(menuItem('Channel settings')); await page.locator('.modal-overlay.open').first().waitFor({ timeout: 5000 }); });
  await step('right click or long press the server icon offers edit and page', async () => { await settle(); await openRail(); await press(page.locator('.ca-rail-servers a[title="Reach Den"]:visible, .ca-rail-servers a[aria-label="Reach Den"]:visible').first()); await menuItem('Edit server').waitFor({ timeout: 5000 }); await act(menuItem('Create page')); await page.locator('.modal-overlay.open').first().waitFor({ timeout: 5000 }); });
  await step('a forum channel takes a new post and opens it', async () => { await settle(); await serverMenu('Create Channel'); await newChannel('forum', 'ideas'); await channel('ideas'); await act(page.getByRole('button', { name: /new post/i }).first()); const box = page.locator('.modal-overlay.open'); await box.locator('input').first().fill('First idea'); await box.locator('textarea').first().fill('the body of the idea'); await act(box.locator('button[type=submit]')); await page.getByText('First idea').first().waitFor({ timeout: 8000 }); await act(page.getByText('First idea').first()); const reply = page.getByPlaceholder(/^Reply/).first(); await reply.waitFor({ timeout: 5000 }); await reply.fill('a reply to the idea'); await reply.press('Enter'); await page.getByText('a reply to the idea').first().waitFor({ timeout: 8000 }); });
  if (!PHONE) for (const [name, keys] of [['quick switcher on Ctrl P', 'Control+p'], ['command palette on Ctrl K', 'Control+k'], ['shortcut list on Ctrl /', 'Control+/']]) {
    await step(name, async () => { await settle(); return opens(() => page.keyboard.press(keys)); });
  }
  for (const [name, sel] of [['status menu', '.ds-g3-mes'], ['avatar menu', '.ds-g3-meav'], ['mute button', '.ds-g3-me button[aria-label$="microphone"]'], ['settings gear', '.ds-g3-me button[aria-label="user settings"]']]) {
    await step('user panel: ' + name, async () => { await settle(); await openRail(); await wait(500); const target = page.locator(sel + ':visible').first(); if (name === 'mute button') { const was = await target.getAttribute('aria-label'); await act(target); await wait(500); if (was === await target.getAttribute('aria-label')) throw new Error('nothing changed'); return was; } const before = await sig(); await act(target); await wait(900); const after = await sig(); if (after === before) throw new Error('nothing opened'); return after.replace(/\s+/g, ' ').slice(-90); });
  }
  for (const title of ['Emoji', 'ticker']) {
    await step('composer button: ' + (title === 'Emoji' ? 'emoji' : 'stickers'), async () => { await settle(); const button = page.locator('.ds-g3-compbtn[title*="' + title + '"]').first(); if (await button.getAttribute('aria-disabled') === 'true') return 'unavailable here: ' + await button.getAttribute('title'); return opens(() => act(button)); });
  }
  await settle();
  await step('time a member out from the menu', async () => { await channel('general'); await memberActions(); await act(menuItem('Timeout')); await act(menuItem('10 minutes')); await act(page.locator('[role=alertdialog] button', { hasText: 'Timeout' }).last()); await wait(2500); const box = B.locator('.ds-g3-comp textarea'); if (!(await box.isDisabled()) || !/timed out until/.test(await box.getAttribute('placeholder') || '')) throw new Error('the timed out member is not told in the composer: ' + await box.getAttribute('placeholder')); await box.evaluate((el) => { el.disabled = false; }); await guestSend('spoken while timed out'); await wait(4000); if (await page.locator('.ds-g3-msg', { hasText: 'spoken while timed out' }).count()) throw new Error('the message of a timed out member is shown'); });
  await step('ban a member from the menu', async () => { await memberActions(); await act(menuItem('Ban')); await act(page.locator('[role=alertdialog] button', { hasText: 'Ban' }).last()); await wait(3000); const toast = await page.locator('#uiToast').allInnerTexts(); if (toast.some((t) => /failed/i.test(t))) throw new Error(toast.join(' ')); });
  complete = true;
} finally { if (guestErrors.length) console.log('GUEST_ERRORS ' + JSON.stringify(guestErrors.slice(0, 5))); await browser.close().catch(() => {}); await context.close().catch(() => {}); stopRig(); }
process.exit(summary('REACH', complete));
