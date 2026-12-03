import { createRequire } from 'node:module';
import net from 'node:net';
import { launchOptions, remapWebSockets, startDevServer } from './rig.mjs';
import { waitFor } from './wait-for.mjs';
const require = createRequire(new URL('../../package.json', import.meta.url));
const { chromium } = require('playwright');
const wireweaveDir = process.env.WIREWEAVE_DIR || new URL('../../../wireweave', import.meta.url).pathname;
const toolDir = new URL('../../../wireweave', import.meta.url).pathname;
const { generateSecretKey, getPublicKey, finalizeEvent, nip19 } = createRequire(toolDir + '/package.json')('nostr-tools');
const { WebSocketServer, WebSocket } = await import(toolDir + '/node_modules/ws/wrapper.mjs');
const { EphemeralRelay } = await import(toolDir + '/src/ephemeral-relay.js');
const { deriveRoomId } = await import(toolDir + '/src/voice-room-id.js');
const { hexChannelId } = await import(toolDir + '/src/channel-hex.js');
const freePort = () => new Promise((resolve) => { const s = net.createServer(); s.listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => resolve(p)); }); });

const devPort = await freePort();
const relayPort = await freePort();
const relay = new EphemeralRelay({ WebSocketServer, port: relayPort });
const dev = startDevServer(devPort, { env: { WIREWEAVE_DIR: wireweaveDir } });
const APP = 'http://127.0.0.1:' + devPort + '/nostr-chat/?local=1';
let browser;
let at = 'start';
const pages = [];
const failed = [];
const check = (name, ok, detail) => { console.log((ok ? 'ok    ' : 'FAIL  ') + name + (detail ? '  ' + detail : '')); if (!ok) failed.push(name); };
const eventually = (fn, ms = 15000) => waitFor(fn, { timeout: ms, interval: 200, what: 'condition' }).then(() => true, () => false);
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

const bridge = generateSecretKey();
const stranger = generateSecretKey();
const bridgeKey = getPublicKey(bridge);
const withRelay = async (fn) => {
  const ws = new WebSocket('ws://127.0.0.1:' + relayPort);
  await new Promise((resolve, reject) => { ws.once('open', resolve); ws.once('error', reject); });
  try { return await fn(ws); } finally { ws.close(); }
};
const answerOf = (ws, send, done) => new Promise((resolve, reject) => {
  const timer = setTimeout(() => reject(new Error('the relay did not answer')), 10000);
  ws.on('message', (raw) => { const out = done(JSON.parse(String(raw))); if (out !== undefined) { clearTimeout(timer); resolve(out); } });
  ws.send(JSON.stringify(send));
});
const publish = (event) => withRelay((ws) => answerOf(ws, ['EVENT', event], (m) => (m[0] === 'OK' ? m : undefined)));
const stored = (filter) => withRelay((ws) => { const seen = []; return answerOf(ws, ['REQ', 'w', filter], (m) => { if (m[0] === 'EVENT') seen.push(m[2]); return m[0] === 'EOSE' ? seen : undefined; }); });
let clock = Math.floor(Date.now() / 1000);
const stamp = () => (clock = Math.max(clock + 1, Math.floor(Date.now() / 1000)));
const record = (key, d, sid, content) => publish(finalizeEvent({ kind: 30078, created_at: stamp(), tags: [['d', d], ['s', sid]], content: JSON.stringify(content) }, key));

const guest = (id, name) => ({ id, name, avatar: '', selfMute: false, selfDeaf: false, since: Date.now() });
const limits = { v: 1, moderation: { zellousUsers: { serverMute: 'not-forwarded-to-discord', serverDeafen: 'no-audio-from-the-bridge', disconnect: 'not-forwarded-until-they-rejoin', move: 'not-forwarded-until-they-rejoin' } }, hub: { bridgeIsHub: false }, discord: { sentKbps: 64, stereo: true, packetMs: 20 } };
const bridgedList = { categories: [{ id: 'dc-cat', name: 'FROM DISCORD', position: 0 }], channels: [
  { id: 'dc-lobby', name: 'discord-lobby', type: 'text', categoryId: 'dc-cat', position: 0 },
  { id: 'general', name: 'hijacked', type: 'text', categoryId: 'dc-cat', position: 1 }] };

