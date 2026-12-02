import { startRig, stopRig, bootRoom, closeAll, evalPoll, wait, report, failures, WITNESS_BASE, WORK } from './voice-room-rig.mjs';

if (WITNESS_BASE) { console.log('VOICE_AV_NOT_RUN: local rig only'); process.exit(0); }
const until = async (fn, limit = 20000) => { const t0 = Date.now(); let last; while (Date.now() - t0 < limit) { last = await fn(); if (last && last.ok !== false) return last; await wait(300); } return last && last.ok === false ? last : null; };
const check = async (label, fn, limit) => { let r = null; try { r = await until(fn, limit); } catch (e) { r = { ok: false, got: e.message.split('\n')[0] }; } report(!!r && r.ok !== false, 'av: ' + label + (r && r.got !== undefined ? ' (' + r.got + ')' : '')); };
const eq = (got, want) => ({ ok: got === want, got });

const live = (p) => p.page.evaluate(() => { const t = window.nostrVoice.session().cameraStream?.getVideoTracks()[0]; if (!t) return null; const s = t.getSettings(); return { width: s.width, height: s.height, fps: Math.round(s.frameRate), hint: t.contentHint }; });
const senders = (p) => evalPoll(p.page, async () => { const v = window.nostrVoice.session(); const own = v.cameraStream?.getVideoTracks()[0]; const out = []; for (const [pk, peer] of v.peers) for (const s of peer.pc.getSenders()) { if (!s.track || s.track.kind !== 'video') continue; const q = s.getParameters(); const stats = [...(await s.getStats()).values()]; const rtp = stats.find((x) => x.type === 'outbound-rtp'); const codec = rtp && stats.find((x) => x.id === rtp.codecId); out.push({ to: pk, own: s.track === own, max: q.encodings[0]?.maxBitrate || 0, scale: q.encodings[0]?.scaleResolutionDownBy || 1, degrade: q.degradationPreference || '', codec: codec ? codec.mimeType : '', width: rtp ? rtp.frameWidth || 0 : 0 }); } return out; });
const received = (p) => evalPoll(p.page, async () => { const v = window.nostrVoice.session(); let width = 0; for (const [, peer] of v.peers) for (const r of peer.pc.getReceivers()) { if (r.track.kind !== 'video') continue; for (const x of (await r.getStats()).values()) if (x.type === 'inbound-rtp' && x.frameWidth) width = Math.max(width, x.frameWidth); } return width; });

const openAdvanced = async (p) => { await p.page.locator('.ds-g3-vctl button[aria-label="voice and video settings"]').click({ timeout: 8000 }); await p.page.locator('.vx-modal .vx-stg-row', { hasText: 'Advanced voice settings' }).first().click(); await p.page.locator('.vx-modal.vx-adv').waitFor({ timeout: 5000 }); };
const closeAdvanced = async (p) => { await p.page.locator('.vx-adv .vx-modal-foot button', { hasText: 'Done' }).click(); await p.page.locator('.vx-modal[aria-label="Voice settings"] .vx-modal-foot button', { hasText: 'Save' }).click(); await p.page.locator('.vx-modal').waitFor({ state: 'detached', timeout: 5000 }); };
const pick = (p, label, value) => p.page.locator('.vx-adv select[aria-label="' + label + '"]').selectOption(value);
const slide = (p, label, value) => p.page.locator('.vx-adv input[type=range][aria-label="' + label + '"]').fill(value);
const inDialog = async (p, fn) => { await openAdvanced(p); await fn(); await closeAdvanced(p); };

