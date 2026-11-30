import fs from 'node:fs';
import path from 'node:path';
import { startRig, stopRig, bootRoom, closeAll, evalPoll, wait, report, failures, WORK, RATE, TONES, wavFrom } from './voice-room-rig.mjs';

const burstMic = (hz) => {
  const s = new Float32Array(RATE * 6);
  for (let i = 0; i < RATE * 2; i++) s[i] = Math.sin((2 * Math.PI * hz * i) / RATE) * 0.3;
  fs.writeFileSync(path.join(WORK, 'tone-' + hz + '.wav'), wavFrom(s));
};
TONES.slice(0, 2).forEach(burstMic);

await startRig();
const { peers } = await bootRoom(2);
const [A, B] = peers;
const bKey = 'nostr-' + B.pubkey.slice(0, 12);

const watch = (page, key, ms) => page.evaluate(async ({ key, ms }) => {
  const end = performance.now() + ms;
  let hits = 0, n = 0, dom = 0, livePart = 0;
  const s = window.nostrVoice.session();
  while (performance.now() < end) {
    n++;
    if (String(window.state.voiceSpeaking || '').split('|').includes(key)) hits++;
    const hit = document.querySelector('.cm-ch-voice-user.speaking, .cm-voice-tile.speaking, .ds-g3-vtile.talk'); if (hit) { dom++; (window.__domHits ||= new Set()).add(hit.className + ' <' + hit.tagName + '> in ' + (hit.closest('[class]')?.parentElement?.className || '')); }
    const p = s.getParticipants().find((x) => x.key === key); if (p && p.isSpeaking) livePart++;
    await new Promise((r) => setTimeout(r, 100));
  }
  return { n, hits, dom, analyserSpeaking: livePart, domWhat: [...(window.__domHits || [])] };
}, { key, ms });

const force = (page) => page.evaluate(() => { const s = window.nostrVoice.session(); s.localStream.getAudioTracks().forEach((t) => { t.enabled = true; }); return s.muted; });

const span = 13000;
await evalPoll(A.page, () => window.nostrVoice.toggleMic());
await wait(3000);
const open = await Promise.all([watch(A.page, bKey, span), watch(B.page, 'local', span)]);
console.log('RING unmuted remote(A sees B) ' + JSON.stringify(open[0]) + ' local(B sees self) ' + JSON.stringify(open[1]));
report(open[0].hits > 0 && open[1].hits > 0, 'unmuted: the ring shows for B on A and for B on B');

await evalPoll(B.page, () => window.nostrVoice.toggleMic());
await wait(2500);
const mutedForced = await force(B.page);
const m = await Promise.all([watch(A.page, bKey, span), watch(B.page, 'local', span)]);
console.log('RING muted but still sending (session.muted=' + mutedForced + ') remote ' + JSON.stringify(m[0]) + ' local ' + JSON.stringify(m[1]));
report(m[0].analyserSpeaking > 0, 'muted identity still sends audio: the analyser on A does see B speaking (' + m[0].analyserSpeaking + ' polls)');
report(m[0].hits === 0 && m[1].hits === 0 && m[0].dom === 0 && m[1].dom === 0, 'muted: no ring in state or in the DOM on A or on B although audio flows');

await evalPoll(B.page, () => window.nostrVoice.toggleMic());
await wait(1500);
await evalPoll(B.page, () => { window.nostrVoice.session().setPttMode(true); });
await evalPoll(B.page, () => window.nostrVoice.requestTransmit());
await wait(1000);
await evalPoll(B.page, () => window.nostrVoice.releaseTransmit());
await wait(1500);
const gated = await Promise.all([watch(A.page, bKey, span), watch(B.page, 'local', span)]);
console.log('RING ptt closed, mic gated off: remote ' + JSON.stringify(gated[0]) + ' local ' + JSON.stringify(gated[1]));
const closedForced = await force(B.page);
const p = [await watch(A.page, bKey, 1), await watch(B.page, 'local', span)];
console.log('RING ptt closed, track forced on (session.muted=' + closedForced + ') local ' + JSON.stringify(p[1]));
report(gated[0].hits === 0 && gated[1].hits === 0 && gated[0].dom === 0 && gated[1].dom === 0 && p[1].hits === 0 && p[1].analyserSpeaking > 0, 'ptt closed: no ring on A or on B, and none on B with its track forced on while the analyser hears it');

await evalPoll(B.page, () => { const s = window.nostrVoice.session(); s.setPttMode(false); s.setMuted(false); s.userMuted = false; });
await wait(1500);
const back = await Promise.all([watch(A.page, bKey, span), watch(B.page, 'local', span)]);
console.log('RING unmuted again remote ' + JSON.stringify(back[0]) + ' local ' + JSON.stringify(back[1]));
report(back[0].hits > 0 && back[1].hits > 0 && back[0].dom > 0, 'unmuted again: the ring returns');

await closeAll(peers);
stopRig();
console.log(failures.length ? 'SPEAKING_RING_FAIL ' + failures.length : 'SPEAKING_RING_OK');
process.exit(failures.length ? 1 : 0);
