import { startRig, stopRig, bootRoom, closeAll, evalPoll, wait, report, failures } from './voice-room-rig.mjs';

await startRig();
const { peers } = await bootRoom(3);
const S = (p, fn, arg) => evalPoll(p.page, fn, arg);
const hubPk = await (async () => { for (let i = 0; i < 60; i++) { const hs = await Promise.all(peers.map((p) => evalPoll(p.page, () => window.nostrVoice.session().sfu.hub))); if (hs[0] && hs.every((x) => x === hs[0])) return hs[0]; await wait(500); } return null; })();
const hub = peers.find((p) => p.pubkey === hubPk);
const members = peers.filter((p) => p !== hub);
const [L, Sp] = members;
const rq = (p) => S(p, () => window.nostrVoice.roomQuality());
const pcOf = (p) => S(p, async () => {
  const s = window.nostrVoice.session(); const out = { remote: [], recv: [], sendMax: [], codec: [] };
  for (const [, peer] of s.peers) {
    if (!peer.pc) continue;
    out.remote.push(((peer.pc.remoteDescription && peer.pc.remoteDescription.sdp.match(/a=fmtp:\d+ [^\r\n]*/g)) || []).join(' | '));
    out.sendMax.push(peer.pc.getSenders().filter((x) => x.track && x.track.kind === 'audio').map((x) => x.getParameters().encodings[0].maxBitrate));
    const rep = await peer.pc.getStats();
    rep.forEach((r) => { if (r.type === 'inbound-rtp' && r.kind === 'audio') out.recv.push({ bytes: r.bytesReceived, t: r.timestamp }); });
  }
  return out;
});
const recvKbps = async (p, ms) => { const a = await pcOf(p); await wait(ms); const b = await pcOf(p); const x = a.recv.reduce((s, r) => s + r.bytes, 0), y = b.recv.reduce((s, r) => s + r.bytes, 0); const dt = (b.recv[0].t - a.recv[0].t) / 1000; return Math.round(((y - x) * 8) / dt / 100) / 10; };
const waitFor = async (fn, ms = 15000) => { const t0 = Date.now(); while (Date.now() - t0 < ms) { if (await fn()) return Date.now() - t0; await wait(300); } return null; };

