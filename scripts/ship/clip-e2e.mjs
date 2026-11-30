import { createRequire } from 'node:module';
import fs from 'node:fs';
import { launchOptions, startDevServer, guardLive } from './rig.mjs';
import { evalPoll } from './eval-poll.mjs';

const require = createRequire(new URL('../../package.json', import.meta.url));
const { chromium } = require('playwright');
const wireweaveDir = process.env.WIREWEAVE_DIR || new URL('../../../wireweave', import.meta.url).pathname;
const { getPublicKey } = await import(wireweaveDir + '/node_modules/nostr-tools/lib/esm/pure.js');
const pubkeyOf = (hex) => getPublicKey(Uint8Array.from(hex.match(/../g).map((b) => parseInt(b, 16))));

const env = process.env;
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const failures = [];
const step = (name, ok, detail) => { console.log('CLIP_E2E ' + (ok ? 'ok   ' : 'FAIL ') + name + (detail ? ' ' + detail : '')); if (!ok) failures.push(name); };
const info = (name, detail) => console.log('CLIP_E2E info ' + name + ' ' + detail);
for (const n of ['E2E_SERVER_ID', 'E2E_CHANNEL', 'OWNER_KEY_FILE', 'E2E_HEALTH_URL']) if (!env[n]) { console.log('CLIP_E2E_NOT_RUN: set E2E_SERVER_ID, E2E_CHANNEL (the room the bridge serves), OWNER_KEY_FILE (a key that is allowed to upload, JSON with hex or 64 hex characters, never printed) and E2E_HEALTH_URL (the bridge health base url). The room must be reachable with the default relays. Optional: E2E_REFUSED=0 to skip the refused-play phase, CHROME_EXE.'); process.exit(0); }
guardLive(env.E2E_SERVER_ID, 'CLIP_E2E', { external: true });
const serverId = env.E2E_SERVER_ID; const channel = env.E2E_CHANNEL; const HEALTH = env.E2E_HEALTH_URL.replace(/\/$/, '');
const raw = fs.readFileSync(env.OWNER_KEY_FILE, 'utf8').trim();
const keyHex = raw.startsWith('{') ? String(JSON.parse(raw).hex || '').trim() : raw;
if (!/^[0-9a-f]{64}$/i.test(keyHex)) { console.log('CLIP_E2E_NOT_RUN: OWNER_KEY_FILE must hold 64 hex characters'); process.exit(0); }
const HZ = 1500;
const getJson = async (url) => (await fetch(url, { signal: AbortSignal.timeout(10000) })).json();
const keysOf = (h) => Object.keys(h.voiceAudio.zellousToDiscord.perSource || {}).sort();
const bridge = async () => {
  const h = await getJson(HEALTH + '/health');
  const z = h.voiceAudio.zellousToDiscord; const d = h.voiceAudio.discordToZellous;
  return { keys: keysOf(h), z: { rms: z.output.recentRms, peak: z.output.peakRms, hz: z.output.dominantHz, ago: z.output.lastAudibleAgoMs, sources: z.sources, perSource: Object.keys(z.perSource || {}).length, limited: z.limiter.limitedFrames, peakOut: z.limiter.peakOut, minGain: z.limiter.minGain }, d: { rms: d.output.recentRms, hz: d.output.dominantHz, sources: d.sources }, bridgePubkey: h.zellousVoiceBridge && h.zellousVoiceBridge.pubkey, peers: h.zellousVoiceBridge && h.zellousVoiceBridge.peers };
};
const sample = async (ms, every = 250) => { const rows = []; const t0 = Date.now(); while (Date.now() - t0 < ms) { try { rows.push({ t: Date.now() - t0, ...(await bridge()) }); } catch (e) { rows.push({ t: Date.now() - t0, error: e.message }); } await wait(every); } return rows.filter((r) => !r.error); };
const peak = (rows) => rows.reduce((b, r) => (r.z.rms > (b ? b.z.rms : -1) ? r : b), null);
const wavBytes = (hz, seconds, rate = 48000, amp = 0.3) => { const n = Math.round(rate * seconds); const b = Buffer.alloc(44 + n * 2); b.write('RIFF', 0); b.writeUInt32LE(36 + n * 2, 4); b.write('WAVEfmt ', 8); b.writeUInt32LE(16, 16); b.writeUInt16LE(1, 20); b.writeUInt16LE(1, 22); b.writeUInt32LE(rate, 24); b.writeUInt32LE(rate * 2, 28); b.writeUInt16LE(2, 32); b.writeUInt16LE(16, 34); b.write('data', 36); b.writeUInt32LE(n * 2, 40); for (let i = 0; i < n; i++) b.writeInt16LE(Math.round(Math.sin(2 * Math.PI * hz * i / rate) * amp * 32767), 44 + i * 2); return [...b]; };

