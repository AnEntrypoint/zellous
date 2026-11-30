import { createRequire } from 'node:module';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { launchOptions, startDevServer, guardLive } from './rig.mjs';
import { evalPoll } from './eval-poll.mjs';

const require = createRequire(new URL('../../package.json', import.meta.url));
const { chromium } = require('playwright');
const wireweaveDir = process.env.WIREWEAVE_DIR || new URL('../../../wireweave', import.meta.url).pathname;
const { deriveRoomId } = await import(wireweaveDir + '/src/voice-room-id.js');
const { getPublicKey } = await import(wireweaveDir + '/node_modules/nostr-tools/lib/esm/pure.js');
const pubkeyOf = (hex) => getPublicKey(Uint8Array.from(hex.match(/../g).map((b) => parseInt(b, 16))));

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

const HEALTH = env.E2E_HEALTH_URL ? env.E2E_HEALTH_URL.replace(/\/$/, '') : '';
const getText = async (url) => { const r = await fetch(url, { signal: AbortSignal.timeout(10000) }); return r.text(); };
const readBridge = async () => {
  const h = JSON.parse(await getText(HEALTH + '/health'));
  const m = await getText(HEALTH + '/metrics');
  const gauge = (n) => { const x = new RegExp('^' + n + ' ([0-9.eE+-]+)', 'm').exec(m); return x ? Number(x[1]) : null; };
  const radio = h.radio || {};
  const z = (h.voiceAudio && h.voiceAudio.zellousToDiscord && h.voiceAudio.zellousToDiscord.output) || {};
  const d = (h.voiceAudio && h.voiceAudio.discordToZellous && h.voiceAudio.discordToZellous.output) || {};
  return { state: radio.state, volume: radio.config && radio.config.volume, on: radio.config && radio.config.on, failures: radio.failures, restarts: radio.restarts, lastError: radio.lastError, framesPlayed: radio.framesPlayed, zRms: z.recentRms, zPeak: z.peakRms, zHz: z.dominantHz, zAgo: z.lastAudibleAgoMs, dRms: d.recentRms, dHz: d.dominantHz, dAgo: d.lastAudibleAgoMs, playing: gauge('zdb_radio_playing'), configuredOn: gauge('zdb_radio_configured_on'), framesTotal: gauge('zdb_radio_frames_total'), restartsTotal: gauge('zdb_radio_restarts_total'), failed: gauge('zdb_radio_stream_failed') };
};
const observe = async (label, ms) => {
  if (!HEALTH) { await wait(ms); return null; }
  const rows = [];
  const t0 = Date.now();
  while (Date.now() - t0 < ms) { try { rows.push({ t: Date.now() - t0, ...(await readBridge()) }); } catch (e) { rows.push({ t: Date.now() - t0, error: e.message }); } await wait(1000); }
  const ok = rows.filter((r) => !r.error);
  const last = ok[ok.length - 1] || {};
  const tail = ok.slice(-3).map((r) => r.zRms || 0).sort((a, b) => a - b);
  const summary = { endZRms: tail.length ? tail[Math.floor(tail.length / 2)] : 0, states: [...new Set(ok.map((r) => r.state))], maxZRms: Math.max(0, ...ok.map((r) => r.zRms || 0)), maxDRms: Math.max(0, ...ok.map((r) => r.dRms || 0)), hz: last.zHz, zAgo: last.zAgo, volume: last.volume, on: last.on, playing: last.playing, framesTotal: last.framesTotal, restartsTotal: last.restartsTotal, failed: last.failed, lastError: last.lastError || null, firstStateMs: Object.fromEntries([...new Set(ok.map((r) => r.state))].map((s) => [s, ok.find((r) => r.state === s).t])) };
  stamp('bridge-after-' + label, JSON.stringify(summary));
  return summary;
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
  guardLive(serverId, 'RADIO_E2E', { external: true });
  channel = channel || '';
}
if (!BASE) dev = startDevServer(DEV_PORT);
await wait(BASE ? 0 : 2500);
const pageUrl = BASE ? BASE + '?cb=' + Date.now() : 'http://127.0.0.1:' + DEV_PORT + '/nostr-chat/?local=1&cb=' + Date.now();

