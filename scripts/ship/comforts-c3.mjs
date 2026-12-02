import { startRig, stopRig, spawnPeer, makeServerWithVoice, joinServer, joinVoice, closeAll, evalPoll, wait, report, failures } from './voice-room-rig.mjs';

const silent = !!process.env.WITNESS_BASE;
const waitFor = async (fn, ms = 25000) => { const t0 = Date.now(); while (Date.now() - t0 < ms) { const v = await fn().catch(() => null); if (v) return v; await wait(300); } return null; };
const watch = () => { window.__cues = []; window.__mics = []; const start = OscillatorNode.prototype.start; OscillatorNode.prototype.start = function (...a) { window.__cues.push(this.type + ':' + (this.__notes || []).join('>')); return start.apply(this, a); }; const make = BaseAudioContext.prototype.createOscillator; BaseAudioContext.prototype.createOscillator = function () { const o = make.call(this); o.__notes = []; const set = o.frequency.setValueAtTime.bind(o.frequency); const ramp = o.frequency.exponentialRampToValueAtTime.bind(o.frequency); o.frequency.setValueAtTime = (v, t) => { o.__notes.push(v); return set(v, t); }; o.frequency.exponentialRampToValueAtTime = (v, t) => { o.__notes.push(v); return ramp(v, t); }; return o; }; const gum = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices); navigator.mediaDevices.getUserMedia = async (c) => { const s = await gum(c); window.__mics.push(...s.getAudioTracks()); return s; }; };
await startRig();
const A = await spawnPeer('A', { silent }); const B = await spawnPeer('B', { silent });
const S = (p, fn, arg, ms) => evalPoll(p.page, fn, arg, ms);
const dismiss = () => Promise.all([A, B].map((p) => p.page.evaluate(() => { const b = document.querySelector('#frSkip'); if (b) b.click(); })));
const cues = () => A.page.evaluate(() => window.__cues.splice(0));
const inbound = (p) => S(p, async () => { let n = 0; for (const [, peer] of window.nostrVoice.session().peers) { const st = await peer.pc.getStats(); st.forEach((r) => { if (r.type === 'inbound-rtp' && r.kind === 'audio') n += r.bytesReceived || 0; }); } return n; });

