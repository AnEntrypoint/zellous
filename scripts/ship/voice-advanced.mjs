import { startRig, stopRig, bootRoom, closeAll, evalPoll, wait, report, failures, openVoicePage } from './voice-room-rig.mjs';

await startRig();
const { peers } = await bootRoom(2);
const [A, B] = peers;
const S = (p, fn, arg) => evalPoll(p.page, fn, arg);
const set = (p, patch) => S(p, (x) => { window.nostrVoice.settings.set(x); return window.nostrVoice.settings.get(); }, patch);
const get = (p) => S(p, () => window.nostrVoice.settings.get());
const pcStats = (p) => S(p, async () => {
  const s = window.nostrVoice.session();
  const out = { senders: [], recv: [], codecs: [] };
  for (const [, peer] of s.peers) {
    if (!peer.pc) continue;
    const rep = await peer.pc.getStats();
    rep.forEach((r) => {
      if (r.type === 'outbound-rtp' && r.kind === 'audio') out.senders.push({ bytes: r.bytesSent, packets: r.packetsSent, target: r.targetBitrate || null, t: r.timestamp });
      if (r.type === 'inbound-rtp' && r.kind === 'audio') out.recv.push({ bytes: r.bytesReceived, packets: r.packetsReceived, jbDelay: r.jitterBufferDelay, jbEmitted: r.jitterBufferEmittedCount, jbTarget: r.jitterBufferTargetDelay, t: r.timestamp });
      if (r.type === 'codec' && /opus/i.test(r.mimeType)) out.codecs.push({ fmtp: r.sdpFmtpLine, channels: r.channels, clock: r.clockRate });
    });
    out.params = peer.pc.getSenders().filter((x) => x.track && x.track.kind === 'audio').map((x) => x.getParameters().encodings[0].maxBitrate);
    out.jbt = peer.pc.getReceivers().filter((x) => x.track && x.track.kind === 'audio').map((x) => x.jitterBufferTarget);
    out.localFmtp = (peer.pc.localDescription.sdp.match(/a=fmtp:\d+ [^\r\n]*useinbandfec[^\r\n]*/) || [''])[0];
    out.localPtime = (peer.pc.localDescription.sdp.match(/a=ptime:\d+/) || [''])[0];
    break;
  }
  return out;
});
const rate = async (sender, receiver, ms) => {
  const a = await pcStats(sender); const b = await pcStats(receiver);
  await wait(ms);
  const a2 = await pcStats(sender); const b2 = await pcStats(receiver);
  const dt = (a2.senders[0].t - a.senders[0].t) / 1000;
  return { sendKbps: Math.round(((a2.senders[0].bytes - a.senders[0].bytes) * 8) / dt / 100) / 10, pps: Math.round((a2.senders[0].packets - a.senders[0].packets) / dt), recvKbps: Math.round(((b2.recv[0].bytes - b.recv[0].bytes) * 8) / ((b2.recv[0].t - b.recv[0].t) / 1000) / 100) / 10, a2, b2 };
};
const level = (p) => S(p, async () => {
  const el = document.querySelector('audio[data-voice-peer]');
  const ctx = new AudioContext(); const src = ctx.createMediaStreamSource(el.srcObject); const an = ctx.createAnalyser(); an.fftSize = 2048; src.connect(an);
  const buf = new Float32Array(an.fftSize); let sum = 0, n = 0;
  for (let i = 0; i < 20; i++) { await new Promise((r) => setTimeout(r, 50)); an.getFloatTimeDomainData(buf); let s2 = 0; for (const v of buf) s2 += v * v; sum += Math.sqrt(s2 / buf.length); n++; }
  ctx.close();
  return Math.round((sum / n) * 10000) / 10000;
});
const trackInfo = (p) => S(p, () => { const s = window.nostrVoice.session(); const t = s.localStream && s.localStream.getAudioTracks()[0]; return { settings: t ? t.getSettings() : null, constraints: t ? t.getConstraints() : null, ctxRate: s._actx && s._actx.sampleRate, baseLatency: s._actx && s._actx.baseLatency, busChannels: s._clipBus ? s._clipBus.stream.getAudioTracks()[0].getSettings().channelCount : null }; });
const rejoin = async (p) => { await S(p, async () => { const s = window.nostrVoice.session(); const ch = s.channelName; await window.nostrVoice.disconnect(); await window.nostrVoice.connect(ch); window.nostrVoice.setMuted(false); }); await wait(4000); };

