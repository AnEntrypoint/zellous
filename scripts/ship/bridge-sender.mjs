import fs from 'node:fs';
import path from 'node:path';
import { WORK, toneWav, spawnPeer, joinServer, closeAll, evalPoll, wait, startRig, stopRig, makeServerWithVoice } from './voice-room-rig.mjs';
import { guardLive } from './rig.mjs';

let SID = process.env.BRIDGE_SERVER_ID;
let VOICE = process.env.BRIDGE_VOICE_NAME;
if (SID || VOICE) guardLive(SID, 'BRIDGE_SENDER', { external: true });
const HOLD_S = Number(process.env.HOLD_S || 600);
const HZ = Number(process.env.TONE_HZ || 659);
if (!SID !== !VOICE) { console.log('BRIDGE_SENDER_NOT_RUN: BRIDGE_SERVER_ID and BRIDGE_VOICE_NAME go together; with neither, a throwaway server on the local relay is used'); process.exit(0); }
fs.writeFileSync(path.join(WORK, 'tone-523.wav'), toneWav(HZ));
const stamp = (s) => console.log('BRIDGE_SENDER ' + new Date().toISOString() + ' ' + s);
if (!SID) await startRig();
const peer = await spawnPeer('S', {});
stamp('identity ' + peer.pubkey.slice(0, 8));
if (!SID) { SID = await makeServerWithVoice(peer); VOICE = 'voice-one'; stamp('throwaway server ' + SID + ' on the local relay, nothing reaches Discord'); } else await joinServer(peer, SID);
await wait(5000);
const names = await peer.page.evaluate(() => (window.state.channels || []).map((c) => c.name + ':' + c.type));
stamp('channels ' + JSON.stringify(names));
const clicked = await peer.page.evaluate((v) => { const a = [...document.querySelectorAll('.ca-rail-channels a, .ca-rail a')].find((x) => x.textContent.includes(v)); if (a) a.click(); return !!a; }, VOICE);
stamp('clicked voice channel ' + clicked);
await peer.page.waitForFunction(() => window.state.voiceConnected === true, null, { timeout: 30000 });
await evalPoll(peer.page, () => window.nostrVoice.setMuted(false));
await evalPoll(peer.page, () => { const s = window.nostrVoice.session(); s.bridgeYield = false; });
stamp('TONE_ON ' + HZ + ' Hz for ' + HOLD_S + ' s');
const sample = () => peer.page.evaluate(async () => {
  const s = window.nostrVoice.session();
  let packets = 0, bytes = 0, level = null;
  for (const [, p] of s.peers) { if (!p.pc) continue; const st = await p.pc.getStats(); st.forEach((r) => { if (r.type === 'outbound-rtp' && r.kind === 'audio') { packets += r.packetsSent || 0; bytes += r.bytesSent || 0; } if (r.type === 'media-source' && r.kind === 'audio') level = r.audioLevel; }); }
  return { hub: s.sfu.hub && s.sfu.hub.slice(0, 8), peers: [...s.peers.entries()].map(([k, p]) => k.slice(0, 6) + ':' + (p.pc && p.pc.connectionState)), muted: s.muted, micEnabled: s.localStream.getAudioTracks().every((t) => t.enabled), packets, bytes, srcLevel: level, participants: s.getParticipants().length };
});
const t0 = Date.now();
while (Date.now() - t0 < HOLD_S * 1000) { await wait(30000); stamp('t=' + Math.round((Date.now() - t0) / 1000) + ' ' + JSON.stringify(await sample().catch((e) => ({ error: e.message })))); }
await evalPoll(peer.page, () => window.nostrVoice.leave && window.nostrVoice.leave()).catch(() => {});
stamp('TONE_OFF');
await closeAll([peer]);
stopRig();
stamp('closed');
process.exit(0);
