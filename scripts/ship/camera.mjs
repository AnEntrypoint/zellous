import { startRig, stopRig, bootRoom, closeAll, evalPoll, wait, report, failures, WITNESS_BASE, WORK, closeVoicePage } from './voice-room-rig.mjs';

if (WITNESS_BASE) { console.log('CAMERA_NOT_RUN: local rig only'); process.exit(0); }
process.env.FAKE_CAMERAS = '3';
const until = async (fn, limit = 20000) => { const t0 = Date.now(); let last; while (Date.now() - t0 < limit) { last = await fn(); if (last && last.ok !== false) return last; await wait(300); } return last && last.ok === false ? last : null; };
const check = async (label, fn, limit) => { let r = null; try { r = await until(fn, limit); } catch (e) { r = { ok: false, got: e.message.split('\n')[0] }; } report(!!r && r.ok !== false, 'camera: ' + label + (r && r.got !== undefined ? ' (' + r.got + ')' : '')); };
const open = async (p) => { await p.page.locator('.ds-g3-vctl button[aria-label="voice and video settings"]').click({ timeout: 8000 }); await p.page.locator('.vx-page').waitFor({ timeout: 5000 }); };
const close = (p) => closeVoicePage(p.page);
const devices = (p) => p.page.locator('.vx-adv select[aria-label="Camera device"] option').evaluateAll((all) => all.filter((o) => o.value).map((o) => ({ id: o.value, name: o.textContent })));
const choose = (p, id) => p.page.locator('.vx-adv select[aria-label="Camera device"]').selectOption(id);
const blurSwitch = (p) => p.page.locator('.vx-adv input[aria-label="Blur my background"]');
const preview = (p) => p.page.evaluate(() => { const v = document.querySelector('video.vx-adv-preview'); const t = v && v.srcObject && v.srcObject.getVideoTracks()[0]; return t ? { device: t.getSettings().deviceId, state: t.readyState } : null; });
const live = (p) => p.page.evaluate(() => { const v = window.nostrVoice.session(); const t = v.cameraStream && v.cameraStream.getVideoTracks()[0]; if (!t) return null; window.__tracks = window.__tracks || []; if (!window.__tracks.includes(t)) window.__tracks.push(t); const sent = [...v.peers.values()].flatMap((peer) => (peer.pc ? peer.pc.getSenders() : [])).filter((s) => s.track && s.track.kind === 'video'); const tile = [...document.querySelectorAll('.ds-g3-vtile video')].some((el) => el.srcObject && el.srcObject.getVideoTracks()[0] === t); return { device: t.getSettings().deviceId, senders: sent.length, sendsIt: sent.length > 0 && sent.every((s) => s.track === t), tile, old: window.__tracks.filter((x) => x !== t).map((x) => x.readyState) }; });
const frames = (p) => evalPoll(p.page, async () => { let n = 0; for (const [, peer] of window.nostrVoice.session().peers) for (const r of peer.pc.getReceivers()) { if (r.track.kind !== 'video') continue; for (const x of (await r.getStats()).values()) if (x.type === 'inbound-rtp') n += x.framesDecoded || 0; } return n; });
const flows = async (p) => { const a = await frames(p); await wait(2000); const b = await frames(p); return b > a + 5 ? { ok: true, got: (b - a) + ' new frames in 2 s' } : null; };
const stubBlur = (p) => p.page.evaluate(() => {
  window.__blur = [];
  const caps = MediaStreamTrack.prototype.getCapabilities;
  MediaStreamTrack.prototype.getCapabilities = function () { const c = caps.call(this); return this.kind === 'video' ? { ...c, backgroundBlur: [false, true] } : c; };
  const apply = MediaStreamTrack.prototype.applyConstraints;
  MediaStreamTrack.prototype.applyConstraints = function (c) { if (this.kind === 'video') window.__blur.push(['apply', c && c.backgroundBlur]); return apply.call(this, c); };
  const get = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);
  navigator.mediaDevices.getUserMedia = (c) => { if (c && c.video) window.__blur.push(['open', c.video.backgroundBlur]); return get(c); };
});
const lastBlur = (p, kind) => p.page.evaluate((k) => window.__blur.filter((x) => x[0] === k).at(-1)?.[1], kind);

