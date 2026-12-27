import { startRig, stopRig, reapBrowsers, spawnPeer, makeServerWithVoice, joinServer, joinVoice, closeAll, settle, printMatrix, openVoicePage, closeVoicePage, failures, report } from './voice-room-rig.mjs';

const peers = [];
const turnWarning = (peer) => peer.page.evaluate(() => { const e = document.querySelector('#zl-turn-warning'); return e && !e.hidden ? e.textContent : ''; });
const connectionSettings = (peer) => peer.page.evaluate(() => {
  const page = document.querySelector('.vx-page');
  const section = page.querySelector('[data-voice-section="Connection"]');
  const relayOnly = [...page.querySelectorAll('*')].filter((e) => e.getAttribute('aria-label') === 'Relay-only calls' || (!e.children.length && e.textContent.trim() === 'Relay-only calls'));
  return { title: section ? section.getAttribute('aria-label') : null, relayOnly: relayOnly.length };
});

try {
  await startRig();
  for (const tag of ['a', 'b', 'c']) peers.push(await spawnPeer(tag));
  const sid = await makeServerWithVoice(peers[0]);
  for (const peer of peers.slice(1)) await joinServer(peer, sid);
  for (const peer of peers) await joinVoice(peer);
  const heard = await settle(peers, 'mesh', { limit: 90000 });
  printMatrix(heard.rows);
  report(heard.ok, 'mesh-hear every peer hears the two others, each by its own tone (' + heard.ms + ' ms)');
  for (const peer of peers) {
    const warning = await turnWarning(peer);
    report(!warning, 'mesh-turn ' + peer.tag + ' shows no TURN warning' + (warning ? ': ' + warning : ''));
    await openVoicePage(peer.page);
    const settings = await connectionSettings(peer);
    report(settings.title === 'Voice rooms and connection', 'mesh-settings ' + peer.tag + ' has the connection section: ' + settings.title);
    report(settings.relayOnly === 0, 'mesh-settings ' + peer.tag + ' offers no Relay-only calls setting');
    await closeVoicePage(peer.page);
  }
} catch (e) { report(false, 'mesh-run reached the end: ' + String(e && e.message || e).split('\n')[0].slice(0, 300)); }
finally { try { await closeAll(peers); } catch {} stopRig(); reapBrowsers(); }
console.log(failures.length ? 'VOICE_MESH_FAIL ' + failures.length : 'VOICE_MESH_OK');
process.exit(failures.length ? 1 : 0);
