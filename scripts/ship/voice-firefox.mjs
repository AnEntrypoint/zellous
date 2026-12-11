import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { startRig, stopRig, reapBrowsers, spawnPeer, makeServerWithVoice, joinServer, joinVoice, hearMatrix, printMatrix, matrixOk, wait, report, failures, RELAY_PORT, wireweaveDir } from './voice-room-rig.mjs';
import { spawnFirefox } from './voice-firefox-rig.mjs';

// Firefox as a full voice participant. In a room with Chromium peers every one hears every other, with the bridge's own
// peer (from the zellous-discord build, when that checkout has one) Firefox connects and hears it, and with WebRTC
// switched off in Firefox (media.peerconnection.enabled) the page says so and does not stand in the room as a
// participant nobody can reach. --red removes that last check from a copy of the library and expects it to be caught.
if (process.argv.includes('--red')) {
  const copy = fs.mkdtempSync(path.join(os.tmpdir(), 'ffox-red-'));
  for (const name of fs.readdirSync(wireweaveDir)) {
    if (name === 'node_modules') fs.symlinkSync(path.join(wireweaveDir, name), path.join(copy, name));
    else if (!name.startsWith('.')) fs.cpSync(path.join(wireweaveDir, name), path.join(copy, name), { recursive: true });
  }
  const file = path.join(copy, 'src', 'voice.js');
  const source = fs.readFileSync(file, 'utf8');
  const from = "this.createPeerConnection === defaultCreatePeerConnection && webrtcMissing()";
  if (!source.includes(from)) throw new Error('the check to remove was not found');
  fs.writeFileSync(file, source.replace(from, 'false'));
  const run = spawnSync(process.execPath, [process.argv[1], 'off'], { env: { ...process.env, WIREWEAVE_DIR: copy }, encoding: 'utf8', timeout: 280000 });
  const caught = String(run.stdout).split('\n').find((l) => l.startsWith('FAIL  ff-off'));
  console.log((caught && run.status === 1 ? 'ok    ' : 'FAIL  ') + 'with the check removed, a Firefox without WebRTC is not caught' + (caught ? ': ' + caught.slice(6, 160) : ''));
  console.log(caught && run.status === 1 ? 'VOICE_FIREFOX_RED_OK 1' : 'VOICE_FIREFOX_RED_FAIL');
  process.exit(caught && run.status === 1 ? 0 : 1);
}

const wanted = process.argv.slice(2).length ? process.argv.slice(2) : ['mix', 'bridge', 'off'];
const ZD = process.env.ZELLOUS_DISCORD_DIR || '/config/workspace/zellous-discord';
const browsers = [];
const open = (p) => { browsers.push(p); return p; };