await startRig();
const { peers } = await bootRoom(2, { mesh: true });
const [A, B] = peers;
try {
  for (const p of peers) await evalPoll(p.page, () => window.nostrVoice.setMuted(true));
  await wait(3000);
  await open(A);
  await check('the page lists every camera', async () => { const d = await devices(A); return d.length === 3 ? { ok: true, got: d.map((x) => x.name).join(', ') } : null; });
  const found = await devices(A);
  const one = found.find((d) => d.name === 'fake_device_0'); const two = found.find((d) => d.name === 'fake_device_2');
  await choose(A, one.id);
  await A.page.locator('.vx-adv button', { hasText: 'Preview camera' }).click();
  await check('the preview uses the first camera', async () => { const t = await preview(A); return t && { ok: t.device === one.id, got: t.state }; });
  await choose(A, two.id);
  await check('choosing the second camera moves the preview to it', async () => { const t = await preview(A); return t && { ok: t.device === two.id && t.state === 'live', got: t.state }; });
  await close(A);

  await A.page.locator('button[aria-label="turn camera on"]').click();
  await check('going live uses the chosen camera', async () => { const t = await live(A); return t && t.senders ? { ok: t.device === two.id && t.sendsIt && t.tile, got: 'senders=' + t.senders + ' own tile=' + t.tile } : null; });
  await check('the other person receives it', () => flows(B), 40000);
  await open(A);
  await choose(A, one.id);
  await check('switching while live swaps the sent track and stops the old camera', async () => { const t = await live(A); return t && { ok: t.device === one.id && t.sendsIt && t.old.length > 0 && t.old.every((s) => s === 'ended'), got: 'sends new=' + t.sendsIt + ' old=' + t.old.join(',') }; });
  await close(A);
  await check('my own tile shows the new camera', async () => { const t = await live(A); return t && { ok: t.tile, got: t.tile }; });
  await check('the other person keeps receiving after the switch', () => flows(B), 40000);

  await open(A);
  report(await blurSwitch(A).count() === 0, 'camera: no blur switch while the camera reports no background blur');
  await close(A);
  await stubBlur(A);
  await open(A);
  await choose(A, two.id);
  await check('a camera that reports blur gets the switch', async () => ({ ok: await blurSwitch(A).count() === 1, got: await blurSwitch(A).count() }));
  await blurSwitch(A).click();
  await check('turning it on asks the live camera for blur', async () => { const v = await lastBlur(A, 'apply'); return { ok: v === true, got: v }; });
  await A.page.screenshot({ path: (process.env.SHOT_DIR || WORK) + '/camera-blur.png' }).catch(() => {});
  await choose(A, one.id);
  await check('switching cameras keeps blur asked for', async () => { const v = await lastBlur(A, 'open'); return { ok: v === true, got: v }; });
  await blurSwitch(A).click();
  await check('turning it off asks the live camera to stop blurring', async () => { const v = await lastBlur(A, 'apply'); return { ok: v === false, got: v }; });
  await choose(A, two.id);
  await close(A);

  await A.page.locator('button[aria-label="turn camera off"]').click();
  await A.page.locator('button[aria-label="turn camera on"]').click();
  await check('turning the camera off and on keeps the chosen camera', async () => { const t = await live(A); return t && { ok: t.device === two.id, got: t.device === two.id ? 'second' : 'first' }; });
  await A.page.locator('button[aria-label="turn camera off"]').click();
  console.log(failures.length ? 'CAMERA_FAIL ' + failures.length : 'CAMERA_OK');
} finally { await closeAll(peers); stopRig(); }
process.exit(failures.length ? 1 : 0);