const browser = await chromium.launch(launchOptions);
const cleanup = async () => { await browser.close().catch(() => {}); try { dev && dev.kill(); } catch {} try { relayServer && relayServer.close && relayServer.close(); } catch {} };

const client = async (label, keyHex) => {
  const context = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  if (relayWs !== 'real') await context.addInitScript(mapAllSockets, relayWs);
  if (keyHex) await context.addInitScript(([k, pk]) => { try { if (!localStorage.getItem('zn_sk')) { localStorage.setItem('zn_sk', k); localStorage.setItem('zn_pk', pk); } } catch {} }, [keyHex, pubkeyOf(keyHex)]);
  const page = await context.newPage();
  page.on('pageerror', (e) => console.log('RADIO_E2E pageerror ' + label + ' ' + e.message));
  await page.goto(pageUrl);
  await page.waitForFunction(() => window.appReady === true, null, { timeout: 60000 });
  await page.getByText('Continue without a backup').click({ timeout: 1500 }).catch(() => {});
  await page.evaluate(() => { window.stateSignals.setupOpen.value = false; });
  await page.locator('#frSkip').click({ timeout: 1500 }).catch(() => {});
  const pubkey = await page.evaluate(() => window.state.nostrPubkey);
  if (keyHex && pubkey !== pubkeyOf(keyHex)) throw new Error('the page did not take the supplied key (identity is ' + pubkey.slice(0, 8) + ', the key belongs to ' + pubkeyOf(keyHex).slice(0, 8) + ')');
  return { label, page, pubkey };
};

const voiceChannels = (c) => c.page.evaluate(() => (window.state.channels || []).filter((x) => /voice/.test(x.type)).map((x) => x.name));