try {
  const sid = await makeServerWithVoice(A);
  await joinServer(B, sid); await dismiss();
  await A.page.evaluate(watch);
  await joinVoice(A);
  await joinVoice(B);
  await waitFor(() => A.page.evaluate(() => window.__cues.some((c) => c.startsWith('sine:520'))));
  const joined = await cues();

  const quality = await waitFor(() => A.page.evaluate(() => { const bar = document.querySelector('.ds-g3-vbar-link'); const row = document.querySelector('.ca-rail .vu .ds-g3-link'); const tile = document.querySelector('.ds-g3-vtile .ds-g3-link'); return bar && /ms · \d+% loss/.test(bar.textContent) && row && tile && /ms/.test(row.title) ? { dock: bar.textContent, row: row.title, tile: tile.title, bars: row.querySelectorAll('i.on').length } : null; }));
  report(!!quality && quality.bars >= 1, 'the voice dock, the participant row and the tile show connection quality from getStats: ' + JSON.stringify(quality));

  const gains = () => A.page.evaluate((pk) => ({ gains: window.nostrVoice.outputInfo().gains.map((g) => Math.round(g * 100) / 100), volume: [...document.querySelectorAll('audio[data-voice-peer]')].filter((e) => e.dataset.voicePeer === pk).map((e) => Math.round(e.volume * 100) / 100), stored: localStorage.getItem('zellous-voice-peers') }), B.pubkey);
  await A.page.locator('.ca-rail .vu .ds-g3-peerbtn').first().click();
  const slider = A.page.locator('.ca-rail .ds-g3-peerctl input[type=range]');
  await slider.fill('2');
  const boosted = await waitFor(async () => { const g = await gains(); return g.gains.includes(2) && g.stored && g.stored.includes(B.pubkey) ? g : null; }, 8000);
  report(!!boosted, 'the volume slider on the participant row boosts that person to 200 percent: ' + JSON.stringify(boosted || await gains()));
  await slider.fill('0.5');
  await A.page.locator('.ca-rail .ds-g3-peerctl-mute input').check();
  const muted = await waitFor(async () => { const g = await gains(); return g.volume.length && g.volume.every((v) => v === 0) ? g : null; }, 8000);
  const mark = await A.page.evaluate(() => !!document.querySelector('.ca-rail .vu .ds-g3-peerbtn.off'));
  await A.page.locator('.ca-rail .ds-g3-peerctl-mute input').uncheck();
  const back = await waitFor(async () => { const g = await gains(); return g.volume.includes(0.5) ? g : null; }, 8000);
  report(!!muted && mark && !!back, 'Mute for me silences only that person, marks the row, and restores the chosen volume: ' + JSON.stringify({ muted: muted && muted.volume, back: back && back.volume }));
  await A.page.keyboard.press('Escape'); await wait(300);
  await A.page.locator('.ds-g3-vtile .ds-g3-peerbtn').first().click();
  const tileValue = await A.page.locator('.ds-g3-vtile .ds-g3-peerctl input[type=range]').inputValue();
  report(tileValue === '0.5', 'the tile shows the same per person volume: ' + tileValue);
  await A.page.keyboard.press('Escape'); await wait(300);

  await cues();
  await S(A, () => window.nostrVoice.toggleMic()); await wait(500);
  await S(A, () => window.nostrVoice.toggleMic()); await wait(500);
  await S(A, () => window.nostrVoice.toggleDeafen()); await wait(500);
  await S(A, () => window.nostrVoice.toggleDeafen()); await wait(500);
  const local = await cues();
  await S(B, () => window.nostrVoice.disconnect());
  await waitFor(() => A.page.evaluate(() => window.__cues.length > 0), 20000);
  const left = await cues();
  const all = [joined.find((c) => c.startsWith('sine:520')), left[0], ...local];
  report(all[0] === 'sine:520>780' && all[1] === 'sine:780>520' && local.join(' ') === 'triangle:440 triangle:330 triangle:330 triangle:440 square:300>180 square:180>300', 'join, leave, mute (falling pair), unmute (rising pair), deafen and undeafen each play their own cue: ' + JSON.stringify(all));
  await joinVoice(B); await wait(1500);

  await A.page.evaluate(() => { window.__toasts = []; const t = window.ui.showToast.bind(window.ui); window.ui.showToast = (...a) => { window.__toasts.push(String(a[0])); return t(...a); }; });
  const device = await S(A, async () => { const all = await navigator.mediaDevices.enumerateDevices(); const d = all.find((x) => x.kind === 'audioinput' && x.deviceId !== 'default') || all.find((x) => x.kind === 'audioinput'); window.state.inputDeviceId = d.deviceId; await window.nostrVoice.switchInput(d.deviceId); navigator.mediaDevices.dispatchEvent(new Event('devicechange')); await new Promise((r) => setTimeout(r, 800)); return { id: d.deviceId, label: d.label }; });
  const before = await A.page.evaluate(() => window.nostrVoice.session().localStream.getAudioTracks()[0].id);
  await A.page.evaluate((id) => { const list = navigator.mediaDevices.enumerateDevices.bind(navigator.mediaDevices); navigator.mediaDevices.enumerateDevices = async () => (await list()).filter((d) => d.deviceId !== id); navigator.mediaDevices.dispatchEvent(new Event('devicechange')); }, device.id);
  const lost = await waitFor(() => A.page.evaluate((old) => { const t = window.nostrVoice.session().localStream.getAudioTracks()[0]; const toast = window.__toasts.find((x) => /was disconnected/.test(x)); const senders = [...window.nostrVoice.session().peers.values()].flatMap((p) => p.pc.getSenders()).filter((s) => s.track && s.track.kind === 'audio').map((s) => s.track.readyState); return toast && t.id !== old && !window.state.inputDeviceId ? { toast, track: t.readyState, senders } : null; }, before), 10000);
  const b0 = await inbound(B); await wait(3000); const b1 = await inbound(B);
  report(!!lost && lost.track === 'live' && lost.senders.length > 0 && lost.senders.every((s) => s === 'live') && b1 > b0, 'unplugging the chosen microphone warns, switches to the default and the room keeps receiving audio: ' + JSON.stringify({ lost, received: b1 - b0 }));

  await A.page.evaluate(() => { window.__mics.length = 0; });
  await S(A, () => window.nostrVoice.disconnect()); await wait(800);
  await A.page.evaluate(() => { window.__mics.length = 0; window.stateSignals.voiceSettingsOpen.value = true; });
  await A.page.getByRole('button', { name: 'Test microphone' }).click();
  const level = await waitFor(() => A.page.evaluate((quiet) => { const m = document.querySelector('.vx-mictest-level'); const live = window.__mics.filter((t) => t.readyState === 'live').length; return live === 1 && (quiet || m.value > 20) ? { level: m.value, live, room: window.state.voiceConnected } : null; }, silent), 10000);
  await A.page.locator('.vx-mictest-loop input').check(); await wait(500);
  const looping = await A.page.evaluate(() => document.querySelector('.vx-mictest-loop input').checked);
  await A.page.locator('.vx-modal-x').click(); await wait(600);
  const after = await A.page.evaluate(() => window.__mics.map((t) => t.readyState));
  report(!!level && !level.room && looping && after.length >= 1 && after.every((s) => s === 'ended'), 'the microphone test shows a live level without joining a room, offers loopback, and releases the microphone on close: ' + JSON.stringify({ level, looping, after }));
  console.log(failures.length ? 'COMFORTS_C3_FAIL ' + failures.length : 'COMFORTS_C3_OK');
} finally { await closeAll([A, B]); stopRig(); }
process.exit(failures.length ? 1 : 0);