const open = async (query = '') => {
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const page = await context.newPage();
  page.errs = [];
  page.on('pageerror', (e) => page.errs.push(e.message));
  await page.addInitScript(remapWebSockets, relayPort);
  await page.goto(APP + query);
  await page.waitForFunction(() => window.appReady === true, null, { timeout: 45000 });
  await page.locator('#frSkip').click({ timeout: 8000 }).catch(() => {});
  pages.push(page);
  return page;
};
const join = async (sid) => {
  const page = await open('&room=' + encodeURIComponent(sid));
  await page.locator('#serverJoinPreviewModal button', { hasText: /join/i }).last().click();
  await page.waitForTimeout(1500);
  await page.getByRole('button', { name: 'Skip setup' }).click({ timeout: 4000 }).catch(() => {});
  await page.waitForFunction((s) => window.state.currentServerId === s && (window.state.channels || []).some((c) => c.name === 'general'), sid, { timeout: 20000 });
  return page;
};
const channelRow = (page, id) => page.locator('.ca-rail-channels a[data-channel="' + id + '"]');
const channelNames = (page) => page.locator('.ca-rail-channels a[data-channel]').allInnerTexts().then((list) => list.map((t) => t.replace(/\s+/g, ' ').trim()));
const guests = (page) => page.locator('.ca-rail-channels .vu[data-via=discord]').allInnerTexts().then((list) => list.join(' | '));
const talking = (page) => page.locator('.ca-rail-channels .vu.talk[data-via=discord]').count();
const limitsShown = async (page) => {
  await page.keyboard.press('Escape');
  await page.locator('.ds-g3-ibtn[aria-label="user settings"]').first().click();
  await page.locator('.ds-g3-set').waitFor({ timeout: 8000 });
  await page.locator('.ds-g3-set').getByText(/Voice & Audio/i).first().click();
  await wait(800);
  const shown = await page.locator('[data-voice-section=bridge]').count();
  const text = shown ? await page.locator('[data-voice-section=bridge]').innerText() : '';
  await page.keyboard.press('Escape');
  await page.locator('.ds-g3-set').waitFor({ state: 'detached', timeout: 5000 }).catch(() => {});
  return text;
};
const serverMenu = async (page, label) => {
  await page.locator('.ca-rail-servers a[aria-label="Mirror"]').first().click({ button: 'right' });
  await page.locator('.ds-ep-ctxmenu .ds-ep-ctxmenu-item', { has: page.locator('.ds-ep-ctxmenu-label', { hasText: new RegExp('^' + label + '$') }) }).click({ timeout: 6000 });
};
const menuLabels = async (page, id) => {
  await page.keyboard.press('Escape');
  await channelRow(page, id).click({ button: 'right' });
  await page.locator('.ds-ep-ctxmenu').waitFor({ timeout: 5000 });
  const out = { items: await page.locator('.ds-ep-ctxmenu-label').allInnerTexts(), notes: (await page.locator('.ds-ep-ctxmenu-note').allInnerTexts()).join(' ') };
  await page.keyboard.press('Escape');
  return out;
};