const dev = startDevServer(5352);
await wait(2500);
const browser = await chromium.launch({ ...launchOptions, args: [...launchOptions.args, '--autoplay-policy=no-user-gesture-required', '--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream'] });
const clients = [];
const cleanup = async () => { for (const c of clients) await c.page.evaluate(() => window.nostrVoice.disconnect()).catch(() => {}); await wait(1500); await browser.close().catch(() => {}); try { dev.kill(); } catch {} };
const client = async (label, hex) => {
  const context = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  await context.grantPermissions(['microphone']).catch(() => {});
  if (hex) await context.addInitScript(([k, pk]) => { try { if (!localStorage.getItem('zn_sk')) { localStorage.setItem('zn_sk', k); localStorage.setItem('zn_pk', pk); } } catch {} }, [hex, pubkeyOf(hex)]);
  const page = await context.newPage();
  await page.goto('http://127.0.0.1:5352/nostr-chat/?local=1&cb=' + Date.now());
  await page.waitForFunction(() => window.appReady === true, null, { timeout: 60000 });
  await page.getByText('Continue without a backup').click({ timeout: 1500 }).catch(() => {});
  await page.evaluate(() => { window.stateSignals.setupOpen.value = false; });
  await page.locator('#frSkip').click({ timeout: 1500 }).catch(() => {});
  const pubkey = await page.evaluate(() => window.state.nostrPubkey);
  if (hex && pubkey !== pubkeyOf(hex)) throw new Error('the page did not take the supplied key');
  await evalPoll(page, async (sid) => { await window.__zellous.servers.join(sid, { name: 'clip-e2e' }); }, serverId);
  const made = { label, page, pubkey };
  clients.push(made);
  return made;
};
const joinRoom = async (c) => {
  await evalPoll(c.page, async (ch) => { await window.nostrVoice.connect(ch); window.nostrVoice.session().setMuted(true); }, channel, 60000);
  return c.page.evaluate(() => window.nostrVoice.session().roomId);
};
const connectedToBridge = async (c, bridgePk) => { for (let i = 0; i < 80; i++) { const ok = await c.page.evaluate((pk) => { const p = window.nostrVoice.session().peers.get(pk); return !!p && !!p.pc && p.pc.connectionState === 'connected'; }, bridgePk); if (ok) return i * 0.5; await wait(500); } return null; };
const rooms = (c) => c.page.evaluate(async ({ sid, ch }) => { const ww = window.__zellous.wireweave; window.__rr = ww.modules.protocolFor('voice-rooms').createVoiceRooms({ relayPool: ww.pool, auth: ww.auth, roles: ww.roles }); await window.__rr.watch(sid, [ch]); }, { sid: serverId, ch: channel });
const playAs = (c, key, lead) => c.page.evaluate(async ({ key, lead, sid, ch }) => {
  const ww = window.__zellous.wireweave; const s = window.nostrVoice.session(); const sb = ww.soundboard;
  const [author, ...rest] = key.split(':'); const entry = sb.find(sid, key);
  const buf = await sb.buffer(entry, s);
  const sig = await ww.auth.sign({ kind: 30078, created_at: Math.floor(Date.now() / 1000), tags: [['d', 'zellous-sound:' + s.roomId], ['s', sid]], content: JSON.stringify({ v: 1, id: rest.join(':'), author, sha: entry.sha256 }) });
  ww.pool.publish(sig);
  await new Promise((r) => setTimeout(r, lead));
  const r = s.playClip(buf, entry.volume);
  return { ok: r.ok, reason: r.reason || null, eventId: sig.id, at: Date.now() };
}, { key, lead, sid: serverId, ch: channel });

