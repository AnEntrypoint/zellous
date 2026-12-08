import { evalPoll, wait, failures, report, startRig, stopRig, reapBrowsers, spawnPeer, makeServerWithVoice, joinServer, joinVoice, closeAll } from './voice-room-rig.mjs';

// Two people whose voice signals arrive late and out of order, as over slow or rate limited relays: one connection
// is built, it connects, no candidate is refused and it is not built again.
const SLOW_MS = Number(process.env.SLOW_MS || 5000);
const WATCH_MS = Number(process.env.WATCH_MS || 60000);
const peers = [];
try {
  await startRig();
  peers.push(await spawnPeer('a'), await spawnPeer('b'));
  const sid = await makeServerWithVoice(peers[0]);
  await joinServer(peers[1], sid);
  for (const peer of peers) await peer.page.evaluate((slow) => {
    const session = window.nostrVoice.session();
    window.__dbg = [];
    session.addEventListener('dbg', (e) => window.__dbg.push({ k: e.detail.k, why: e.detail.why }));
    const pool = session.pool;
    const handle = pool._handle.bind(pool);
    pool._handle = (url, raw) => {
      if (!String(raw).includes('"zellous-rtc:')) return handle(url, raw);
      setTimeout(() => handle(url, raw), slow + Math.random() * 1500);
    };
  }, SLOW_MS);
  for (const peer of peers) await joinVoice(peer);
  await wait(WATCH_MS);
  for (const peer of peers) {
    const seen = await evalPoll(peer.page, () => {
      const count = (k) => window.__dbg.filter((d) => d.k === k).length;
      const links = [...window.nostrVoice.session().peers.values()].map((p) => p.pc?.connectionState);
      return { tally: window.nostrVoice.session().linkOutcomes(), page: window.__zellous.wireweave.linkOutcomes(), built: count('connect'), refused: count('ice-add-fail'), restarts: count('ice-restart'), links };
    });
    report(seen.built === 1 && seen.links.join() === 'connected', 'slow-built ' + peer.tag + ': one connection, connected: built ' + seen.built + ', restarts ' + seen.restarts + ', now ' + (seen.links.join() || 'none'));
    report(seen.tally.pairs.direct === 1 && seen.tally.pairs.none === 0 && seen.page.pairs.direct === 1, 'slow-counted ' + peer.tag + ': the pair is counted as direct: ' + JSON.stringify(seen.tally));
    report(seen.refused === 0, 'slow-refused ' + peer.tag + ': no candidate refused: ' + seen.refused);
  }
} catch (e) { report(false, 'slow-run reached the end: ' + String(e && e.message || e).split('\n')[0].slice(0, 300)); }
finally { try { await closeAll(peers); } catch {} stopRig(); reapBrowsers(); }
console.log(failures.length ? 'VOICE_SLOW_FAIL ' + failures.length : 'VOICE_SLOW_OK');
process.exit(failures.length ? 1 : 0);