await startRig();
const { peers } = await bootRoom(3);
try {
  for (const p of peers) await evalPoll(p.page, () => window.nostrVoice.setMuted(true));
  const hubKey = await until(async () => { const hubs = new Set(await Promise.all(peers.map((p) => p.page.evaluate(() => window.nostrVoice.session().sfu.hub)))); return hubs.size === 1 && [...hubs][0] ? { ok: true, hub: [...hubs][0] } : null; }, 40000);
  if (!hubKey) throw new Error('no agreed hub');
  const hub = peers.find((p) => p.pubkey === hubKey.hub);
  const [A, C] = peers.filter((p) => p !== hub);

  await openAdvanced(A);
  await pick(A, 'Camera resolution', '720');
  await pick(A, 'Camera frame rate', '15');
  await slide(A, 'Camera bitrate cap', '600');
  const offered = await A.page.locator('.vx-adv select[aria-label="Video codec"] option').evaluateAll((o) => o.map((x) => x.value));
  report(offered.includes('VP9') && offered.includes('VP8'), 'av: the codec list holds what this browser can send (' + offered.join(', ') + ')');
  await pick(A, 'Video codec', 'VP9');
  const text = await A.page.locator('.vx-adv').innerText();
  report(/Discord receives no camera or screen video/.test(text) && /Discord gets audio only/.test(text) && /hub re-encodes the picture/.test(text), 'av: the dialog says what the hub and the Discord bridge do not forward');
  await A.page.locator('.vx-adv button', { hasText: 'Preview camera' }).click();
  await check('the preview shows the camera at the chosen size before going live', () => A.page.evaluate(() => { const v = document.querySelector('video.vx-adv-preview'); const t = v && v.srcObject && v.srcObject.getVideoTracks()[0]; if (!t) return null; const s = t.getSettings(); window.__preview = t; return { ok: s.width === 1280 && s.height === 720 && Math.round(s.frameRate) === 15 && v.classList.contains('mirror') && !window.nostrVoice.session().cameraStream, got: s.width + 'x' + s.height + '@' + Math.round(s.frameRate) + ' mirrored=' + v.classList.contains('mirror') }; }));
  await pick(A, 'Camera resolution', '360');
  await check('the preview follows a change', () => A.page.evaluate(() => { const s = window.__preview.getSettings(); return { ok: s.width === 640, got: s.width + 'x' + s.height }; }));
  await pick(A, 'Camera resolution', '720');
  await A.page.screenshot({ path: (process.env.SHOT_DIR || WORK) + '/av-camera.png' }).catch(() => {});
  await closeAdvanced(A);
  await check('closing the dialog stops the preview camera', () => A.page.evaluate(() => ({ ok: window.__preview.readyState === 'ended', got: window.__preview.readyState })));

  await A.page.locator('button[aria-label="turn camera on"]').click();
  await check('the live camera track has the chosen size and rate', async () => { const t = await live(A); return t && { ok: t.width === 1280 && t.height === 720 && t.fps === 15, got: t.width + 'x' + t.height + '@' + t.fps }; });
  await check('the sender carries the cap and sends VP9', async () => { const own = (await senders(A)).find((s) => s.own); return own && { ok: own.max === 600000 && /vp9/i.test(own.codec), got: 'maxBitrate=' + own.max + ' codec=' + own.codec }; }, 30000);
  await check('my own tile is mirrored', () => A.page.evaluate(() => ({ ok: !!document.querySelector('.ds-g3-vtile.mirror .ds-g3-vvideo') })));
  await check('the third person receives video through the hub', async () => { const w = await received(C); return w ? { ok: true, got: w + ' px wide' } : null; }, 40000);

  await inDialog(hub, () => slide(hub, 'Hub video cap', '900'));
  await check('the hub cap applies to relayed video', async () => { const relayed = (await senders(hub)).filter((s) => !s.own); return relayed.length ? { ok: relayed.every((s) => s.max === 900000), got: relayed.map((s) => s.max).join(',') } : null; });
  const before = await received(C);
  await inDialog(C, () => pick(C, 'Quality of video you receive', 'low'));
  await check('asking for low data makes the hub send that viewer a smaller picture', async () => { const toC = (await senders(hub)).find((s) => !s.own && s.to === C.pubkey); return toC && { ok: toC.scale === 3 && toC.max === 150000, got: 'scale=' + toC.scale + ' maxBitrate=' + toC.max }; });
  await check('and the viewer receives it smaller', async () => { const w = await received(C); return w && w < before ? { ok: true, got: before + ' to ' + w + ' px wide' } : null; }, 30000);
  await inDialog(C, () => pick(C, 'Quality of video you receive', 'high'));
  await check('asking for full quality keeps the resolution, within the hub cap', async () => { const toC = (await senders(hub)).find((s) => !s.own && s.to === C.pubkey); return toC && { ok: toC.scale === 1 && toC.max === 900000 && toC.degrade === 'maintain-resolution', got: 'scale=' + toC.scale + ' maxBitrate=' + toC.max + ' ' + toC.degrade }; });
  await inDialog(C, () => pick(C, 'Quality of video you receive', 'auto'));
  await check('going back to automatic lifts it', async () => { const toC = (await senders(hub)).find((s) => !s.own && s.to === C.pubkey); return toC && { ok: toC.scale === 1 && toC.max === 900000, got: 'scale=' + toC.scale + ' maxBitrate=' + toC.max }; });

  await inDialog(A, () => pick(A, 'Camera resolution', '180'));
  await check('a resolution change applies to the live camera', async () => { const t = await live(A); return t && { ok: t.width === 320 && t.height === 180, got: t.width + 'x' + t.height }; });
  await inDialog(A, async () => { await A.page.locator('.vx-adv input[aria-label="Mirror my preview"]').click(); });
  await check('turning the mirror off flips my tile back', () => A.page.evaluate(() => ({ ok: !document.querySelector('.ds-g3-vtile.mirror') })));

  const width = () => C.page.evaluate(() => { const v = document.querySelector('.ds-g3-vtile .ds-g3-vvideo'); return v ? Math.round(v.closest('.ds-g3-vtile').getBoundingClientRect().width) : 0; });
  const small = await width();
  await C.page.locator('.ds-g3-vtools button', { hasText: /^Pin$/ }).first().click();
  await check('pinning a video tile makes it large', async () => { const w = await width(); return w > small * 1.3 ? { ok: true, got: small + ' to ' + w + ' px' } : null; });
  await C.page.locator('.ds-g3-vtools button', { hasText: 'Full screen' }).first().click();
  await check('full screen opens on that tile', () => C.page.evaluate(() => ({ ok: !!document.fullscreenElement && document.fullscreenElement.classList.contains('ds-g3-vtile') })));
  await C.page.evaluate(() => document.fullscreenElement && document.exitFullscreen());

  await A.page.locator('button[aria-label="turn camera off"]').click();
  await inDialog(A, async () => { await pick(A, 'Screen resolution', '720'); await pick(A, 'Screen frame rate', '5'); await pick(A, 'Optimise screen for', 'motion'); await slide(A, 'Screen bitrate cap', '1200'); });
  await evalPoll(A.page, () => window.nostrVoice.setScreen(true));
  await check('a screen share uses the screen settings', async () => { const t = await live(A); return t && { ok: t.fps <= 5 && t.height <= 720 && t.hint === 'motion', got: t.width + 'x' + t.height + '@' + t.fps + ' hint=' + t.hint }; });
  await check('and its sender carries the screen cap and motion preference', async () => { const own = (await senders(A)).find((s) => s.own); return own && { ok: own.max === 1200000 && own.degrade === 'maintain-framerate', got: 'maxBitrate=' + own.max + ' ' + own.degrade }; });
  await evalPoll(A.page, () => window.nostrVoice.setScreen(false));

  const audioSender = () => A.page.evaluate(() => { const v = window.nostrVoice.session(); const peer = [...v.peers.values()][0]; const s = peer.pc.getSenders().find((x) => x.track && x.track.kind === 'audio'); return { max: s.getParameters().encodings[0].maxBitrate, sdp: peer.pc.localDescription.sdp }; });
  await inDialog(A, () => A.page.locator('.vx-adv button[aria-label="Use the Low data preset"]').click());
  await check('the low data preset reaches the sender and the offer', async () => { const s = await audioSender(); return { ok: s.max === 24000 && /usedtx=1/.test(s.sdp) && /a=ptime:60/.test(s.sdp), got: 'maxBitrate=' + s.max + ' dtx=' + /usedtx=1/.test(s.sdp) + ' ptime60=' + /a=ptime:60/.test(s.sdp) }; });
  await inDialog(A, async () => { await A.page.locator('.vx-adv button[aria-label="Use the Music preset"]').click(); report((await A.page.locator('.vx-adv button[aria-label="Use the Music preset"]').getAttribute('aria-pressed')) === 'true', 'av: the preset in use is marked'); });
  await check('the music preset turns processing off on the live microphone', () => A.page.evaluate(() => { const s = window.nostrVoice.session().localStream.getAudioTracks()[0].getSettings(); return { ok: s.echoCancellation === false && s.noiseSuppression === false && s.autoGainControl === false, got: 'ec=' + s.echoCancellation + ' ns=' + s.noiseSuppression + ' agc=' + s.autoGainControl }; }));
  await check('and its bitrate', async () => { const s = await audioSender(); return { ok: s.max === 256000, got: 'maxBitrate=' + s.max }; });

  const peaks = await evalPoll(A.page, async () => { const { createClipBus } = await import('/deps/wireweave/src/clip-bus.js'); const ctx = new AudioContext(); await ctx.resume(); const tone = ctx.createOscillator(); const src = ctx.createMediaStreamDestination(); const g = ctx.createGain(); g.gain.value = 0.5; tone.connect(g); g.connect(src); tone.start(); const bus = createClipBus(ctx, { micTrack: src.stream.getAudioTracks()[0], micGain: 4, monitor: false }); const an = ctx.createAnalyser(); an.fftSize = 2048; ctx.createMediaStreamSource(bus.stream).connect(an); const peak = async () => { await new Promise((r) => setTimeout(r, 700)); const a = new Float32Array(2048); an.getFloatTimeDomainData(a); return Math.max(...a.map(Math.abs)); }; const off = await peak(); bus.setMicLimiter(true); const on = await peak(); bus.dispose(); tone.stop(); await ctx.close(); return { off, on }; });
  report(peaks.off > 0.95 && peaks.on < peaks.off * 0.9, 'av: the input limiter holds a loud microphone down (peak ' + peaks.off.toFixed(2) + ' to ' + peaks.on.toFixed(2) + ')');

  await A.page.evaluate(() => { window.__tones = []; const make = AudioContext.prototype.createOscillator; AudioContext.prototype.createOscillator = function () { const o = make.call(this); window.__tones.push({ ctx: this, o }); return o; }; });
  await inDialog(A, () => A.page.locator('.vx-adv button', { hasText: 'Play test sound' }).click());
  await check('the speaker test plays one local tone and closes', () => A.page.evaluate(() => ({ ok: window.__tones.length === 1 && window.__tones[0].o.frequency.value === 440 && window.__tones[0].ctx.state === 'closed', got: window.__tones.length + ' tone, ' + (window.__tones[0] && window.__tones[0].ctx.state) })));

  const testClip = async (gain) => { await evalPoll(A.page, (g) => window.nostrVoice.settings.set({ inputGain: g }), gain); await A.page.locator('.ds-g3-vctl button[aria-label="voice and video settings"]').click(); await A.page.locator('.vx-modal button', { hasText: 'Test microphone' }).click(); await wait(2500); const shown = await A.page.evaluate(() => { const e = document.querySelector('[data-mic-clip]'); return !!e && !e.hidden; }); await A.page.locator('.vx-modal button', { hasText: 'Stop test' }).click(); await A.page.locator('.vx-modal .vx-modal-foot button', { hasText: 'Save' }).click(); return shown; };
  const quiet = await testClip(1); const loud = await testClip(4);
  report(!quiet && loud, 'av: the microphone test warns of clipping only when the gain clips (gain 1: ' + quiet + ', gain 4: ' + loud + ')');
  await evalPoll(A.page, () => window.nostrVoice.settings.set({ inputGain: 1 }));

  const heard = () => evalPoll(hub.page, async (from) => { const peer = window.nostrVoice.session().peers.get(from); const r = peer.pc.getReceivers().find((x) => x.track.kind === 'audio'); const read = async () => { const s = [...(await r.getStats()).values()].find((x) => x.type === 'inbound-rtp'); return { e: s.totalAudioEnergy, d: s.totalSamplesDuration }; }; const a = await read(); await new Promise((done) => setTimeout(done, 2000)); const b = await read(); return Math.sqrt((b.e - a.e) / Math.max(0.001, b.d - a.d)); }, A.pubkey);
  await evalPoll(A.page, () => window.nostrVoice.settings.set({ inputGain: 0 }));
  await evalPoll(A.page, () => window.nostrVoice.setMuted(true));
  await wait(1500);
  const silent = await heard();
  report((await A.page.evaluate(() => window.nostrVoice.settings.get().screenAudio)) === false, 'av: shared screen sound is off until chosen');
  await inDialog(A, () => A.page.locator('.vx-adv input[aria-label="Share sound with the screen"]').click());
  await evalPoll(A.page, () => window.nostrVoice.setScreen(true));
  await wait(1500);
  const whileMuted = await heard();
  report(whileMuted < Math.max(0.005, silent * 5), 'av: muting the microphone mutes the shared screen sound (level ' + silent.toFixed(4) + ' to ' + whileMuted.toFixed(4) + ')');
  await evalPoll(A.page, () => window.nostrVoice.setMuted(false));
  await wait(1500);
  const shared = await heard();
  const state = await A.page.evaluate(() => ({ sharing: window.nostrVoice.session().sharingSound(), local: [...document.querySelectorAll('.ds-g3-vvideo')].filter((v) => v.srcObject && v.muted).map((v) => v.srcObject.getAudioTracks().length) }));
  report(state.sharing && shared > Math.max(0.005, silent * 5) && state.local.every((n) => n === 0), 'av: shared screen sound reaches the room once unmuted (level ' + silent.toFixed(4) + ' to ' + shared.toFixed(4) + ', sharing=' + state.sharing + ')');
  await evalPoll(A.page, () => window.nostrVoice.setScreen(false));
  await wait(1500);
  const after = await heard();
  report(after < Math.max(0.005, shared / 5), 'av: it stops with the share (level ' + after.toFixed(4) + ')');
  await evalPoll(A.page, () => window.nostrVoice.settings.set({ inputGain: 1 }));

  const file = await A.page.evaluate(() => JSON.parse(window.nostrVoice.settings.exportFile()).settings);
  report(file.screenFps === 5 && file.videoCodec === 'VP9' && file.cameraResolution === 180, 'av: the settings file carries the video settings');
  await A.page.reload(); await A.page.waitForFunction(() => window.appReady === true, null, { timeout: 40000 });
  report((await A.page.evaluate(() => window.nostrVoice.settings.get().screenBitrateKbps)) === 1200, 'av: the video settings survive a reload');
} finally { await closeAll(peers); stopRig(); }
console.log(failures.length ? 'VOICE_AV_FAIL ' + failures.length : 'VOICE_AV_OK');
process.exit(failures.length ? 1 : 0);
