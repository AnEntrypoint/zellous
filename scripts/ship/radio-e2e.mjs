import { createRequire } from 'node:module';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { launchOptions, startDevServer } from './rig.mjs';
import { evalPoll } from './eval-poll.mjs';

const require = createRequire(new URL('../../package.json', import.meta.url));
const { chromium } = require('playwright');
const wireweaveDir = process.env.WIREWEAVE_DIR || new URL('../../../wireweave', import.meta.url).pathname;
const { deriveRoomId } = await import(wireweaveDir + '/src/voice-room-id.js');

const env = process.env;
const SELF_TEST = env.E2E_SELF_TEST === '1';
const HOLD_MS = Number(env.E2E_HOLD_MS || 8000);
const BASE = env.WITNESS_BASE || '';
const DEV_PORT = Number(env.E2E_DEV_PORT || 5350);
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const failures = [];
const step = (name, ok, detail) => { console.log('RADIO_E2E ' + (ok ? 'ok   ' : 'FAIL ') + name + (detail ? ' ' + detail : '')); if (!ok) failures.push(name); };
const stamp = (name, detail) => console.log('RADIO_E2E at=' + new Date().toISOString() + ' step=' + name + (detail ? ' ' + detail : ''));

const mapAllSockets = (target) => {
  const W = window.WebSocket;
  window.WebSocket = function (url, protocols) { return new W(target, protocols); };
  window.WebSocket.prototype = W.prototype;
  Object.assign(window.WebSocket, { CONNECTING: 0, OPEN: 1, CLOSING: 2, CLOSED: 3 });
};

const need = (name) => { if (!env[name]) { console.log('RADIO_E2E_NOT_RUN: set ' + name + '. Required inputs: E2E_RELAY (ws:// or wss:// of the probe relay), E2E_SERVER_ID, E2E_STREAM_URL (the test MP3 stream), OWNER_KEY_FILE (path to a file holding the owner key as 64 hex characters; the value is never printed). Optional: E2E_CHANNEL (voice channel name, default the first), E2E_HOLD_MS (pause between steps for the bridge side to observe, default 8000), WITNESS_BASE (a deployed page URL; needs a wss:// relay), CHROME_EXE. E2E_SELF_TEST=1 runs everything against a local relay with no bridge.'); process.exit(0); } return env[name]; };

let relayServer = null;
let dev = null;
let relayWs = env.E2E_RELAY || '';
let serverId = env.E2E_SERVER_ID || '';
let streamUrl = env.E2E_STREAM_URL || '';
let keyFile = env.OWNER_KEY_FILE || '';
let channel = env.E2E_CHANNEL || '';
let selfTestNote = false;

if (SELF_TEST) {
  const { WebSocketServer } = await import(wireweaveDir + '/node_modules/ws/wrapper.mjs');
  const { EphemeralRelay } = await import(wireweaveDir + '/src/ephemeral-relay.js');
  const { generateSecretKey } = await import(wireweaveDir + '/node_modules/nostr-tools/lib/esm/pure.js');
  relayServer = new EphemeralRelay({ WebSocketServer, port: 7651 });
  relayWs = 'ws://127.0.0.1:7651';
  streamUrl = streamUrl || 'http://127.0.0.1:9/probe.mp3';
  keyFile = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'radio-e2e-')), 'owner.key');
  fs.writeFileSync(keyFile, Buffer.from(generateSecretKey()).toString('hex'), { mode: 0o600 });
  selfTestNote = true;
} else {
  need('E2E_RELAY'); need('E2E_SERVER_ID'); need('E2E_STREAM_URL'); need('OWNER_KEY_FILE');
}
if (!BASE) dev = startDevServer(DEV_PORT);
await wait(BASE ? 0 : 2500);
const pageUrl = BASE ? BASE + '?cb=' + Date.now() : 'http://127.0.0.1:' + DEV_PORT + '/nostr-chat/?local=1&cb=' + Date.now();

const browser = await chromium.launch(launchOptions);
const cleanup = async () => { await browser.close().catch(() => {}); try { dev && dev.kill(); } catch {} try { relayServer && relayServer.close && relayServer.close(); } catch {} };

const client = async (label, keyHex) => {
  const context = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  await context.addInitScript(mapAllSockets, relayWs);
  if (keyHex) await context.addInitScript((k) => { try { if (!localStorage.getItem('zn_sk')) localStorage.setItem('zn_sk', k); } catch {} }, keyHex);
  const page = await context.newPage();
  page.on('pageerror', (e) => console.log('RADIO_E2E pageerror ' + label + ' ' + e.message));
  await page.goto(pageUrl);
  await page.waitForFunction(() => window.appReady === true, null, { timeout: 60000 });
  await page.getByText('Continue without a backup').click({ timeout: 1500 }).catch(() => {});
  await page.evaluate(() => { window.stateSignals.setupOpen.value = false; });
  await page.locator('#frSkip').click({ timeout: 1500 }).catch(() => {});
  const pubkey = await page.evaluate(() => window.state.nostrPubkey);
  return { label, page, pubkey };
};

