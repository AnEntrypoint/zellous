import { evalPoll, wait, report, spawnPeer, joinServer, joinVoice, bootRoom, closeAll, live } from './voice-room-rig.mjs';
import { startBlossom } from './blossom-local.mjs';

const BLOSSOM_PORT = Number(process.env.BLOSSOM_PORT || 7740);
const CLIP_HZ = 1500;
const CLIP_S = 3;

const wavBytes = (hz, seconds, rate = 48000, amp = 0.3) => {
  const n = Math.round(rate * seconds);
  const b = Buffer.alloc(44 + n * 2);
  b.write('RIFF', 0); b.writeUInt32LE(36 + n * 2, 4); b.write('WAVEfmt ', 8);
  b.writeUInt32LE(16, 16); b.writeUInt16LE(1, 20); b.writeUInt16LE(1, 22); b.writeUInt32LE(rate, 24); b.writeUInt32LE(rate * 2, 28); b.writeUInt16LE(2, 32); b.writeUInt16LE(16, 34);
  b.write('data', 36); b.writeUInt32LE(n * 2, 40);
  for (let i = 0; i < n; i++) b.writeInt16LE(Math.round(Math.sin(2 * Math.PI * hz * i / rate) * amp * 32767), 44 + i * 2);
  return [...b];
};

const hear = async (listener, speaker, ms) => {
  const els = await listener.page.evaluate((t) => window.__probe(t), ms).catch(() => []);
  const mine = els.filter((e) => e.key === speaker.pubkey).sort((a, b) => b.rms - a.rms)[0];
  return mine || { rms: 0, hz: 0 };
};

const clickRow = (peer, label) => peer.page.evaluate((l) => {
  const el = [...document.querySelectorAll('.ds-g3-sboard span')].find((x) => x.textContent.includes(l));
  if (!el) return false;
  el.click();
  return true;
}, label);

const rowLabels = (peer) => peer.page.evaluate(() => [...document.querySelectorAll('.ds-g3-sboard span')].map((x) => x.textContent.trim()));

const sbCall = (peer, body, arg) => peer.page.evaluate(async ({ body, arg }) => {
  const sb = window.__zellous.wireweave.soundboard;
  const sid = window.state.currentServerId;
  const fn = new Function('sb', 'sid', 'arg', 'return (async () => {' + body + '})()');
  try { return { ok: true, value: await fn(sb, sid, arg) }; } catch (e) { return { ok: false, error: String(e.message) }; }
}, { body, arg });

const waitFor = async (fn, limit = 12000) => { const t0 = Date.now(); while (Date.now() - t0 < limit) { if (await fn()) return Date.now() - t0; await wait(300); } return null; };