try {
  const before = await bridge();
  info('bridge', 'pubkey=' + String(before.bridgePubkey).slice(0, 8) + ' peers=' + JSON.stringify(before.peers) + ' mixerSources=' + before.z.sources + ' rms=' + before.z.rms);
  const admin = await client('admin', keyHex);
  info('admin', 'pubkey=' + admin.pubkey);
  const roomId = await joinRoom(admin);
  info('room', 'channel=' + channel + ' roomId=' + roomId);
  const linkS = await connectedToBridge(admin, before.bridgePubkey);
  step('the headless client connects to the bridge peer in the room', linkS !== null, linkS !== null ? 'after ' + linkS + ' s' : 'never connected');
  if (linkS === null) throw new Error('no link to the bridge');
  await rooms(admin);
  const key = await admin.page.evaluate(async (bytes) => { const sb = window.__zellous.wireweave.soundboard; const c = await sb.addClip(window.state.currentServerId, new File([new Uint8Array(bytes)], 'clip-e2e.wav', { type: 'audio/wav' }), { name: 'clip e2e 1500 Hz', allow: 'all' }); return sb.auth.pubkey + ':' + c.id; }, wavBytes(HZ, 2.5));
  info('clip', 'key=' + key.slice(0, 12) + '... uploaded to the default Blossom hosts, 2.5 s at ' + HZ + ' Hz, allow all');
  await wait(1500);
  let quiet = null;
  for (let i = 0; i < 60; i++) { const b = await bridge(); if (b.z.ago > 3000) { quiet = b; break; } await wait(500); }
  step('the Discord-bound mix has been silent for 3 s before the clip (recentRms is the level of the last audible frame, so silence is judged by lastAudibleAgoMs)', !!quiet, quiet ? 'lastAudibleAgoMs=' + quiet.z.ago : 'never silent');
  const keysBefore = quiet ? quiet.keys : (await bridge()).keys;
  info('baseline', 'sources=' + (quiet && quiet.z.sources) + ' perSource=' + JSON.stringify(keysBefore.map((k) => k.slice(0, 8))));

  const gate = await admin.page.evaluate(({ sid, ch }) => window.__rr.playGate(sid, ch), { sid: serverId, ch: channel });
  const sampling = sample(7000);
  await wait(500);
  const play = await playAs(admin, key, 350);
  const rows = await sampling;
  const live = rows.filter((r) => r.z.ago < 600);
  const top = peak(live);
  info('play', JSON.stringify({ gate, played: play.ok, eventId: play.eventId, startedAtLocal: play.at }));
  step('the clip play was accepted and started on the sender', play.ok && gate.ok, JSON.stringify({ reason: play.reason }));
  step('the bridge mixers decode the clip at ' + HZ + ' Hz while audible', top && Math.abs(top.z.hz - HZ) <= 30 && top.z.rms > 2000, JSON.stringify({ audibleSamples: live.length, maxRms: top && top.z.rms, hz: top && top.z.hz, peakOut: top && top.z.peakOut, minGain: top && top.z.minGain, discordToZellousRms: top && top.d.rms, discordToZellousHz: top && top.d.hz }));
  step('the bridge limiter keeps the decoded clip below full scale', top && top.z.peakOut < 31500, 'peakOut=' + (top && top.z.peakOut));
  const after = await sample(8000, 1000);
  if (env.E2E_TRACE) console.log('CLIP_E2E trace after ' + JSON.stringify(after.map((r) => [r.t, r.z.rms, r.z.hz, r.z.ago, r.z.sources, r.z.perSource])) + ' clipsPlaying=' + await admin.page.evaluate(() => window.nostrVoice.session().clipsPlaying()));
  const tail = after[after.length - 1];
  const addedKeys = tail.keys.filter((k) => !keysBefore.includes(k));
  step('the mix goes silent after the clip and the clip added no mixer source of its own', tail.z.ago > 2000 && addedKeys.length === 0, JSON.stringify({ lastAudibleAgoMs: tail.z.ago, sources: tail.z.sources, addedSources: addedKeys }));

  if (env.E2E_REFUSED !== '0') {
    await wait(3000);
    const member = await client('member', null);
    info('member', 'pubkey=' + member.pubkey);
    await joinRoom(member);
    const memberLink = await connectedToBridge(member, before.bridgePubkey);
    await rooms(member);
    await admin.page.evaluate(async (k) => { await window.__zellous.wireweave.soundboard.setHidden(window.state.currentServerId, k, true); }, key);
    await wait(2500);
    const sampling2 = sample(7000);
    await wait(500);
    const forged = await playAs(member, key, 350);
    const rows2 = await sampling2;
    const top2 = peak(rows2);
    const live2 = rows2.filter((r) => r.z.ago < 600);
    const audible = live2.length > 0 && Math.abs(peak(live2).z.hz - HZ) <= 30 && peak(live2).z.rms > 2000;
    info('refused-play', JSON.stringify({ memberLinked: memberLink !== null, hiddenByAdmin: true, localPlay: forged.ok, eventId: forged.eventId, audibleSamples: live2.length, maxRms: live2.length ? peak(live2).z.rms : null, hz: live2.length ? peak(live2).z.hz : null }));
    console.log('CLIP_E2E result bridge_drops_refused_play_audio=' + (!audible) + ' (a hidden clip played by a member through a modified client; true means the bridge silenced it, false means it reached the Discord-bound mix)');
    await admin.page.evaluate(async (k) => { const sb = window.__zellous.wireweave.soundboard; const sid = window.state.currentServerId; await sb.setHidden(sid, k, false); await sb.remove(sid, k.split(':').slice(1).join(':')); }, key);
  } else {
    await admin.page.evaluate(async (k) => { const sb = window.__zellous.wireweave.soundboard; await sb.remove(window.state.currentServerId, k.split(':').slice(1).join(':')); }, key);
  }
} catch (e) { step('run completed', false, e.message); }
await cleanup();
console.log(failures.length ? 'CLIP_E2E_FAIL ' + failures.length : 'CLIP_E2E_OK');
process.exit(failures.length ? 1 : 0);
