import { startRig, stopRig, bootRoom, closeAll, evalPoll, wait, report, failures } from './voice-room-rig.mjs';

await startRig();
const { peers } = await bootRoom(2);
const [listener, speaker] = peers;
await evalPoll(speaker.page, () => { window.nostrVoice.session().bridge = true; });
await wait(4000);

const measure = (page, ms) => page.evaluate(async (span) => {
  const session = window.nostrVoice.session();
  const rtp = async () => {
    const out = [];
    for (const [pk, p] of session.peers) {
      const stats = await p.pc.getStats();
      stats.forEach((r) => { if (r.type === 'inbound-rtp' && r.kind === 'audio') out.push({ pk, bytes: r.bytesReceived, energy: r.totalAudioEnergy, dur: r.totalSamplesDuration, level: r.audioLevel, concealed: r.concealedSamples, total: r.totalSamplesReceived, jbDelay: r.jitterBufferDelay, jbEmitted: r.jitterBufferEmittedCount }); });
    }
    return out;
  };
  const before = await rtp();
  const probe = await window.__probe(span);
  const after = await rtp();
  const els = [...document.querySelectorAll('audio[data-voice-peer]')].map((el) => ({ peer: el.dataset.voicePeer.slice(0, 6), volume: el.volume, muted: el.muted, paused: el.paused, ready: el.readyState, underruns: el.dataset.underruns, sink: el.sinkId || '' }));
  const rows = after.map((a) => {
    const b = before.find((x) => x.pk === a.pk) || {};
    const dE = a.energy - (b.energy || 0), dT = a.dur - (b.dur || 0);
    return { pk: a.pk.slice(0, 6), audioLevelNow: a.level, rmsFromEnergy: dT > 0 ? Math.sqrt(dE / dT) : null, concealedPct: a.total - (b.total || 0) > 0 ? (a.concealed - (b.concealed || 0)) / (a.total - (b.total || 0)) : null };
  });
  return { masterVolume: window.state.masterVolume, storedMaster: localStorage.getItem('masterVolume'), els, rows, probe };
}, ms);

const run = async (label) => { const m = await measure(listener.page, 4000); console.log('MEASURE ' + label + ' ' + JSON.stringify(m)); return m; };

const a = await run('default');
const bridgeSeen = await listener.page.evaluate(() => [...window.nostrVoice.session().sfu.seen.values()].map((s) => !!s.bridge));
console.log('MEASURE bridge flag seen by listener ' + JSON.stringify(bridgeSeen));
await evalPoll(listener.page, () => { window.state.masterVolume = 1; });
await wait(500);
const b = await run('master=1');
await closeAll(peers);
stopRig();
process.exit(0);