export const clipScenario = async () => {
  console.log('--- clip: soundboard clips reach the voice mix after the PTT gate');
  const blossom = startBlossom(BLOSSOM_PORT);
  const { peers, sid } = await bootRoom(3);
  const [A, B, C] = peers;
  try {
    for (const p of peers) {
      await evalPoll(p.page, (port) => { const ww = window.__zellous.wireweave; ww.media.servers = ['http://127.0.0.1:' + port]; window.__clipEvents = []; const s = window.nostrVoice.session(); s.addEventListener('clip-started', () => window.__clipEvents.push('started')); s.setMuted(true); }, BLOSSOM_PORT);
    }
    await wait(1500);
    const gate = (p) => p.page.evaluate(() => { const s = window.nostrVoice.session(); return { muted: s.muted, userMuted: s.userMuted, micEnabled: s.localStream.getAudioTracks().every((t) => t.enabled) }; });
    const gateBefore = await gate(A);

    const quiet = await Promise.all([hear(B, A, 1500), hear(C, A, 1500)]);
    report(quiet.every((q) => q.rms < 0.003), 'clip: with every mic gated off the room is silent (B hears A rms ' + quiet[0].rms + ', C hears A rms ' + quiet[1].rms + ')');

    const labels = await rowLabels(A);
    report(['airhorn', 'ba dum tss', 'applause', 'crickets', 'sad trombone', 'boom'].every((n) => labels.some((l) => l.includes(n))), 'clip: the in-voice row lists the six built-in clips (' + labels.join(' | ') + ')');
    await A.page.evaluate(() => { const orig = window.AudioContext.prototype.createOscillator; window.__osc = 0; window.AudioContext.prototype.createOscillator = function () { window.__osc++; return orig.apply(this, arguments); }; });

    const builtinHear = Promise.all([hear(B, A, 3000), hear(C, A, 3000)]);
    await wait(400);
    report(await clickRow(A, 'boom'), 'clip: A clicked the built-in "boom" row');
    const [bB, cB] = await builtinHear;
    report(bB.rms > 0.003 && cB.rms > 0.003, 'clip: built-in boom from A is heard by B (rms ' + bB.rms + ', ' + bB.hz + ' Hz) and C (rms ' + cB.rms + ', ' + cB.hz + ' Hz) while A is gated off');
    report((await A.page.evaluate(() => window.__osc)) === 0, 'clip: no oscillator was created on the sender (the built-in clip plays as decoded audio)');
    await wait(1500);

    const up = await sbCall(A, 'const file = new File([new Uint8Array(arg.bytes)], "beep.wav", { type: "audio/wav" }); const stages = []; const c = await sb.addClip(sid, file, { name: "beep", allow: "admins", onStage: (s) => stages.push(s) }); return { id: c.id, sha: c.sha256, durMs: c.durMs, bytes: c.bytes, stages };', { bytes: wavBytes(CLIP_HZ, CLIP_S) });
    report(up.ok && up.value.stages.join(',') === 'checking,uploading,verifying,publishing', 'clip: A uploaded a ' + CLIP_S + ' s clip (' + (up.ok ? up.value.bytes + ' bytes, ' + up.value.durMs + ' ms, stages ' + up.value.stages.join('>') : up.error) + ')');
    const clipKey = up.ok ? A.pubkey + ':' + up.value.id : null;
    const stored = blossom.log.filter((l) => l.stored).length;
    report(stored === 1 && up.ok && blossom.blobs.has(up.value.sha), 'clip: the storage server holds exactly one blob and it hashes to the recorded sha256');

    const seenB = await waitFor(async () => (await sbCall(B, 'return sb.list(sid).map((c) => c.key)')).value?.includes(clipKey));
    const seenC = await waitFor(async () => (await sbCall(C, 'return sb.list(sid).map((c) => c.key)')).value?.includes(clipKey));
    report(seenB !== null && seenC !== null, 'clip: the clip reaches B (' + seenB + ' ms) and C (' + seenC + ' ms) through the merged board');

    const bPrep = await sbCall(B, 'await sb.prepare(sid, arg)', clipKey);
    report(!bPrep.ok && /may not play/.test(bPrep.error), 'clip: B is refused at send for an admins-only clip (' + bPrep.error + ')');
    const rowsB = await rowLabels(B);
    report(!rowsB.some((l) => l.includes('beep')), 'clip: the admins-only clip is not offered to B in the voice row');

    const forged = await sbCall(B, 'const pool = window.__zellous.wireweave.pool; const auth = window.__zellous.wireweave.auth; const d = "zellous-sound:" + arg.room; const sig = await auth.sign({ kind: 30078, created_at: Math.floor(Date.now()/1000), tags: [["d", d]], content: JSON.stringify({ v: 1, id: arg.id, author: arg.author, sha: arg.sha }) }); pool.publish(sig); return sig.id;', { room: await B.page.evaluate(() => window.nostrVoice.session().roomId), id: up.value.id, author: A.pubkey, sha: up.value.sha });
    await wait(1500);
    const verdict = await sbCall(C, 'return sb.verifyPlay(sid, { id: arg.id, author: arg.author, sha: arg.sha, by: arg.by }) ? "accepted" : "refused"', { id: up.value.id, author: A.pubkey, sha: up.value.sha, by: B.pubkey });
    report(forged.ok && verdict.value === 'refused', 'clip: a play event forged by B for A\'s admins-only clip is refused by the receiver (' + verdict.value + ')');

    const heardAll = Promise.all([hear(B, A, 3800), hear(C, A, 3800)]);
    await wait(500);
    const aPlay = await A.page.evaluate(async (key) => {
      const sb = window.__zellous.wireweave.soundboard;
      const session = window.nostrVoice.session();
      const { buffer } = await sb.prepare(window.state.currentServerId, key, session);
      return session.playClip(buffer);
    }, clipKey);
    const [bH, cH] = await heardAll;
    report(aPlay.ok && bH.rms > 0.02 && cH.rms > 0.02 && Math.abs(bH.hz - CLIP_HZ) <= 12 && Math.abs(cH.hz - CLIP_HZ) <= 12, 'clip: A\'s admins-only clip is heard by B (' + bH.hz + ' Hz rms ' + bH.rms + ') and C (' + cH.hz + ' Hz rms ' + cH.rms + '), want ' + CLIP_HZ + ' Hz');
    const gateAfter = await gate(A);
    report(JSON.stringify(gateBefore) === JSON.stringify(gateAfter), 'clip: A\'s mic gate is unchanged by the clip (' + JSON.stringify(gateAfter) + ')');

    await wait(3500);
    await A.page.evaluate(() => { window.__clipEvents.length = 0; });
    await clickRow(A, 'boom'); await clickRow(A, 'boom'); await clickRow(A, 'boom');
    await wait(800);
    const starts = await A.page.evaluate(() => window.__clipEvents.length);
    report(starts === 1, 'clip: three rapid clicks on one clip start exactly ' + starts + ' playback');
    await wait(3000);

    await A.page.evaluate(() => { const s = window.nostrVoice.session(); s.userMuted = true; });
    await A.page.evaluate(() => { window.__clipEvents.length = 0; });
    await clickRow(A, 'airhorn');
    await wait(800);
    const mutedStarts = await A.page.evaluate(() => window.__clipEvents.length);
    report(mutedStarts === 0, 'clip: a user-muted sender cannot play a clip (' + mutedStarts + ' playbacks)');
    await A.page.evaluate(() => { window.nostrVoice.session().userMuted = false; });

    const hideNon = await sbCall(B, 'await sb.setHidden(sid, "builtin:airhorn", true)');
    report(!hideNon.ok && /only an admin/.test(hideNon.error), 'clip: B (not an admin) cannot hide a clip (' + hideNon.error + ')');
    const hideForged = await sbCall(B, 'const auth = window.__zellous.wireweave.auth; const pool = window.__zellous.wireweave.pool; const sig = await auth.sign({ kind: 30078, created_at: Math.floor(Date.now()/1000), tags: [["d", "zellous-soundboard-hide:" + sid]], content: JSON.stringify({ v: 1, hidden: ["builtin:boom"] }) }); pool.publish(sig); return true;');
    await wait(1500);
    const stillBoom = await sbCall(C, 'return sb.list(sid).some((c) => c.key === "builtin:boom")');
    report(hideForged.ok && stillBoom.value === true, 'clip: a hide list signed by B is ignored by C (boom still listed)');
    const hideA = await sbCall(A, 'await sb.setHidden(sid, "builtin:airhorn", true); return true');
    const hiddenSeen = await waitFor(async () => (await sbCall(B, 'return !sb.list(sid).some((c) => c.key === "builtin:airhorn")')).value === true);
    const hiddenPrep = await sbCall(B, 'await sb.prepare(sid, "builtin:airhorn")');
    report(hideA.ok && hiddenSeen !== null && !hiddenPrep.ok && /hid/.test(hiddenPrep.error), 'clip: after A hides airhorn B no longer lists it (' + hiddenSeen + ' ms) and cannot play it (' + hiddenPrep.error + ')');
    await sbCall(A, 'await sb.setHidden(sid, "builtin:airhorn", false); return true');

    const editOther = await sbCall(B, 'await sb.rename(sid, arg, "stolen")', up.value.id);
    report(!editOther.ok && /only the author/.test(editOther.error), 'clip: B cannot rename A\'s clip (' + editOther.error + ')');

    const big = await sbCall(A, 'const f = new File([new Uint8Array(1100000)], "big.wav", { type: "audio/wav" }); await sb.addClip(sid, f, {})');
    report(!big.ok && /limit is 1 MB/.test(big.error), 'clip: a file over 1 MB is refused (' + big.error + ')');
    const long = await sbCall(A, 'const f = new File([new Uint8Array(arg.bytes)], "long.wav", { type: "audio/wav" }); await sb.addClip(sid, f, {})', { bytes: wavBytes(440, 16, 8000) });
    report(!long.ok && /limit is 15 s/.test(long.error), 'clip: a 16 s clip is refused (' + long.error + ')');
    const notAudio = await sbCall(A, 'const f = new File([new Uint8Array([1,2,3])], "x.txt", { type: "text/plain" }); await sb.addClip(sid, f, {})');
    report(!notAudio.ok && /audio file/.test(notAudio.error), 'clip: a non-audio file is refused (' + notAudio.error + ')');
    const storedAfter = blossom.log.filter((l) => l.stored).length;
    report(storedAfter === 1, 'clip: none of the refused files reached the storage server (' + storedAfter + ' blob)');

    const rename = await sbCall(A, 'await sb.rename(sid, arg, "beep two"); return true', up.value.id);
    const renamed = await waitFor(async () => (await sbCall(C, 'return sb.list(sid).find((c) => c.key === arg)?.name', clipKey)).value === 'beep two');
    report(rename.ok && renamed !== null, 'clip: A renamed the clip and C sees the new name in ' + renamed + ' ms');
    const rem = await sbCall(A, 'await sb.remove(sid, arg); return true', up.value.id);
    const gone = await waitFor(async () => (await sbCall(B, 'return !sb.list(sid, { includeHidden: true }).some((c) => c.key === arg)', clipKey)).value === true);
    const stale = await sbCall(C, 'return sb.verifyPlay(sid, { id: arg.id, author: arg.author, sha: arg.sha, by: arg.by }) ? "accepted" : "refused"', { id: up.value.id, author: A.pubkey, sha: up.value.sha, by: A.pubkey });
    report(rem.ok && gone !== null && stale.value === 'refused', 'clip: A removed the clip, B drops it in ' + gone + ' ms and a play of the removed clip is refused (' + stale.value + ')');
  } finally {
    blossom.close();
    await closeAll(peers);
  }
};