try {
  await waitFor(() => fetch(APP).then((r) => r.ok).catch(() => false), { timeout: 15000, interval: 100, what: 'dev server up' });
  browser = await chromium.launch({ ...launchOptions, args: [...launchOptions.args, '--mute-audio'] });
  at = 'create server';
  const A = await open();
  await A.locator('.ca-rail-server-add:visible').first().click();
  const box = A.getByRole('dialog', { name: /Create a server/i });
  await box.locator('input[type=text], input:not([type])').first().fill('Mirror');
  await box.getByRole('button', { name: 'Create', exact: true }).click();
  await A.waitForFunction(() => (window.state.servers || []).some((s) => s.id === window.state.currentServerId && s.name === 'Mirror') && (window.state.channels || []).some((c) => c.name === 'general'), null, { timeout: 20000 });
  const sid = await A.evaluate(() => window.state.currentServerId);
  const voice = await A.evaluate(() => window.state.channels.find((c) => c.type === 'voice').name);
  const roomId = await deriveRoomId(sid, voice);
  await channelRow(A, 'general').click();
  at = 'member joins';
  const B = await join(sid);
  await channelRow(B, 'general').click();
  await wait(1500);

  at = 'before the role';
  const say = async (key, name) => {
    await record(key, 'zellous-channels-bridge:' + sid, sid, bridgedList);
    await record(key, 'zellous-voice-guests:' + roomId, sid, { v: 1, ts: Date.now(), guests: [guest('111111111111111111', name)] });
    await record(key, 'zellous-voice-bridge-limits:' + roomId, sid, limits);
  };
  await say(bridge, 'Dana');
  await say(stranger, 'Mallory');
  await wait(3000);
  check('control: without the role nothing the bridge key publishes shows', (await channelRow(A, 'dc-lobby').count()) === 0 && (await guests(A)) === '' && (await guests(B)) === '');
  check('control: and voice settings claim nothing about a bridge', (await limitsShown(A)) === '');

  at = 'give the role';
  await serverMenu(A, 'Bridge keys');
  const dialog = A.locator('#bridgeKeysModal');
  await dialog.getByLabel('Bridge public key').fill('not a key');
  await dialog.getByRole('button', { name: 'Give the Bridge role' }).click();
  check('a malformed key is refused', (await dialog.locator('[data-pubkey]').count()) === 0);
  await dialog.getByLabel('Bridge public key').fill(nip19.npubEncode(bridgeKey));
  await dialog.getByRole('button', { name: 'Give the Bridge role' }).click();
  await dialog.locator('[data-pubkey="' + bridgeKey + '"]').waitFor({ timeout: 8000 });
  await A.screenshot({ path: (process.env.OUT_DIR || '.') + '/bridge-keys.png' });
  await dialog.getByRole('button', { name: 'Close' }).click();

  at = 'accepted';
  for (const [who, page] of [['owner', A], ['member', B]]) {
    check(who + ' sees the bridged channel, marked as bridged', await eventually(async () => (await channelRow(page, 'dc-lobby').count()) === 1) && /published by the bridge/.test(await channelRow(page, 'dc-lobby').getAttribute('aria-label')) && /bridge$/.test((await channelRow(page, 'dc-lobby').innerText()).trim()), (await channelNames(page)).join(' | '));
    check(who + ' sees the roster from the bridge key and not the stranger\u2019s', await eventually(async () => /Dana/.test(await guests(page))) && !/Mallory/.test(await guests(page)), await guests(page));
  }
  check('the bridged list cannot rename or take over an owner channel', /^general/.test((await channelRow(A, 'general').innerText()).trim()) && (await channelRow(A, 'general').count()) === 1 && !(await channelNames(A)).some((n) => /hijacked/.test(n)));
  const text = await limitsShown(A);
  check('voice settings now show the limits the bridge key published', /Their voice is not sent to Discord/.test(text) && /key the owner gave the Bridge role/.test(text), text.slice(0, 120).replace(/\n/g, ' | '));

  at = 'speaking edge';
  const edge = (key, on) => publish(finalizeEvent({ kind: 20043, created_at: Math.floor(Date.now() / 1000), tags: [['r', roomId], ['u', '111111111111111111'], ['s', on ? '1' : '0'], ['ms', String(Date.now())]], content: '' }, key));
  await edge(stranger, true);
  await wait(1000);
  check('control: a stranger cannot mark the guest as speaking', (await talking(B)) === 0);
  await edge(bridge, true);
  check('the bridge key marks the guest as speaking', await eventually(async () => (await talking(B)) === 1, 5000));

  at = 'bridged channel use';
  const menu = await menuLabels(A, 'dc-lobby');
  const own = await menuLabels(A, 'general');
  check('the owner is not offered rename, settings or delete on it', !menu.items.some((t) => /^(Rename|Channel settings|Delete channel)$/.test(t)) && /Published by the bridge/.test(menu.notes), menu.items.join(', '));
  check('control: their own channel still offers them', ['Rename', 'Channel settings', 'Delete channel'].every((t) => own.items.includes(t)), own.items.join(', '));
  await publish(finalizeEvent({ kind: 42, created_at: Math.floor(Date.now() / 1000), tags: [['e', await hexChannelId('dc-lobby', sid), '', 'root']], content: 'carried over from discord' }, stranger));
  await channelRow(B, 'dc-lobby').click();
  check('a message in the bridged channel is read there', await B.locator('.ds-g3-msg', { hasText: 'carried over from discord' }).first().waitFor({ timeout: 12000 }).then(() => true, () => false));

  at = 'owner edits';
  await serverMenu(A, 'Create channel');
  await A.locator('.modal-overlay.open input[type=text], .modal-overlay.open input:not([type])').first().fill('owners-own');
  await A.locator('.modal-overlay.open input[type=text], .modal-overlay.open input:not([type])').first().press('Enter');
  await eventually(async () => (await channelNames(A)).some((n) => /owners-own/.test(n)));
  await wait(1500);
  const lists = await stored({ kinds: [30078], '#d': ['zellous-channels:' + sid] });
  const newest = JSON.parse(lists.sort((a, b) => b.created_at - a.created_at)[0].content);
  check('the owner\u2019s own list never takes in bridged entries', newest.channels.some((c) => c.name === 'owners-own') && !newest.channels.some((c) => c.id === 'dc-lobby') && !newest.categories.some((c) => c.id === 'dc-cat'), newest.channels.map((c) => c.id).join());
  check('and the bridged channel stays beside it', (await channelRow(A, 'dc-lobby').count()) === 1);

  at = 'fresh load';
  const C = await join(sid);
  check('someone who joins later gets the bridged channel and the roster', await eventually(async () => (await channelRow(C, 'dc-lobby').count()) === 1 && /Dana/.test(await guests(C))), (await channelNames(C)).join(' | '));

  at = 'remove the role';
  await serverMenu(A, 'Bridge keys');
  await A.locator('#bridgeKeysModal [data-pubkey="' + bridgeKey + '"] button').click();
  await A.getByText('No key holds the Bridge role.').waitFor({ timeout: 8000 });
  await A.locator('#bridgeKeysModal').getByRole('button', { name: 'Close' }).click();
  for (const [who, page] of [['owner', A], ['member', B]]) {
    check('removing the role drops the channel and roster for the ' + who, await eventually(async () => (await channelRow(page, 'dc-lobby').count()) === 0 && (await guests(page)) === ''), (await channelNames(page)).join(' | ') + ' / ' + (await guests(page)));
  }
  await say(bridge, 'Dana again');
  await wait(3000);
  check('and what that key publishes afterwards is ignored', (await channelRow(B, 'dc-lobby').count()) === 0 && (await guests(B)) === '' && (await limitsShown(A)) === '');
  const errs = pages.flatMap((p) => p.errs);
  check('no page errors', errs.length === 0, errs.slice(0, 3).join(' | '));
} catch (e) {
  check('harness', false, at + ': ' + String(e && e.message).split('\n').slice(0, 6).join(' / '));
  for (let i = 0; i < pages.length; i++) await pages[i].screenshot({ path: (process.env.OUT_DIR || '.') + '/br-' + i + '.png' }).catch(() => {});
}
console.log(failed.length ? 'BRIDGE_ROLE_FAIL ' + failed.length : 'BRIDGE_ROLE_OK');
try { await browser?.close(); } catch {}
try { dev.kill(); } catch {}
process.exit(failed.length ? 1 : 0);
