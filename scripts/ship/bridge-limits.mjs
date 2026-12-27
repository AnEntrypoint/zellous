import { freshKey } from './rig.mjs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { startRig, stopRig, PORT, RELAY_PORT, WORK, wait, WITNESS_BASE } from './voice-room-rig.mjs';
import { openJourney, silentWav, PHONE } from './dogfood-rig.mjs';

if (WITNESS_BASE) { console.log('BRIDGE_LIMITS_NOT_RUN: local rig only'); process.exit(0); }
const wireweaveDir = process.env.WIREWEAVE_DIR || new URL('../../../wireweave', import.meta.url).pathname;
const bridgeDir = process.env.BRIDGE_DIR || new URL('../../../zellous-discord', import.meta.url).pathname;
const { generateSecretKey, finalizeEvent } = createRequire(wireweaveDir + '/package.json')('nostr-tools');
const { WebSocket } = await import(wireweaveDir + '/node_modules/ws/wrapper.mjs');
const { hexChannelId } = await import(wireweaveDir + '/src/channel-hex.js');
const { deriveRoomId } = await import(wireweaveDir + '/src/voice-room-id.js');
const { roomLimits } = await import(bridgeDir + '/dist/voice/room-limits.js');
const OUT = process.env.SHOT_DIR || path.join(WORK, 'shots-bridge-limits');
const APP = 'http://127.0.0.1:' + PORT + '/nostr-chat/?local=1';
await startRig();
const { context, page, step, act, openRail, channel, closeAny, summary } = await openJourney({ out: OUT, silence: silentWav(path.join(WORK, 'bridge-limits-silence.wav')) });

const publish = async (event) => {
  const ws = new WebSocket('ws://127.0.0.1:' + RELAY_PORT);
  await new Promise((resolve, reject) => { ws.once('open', resolve); ws.once('error', reject); });
  await new Promise((resolve, reject) => { const timer = setTimeout(() => reject(new Error('the relay did not acknowledge')), 10000); ws.on('message', (raw) => { if (JSON.parse(String(raw))[0] === 'OK') { clearTimeout(timer); resolve(); } }); ws.send(JSON.stringify(['EVENT', event])); });
  ws.close();
};
const asOwner = (spec) => page.evaluate(async (s) => { const ww = window.__zellous.wireweave; const signed = await ww.auth.sign({ kind: 30078, created_at: Math.floor(Date.now() / 1000), tags: s.tags, content: s.content }); ww.pool.publish(signed); return signed.pubkey; }, spec);
const published = (bridgeIsHub) => roomLimits({ discord: { guildMaxBitrateKbps: 96, channelBitrateKbps: { '5': 64 }, sentToDiscordKbps: 64, sentToDiscordStereo: true, packetMs: 20, screenShareAudio: 'mixed-into-the-sender-voice' }, zellousRoom: { hub: bridgeIsHub ? 'bridge' : 'other', audio: null, camera: {} } }, '5');
const hold = async (locator) => {
  await locator.scrollIntoViewIfNeeded();
  if (!PHONE) return locator.click({ button: 'right', timeout: 6000 });
  const box = await locator.boundingBox();
  const cdp = await context.newCDPSession(page);
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: box.x + Math.min(20, box.width / 2), y: box.y + box.height / 2 }] });
  await wait(800);
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await wait(300);
};
const notes = async () => { await page.locator('.ds-ep-ctxmenu').waitFor({ timeout: 5000 }); return (await page.locator('.ds-ep-ctxmenu-note').allInnerTexts()).join(' / '); };
const must = (text, wanted) => { const missing = wanted.filter((w) => !text.includes(w)); if (missing.length) throw new Error('missing "' + missing.join('", "') + '" in: ' + text.slice(0, 900)); };
const openVoiceSettings = async () => { await openRail(); await act(page.locator('.ds-g3-ibtn[aria-label="user settings"]').first()); await page.locator('.ds-g3-set').waitFor({ timeout: 5000 }); if (PHONE) await page.locator('.ds-g3-setmsel').selectOption('voice'); else await act(page.locator('.ds-g3-set-nav [role=button]', { hasText: 'Voice & Audio' })); await page.locator('.vx-page').waitFor({ timeout: 5000 }); };
const section = () => page.locator('[data-voice-section=bridge]');