const modes = {
  async mix() {
    const a = open(await spawnPeer('chrome-a'));
    const b = open(await spawnPeer('chrome-b'));
    const f = open(await spawnFirefox('firefox'));
    const sid = await makeServerWithVoice(a);
    await joinServer(b, sid);
    await joinServer(f, sid);
    for (const p of [a, b, f]) await joinVoice(p);
    await wait(12000);
    let rows = await hearMatrix([a, b, f], { ms: 2500 });
    for (let i = 0; i < 4 && !matrixOk(rows); i += 1) { await wait(4000); rows = await hearMatrix([a, b, f], { ms: 2500 }); }
    printMatrix(rows);
    report(matrixOk(rows), 'ff-mix: Firefox and two Chromium peers each hear the other two, each by its own tone');
  },
  async bridge() {
    if (!fs.existsSync(ZD + '/dist/voice/zellous.js')) { console.log('skip  ff-bridge: no zellous-discord build at ' + ZD); return; }
    process.env.ZDBRIDGE_PROBE = '1';
    process.env.RELAY_PUBLISH_GATE = 'off';
    const { loadConfig } = await import(ZD + '/dist/config.js');
    const { ZellousVoiceBridge } = await import(ZD + '/dist/voice/zellous.js');
    const { default: OpusScript } = await import(ZD + '/node_modules/opusscript/index.js');
    const a = open(await spawnPeer('chrome'));
    const sid = await makeServerWithVoice(a);
    const lines = [];
    const note = (message, meta) => { if (/connection|rebuilt/.test(message)) lines.push({ message, meta }); };
    const quiet = { info: note, warn: note, error: note, debug: () => {}, child: () => quiet };
    const config = { ...loadConfig({ DISCORD_TOKEN: 'unused-' + 'x'.repeat(30) }), nostrRelays: ['ws://127.0.0.1:' + RELAY_PORT], bridgeStateDir: fs.mkdtempSync(path.join(os.tmpdir(), 'ffox-bridge-')), voiceStableHub: true, voiceKeepalive: true, voiceDiag: false };
    const bridge = new ZellousVoiceBridge(config, sid, quiet, () => {});
    let feed = null;
    try {
      await bridge.join('voice-one');
      const encoder = new OpusScript(48000, 2);
      const pcm = Buffer.alloc(960 * 4);
      let phase = 0;
      feed = setInterval(() => { for (let i = 0; i < 960; i += 1) { const v = Math.round(9000 * Math.sin(phase)); phase += (2 * Math.PI * 440) / 48000; pcm.writeInt16LE(v, i * 4); pcm.writeInt16LE(v, i * 4 + 2); } bridge.writeOpus(Buffer.from(encoder.encode(pcm, 960))); }, 20);
      const f = open(await spawnFirefox('firefox'));
      await joinServer(f, sid);
      await joinVoice(f);
      const connected = async () => { for (let i = 0; i < 60; i += 1) { if (lines.some((l) => l.meta.outcome === 'connected')) return true; await wait(500); } return false; };
      report(await connected(), 'ff-bridge: the bridge reports a connection to Firefox (' + lines.map((l) => l.meta.outcome).join(', ') + ')');
      await wait(4000);
      const heard = await f.page.evaluate((ms) => window.__probe(ms), 3000);
      const best = heard.sort((x, y) => y.rms - x.rms)[0];
      report(!!best && best.rms > 0.003 && Math.abs(best.hz - 440) <= 12, 'ff-bridge: Firefox hears the bridge (' + (best ? best.rms + ' at ' + best.hz + ' Hz' : 'nothing') + ')');
    } finally { clearInterval(feed); await bridge.close().catch(() => {}); }
  },
  async off() {
    const a = open(await spawnPeer('chrome'));
    const f = open(await spawnFirefox('firefox-no-webrtc', {}, { 'media.peerconnection.enabled': false }));
    const sid = await makeServerWithVoice(a);
    await joinVoice(a);
    await joinServer(f, sid);
    await f.page.evaluate(() => { const x = [...document.querySelectorAll('.ca-rail-channels a')].find((y) => y.textContent.includes('voice-one')); x && x.click(); });
    const told = await f.page.locator('.ds-g3-vtip[role=alert]', { hasText: 'WebRTC turned off' }).first().waitFor({ timeout: 15000 }).then(() => true, () => false);
    report(told, 'ff-off: Firefox without WebRTC is told, on the voice page, that WebRTC is turned off');
    await wait(8000);
    const joined = await f.page.evaluate(() => !!window.state.voiceConnected);
    const seen = await a.page.evaluate((pk) => (window.state.voiceParticipants || []).some((p) => p.pubkey === pk), f.pubkey);
    report(!joined && !seen, 'ff-off: and does not stand in the room as a participant (joined ' + joined + ', listed for others ' + seen + ')');
  },
};

await startRig();
try {
  for (const m of wanted) { console.log('--- ' + m); try { await modes[m](); } catch (e) { report(false, 'ff-' + m + ' reached the end: ' + String(e.stack || e).split('\n').slice(0, 3).join(' | ')); } for (const p of browsers.splice(0)) { if (p.firefox) await p.browser.close().catch(() => {}); } reapBrowsers(); await wait(500); }
} finally { for (const p of browsers) if (p.firefox) await p.browser.close().catch(() => {}); reapBrowsers(); stopRig(); }
console.log(failures.length ? 'VOICE_FIREFOX_FAIL ' + failures.length : 'VOICE_FIREFOX_OK');
process.exit(failures.length ? 1 : 0);