const voiceChannels = (c) => c.page.evaluate(() => (window.state.channels || []).filter((x) => /voice/.test(x.type)).map((x) => x.name));

try {
  const ownerKey = fs.readFileSync(keyFile, 'utf8').trim();
  if (!/^[0-9a-f]{64}$/i.test(ownerKey)) { console.log('RADIO_E2E_NOT_RUN: OWNER_KEY_FILE must hold 64 hex characters'); await cleanup(); process.exit(0); }
  const admin = await client('admin', ownerKey);
  stamp('admin-identity', 'pubkey=' + admin.pubkey);

  if (SELF_TEST) {
    serverId = await evalPoll(admin.page, async () => { await window.__zellous.servers.create('radio-e2e-' + Date.now().toString(36)); return window.state.currentServerId; });
    await wait(3000);
    await evalPoll(admin.page, () => window.channelManager.showCreateModal(null, null));
    await wait(400);
    await admin.page.selectOption('#ccType', 'voice');
    await admin.page.fill('#ccName', 'voice-one');
    await admin.page.locator('#ccSubmit').click();
    await wait(4000);
  } else {
    await evalPoll(admin.page, async (sid) => { await window.__zellous.servers.join(sid, { name: 'radio-e2e' }); }, serverId);
  }
  stamp('server', 'serverId=' + serverId + ' relay=' + relayWs.replace(/^(wss?:\/\/[^/]+).*$/, '$1'));

  for (let i = 0; i < 60 && !(await voiceChannels(admin)).length; i++) await wait(500);
  const channels = await voiceChannels(admin);
  channel = channel || channels[0];
  step('the server has a voice channel to configure', !!channel && channels.includes(channel), 'channels=' + channels.join(','));
  if (!channel) throw new Error('no voice channel');
  const role = await admin.page.evaluate((sid) => { const ww = window.__zellous.wireweave; return { admin: ww.roles.isAdmin(sid), owner: ww.roles.isOwner(sid) }; }, serverId);
  step('the supplied key is the creator or an admin of that server', role.admin, JSON.stringify(role));
  if (!role.admin) throw new Error('the key is not an admin of the server');

  const roomId = await deriveRoomId(serverId, channel);
  const d = 'zellous-radio:' + roomId;
  stamp('room', 'channel=' + channel + ' roomId=' + roomId + ' d=' + d);

  const capture = (c) => c.page.evaluate(({ d }) => {
    window.__radioEvents = [];
    window.__zellous.wireweave.pool.subscribe('radio-e2e', [{ kinds: [30078], '#d': [d], limit: 50 }], (e) => window.__radioEvents.push({ id: e.id, pubkey: e.pubkey, created_at: e.created_at, tags: e.tags, content: e.content }));
  }, { d });
  await capture(admin);
  await wait(1500);

  const openCard = async () => {
    await admin.page.locator('.ds-g3-set-close').click({ timeout: 1000 }).catch(() => {});
    await admin.page.locator('.ds-g3-ibtn[aria-label="user settings"]').click();
    await admin.page.waitForSelector('.ds-g3-set');
    await admin.page.locator('.ds-g3-set-nav p', { hasText: 'Radio' }).click();
    const card = admin.page.locator('.ds-g3-rad-card[data-channel="' + channel + '"]');
    await card.waitFor({ timeout: 10000 });
    return card;
  };
  const events = () => admin.page.evaluate((pk) => window.__radioEvents.filter((e) => e.pubkey === pk).sort((a, b) => a.created_at - b.created_at || (a.id < b.id ? -1 : 1)).map((e) => ({ id: e.id, created_at: e.created_at, s: (e.tags.find((t) => t[0] === 's') || [])[1], content: JSON.parse(e.content) })), admin.pubkey);
  const waitEvent = async (pred, what) => { for (let i = 0; i < 40; i++) { const list = await events(); const hit = list.reverse().find(pred); if (hit) return hit; await wait(300); } step(what, false, 'no matching event'); return null; };

  let card = await openCard();
  await card.locator('.ds-g3-rad-name').fill('E2E Probe FM');
  await card.locator('.ds-g3-rad-name').blur();
  await card.locator('.ds-g3-rad-url').fill(streamUrl);
  await card.locator('.ds-g3-rad-url').blur();
  await card.locator('.ds-g3-rad-vol').evaluate((el) => { el.value = '100'; el.dispatchEvent(new Event('change', { bubbles: true })); });
  await card.locator('.ds-g3-tgl').click();
  const on = await waitEvent((e) => e.content.on === true && e.content.url === streamUrl && e.content.volume === 1, 'the admin publishes on with url, name and volume 1');
  if (on) { step('the admin publishes on with url, name and volume 1', on.content.v === 1 && on.content.name === 'E2E Probe FM' && on.s === serverId, 'eventId=' + on.id); stamp('radio-on', 'eventId=' + on.id + ' created_at=' + on.created_at + ' volume=1'); }
  await wait(HOLD_MS);

  await card.locator('.ds-g3-rad-vol').evaluate((el) => { el.value = '40'; el.dispatchEvent(new Event('change', { bubbles: true })); });
  const vol = await waitEvent((e) => e.content.on === true && e.content.volume === 0.4, 'the admin changes volume to 0.4 while on');
  if (vol) { step('the admin changes volume to 0.4 while on', true, 'eventId=' + vol.id); stamp('radio-volume', 'eventId=' + vol.id + ' created_at=' + vol.created_at + ' volume=0.4'); }
  await wait(HOLD_MS);

  await card.locator('.ds-g3-tgl').click();
  const off = await waitEvent((e) => e.content.on === false && e.created_at >= (vol ? vol.created_at : 0), 'the admin turns it off');
  if (off) { step('the admin turns it off', true, 'eventId=' + off.id); stamp('radio-off', 'eventId=' + off.id + ' created_at=' + off.created_at); }
  await wait(HOLD_MS);

  const member = await client('member', null);
  await evalPoll(member.page, async (sid) => { await window.__zellous.servers.join(sid, { name: 'radio-e2e-member' }); }, serverId);
  for (let i = 0; i < 60 && !(await voiceChannels(member)).length; i++) await wait(500);
  stamp('member-identity', 'pubkey=' + member.pubkey);
  await member.page.locator('.ds-g3-ibtn[aria-label="user settings"]').click();
  await member.page.waitForSelector('.ds-g3-set');
  const nav = await member.page.evaluate(() => [...document.querySelectorAll('.ds-g3-set-nav p')].map((x) => x.textContent.trim()));
  step('the member does not see the Radio pane', !nav.includes('Radio'), 'panes=' + nav.filter((n) => /Radio|Soundboard/.test(n)).join(','));
  await member.page.locator('.ds-g3-set-close').click();
  const refusal = await member.page.evaluate(async ({ sid, channel }) => {
    const ww = window.__zellous.wireweave;
    const rooms = ww.modules.protocolFor('voice-rooms').createVoiceRooms({ relayPool: ww.pool, auth: ww.auth, roles: ww.roles });
    try { await rooms.setRadio(sid, channel, { on: true, url: 'http://127.0.0.1:9/member.mp3', volume: 1, name: 'member radio' }); return 'accepted'; } catch (e) { return e.message; }
  }, { sid: serverId, channel });
  step('the client refuses a member changing the radio', /Only an admin/.test(refusal), '"' + refusal + '"');
  const forged = await member.page.evaluate(async ({ sid, d }) => {
    const ww = window.__zellous.wireweave;
    const sig = await ww.auth.sign({ kind: 30078, created_at: Math.floor(Date.now() / 1000) + 2, tags: [['d', d], ['s', sid]], content: JSON.stringify({ v: 1, on: true, url: 'http://127.0.0.1:9/member.mp3', name: 'Member FM', volume: 1 }) });
    ww.pool.publish(sig);
    return sig.id;
  }, { sid: serverId, d });
  stamp('member-forged-radio', 'eventId=' + forged + ' signer=member (the bridge must ignore it)');
  await wait(Math.max(4000, HOLD_MS));
  card = await openCard();
  const shown = await card.evaluate((el) => ({ on: el.querySelector('.ds-g3-tgl').getAttribute('aria-checked'), url: el.querySelector('.ds-g3-rad-url').value, name: el.querySelector('.ds-g3-rad-name').value }));
  step('the admin client ignores the member\'s forged radio event', shown.on === 'false' && shown.url === streamUrl && shown.name === 'E2E Probe FM', JSON.stringify({ on: shown.on, name: shown.name }));

  await card.locator('.ds-g3-tgl').click();
  const again = await waitEvent((e) => e.content.on === true && e.content.volume === 0.4 && e.created_at > (off ? off.created_at : 0), 'the admin turns it on again at volume 0.4');
  if (again) { step('the admin turns it on again at volume 0.4', true, 'eventId=' + again.id); stamp('radio-on-again', 'eventId=' + again.id + ' created_at=' + again.created_at + ' volume=0.4'); }
  await wait(HOLD_MS);
  await card.locator('.ds-g3-tgl').click();
  const last = await waitEvent((e) => e.content.on === false && again && e.created_at > again.created_at, 'the admin leaves the radio off at the end');
  if (last) { step('the admin leaves the radio off at the end', true, 'eventId=' + last.id); stamp('radio-off-final', 'eventId=' + last.id + ' created_at=' + last.created_at); }
  if (selfTestNote) console.log('RADIO_E2E self test only: no bridge was involved, so nothing here shows audio.');
} catch (e) {
  step('run completed', false, e.message);
}
await cleanup();
console.log(failures.length ? 'RADIO_E2E_FAIL ' + failures.length : 'RADIO_E2E_OK');
process.exit(failures.length ? 1 : 0);
