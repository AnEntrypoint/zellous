import { evalPoll, wait, report, failures, startRig, stopRig, reapBrowsers, spawnPeer, makeServerWithVoice, joinServer, joinVoice, waitHubAgreement, failPeer, closeAll } from './voice-room-rig.mjs';

// A stable relay (the Discord bridge's voice key) restarts and listeners are timed until they hear it again.
const RESTART_MS = Number(process.env.RESTART_MS || 3000);
const LIMIT_MS = Number(process.env.HANDOVER_LIMIT_MS || 2500);
if (process.argv.includes('--red')) {
  const { mutated, redRun, wireweaveDir } = await import('./term-rig.mjs');
  const { rmSync } = await import('node:fs');
  const dir = mutated(wireweaveDir, [['src/voice.js', 'if (reborn) this._sfuReborn(event.pubkey, since);', '']]);
  const caught = redRun(process.argv[1], { name: 'with a restarted relay not told apart from the dead one, listeners stay on the old connection', env: { WIREWEAVE_DIR: dir, HANDOVER_KINDS: 'lostjoin' }, expect: 'lostjoin: L' });
  rmSync(dir, { recursive: true, force: true });
  const blind = mutated(wireweaveDir, [['src/voice.js', '(!!since && !!prev.since && since > prev.since)', 'false']]);
  const missed = redRun(process.argv[1], { name: 'without the session mark in presence, a listener that lost the join announcement waits out the dead connection', env: { WIREWEAVE_DIR: blind, HANDOVER_KINDS: 'lostjoin' }, expect: 'lostjoin: L1' });
  rmSync(blind, { recursive: true, force: true });
  console.log(caught && missed ? 'HUB_HANDOVER_RED_OK' : 'HUB_HANDOVER_RED_FAIL');
  process.exit(caught && missed ? 0 : 1);
}
const asBridge = (peer) => peer.page.evaluate(() => { const s = window.nostrVoice.session(); s.stableRelay = true; s.bridge = true; });

const hearsAgain = (listener, bridge) => listener.page.evaluate(async ({ pk, since }) => {
  const s = window.nostrVoice.session();
  const out = { left: null, back: null, hubs: [] };
  let seen = null;
  while (Date.now() - since < 30000) {
    const peer = s.peers.get(pk);
    const fresh = !!peer && !!peer.pc && peer.pc !== window.__bridgePc;
    if (out.left === null && (s.sfu.hub !== pk || fresh)) out.left = Date.now() - since;
    const hub = (s.sfu.hub || 'none').slice(0, 6) + (fresh ? '*' : '');
    if (out.hubs.at(-1)?.[0] !== hub) out.hubs.push([hub, Date.now() - since]);
    if (fresh && s.sfu.hub === pk && peer.pc.connectionState === 'connected') {
      let packets = 0;
      (await peer.pc.getStats()).forEach((r) => { if (r.type === 'inbound-rtp' && r.kind === 'audio') packets += r.packetsReceived || 0; });
      if (seen !== null && packets > seen) { out.back = Date.now() - since; return out; }
      seen = packets;
    }
    await new Promise((r) => setTimeout(r, 100));
  }
  return out;
}, bridge);

const run = async (kind) => {
  const peers = [];
  try {
    const bridge = await spawnPeer('B');
    peers.push(bridge);
    const sid = await makeServerWithVoice(bridge);
    await asBridge(bridge);
    await joinVoice(bridge);
    for (const tag of ['L1', 'L2']) { const p = await spawnPeer(tag); peers.push(p); await joinServer(p, sid); await joinVoice(p); }
    const agree = await waitHubAgreement(peers);
    report(!!agree && agree.hub === bridge.pubkey, kind + ': the stable relay is the hub before the restart');
    await wait(5000);
    const again = await spawnPeer('B2', { key: bridge.key, pubkey: bridge.pubkey });
    peers.push(again);
    await joinServer(again, sid);
    await asBridge(again);
    const listeners = peers.filter((p) => p.tag.startsWith('L'));
    for (const l of listeners) await l.page.evaluate((pk) => { window.__bridgePc = window.nostrVoice.session().peers.get(pk)?.pc || null; window.__hubLog.length = 0; }, bridge.pubkey);
    // In the lostjoin case the first listener never receives the new instance's join announcement.
    if (kind === 'lostjoin') await listeners[0].page.evaluate((pk) => { const s = window.nostrVoice.session(); const real = s._onPresence.bind(s); s._onPresence = (e) => { if (e.pubkey === pk && JSON.parse(e.content).action === 'join') return; real(e); }; }, bridge.pubkey);
    const died = Date.now();
    if (kind === 'leave') await evalPoll(bridge.page, () => window.nostrVoice.disconnect());
    else await failPeer(bridge, kind === 'lostjoin' ? 'crash' : kind);
    bridge.alive = false;
    const watching = listeners.map((l) => hearsAgain(l, { pk: bridge.pubkey, since: died }));
    await wait(Math.max(0, RESTART_MS - (Date.now() - died)));
    const joined = Date.now() - died;
    await again.page.evaluate(() => { const a = [...document.querySelectorAll('.ca-rail-channels a')].find((x) => x.textContent.includes('voice-one')); a && a.click(); });
    const seen = await Promise.all(watching);
    seen.forEach((r, i) => {
      const gap = r.back === null ? null : r.back - joined;
      console.log('HANDOVER kind=' + kind + ' listener=' + listeners[i].tag + ' restarted_at=' + joined + ' left_dead_at=' + r.left + ' heard_at=' + r.back + ' after_restart=' + gap + ' hubs=' + JSON.stringify(r.hubs));
      report(gap !== null && gap <= LIMIT_MS, kind + ': ' + listeners[i].tag + ' hears the restarted relay ' + gap + ' ms after it joins (limit ' + LIMIT_MS + ' ms)');
    });
    if (process.env.HUBLOG) for (const l of listeners) console.log('      hublog ' + l.tag + ' ' + JSON.stringify((await l.page.evaluate(() => window.__hubLog)).map((e) => ({ ...e, t: undefined, at: e.at - died }))));
  } finally { await closeAll(peers); }
};

await startRig();
try {
  for (const kind of (process.env.HANDOVER_KINDS || 'leave,crash,lostjoin').split(',')) await run(kind);
} catch (e) { report(false, 'harness: ' + String(e && e.message).split('\n')[0]); }
console.log(failures.length ? 'HUB_HANDOVER_FAIL ' + failures.length : 'HUB_HANDOVER_OK');
stopRig();
reapBrowsers();
process.exit(failures.length ? 1 : 0);
