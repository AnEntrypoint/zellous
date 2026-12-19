import { freshKey } from './rig.mjs';
import path from 'node:path';
import { startRig, stopRig, PORT, WORK, wait, WITNESS_BASE } from './voice-room-rig.mjs';
import { openJourney, silentWav, PHONE } from './dogfood-rig.mjs';

if (WITNESS_BASE) { console.log('DOGFOOD_NOT_RUN: local rig only (it creates servers)'); process.exit(0); }
const OUT = process.env.SHOT_DIR || path.join(WORK, 'shots-owner');
const silence = silentWav(path.join(WORK, 'owner-silence.wav'));
await startRig();
const { context, page, step, act, composer, openRail, channel, summary, THEME, pickTheme } = await openJourney({ out: OUT, silence });
let complete = false;
const text = async (sel) => (await page.locator(sel).first().innerText()).replace(/\n+/g, ' | ').slice(0, 400);
const serverMenu = async (item) => { await openRail(); await act(page.locator('.ca-rail-channels .shead').first()); const row = page.getByRole('menuitem', { name: item }).first(); await row.waitFor({ timeout: 5000 }); await act(row); };
const newChannel = async (type, name) => { await serverMenu('Create Channel'); await page.locator('#ccName').waitFor({ timeout: 5000 }); await page.selectOption('#ccType', type); await page.locator('#ccName').fill(name); await act(page.locator('#ccSubmit')); await page.locator('#channelCreateModal').waitFor({ state: 'detached', timeout: 15000 }); await openRail(); await page.locator('.ca-rail-channels a', { hasText: name }).first().waitFor({ timeout: 10000 }); };

try {
  await page.goto('http://127.0.0.1:' + PORT + '/nostr-chat/?local=1');
  await page.waitForFunction(() => window.appReady === true, null, { timeout: 45000 });
  await freshKey(page, { wizard: true });
  await page.locator('#firstRun').waitFor({ timeout: 20000 });
  await freshKey(page);
  if (THEME) await pickTheme();
  await step('open add server', async () => { await openRail(); await act(page.locator('.ca-rail-server-add:visible').first()); await page.getByRole('dialog', { name: /Create a server/i }).waitFor({ timeout: 5000 }); return text('[role=dialog]'); });
  await step('create a server', async () => { const box = page.getByRole('dialog', { name: /Create a server/i }); await box.locator('input[type=text], input:not([type])').first().fill('Dana Den'); await act(box.getByRole('button', { name: 'Create', exact: true })); await page.waitForFunction(() => (window.state.channels || []).some((c) => c.name === 'general') && (window.state.servers || []).some((s) => s.id === window.state.currentServerId && s.name === 'Dana Den'), null, { timeout: 20000 }); await wait(1000); });
  await step('server menu', async () => { await openRail(); await act(page.locator('.ca-rail-channels .shead').first()); await page.getByRole('menuitem').first().waitFor({ timeout: 5000 }); const items = await page.getByRole('menuitem').allInnerTexts(); await page.keyboard.press('Escape'); return items.map((x) => x.replace(/\n+/g, ' ')).join(' | '); });
  await step('invite people', async () => { const cards = () => page.locator('.ds-g3-msg', { hasText: /been invited/i }).count(); await serverMenu('Invite People'); await page.locator('#uiToast', { hasText: 'Invite link copied' }).waitFor({ timeout: 5000 }); const clip = await page.evaluate(() => navigator.clipboard.readText()); if (!/\?room=/.test(clip)) throw new Error('the clipboard holds ' + JSON.stringify(clip.slice(0, 80))); if (await cards()) throw new Error('Invite People posted a card without being asked'); await act(page.locator('#uiToast button', { hasText: 'Post invite card here' })); await page.locator('.ds-g3-msg', { hasText: /been invited/i }).waitFor({ timeout: 8000 }); return clip.slice(-80); });
  await step('create a text channel', async () => { await newChannel('text', 'plans'); });
  await step('write in the new channel', async () => { await channel('plans'); await composer().fill('first plan'); await composer().press('Enter'); await page.locator('.ds-g3-msg', { hasText: 'first plan' }).waitFor({ timeout: 10000 }); });
  await step('open server settings', async () => { await serverMenu('Server Settings'); await wait(800); return page.evaluate(() => [...document.querySelectorAll('[role=dialog], .modal-overlay.open, .ds-g3-set')].map((e) => e.innerText.replace(/\n+/g, ' | ')).join(' ; ').slice(0, 500)); });
  for (let i = 0; i < 3; i++) await page.keyboard.press('Escape');
  await step('create a voice channel', async () => { await newChannel('voice', 'lounge'); });
  await step('join own voice channel', async () => { await channel('lounge'); await page.waitForFunction(() => window.state.voiceConnected === true, null, { timeout: 20000 }); await wait(1500); });
  await step('start radio with no station opens the radio settings', async () => { await act(page.getByRole('button', { name: /Start radio/ }).first()); await page.locator('.ds-g3-set-pane', { hasText: /lounge/ }).waitFor({ timeout: 5000 }); return text('.ds-g3-set-pane'); });
  complete = true;
} finally { await context.close().catch(() => {}); stopRig(); }
process.exit(summary('DOGFOOD_OWNER', complete));