try {
  for (const p of peers) await S(p, () => window.nostrVoice.setMuted(true));
  await S(Sp, () => window.nostrVoice.setMuted(false));
  await wait(3000);
  report(!!hub, 'hub elected: ' + (hubPk && hubPk.slice(0, 8)));
  const t0 = await waitFor(async () => { const r = await rq(L); return r.mode === 'hub' && r.bitrateKbps === 128 && r.stereo === true && r.fec === true && r.source === 'hub'; });
  const r0 = await rq(L);
  report(t0 !== null, 'default hub quality is advertised and seen by a listener ' + t0 + ' ms in: hub ' + r0.name + ' ' + r0.bitrateKbps + ' kbps, stereo ' + r0.stereo + ', FEC ' + r0.fec + ' (' + r0.source + '), listener sends at ' + r0.ownKbps + ', effective ' + r0.effectiveKbps);
  const both = await Promise.all(peers.map(rq));
  report(both.every((r) => r.hub === hubPk), 'every peer agrees on the hub in roomQuality');

  const base = await recvKbps(L, 4000);
  const hs = await pcOf(hub);
  report(hs.sendMax.flat().includes(128000) && /useinbandfec=1/.test(hs.remote[0]) && /stereo=1/.test(hs.remote[0]), 'hub defaults on the wire: relay senders maxBitrate ' + JSON.stringify(hs.sendMax) + ', remote description as the hub sends against it: ' + hs.remote[0]);

  await S(hub, () => window.nostrVoice.settings.set({ hubBitrateKbps: 24 }));
  const t1 = await waitFor(async () => (await rq(L)).bitrateKbps === 24);
  await wait(3000);
  const k24 = await recvKbps(L, 4000);
  await S(hub, () => window.nostrVoice.settings.set({ hubBitrateKbps: 256 }));
  const t2 = await waitFor(async () => (await rq(L)).bitrateKbps === 256);
  await wait(3000);
  const k256 = await recvKbps(L, 4000);
  report(t1 !== null && t2 !== null && k24 < k256 / 2, 'hub bitrate reaches listeners and the relayed stream: the listener sees ' + 24 + ' kbps advertised after ' + t1 + ' ms and receives ' + k24 + ' kbps; at 256 advertised after ' + t2 + ' ms it receives ' + k256 + ' kbps (default 128 gave ' + base + ')');
  const mid = await rq(L);
  report(mid.effectiveKbps === Math.min(mid.ownKbps, 256), 'effective quality is the lower of the speaker uplink and the hub: ' + mid.effectiveKbps + ' kbps (listener sends ' + mid.ownKbps + ')');

  await S(hub, () => window.nostrVoice.settings.set({ hubStereo: false, hubFec: false })); await wait(4000);
  const h2 = await pcOf(hub); const l2 = await rq(L);
  report(/stereo=0/.test(h2.remote[0]) && /useinbandfec=0/.test(h2.remote[0]) && l2.stereo === false && l2.fec === false, 'hub stereo off and FEC off are forced on the relay: remote description ' + h2.remote[0] + '; the listener sees stereo ' + l2.stereo + ', FEC ' + l2.fec);
  await S(hub, () => window.nostrVoice.settings.reset());
  await wait(3000);

  const adminPeer = (await Promise.all(peers.map((p) => S(p, () => window.nostrVoice.canChangeRoomQuality())))).map((x, i) => (x ? peers[i] : null)).find(Boolean);
  const plain = peers.find((p) => p !== adminPeer);
  const refused = await S(plain, async () => { try { await window.nostrVoice.publishRoomQuality({ bitrateKbps: 8, stereo: false, fec: false }); return 'accepted'; } catch (e) { return e.message; } });
  report(!!adminPeer && /only a server admin/.test(refused), 'a member cannot change the room quality: "' + refused + '"');
  await S(adminPeer, () => window.nostrVoice.publishRoomQuality({ bitrateKbps: 64, stereo: false, fec: true }));
  const t3 = await waitFor(async () => { const rs = await Promise.all(peers.map(rq)); return rs.every((r) => r.bitrateKbps === 64 && r.source === 'admin' && r.stereo === false); });
  const hp = await pcOf(hub);
  report(t3 !== null && hp.sendMax.flat().includes(64000) && /stereo=0/.test(hp.remote[0]), 'admin policy 64 kbps, mono, FEC on takes over in ' + t3 + ' ms: every peer shows it as set by an admin, hub relay maxBitrate ' + JSON.stringify(hp.sendMax) + ', ' + hp.remote[0]);
  const forged = await S(plain, async () => {
    const ww = window.__zellous.wireweave; const sess = window.nostrVoice.session();
    const ev = await ww.auth.sign({ kind: 30078, created_at: Math.floor(Date.now() / 1000) + 5, tags: [['d', 'zellous-voice-quality:' + sess.roomId], ['s', sess.serverId]], content: JSON.stringify({ v: 1, bitrateKbps: 8, stereo: false, fec: false, ts: Date.now() }) });
    ww.pool.publish(ev); return true;
  });
  await wait(3500);
  const still = await rq(L);
  report(forged && still.bitrateKbps === 64 && still.source === 'admin', 'a policy forged by a member is ignored (still ' + still.bitrateKbps + ' kbps from ' + still.source + ')');

  const ui = await S(adminPeer, async () => {
    window.state.voiceSettingsOpen = true; await new Promise((r) => setTimeout(r, 600));
    [...document.querySelectorAll('.vx-modal button')].find((b) => /^Open$/.test(b.textContent.trim())).click(); await new Promise((r) => setTimeout(r, 900));
    const rows = [...document.querySelectorAll('.vx-adv .vx-stg-row')].map((r) => r.textContent.trim().slice(0, 140));
    return { room: rows.find((t) => /Effective quality/.test(t)), admin: rows.filter((t) => /\(admin\)/.test(t)).length };
  });
  report(/re-encodes everyone at 64 kbps/.test(ui.room || '') && ui.admin >= 3, 'voice settings show the room quality and the admin controls: "' + ui.room + '" (' + ui.admin + ' admin rows)');
  const uiPlain = await S(plain, async () => {
    window.state.voiceSettingsOpen = true; await new Promise((r) => setTimeout(r, 600));
    [...document.querySelectorAll('.vx-modal button')].find((b) => /^Open$/.test(b.textContent.trim())).click(); await new Promise((r) => setTimeout(r, 900));
    return [...document.querySelectorAll('.vx-adv .vx-stg-row')].filter((r) => /\(admin\)/.test(r.textContent)).length;
  });
  report(uiPlain === 0, 'a plain member sees the room quality line but no admin rows (' + uiPlain + ')');
  await S(adminPeer, () => window.nostrVoice.publishRoomQuality(null));
  const t4 = await waitFor(async () => { const r = await rq(L); return r.source === 'hub' && r.bitrateKbps === 128; });
  report(t4 !== null, 'clearing the policy returns the room to the hub default in ' + t4 + ' ms');
  console.log(failures.length ? 'HUB_QUALITY_FAIL ' + failures.length : 'HUB_QUALITY_OK');
} finally { await closeAll(peers); stopRig(); }
process.exit(failures.length ? 1 : 0);