try {
  await S(A, () => window.nostrVoice.setMuted(false));
  await S(B, () => window.nostrVoice.setMuted(true));
  await wait(3000);

  const d = await get(A);
  const want = { bitrateKbps: 96, sampleRate: 48000, channelMode: 'stereo', fec: true, dtx: false, cbr: false, frameMs: 20, hubBitrateKbps: 128, hubStereo: true, hubFec: true, echoCancellation: true, noiseSuppression: 'browser', autoGain: true, inputGain: 1, vadThreshold: 0.15, pttKey: 'Space', pttReleaseMs: 150, masterVolume: 1, limiter: true, limiterThresholdDb: -3, jitterBufferMs: 60, soundboardVolume: 1, playbackQuality: 'balanced', inputLimiter: false, cameraResolution: 360, cameraFps: 30, cameraBitrateKbps: 0, videoCodec: 'auto', mirrorPreview: true, backgroundBlur: false, screenResolution: 'source', screenFps: 15, screenBitrateKbps: 0, screenAudio: false, screenHint: 'detail', incomingVideo: 'auto', hubVideoBitrateKbps: 0 };
  report(JSON.stringify(Object.keys(want).sort()) === JSON.stringify(Object.keys(d).sort()) && Object.entries(want).every(([k, v]) => d[k] === v), 'defaults: ' + JSON.stringify(d));
  const ti0 = await trackInfo(A);
  report(ti0.ctxRate === 48000, 'defaults: capture graph runs at ' + ti0.ctxRate + ' Hz, bus channels ' + ti0.busChannels + ', mic track ' + JSON.stringify(ti0.settings));
  const st0 = await pcStats(A);
  report(/useinbandfec=1/.test(st0.localFmtp) && /usedtx=0/.test(st0.localFmtp) && /stereo=1/.test(st0.localFmtp) && /maxplaybackrate=48000/.test(st0.localFmtp) && st0.params[0] === 96000, 'defaults on the wire: ' + st0.localFmtp + ' ' + st0.localPtime + ' sender maxBitrate ' + st0.params[0]);

  const ranges = await S(A, () => window.nostrVoice.settings.schema.map((s) => ({ k: s.key, min: s.min, max: s.max, t: s.type })));
  console.log('RANGES ' + JSON.stringify(ranges.filter((r) => r.t === 'range').map((r) => r.k + ' ' + r.min + '..' + r.max).join('; ')));
  const clamp = await set(A, { bitrateKbps: 9999, masterVolume: 99, jitterBufferMs: -5, noiseSuppression: 'bogus' });
  report(clamp.bitrateKbps === 510 && clamp.masterVolume === 2 && clamp.jitterBufferMs === 0 && clamp.noiseSuppression === 'browser', 'ranges: out of range values are clamped (' + clamp.bitrateKbps + ', ' + clamp.masterVolume + ', ' + clamp.jitterBufferMs + ', ' + clamp.noiseSuppression + ')');
  await S(A, () => window.nostrVoice.settings.reset());

  await set(A, { cbr: true, bitrateKbps: 24 }); await wait(3500);
  const r24 = await rate(A, B, 4000);
  await set(A, { bitrateKbps: 64 }); await wait(2500);
  const r64 = await rate(A, B, 4000);
  await set(A, { bitrateKbps: 128 }); await wait(2500);
  const r128 = await rate(A, B, 4000);
  const p128 = await pcStats(A);
  report(r24.sendKbps < r64.sendKbps && r64.sendKbps < r128.sendKbps && p128.params[0] === 128000, 'bitrate (constant bitrate on, getStats outbound-rtp): 24 kbps set gives ' + r24.sendKbps + ' kbps sent, 64 gives ' + r64.sendKbps + ', 128 gives ' + r128.sendKbps + ' (receiver sees ' + r24.recvKbps + ', ' + r64.recvKbps + ', ' + r128.recvKbps + '); sender maxBitrate ' + p128.params[0]);
  await set(A, { cbr: false }); await wait(2500);
  const cb1 = await pcStats(A);
  report(/cbr=1/.test((await (async () => { await set(A, { cbr: true }); await wait(2500); return (await pcStats(A)).localFmtp; })())) && /cbr=0/.test(cb1.localFmtp), 'constant bitrate flag reaches the description (cbr=0 then cbr=1)');
  await S(A, () => window.nostrVoice.settings.reset());
  await wait(2000);

  await set(A, { dtx: true, fec: false }); await wait(2500);
  const f1 = await pcStats(A);
  report(/usedtx=1/.test(f1.localFmtp) && /useinbandfec=0/.test(f1.localFmtp), 'dtx on, fec off reach the offer/answer: ' + f1.localFmtp);
  await set(A, { dtx: false, fec: true }); await wait(2000);
  const f2 = await pcStats(A);
  report(/usedtx=0/.test(f2.localFmtp) && /useinbandfec=1/.test(f2.localFmtp), 'dtx off, fec on restored: ' + f2.localFmtp);

  await S(B, () => window.nostrVoice.setMuted(false));
  await set(A, { frameMs: 60 }); await wait(3500);
  const pk60 = await rate(B, A, 4000);
  await set(A, { frameMs: 10 }); await wait(3500);
  const pk10 = await rate(B, A, 4000);
  const fp = await pcStats(A);
  report(/a=ptime:10/.test(fp.localPtime) && pk10.pps > pk60.pps * 2, 'packet length asked for by A (' + fp.localPtime + ') is what B sends: B sent ' + pk60.pps + ' packets/s at 60 ms and ' + pk10.pps + ' packets/s at 10 ms');
  await S(B, () => window.nostrVoice.setMuted(true));
  await S(A, () => window.nostrVoice.settings.reset());

  for (const [k, patch, key, expect] of [['echoCancellation', { echoCancellation: false }, 'echoCancellation', false], ['noiseSuppression', { noiseSuppression: 'off' }, 'noiseSuppression', false], ['autoGain', { autoGain: false }, 'autoGainControl', false]]) {
    await set(A, patch); await wait(800);
    const ti = await trackInfo(A);
    report(ti.constraints && ti.constraints[key] === expect, k + ' off is applied to the live microphone track: getConstraints().' + key + ' = ' + (ti.constraints && ti.constraints[key]) + ' (getSettings reports ' + (ti.settings && ti.settings[key]) + ', the fake capture device cannot process audio)');
    await S(A, () => window.nostrVoice.settings.reset());
    await wait(500);
    const ti2 = await trackInfo(A);
    report(ti2.constraints && ti2.constraints[key] === true, k + ' reset restores the live track constraint (' + (ti2.constraints && ti2.constraints[key]) + ')');
  }

  await set(A, { noiseSuppression: 'off' }); await wait(1500);
  const lOff = await level(B);
  await set(A, { noiseSuppression: 'rnnoise' }); await wait(3500);
  const lRn = await level(B);
  const rn = await S(A, () => { const p = window.nostrVoice.session()._clipBus.micProcessor; return p ? { frames: p.frames, constraints: window.nostrVoice.session().localStream.getAudioTracks()[0].getConstraints().noiseSuppression } : null; });
  await wait(1000);
  const rn2 = await S(A, () => { const p = window.nostrVoice.session()._clipBus.micProcessor; return p ? p.frames : 0; });
  report(!!rn && rn2 > rn.frames && rn.constraints === false, 'noise suppression RNNoise: the neural suppressor is in the microphone path (' + rn2 + ' frames of 10 ms processed, browser suppressor off); level heard by B ' + lOff + ' with suppression off, ' + lRn + ' with RNNoise (a steady tone is not speech)');
  await set(A, { noiseSuppression: 'browser' }); await wait(1500);
  const noProc = await S(A, () => window.nostrVoice.session()._clipBus.micProcessor === null);
  report(noProc, 'noise suppression Browser removes the RNNoise node again');
  await S(A, () => window.nostrVoice.settings.reset()); await wait(1000);
  const l1 = await level(B);
  await set(A, { inputGain: 0.25 }); await wait(1500);
  const l025 = await level(B);
  await set(A, { inputGain: 2 }); await wait(1500);
  const l2 = await level(B);
  report(l025 < l1 && l1 < l2, 'input gain: level heard by B (rms) is ' + l025 + ' at 0.25x, ' + l1 + ' at 1x, ' + l2 + ' at 2x');
  await S(A, () => window.nostrVoice.settings.reset());

  await set(A, { vadThreshold: 0.6 });
  const vad = await S(A, () => window.nostrVoice.session().micSensitivity);
  report(Math.abs(vad - 0.6 * 0.35) < 1e-6, 'voice activity sensitivity 0.6 reaches the session as ' + vad + ' (0.6 x the 0.35 meter ceiling)');
  await S(A, () => window.nostrVoice.settings.reset());

  const hold = (delayMs) => S(A, async (ms) => {
    window.nostrVoice.settings.set({ pttReleaseMs: ms });
    window.nostrVoice.setMuted(true);
    window.dispatchEvent(new KeyboardEvent('keydown', { code: 'Space', key: ' ', bubbles: true }));
    await new Promise((r) => setTimeout(r, 400));
    const live = !window.nostrVoice.session().muted;
    const t0 = performance.now();
    window.dispatchEvent(new KeyboardEvent('keyup', { code: 'Space', key: ' ', bubbles: true }));
    while (!window.nostrVoice.session().muted && performance.now() - t0 < 4000) await new Promise((r) => setTimeout(r, 5));
    return { live, closedAfter: Math.round(performance.now() - t0) };
  }, delayMs);
  const h0 = await hold(0); const h500 = await hold(500); const h1500 = await hold(1500);
  report(h0.live && h0.closedAfter < 100 && h500.closedAfter >= 480 && h500.closedAfter < 700 && h1500.closedAfter >= 1480 && h1500.closedAfter < 1700, 'push-to-talk release delay: microphone closes ' + h0.closedAfter + ' ms after release at 0, ' + h500.closedAfter + ' ms at 500, ' + h1500.closedAfter + ' ms at 1500');
  await S(A, () => { window.nostrVoice.settings.reset(); window.nostrVoice.setMuted(false); });

  const o0 = await S(B, () => ({ vol: document.querySelector('audio[data-voice-peer]').volume, info: window.nostrVoice.outputInfo() }));
  await set(B, { masterVolume: 0.5 }); const o05 = await S(B, () => ({ vol: document.querySelector('audio[data-voice-peer]').volume, info: window.nostrVoice.outputInfo() }));
  await set(B, { masterVolume: 2 }); await wait(500);
  const o2 = await S(B, () => ({ vol: document.querySelector('audio[data-voice-peer]').volume, info: window.nostrVoice.outputInfo() }));
  report(o0.vol === 1 && o05.vol === 0.5 && o05.info.boosted === 0 && o2.info.boosted === 1 && Math.abs(o2.info.gains[0] - 2) < 1e-6 && o2.vol === 0 && o2.info.ctxState === 'running', 'master volume: element volume ' + o0.vol + ' at 100%, ' + o05.vol + ' at 50%; at 200% the element is handed to the boost bus (gain ' + o2.info.gains[0] + ', context ' + o2.info.ctxState + ', limiter threshold ' + o2.info.limiterThreshold + ' dB)');
  const pk = A.pubkey;
  await set(B, { masterVolume: 1 });
  await S(B, (k) => window.nostrVoice.settings.setPeerVolume(k, 2.5), pk); await wait(400);
  const pv = await S(B, () => window.nostrVoice.outputInfo());
  report(pv.boosted === 1 && Math.abs(pv.gains[0] - 2.5) < 1e-6, 'per person volume above 100 percent: 250 percent gives bus gain ' + pv.gains[0]);
  await set(B, { limiterThresholdDb: -12 });
  const lim = await S(B, () => window.nostrVoice.outputInfo());
  report(Math.abs(lim.limiterThreshold + 12) < 0.01, 'limiter threshold -12 dB is on the compressor node (' + lim.limiterThreshold + ')');
  await set(B, { limiter: false });
  await S(B, (k) => window.nostrVoice.settings.setPeerVolume(k, 0.4), pk); await wait(300);
  const pv2 = await S(B, () => ({ vol: document.querySelector('audio[data-voice-peer]').volume, info: window.nostrVoice.outputInfo() }));
  report(pv2.info.boosted === 0 && Math.abs(pv2.vol - 0.4) < 1e-6, 'per person volume 40 percent returns to the plain element (volume ' + pv2.vol + ')');
  await S(B, (k) => window.nostrVoice.settings.setPeerVolume(k, 1), pk);
  await S(B, () => window.nostrVoice.settings.reset());

  await set(B, { jitterBufferMs: 20 }); await wait(5000);
  const j20 = await pcStats(B);
  await set(B, { jitterBufferMs: 400 }); await wait(6000);
  const j400a = await pcStats(B);
  await wait(4000);
  const j400b = await pcStats(B);
  const avgTarget = (a, b) => Math.round(((b.recv[0].jbTarget - a.recv[0].jbTarget) / (b.recv[0].jbEmitted - a.recv[0].jbEmitted)) * 1000);
  report(j20.jbt[0] === 20 && j400b.jbt[0] === 400 && avgTarget(j400a, j400b) > 150, 'jitter buffer target: receiver.jitterBufferTarget reads ' + j20.jbt[0] + ' then ' + j400b.jbt[0] + ' ms; getStats jitterBufferTargetDelay averaged ' + avgTarget(j400a, j400b) + ' ms over 4 s at 400');
  await S(B, () => window.nostrVoice.settings.reset());

  await set(B, { soundboardVolume: 0.3 });
  const sb = await S(B, () => localStorage.getItem('zellous-pref-sbvolume'));
  report(Number(sb) === 0.3, 'soundboard volume 0.3 is stored where the clip listener reads it (' + sb + ')');
  await S(B, () => window.nostrVoice.settings.reset());

  const lat = []; 
  for (const q of ['interactive', 'playback']) { await set(A, { playbackQuality: q, sampleRate: q === 'interactive' ? 24000 : 48000, channelMode: q === 'interactive' ? 'mono' : 'stereo' }); await rejoin(A); lat.push(await trackInfo(A)); }
  report(lat[0].ctxRate === 24000 && lat[1].ctxRate === 48000 && lat[0].busChannels === 1 && lat[1].busChannels === 2, 'sample rate and channels apply on rejoin: graph at ' + lat[0].ctxRate + ' Hz mono (bus channels ' + lat[0].busChannels + ') then ' + lat[1].ctxRate + ' Hz stereo (' + lat[1].busChannels + '); mic track ' + JSON.stringify(lat[0].settings) + ' then ' + JSON.stringify(lat[1].settings));
  report(lat[0].baseLatency < lat[1].baseLatency, 'playback quality: audio context baseLatency ' + lat[0].baseLatency + ' s (lowest latency) against ' + lat[1].baseLatency + ' s (highest stability)');
  await S(A, () => window.nostrVoice.settings.reset()); await rejoin(A);

  await set(B, { masterVolume: 1.5 });
  const sink = await S(B, async () => { window.state.outputDeviceId = 'default'; window.nostrVoice.applyOutputSettings(); await new Promise((r) => setTimeout(r, 600)); const el = document.querySelector('audio[data-voice-peer]'); return { el: el.sinkId, bus: window.nostrVoice.outputInfo().sinkId, devices: (await navigator.mediaDevices.enumerateDevices()).filter((d) => d.kind === 'audiooutput').length }; });
  report(sink.el === 'default' || sink.el === '', 'output device: setSinkId applied to the playing element (sinkId "' + sink.el + '") and to the boost bus (sinkId "' + (sink.bus && (sink.bus.type || sink.bus)) + '"); this browser lists ' + sink.devices + ' output device(s)');
  await S(B, () => { window.state.outputDeviceId = null; window.nostrVoice.settings.reset(); });
  const file = await S(A, () => { window.nostrVoice.settings.set({ bitrateKbps: 200, jitterBufferMs: 120 }); return window.nostrVoice.settings.exportFile(); });
  await S(A, () => window.nostrVoice.settings.reset());
  const imp = await S(A, (text) => { const r = window.nostrVoice.settings.importFile(text); return { r, v: window.nostrVoice.settings.get() }; }, file);
  const bad = await S(A, () => window.nostrVoice.settings.importFile('{"kind":"other"}'));
  const worse = await S(A, () => window.nostrVoice.settings.importFile(JSON.stringify({ kind: 'zellous-voice-settings', version: 99, settings: {} })));
  report(imp.r.ok && imp.v.bitrateKbps === 200 && imp.v.jitterBufferMs === 120 && !bad.ok && !worse.ok, 'export and import: file round trip restores 200 kbps and 120 ms; wrong kind rejected (' + bad.error + '); newer version rejected (' + worse.error + ')');

  await S(A, () => { window.nostrVoice.settings.reset(); window.nostrVoice.settings.set({ inputGain: 1.5 }); window.nostrVoice.settings.saveProfile(); window.nostrVoice.settings.set({ inputGain: 3 }); });
  const prof = await S(A, () => { const k = window.nostrVoice.settings.deviceKey(); const had = window.nostrVoice.settings.loadProfileFor(k); return { k, had, g: window.nostrVoice.settings.get().inputGain }; });
  report(prof.had && prof.g === 1.5, 'device profile: saved for input "' + prof.k + '", loading it restored input gain ' + prof.g);

  await S(A, () => window.nostrVoice.settings.set({ bitrateKbps: 150 }));
  await A.page.reload(); await A.page.waitForFunction(() => window.appReady === true, null, { timeout: 60000 });
  const persisted = await get(A);
  report(persisted.bitrateKbps === 150, 'persistence: after a page reload the bitrate is ' + persisted.bitrateKbps + ' kbps');
  await S(A, () => window.nostrVoice.settings.reset());

  await openVoicePage(A.page);
  const ui = await S(A, async () => {
    const rows = [...document.querySelectorAll('.vx-adv .vx-stg-row')].length;
    const resets = [...document.querySelectorAll('.vx-adv-reset')].length;
    const labels = [...document.querySelectorAll('.vx-adv .vx-stg-row-label')].map((e) => e.textContent.trim());
    const slider = document.querySelector('.vx-adv input[aria-label="Bitrate"]');
    slider.value = '200'; slider.dispatchEvent(new Event('input', { bubbles: true })); await new Promise((r) => setTimeout(r, 400));
    const after = window.nostrVoice.settings.get().bitrateKbps;
    const val = [...document.querySelectorAll('.vx-adv .vx-stg-range-val')][0].textContent;
    const resetBtn = document.querySelector('.vx-adv button[aria-label="Reset Bitrate to default"]');
    const enabled = resetBtn && !resetBtn.disabled; resetBtn.click(); await new Promise((r) => setTimeout(r, 400));
    return { rows, resets, labels, after, val, enabled, afterReset: window.nostrVoice.settings.get().bitrateKbps, width: document.documentElement.scrollWidth, vw: innerWidth };
  });
  report(!ui.error && ui.rows >= 21 && ui.resets >= 19 && ui.after === 200 && ui.enabled && ui.afterReset === 96, 'settings UI: Advanced pane lists ' + ui.rows + ' rows with ' + ui.resets + ' reset buttons (' + (ui.labels || []).join(', ') + '); dragging the bitrate slider set ' + ui.after + ' (readout ' + ui.val + '), its Reset returned ' + ui.afterReset);
  console.log(failures.length ? 'VOICE_ADVANCED_FAIL ' + failures.length : 'VOICE_ADVANCED_OK');
} finally { await closeAll(peers); stopRig(); }
process.exit(failures.length ? 1 : 0);