try {
  const rawKey = fs.readFileSync(keyFile, 'utf8').trim();
  let ownerKey = rawKey;
  if (rawKey.startsWith('{')) { try { ownerKey = String(JSON.parse(rawKey).hex || '').trim(); } catch { ownerKey = ''; } }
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
  stamp('server', 'serverId=' + serverId + ' relay=' + (relayWs === 'real' ? 'the four default relays' : relayWs).replace(/^(wss?:\/\/[^/]+).*$/, '$1'));

  for (let i = 0; i < 60 && !(await voiceChannels(admin)).length; i++) await wait(500);
  let channels = await voiceChannels(admin);
  const roleEarly = await admin.page.evaluate((sid) => window.__zellous.wireweave.roles.isAdmin(sid), serverId);
  if (env.E2E_CREATE_CHANNEL === '1' && channel && !channels.includes(channel) && roleEarly) {
    stamp('create-channel', 'the server has no voice channel named ' + channel + ', creating it as the admin');
    await evalPoll(admin.page, () => window.channelManager.showCreateModal(null, null));
    await wait(400);
    await admin.page.selectOption('#ccType', 'voice');
    await admin.page.fill('#ccName', channel);
    await admin.page.locator('#ccSubmit').click();
    for (let i = 0; i < 40 && !(await voiceChannels(admin)).includes(channel); i++) await wait(500);
    channels = await voiceChannels(admin);
  }
  channel = channel || channels[0];
  step('the voice channel to configure is known', !!channel, 'channels=' + channels.join(',') + ' target=' + channel);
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
    await admin.page.locator('#frSkip').click({ timeout: 1500 }).catch(() => {});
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

  const useUi = channels.includes(channel) && env.E2E_DRIVER !== 'api';
  stamp('driver', useUi ? 'ui (the Radio pane card)' : 'api (this channel has no card in the Radio pane, so the same library call the pane uses, rooms.setRadio, is made as the admin)');
  let card = null;
  const cfg = {};
  if (!useUi) await admin.page.evaluate(async ({ sid, ch }) => { const ww = window.__zellous.wireweave; window.__rr = ww.modules.protocolFor('voice-rooms').createVoiceRooms({ relayPool: ww.pool, auth: ww.auth, roles: ww.roles }); await window.__rr.watch(sid, [ch]); }, { sid: serverId, ch: channel });
  const readCfg = async () => {
    if (!useUi) return admin.page.evaluate(({ sid, ch }) => { const c = window.__rr.radioConfig(sid, ch); return { on: c.on ? 'true' : 'false', url: c.url, name: c.name }; }, { sid: serverId, ch: channel });
    card = await openCard();
    return card.evaluate((el) => ({ on: el.querySelector('.ds-g3-tgl').getAttribute('aria-checked'), url: el.querySelector('.ds-g3-rad-url').value, name: el.querySelector('.ds-g3-rad-name').value }));
  };
  const apply = async (patch) => {
    if (!useUi) { Object.assign(cfg, patch); await admin.page.evaluate(({ sid, ch, c }) => window.__rr.setRadio(sid, ch, { ...c }), { sid: serverId, ch: channel, c: cfg }); return; }
    if (!card) card = await openCard();
    if (patch.name !== undefined) { await card.locator('.ds-g3-rad-name').fill(patch.name); await card.locator('.ds-g3-rad-name').blur(); }
    if (patch.url !== undefined) { await card.locator('.ds-g3-rad-url').fill(patch.url); await card.locator('.ds-g3-rad-url').blur(); }
    if (patch.volume !== undefined) await card.locator('.ds-g3-rad-vol').evaluate((el, v) => { el.value = String(v); el.dispatchEvent(new Event('change', { bubbles: true })); }, Math.round(patch.volume * 100));
    if (patch.on !== undefined) { const now = (await card.locator('.ds-g3-tgl').getAttribute('aria-checked')) === 'true'; if (now !== patch.on) await card.locator('.ds-g3-tgl').click(); }
  };
  await apply({ name: 'E2E Probe FM', url: streamUrl, volume: 1, on: true });
  const on = await waitEvent((e) => e.content.on === true && e.content.url === streamUrl && e.content.volume === 1, 'the admin publishes on with url, name and volume 1');
  if (on) { step('the admin publishes on with url, name and volume 1', on.content.v === 1 && on.content.name === 'E2E Probe FM' && on.s === serverId, 'eventId=' + on.id); stamp('radio-on', 'eventId=' + on.id + ' created_at=' + on.created_at + ' volume=1'); }
  const obsOn = await observe('on', HOLD_MS);
  if (obsOn) { step('bridge reports the radio playing with energy after on (volume 1)', obsOn.states.includes('playing') && obsOn.maxZRms > 0 && obsOn.maxDRms > 0, JSON.stringify({ states: obsOn.states, zRms: obsOn.maxZRms, dRms: obsOn.maxDRms, hz: obsOn.hz })); }

  await apply({ volume: 0.4 });
  const vol = await waitEvent((e) => e.content.on === true && e.content.volume === 0.4, 'the admin changes volume to 0.4 while on');
  if (vol) { step('the admin changes volume to 0.4 while on', true, 'eventId=' + vol.id); stamp('radio-volume', 'eventId=' + vol.id + ' created_at=' + vol.created_at + ' volume=0.4'); }
  const obsVol = await observe('volume-0.4', HOLD_MS);
  if (obsVol && obsOn) { const ratio = obsVol.endZRms / obsOn.endZRms; step('bridge level follows the volume change (0.4 of the volume 1 level, last three samples of each window)', ratio > 0.25 && ratio < 0.6, 'ratio=' + ratio.toFixed(2) + ' rms ' + obsOn.endZRms + ' to ' + obsVol.endZRms + ' (window maxima ' + obsOn.maxZRms + ' and ' + obsVol.maxZRms + ')'); }

  const offAt = Date.now();
  await apply({ on: false });
  const off = await waitEvent((e) => e.content.on === false && e.created_at >= (vol ? vol.created_at : 0), 'the admin turns it off');
  if (off) { step('the admin turns it off', true, 'eventId=' + off.id); stamp('radio-off', 'eventId=' + off.id + ' created_at=' + off.created_at); }
  let offMs = null;
  if (HEALTH) { for (let i = 0; i < 40; i++) { const b = await readBridge().catch(() => null); if (b && b.state === 'off' && b.playing === 0) { offMs = Date.now() - offAt; break; } await wait(250); } step('bridge stops the radio after off', offMs !== null, offMs !== null ? 'stopped ' + offMs + ' ms after the click (includes the relay trip and the poll interval)' : 'still playing'); }
  const obsOff = await observe('off', HOLD_MS);
  if (obsOff) step('bridge is silent and off while the radio is off', obsOff.states.length === 1 && obsOff.states[0] === 'off' && obsOff.playing === 0 && obsOff.zAgo > 3000, JSON.stringify({ states: obsOff.states, playing: obsOff.playing, zAgo: obsOff.zAgo }));

  const member = await client('member', null);
  await evalPoll(member.page, async (sid) => { await window.__zellous.servers.join(sid, { name: 'radio-e2e-member' }); }, serverId);
  for (let i = 0; i < 60 && !(await voiceChannels(member)).length; i++) await wait(500);
  stamp('member-identity', 'pubkey=' + member.pubkey);
  await member.page.locator('#frSkip').click({ timeout: 4000 }).catch(() => {});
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
  const obsForged = await observe('member-forged', Math.max(6000, HOLD_MS));
  if (obsForged) step('bridge ignores the member\'s forged radio event', obsForged.states.length === 1 && obsForged.states[0] === 'off' && obsForged.playing === 0, JSON.stringify({ states: obsForged.states, on: obsForged.on, playing: obsForged.playing }));
  const shown = await readCfg();
  step('the admin client ignores the member\'s forged radio event', shown.on === 'false' && shown.url === streamUrl && shown.name === 'E2E Probe FM', JSON.stringify({ on: shown.on, name: shown.name }));

  await apply({ on: true });
  const again = await waitEvent((e) => e.content.on === true && e.content.volume === 0.4 && e.created_at > (off ? off.created_at : 0), 'the admin turns it on again at volume 0.4');
  if (again) { step('the admin turns it on again at volume 0.4', true, 'eventId=' + again.id); stamp('radio-on-again', 'eventId=' + again.id + ' created_at=' + again.created_at + ' volume=0.4'); }
  const obsAgain = await observe('on-again', HOLD_MS);
  if (obsAgain) step('bridge plays again after on at volume 0.4', obsAgain.states.includes('playing') && obsAgain.maxZRms > 0, JSON.stringify({ states: obsAgain.states, zRms: obsAgain.maxZRms, hz: obsAgain.hz }));
  await apply({ on: false });
  const last = await waitEvent((e) => e.content.on === false && again && e.created_at > again.created_at, 'the admin leaves the radio off at the end');
  if (last) { step('the admin leaves the radio off at the end', true, 'eventId=' + last.id); stamp('radio-off-final', 'eventId=' + last.id + ' created_at=' + last.created_at); }
  if (HEALTH) { await wait(3000); const fin = await readBridge().catch(() => null); if (fin) step('bridge ends off with no process left playing', fin.state === 'off' && fin.playing === 0, JSON.stringify({ state: fin.state, playing: fin.playing, restartsTotal: fin.restartsTotal, failed: fin.failed })); }
  if (selfTestNote) console.log('RADIO_E2E self test only: no bridge was involved, so nothing here shows audio.');
} catch (e) {
  step('run completed', false, e.message);
}
await cleanup();
console.log(failures.length ? 'RADIO_E2E_FAIL ' + failures.length : 'RADIO_E2E_OK');
process.exit(failures.length ? 1 : 0);