let complete = false, serverId = '', roomId = '';
try {
  page.on('pageerror', (e) => console.log('PAGEERR ' + e.message));
  page.on('console', (m) => { if (m.type() === 'error') console.log('PAGEERR ' + m.text()); });
  await page.goto(APP);
  await page.waitForFunction(() => window.appReady === true, null, { timeout: 45000 });
  await freshKey(page, { wizard: true });
  await page.locator('#firstRun').waitFor({ timeout: 20000 });
  await freshKey(page);
  await step('create a server', async () => { await openRail(); await act(page.locator('.ca-rail-server-add:visible').first()); const box = page.getByRole('dialog', { name: /Create a server/i }).first(); await box.locator('input').first().fill('Bridge Hall'); await act(box.getByRole('button', { name: 'Create', exact: true })); await page.waitForFunction(() => (window.state.channels || []).some((c) => c.type === 'voice'), null, { timeout: 20000 }); await wait(1500); await closeAny(); serverId = await page.evaluate(() => window.state.currentServerId); roomId = await deriveRoomId(serverId, 'General'); });
  await step('with no published limits voice settings claim nothing about a bridge', async () => { await openVoiceSettings(); await wait(1000); if (await section().count()) throw new Error('a bridge section shows without a bridge'); await closeAny(); });
  await step('the bridge publishes its limits and roster, a stranger forges others', async () => {
    const { channelId } = await page.evaluate(() => ({ channelId: window.state.channels.find((c) => c.name === 'general').id }));
    const stranger = generateSecretKey();
    const now = Math.floor(Date.now() / 1000);
    await publish(finalizeEvent({ kind: 42, created_at: now, tags: [['e', await hexChannelId(channelId, serverId), '', 'root']], content: 'hello from a member' }, stranger));
    await asOwner({ tags: [['d', 'zellous-voice-guests:' + roomId], ['s', serverId]], content: JSON.stringify({ v: 1, ts: Date.now(), guests: [{ id: '111111111111111111', name: 'Dana', avatar: '', selfMute: false, selfDeaf: false, since: Date.now() }] }) });
    await asOwner({ tags: [['d', 'zellous-voice-bridge-limits:' + roomId], ['s', serverId]], content: JSON.stringify(published(false)) });
    await publish(finalizeEvent({ kind: 30078, created_at: now + 30, tags: [['d', 'zellous-voice-bridge-limits:' + roomId], ['s', serverId]], content: JSON.stringify(published(true)) }, stranger));
    await wait(2500);
  });
  await step('voice settings say what the bridge enforces, from the first screen', async () => { await openVoiceSettings(); await section().waitFor({ timeout: 8000 }); await section().scrollIntoViewIfNeeded(); const text = await section().innerText(); must(text, ['People in Discord', 'cannot server mute, deafen, move or disconnect anyone who is in Discord', 'Their voice is not sent to Discord.', 'The bridge cannot enforce it now, so only their own app obeys.', 'until they rejoin', 'never receives', '64 kbps stereo in 20 ms packets', 'no camera or screen picture', '#General']); if (text.includes('no audio from the bridge')) throw new Error('the forged limits are shown'); await page.screenshot({ path: path.join(OUT, 'bridge-settings.png') }); const wide = await page.evaluate(() => [...document.querySelectorAll('[data-voice-section=bridge] *')].filter((e) => e.getBoundingClientRect().right > innerWidth + 1).length); if (wide) throw new Error(wide + ' elements run off screen'); await closeAny(); });
  await step('a Zellous person’s menu says what the action reaches on Discord', async () => { await channel('general'); await closeAny(); const who = page.locator('.ds-g3-msg', { hasText: 'hello from a member' }).locator('.ds-g3-who').first(); await who.waitFor({ timeout: 15000 }); await hold(who); const text = await notes(); must(text, ['Discord (#General): mute, disconnect, move also keep their voice out of Discord', 'deafen is not enforced there by the bridge', 'An action the bridge misses does nothing there']); await page.screenshot({ path: path.join(OUT, 'bridge-member-menu.png') }); await closeAny(); });
  await step('a Discord person’s menu says Zellous cannot moderate them', async () => { await openRail(); const row = page.locator('.ca-rail-channels .vu[data-via=discord]').first(); await row.waitFor({ timeout: 15000 }); await hold(row); const text = await notes(); must(text, ['mixed into one bridge connection', 'cannot server mute, deafen, move or disconnect anyone who is in Discord']); const offered = (await page.locator('.ds-ep-ctxmenu-label').allInnerTexts()).join(' | '); if (/Server mute|Disconnect|Ban|Timeout/.test(offered)) throw new Error('moderation offered on a Discord person: ' + offered); await page.screenshot({ path: path.join(OUT, 'bridge-guest-menu.png') }); await closeAny(); return offered; });
  complete = true;
} finally { await context.close().catch(() => {}); stopRig(); }
process.exit(summary('BRIDGE_LIMITS', complete));
