import { clipScenario } from './voice-clip-scenario.mjs';
import { soundboardUiScenario } from './soundboard-ui-scenario.mjs';
import { radioUiScenario } from './radio-ui-scenario.mjs';
import { soundboardPlusScenario } from './soundboard-plus-scenario.mjs';
import { soundboardMobileScenario } from './soundboard-mobile-scenario.mjs';
import { silenceScenario } from './soundboard-silence-scenario.mjs';
import { blobScenario } from './soundboard-blob-scenario.mjs';
import { authScenario } from './soundboard-auth-scenario.mjs';
import { evalPoll, REELECT_LIMIT_MS, SPEECH_DIR, wait, failures, report, startRig, stopRig, reapBrowsers, spawnPeer, joinServer, joinVoice, stateOf, diag, signalTree, live, failPeer, busyMainThread, hubEvents, name, hearMatrix, printMatrix, matrixOk, settle, bootRoom, closeAll, hubOf, waitHubAgreement } from './voice-room-rig.mjs';

const scenarios = {
  clip: clipScenario,
  sbui: soundboardUiScenario,
  radioui: radioUiScenario,
  sbplus: soundboardPlusScenario,
  sbmobile: soundboardMobileScenario,
  sbsilence: silenceScenario,
  sbblob: blobScenario,
  sbauth: authScenario,
  async room3() {
    console.log('--- room3: plain voice room, three peers');
    const { peers } = await bootRoom(3);
    try {
      const agree = await waitHubAgreement(peers);
      report(!!agree, 'room3: all three peers name the same hub ' + (agree ? name(peers, agree.hub) + ' after ' + agree.ms + ' ms' : '(no agreement)'));
      const s0 = await settle(peers, 'start');
      printMatrix(s0.rows);
      report(s0.ok, 'room3: every listener hears every other peer, each with its own tone, no swap, in ' + s0.ms + ' ms');

      const [a, b, c] = peers;
      await evalPoll(a.page, () => window.nostrVoice.setMuted(true));
      const m = await settle(peers, 'mute', { silent: new Set([a.tag]) });
      printMatrix(m.rows.filter((r) => r.speaker === a.tag));
      report(m.ok, 'room3: ' + a.tag + ' muted is inaudible to both others while ' + b.tag + ' and ' + c.tag + ' stay audible');
      await evalPoll(a.page, () => window.nostrVoice.setMuted(false));
      const um = await settle(peers, 'unmute');
      report(um.ok, 'room3: unmuted again, audible to all');

      await evalPoll(b.page, () => window.nostrVoice.toggleDeafen());
      const d = await settle(peers, 'deafen', { deaf: new Set([b.tag]) });
      printMatrix(d.rows.filter((r) => r.listener === b.tag));
      report(d.ok, 'room3: ' + b.tag + ' deafened hears nothing, the others still hear each other and ' + b.tag);
      await evalPoll(b.page, () => window.nostrVoice.toggleDeafen());
      const ud = await settle(peers, 'undeafen');
      report(ud.ok, 'room3: undeafened, hears all again');

      const hubTag = name(peers, agree && agree.hub);
      const hubPeer = peers.find((p) => p.tag === hubTag);
      const nonHub = peers.find((p) => p !== hubPeer);

      await evalPoll(nonHub.page, () => window.nostrVoice.disconnect());
      await wait(2000);
      nonHub.alive = false;
      const gone = await settle(peers, 'nonhub-left');
      report(gone.ok, 'room3: non-hub ' + nonHub.tag + ' left, remaining two hear each other');
      await joinVoice(nonHub);
      nonHub.alive = true;
      const back = await settle(peers, 'nonhub-rejoined');
      printMatrix(back.rows);
      report(back.ok, 'room3: ' + nonHub.tag + ' rejoined, all three hear each other (' + back.ms + ' ms)');

      const hub2 = await waitHubAgreement(peers);
      const hubNow = peers.find((p) => hub2 && p.pubkey === hub2.hub);
      await evalPoll(hubNow.page, () => window.nostrVoice.disconnect());
      hubNow.alive = false;
      const t0 = Date.now();
      const re = await waitHubAgreement(peers, { not: hubNow.pubkey, limit: REELECT_LIMIT_MS });
      report(!!re, 'room3: hub ' + hubNow.tag + ' left, the others agree on a new hub ' + (re ? name(peers, re.hub) + ' within ' + (Date.now() - t0) + ' ms' : 'not within ' + REELECT_LIMIT_MS + ' ms'));
      const afterHub = await settle(peers, 'hub-left');
      printMatrix(afterHub.rows);
      report(afterHub.ok, 'room3: with the hub gone the remaining two hear each other (' + afterHub.ms + ' ms)');
      await joinVoice(hubNow);
      hubNow.alive = true;
      const hubBack = await settle(peers, 'hub-rejoined');
      printMatrix(hubBack.rows);
      report(hubBack.ok, 'room3: old hub rejoined, all three hear each other (' + hubBack.ms + ' ms)');
      const underruns = [];
      for (const p of live(peers)) underruns.push(await p.page.evaluate(() => [...document.querySelectorAll('audio[data-voice-peer]')].map((el) => Number(el.dataset.underruns || 0)).reduce((x, y) => x + y, 0)));
      console.log('      underruns per peer ' + JSON.stringify(underruns) + ' total ' + underruns.reduce((x, y) => x + y, 0));
    } finally { await closeAll(peers); }
  },

  async video3() {
    console.log('--- video3: camera and screen share through the hub, three peers');
    const { peers } = await bootRoom(3);
    try {
      await waitHubAgreement(peers);
      const [a, b, c] = peers;
      const videoSeen = async (watchers, sourcePeer, limit = 20000) => {
        const t0 = Date.now();
        const key = 'nostr-' + sourcePeer.pubkey.slice(0, 12);
        while (Date.now() - t0 < limit) {
          const ok = await Promise.all(watchers.map((w) => w.page.evaluate((k) => { const v = (window.state.voiceVideos || {})[k]; return !!v && v.getVideoTracks().some((t) => t.readyState === 'live' && !t.muted); }, key).catch(() => false)));
          if (ok.every(Boolean)) return Date.now() - t0;
          await wait(500);
        }
        return null;
      };
      const frameCheck = async (w, sourcePeer) => {
        const key = 'nostr-' + sourcePeer.pubkey.slice(0, 12);
        return evalPoll(w.page, async (k) => {
          const stream = (window.state.voiceVideos || {})[k];
          if (!stream) return null;
          const v = document.createElement('video'); v.muted = true; v.srcObject = stream; v.playsInline = true;
          document.body.appendChild(v); await v.play().catch(() => {});
          await new Promise((r) => setTimeout(r, 1500));
          const out = { w: v.videoWidth, h: v.videoHeight, t: v.currentTime };
          v.remove();
          return out;
        }, key);
      };
      await evalPoll(a.page, () => window.nostrVoice.setCamera(true));
      const camMs = await videoSeen([b, c], a);
      report(camMs !== null, 'video3: camera of ' + a.tag + ' reaches ' + b.tag + ' and ' + c.tag + (camMs !== null ? ' in ' + camMs + ' ms' : ' (never)'));
      for (const w of [b, c]) { const f = await frameCheck(w, a); report(!!f && f.w > 0 && f.t > 0, 'video3: ' + w.tag + ' decodes camera frames from ' + a.tag + ' ' + JSON.stringify(f)); }
      await evalPoll(a.page, () => window.nostrVoice.setCamera(false));
      await wait(2500);
      const hubKey = (await stateOf(a)).hub;
      const sharer = peers.find((p) => p.pubkey !== hubKey && p !== a) || b;
      await evalPoll(sharer.page, () => window.nostrVoice.setScreen(true));
      const others = peers.filter((p) => p !== sharer);
      const scrMs = await videoSeen(others, sharer);
      report(scrMs !== null, 'video3: screen share of ' + sharer.tag + ' reaches ' + others.map((o) => o.tag).join(' and ') + (scrMs !== null ? ' in ' + scrMs + ' ms' : ' (never)'));
      for (const w of others) { const f = await frameCheck(w, sharer); report(!!f && f.w > 0 && f.t > 0, 'video3: ' + w.tag + ' decodes screen frames from ' + sharer.tag + ' ' + JSON.stringify(f)); }
      const au = await settle(peers, 'audio-with-video');
      report(au.ok, 'video3: audio between all three unchanged while the screen is shared');
      await evalPoll(sharer.page, () => window.nostrVoice.setScreen(false));
      await wait(2500);
      const states = await Promise.all(peers.map((p) => p.page.evaluate(() => window.__videoState())));
      console.log('      after stop ' + JSON.stringify(states.map((s) => s.participants.map((p) => p.hasVideo))));
      report(states.every((s) => s.participants.every((p) => !p.hasVideo)), 'video3: after stopping, no participant is marked as sharing video');
    } finally { await closeAll(peers); }
  },

  async failover(kind, count) {
    console.log('--- failover-' + kind + '-' + count);
    const { peers, sid } = await bootRoom(count);
    try {
      const agree = await waitHubAgreement(peers);
      report(!!agree, kind + count + ': ' + count + ' peers agree on hub ' + (agree ? name(peers, agree.hub) : '(none)'));
      const first = await settle(peers, 'before');
      report(first.ok, kind + count + ': everyone hears everyone before the failure');
      const hubPeer = peers.find((p) => agree && p.pubkey === agree.hub);
      console.log('      hub is ' + hubPeer.tag + ' pid ' + hubPeer.pid);
      const t0 = Date.now();
      if (kind === 'close') { await hubPeer.page.close(); }
      else if (kind === 'crash') { process.kill(hubPeer.pid, 'SIGKILL'); }
      else if (kind === 'offline') { await hubPeer.context.setOffline(true); if (process.env.OFFLINE_FREEZE !== '0') signalTree(hubPeer.pid, 'SIGSTOP'); }
      hubPeer.alive = false;
      const re = await waitHubAgreement(peers, { not: hubPeer.pubkey, limit: REELECT_LIMIT_MS });
      const reMs = Date.now() - t0;
      report(!!re, kind + count + ': the remaining ' + (count - 1) + ' peers agree on a new hub ' + (re ? name(peers, re.hub) : '') + ' after ' + reMs + ' ms (limit ' + REELECT_LIMIT_MS + ' ms)');
      if (process.env.HUBLOG) for (const p of live(peers)) console.log('      hublog ' + p.tag + ' ' + p.pubkey.slice(0, 6) + ' ' + JSON.stringify(await p.page.evaluate(() => window.__hubLog)));
      const after = await settle(peers, 'after');
      printMatrix(after.rows);
      if (!after.ok || after.ms > 3000) for (const p of live(peers)) console.log('      after-hublog ' + p.tag + ' ' + p.pubkey.slice(0, 6) + ' ' + JSON.stringify((await p.page.evaluate(() => window.__hubLog)).filter((e) => e.at >= t0 - 500).map((e) => ({ ...e, t: undefined, at: e.at - t0 }))));
      const hearMs = Date.now() - t0;
      report(after.ok, kind + count + ': every remaining peer hears every other remaining peer, ' + hearMs + ' ms after the failure');
      const newest = await spawnPeer('L' + (count + 1));
      await joinServer(newest, sid);
      const tLate = Date.now();
      await joinVoice(newest);
      peers.push(newest);
      const late = await settle(peers, 'late');
      printMatrix(late.rows);
      report(late.ok, kind + count + ': a late joiner hears all remaining peers and is heard by all (' + late.ms + ' ms)');
      if (process.env.HUBLOG || late.ms > 3000) for (const p of live(peers)) console.log('      late-hublog ' + p.tag + ' ' + JSON.stringify((await p.page.evaluate(() => window.__hubLog)).filter((e) => e.at >= tLate - 500).map((e) => ({ ...e, t: undefined, at: e.at - tLate }))));
      if (kind === 'offline') signalTree(hubPeer.pid, 'SIGCONT');
      console.log('RECOVERY kind=' + kind + ' peers=' + count + ' hog=' + (process.env.HOG || 'none') + ' agree_ms=' + reMs + ' hear_ms=' + hearMs + ' late_ms=' + late.ms);
    } finally { await closeAll(peers.filter((p) => true)); }
  },

  async latejoin(kind, count, rejoin) {
    const JOIN_AT_MS = Number(process.env.JOIN_AT_MS || 2000);
    const BAR_MS = Number(process.env.LATE_BAR_MS || 3000);
    const tag0 = 'lj-' + kind + count + (rejoin ? '-rejoin' : '');
    console.log('--- latejoin-' + kind + '-' + count + (rejoin ? '-rejoin' : ''));
    const { peers, sid } = await bootRoom(count);
    const joiner = await spawnPeer('J' + (count + 1));
    const errors = [];
    [...peers, joiner].forEach((p) => p.page.on('pageerror', (e) => errors.push(p.tag + ' ' + e.message)));
    try {
      await joinServer(joiner, sid);
      const agree = await waitHubAgreement(peers);
      report(!!agree, tag0 + ': ' + count + ' peers agree on hub ' + (agree ? name(peers, agree.hub) : '(none)'));
      const first = await settle(peers, 'before');
      report(first.ok, tag0 + ': everyone hears everyone before the failure');
      const hubPeer = peers.find((p) => agree && p.pubkey === agree.hub);
      const t0 = Date.now();
      await failPeer(hubPeer, kind);
      await wait(Math.max(0, JOIN_AT_MS - (Date.now() - t0)));
      const tClick = Date.now();
      await evalPoll(joiner.page, async () => {
        const a = [...document.querySelectorAll('.ca-rail-channels a')].find((x) => x.textContent.includes('voice-one'));
        a && a.click();
        const end = performance.now() + 20000;
        const ready = () => { try { const v = window.nostrVoice.session(); return window.state.voiceConnected === true && !!v.roomId && !!v.sfu.actor; } catch { return false; } };
        while (!ready() && performance.now() < end) await new Promise((r) => setTimeout(r, 25));
        const unmuteEnd = performance.now() + 3000;
        let stable = 0;
        while (stable < 4 && performance.now() < unmuteEnd) {
          window.nostrVoice.setMuted(false);
          await new Promise((r) => setTimeout(r, 50));
          stable = window.nostrVoice.session().muted ? 0 : stable + 1;
        }
      });
      const connectedMs = Date.now() - tClick;
      peers.push(joiner);
      let rows = [];
      let endMs = null;
      let startMs = null;
      while (Date.now() - tClick < 20000) {
        const w0 = Date.now() - tClick;
        await joiner.page.evaluate(() => { try { if (window.nostrVoice.session().muted) window.nostrVoice.setMuted(false); } catch {} }).catch(() => {});
        rows = await hearMatrix(peers, { ms: 500 });
        if (matrixOk(rows)) { endMs = Date.now() - tClick; startMs = w0; break; }
      }
      printMatrix(rows);
      const sinceKill = Date.now() - t0;
      console.log('LATEJOIN kind=' + kind + ' peers=' + count + ' joined_after_kill_ms=' + (tClick - t0) + ' connected_ms=' + connectedMs + ' all_heard_window_start_ms=' + startMs + ' all_heard_ms=' + endMs + ' since_kill_ms=' + sinceKill);
      const KILL_BAR_MS = Number(process.env.LATE_KILL_BAR_MS || 7000);
      report(endMs !== null && (endMs <= BAR_MS || (tClick - t0) + endMs <= KILL_BAR_MS), tag0 + ': the joiner hears everyone and is heard by everyone within ' + BAR_MS + ' ms of joining or ' + KILL_BAR_MS + ' ms of the kill (' + endMs + ' ms after joining, ' + ((tClick - t0) + endMs) + ' ms after the kill)');
      const hubLogs = [];
      for (const p of live(peers)) hubLogs.push(p.tag + ' ' + JSON.stringify((await p.page.evaluate(() => window.__hubLog)).filter((e) => e.at >= t0 - 1000).map((e) => ({ ...e, t: undefined, at: e.at - t0 }))));
      if (process.env.HUBLOG || endMs === null || endMs > BAR_MS) hubLogs.forEach((l) => console.log('      hublog ' + l));
      if ((endMs === null || endMs > BAR_MS) && process.env.DIAG) for (const p of live(peers)) console.log('      diag ' + p.tag + ' ' + JSON.stringify(await diag(p)));
      if (endMs === null || endMs > BAR_MS) for (const [p, st] of await hubOf(peers)) console.log('      state ' + p.tag + ' ' + JSON.stringify({ hub: name(peers, st.hub), peers: st.peers.map(([k, c]) => name(peers, k) + ':' + c), relayed: st.relayed.map((k) => name(peers, k)), participants: st.participants, muted: st.muted }));
      if (rejoin) {
        const old = hubPeer;
        const again = await spawnPeer(old.tag + 'r', { key: old.key, pubkey: old.pubkey });
        again.page.on('pageerror', (e) => errors.push(again.tag + ' ' + e.message));
        await joinServer(again, sid);
        const tR = Date.now();
        await joinVoice(again);
        peers.splice(peers.indexOf(old), 1);
        peers.push(again);
        const back = await settle(peers, 'rejoined');
        printMatrix(back.rows);
        if (process.env.HUBLOG || back.ms > 3000) for (const p of live(peers)) console.log('      rejoin-hublog ' + p.tag + ' ' + JSON.stringify((await p.page.evaluate(() => window.__hubLog)).filter((e) => e.at >= tR - 500).map((e) => ({ ...e, t: undefined, at: e.at - tR }))));
        console.log('REJOIN same_pubkey=' + (again.pubkey === old.pubkey) + ' all_heard_ms=' + back.ms + ' since_join_ms=' + (Date.now() - tR));
        report(again.pubkey === old.pubkey && back.ok, tag0 + ': the dead peer rejoined with the same pubkey, its tombstone cleared, everyone hears everyone (' + back.ms + ' ms)');
      }
      report(errors.length === 0, tag0 + ': no page error (' + errors.length + ')');
      if (kind === 'offline') signalTree(hubPeer.pid, 'SIGCONT');
    } finally { await closeAll([...peers, joiner].filter((p, i, a) => a.indexOf(p) === i)); }
  },

  async rejoin(kind, count) {
    const tag0 = 'rj-' + kind + count;
    console.log('--- rejoin-' + kind + '-' + count);
    const { peers, sid } = await bootRoom(count);
    const errors = [];
    peers.forEach((p) => p.page.on('pageerror', (e) => errors.push(p.tag + ' ' + e.message)));
    const dead = [];
    try {
      const agree = await waitHubAgreement(peers);
      report(!!agree, tag0 + ': ' + count + ' peers agree on hub ' + (agree ? name(peers, agree.hub) : '(none)'));
      const first = await settle(peers, 'before');
      report(first.ok, tag0 + ': everyone hears everyone before the failure');
      const old = peers.find((p) => agree && p.pubkey === agree.hub);
      dead.push(old);
      const again = await spawnPeer(old.tag + 'r', { key: old.key, pubkey: old.pubkey });
      again.page.on('pageerror', (e) => errors.push(again.tag + ' ' + e.message));
      await joinServer(again, sid);
      const t0 = Date.now();
      await failPeer(old, kind);
      await wait(Math.max(0, Number(process.env.REJOIN_AT_MS || 2000) - (Date.now() - t0)));
      const tR = Date.now();
      await joinVoice(again);
      peers.splice(peers.indexOf(old), 1);
      peers.push(again);
      const back = await settle(peers, 'rejoined');
      printMatrix(back.rows);
      if (process.env.HUBLOG || back.ms > 3000) for (const p of live(peers)) console.log('      rejoin-hublog ' + p.tag + ' ' + JSON.stringify((await p.page.evaluate(() => window.__hubLog)).filter((e) => e.at >= tR - 500).map((e) => ({ ...e, t: undefined, at: e.at - tR }))));
      console.log('REJOIN kind=' + kind + ' peers=' + count + ' same_pubkey=' + (again.pubkey === old.pubkey) + ' all_heard_ms=' + back.ms + ' since_join_ms=' + (Date.now() - tR));
      report(again.pubkey === old.pubkey && back.ok, tag0 + ': the same pubkey rejoined and everyone hears everyone (' + back.ms + ' ms)');
      report(errors.length === 0, tag0 + ': no page error (' + errors.length + ')');
      if (kind === 'offline') signalTree(old.pid, 'SIGCONT');
    } finally { await closeAll([...peers, ...dead].filter((p, i, a) => a.indexOf(p) === i)); }
  },

  async failover2(kind, count) {
    console.log('--- failover2-' + kind + '-' + count);
    const { peers, sid } = await bootRoom(count);
    const errors = [];
    peers.forEach((p) => p.page.on('pageerror', (e) => errors.push(p.tag + ' ' + e.message)));
    try {
      const agree = await waitHubAgreement(peers);
      report(!!agree, 'f2-' + kind + count + ': ' + count + ' peers agree on hub ' + (agree ? name(peers, agree.hub) : '(none)'));
      const first = await settle(peers, 'before');
      report(first.ok, 'f2-' + kind + count + ': everyone hears everyone before the failure');
      const hub1 = peers.find((p) => agree && p.pubkey === agree.hub);
      const t1 = Date.now();
      await failPeer(hub1, kind);
      const re1 = await waitHubAgreement(peers, { not: hub1.pubkey, limit: REELECT_LIMIT_MS, pollMs: Number(process.env.F2_POLL_MS || 300) });
      const re1Ms = Date.now() - t1;
      report(!!re1, 'f2-' + kind + count + ': first failure, ' + (count - 1) + ' peers agree on hub ' + (re1 ? name(peers, re1.hub) : '') + ' after ' + re1Ms + ' ms');
      const hub2 = peers.find((p) => re1 && p.pubkey === re1.hub);
      const t2 = Date.now();
      await failPeer(hub2, kind);
      const remaining = live(peers);
      const re2 = await waitHubAgreement(peers, { not: hub2.pubkey, limit: REELECT_LIMIT_MS });
      const re2Ms = Date.now() - t2;
      report(!!re2, 'f2-' + kind + count + ': second failure right after, ' + remaining.length + ' remaining agree on hub ' + (re2 ? name(peers, re2.hub) : '') + ' after ' + re2Ms + ' ms');
      const after = await settle(peers, 'after2');
      printMatrix(after.rows);
      const hear2Ms = Date.now() - t2;
      report(after.ok, 'f2-' + kind + count + ': every remaining peer hears every other, ' + hear2Ms + ' ms after the second failure');
      if (remaining.length === 1) {
        const st = await stateOf(remaining[0]);
        const voice = await remaining[0].page.evaluate(() => ({ connected: window.state.voiceConnected, participants: window.nostrVoice.session().getParticipants().length }));
        console.log('      lone peer state ' + JSON.stringify({ hub: name(peers, st.hub), peers: st.peers.length, voice }));
        report(st.hub === remaining[0].pubkey && voice.connected === true, 'f2-' + kind + count + ': the lone peer stays connected to voice and is its own hub');
      }
      if (process.env.HUBLOG || re2Ms > 4500 || hear2Ms > 7000) for (const p of live(peers)) console.log('      f2-hublog ' + p.tag + ' ' + p.pubkey.slice(0, 6) + ' ' + JSON.stringify((await p.page.evaluate(() => window.__hubLog)).filter((e) => e.at >= t1 - 500).map((e) => ({ ...e, t: undefined, at: e.at - t1 }))));
      if (process.env.HUBLOG || re2Ms > 4500 || hear2Ms > 7000) console.log('      f2-times hub1=' + hub1.tag + ' ' + hub1.pubkey.slice(0, 6) + ' hub2=' + hub2.tag + ' ' + hub2.pubkey.slice(0, 6) + ' second_failure_at=' + (t2 - t1));
      const newest = await spawnPeer('L' + (count + 1));
      newest.page.on('pageerror', (e) => errors.push(newest.tag + ' ' + e.message));
      await joinServer(newest, sid);
      const tLate = Date.now();
      await joinVoice(newest);
      peers.push(newest);
      const late = await settle(peers, 'late');
      printMatrix(late.rows);
      if (process.env.HUBLOG || late.ms > 3000) for (const p of live(peers)) console.log('      late-hublog ' + p.tag + ' ' + p.pubkey.slice(0, 6) + ' ' + JSON.stringify((await p.page.evaluate(() => window.__hubLog)).filter((e) => e.at >= tLate - 500).map((e) => ({ ...e, t: undefined, at: e.at - tLate }))));
      report(late.ok, 'f2-' + kind + count + ': a late joiner hears all remaining peers and is heard by all (' + late.ms + ' ms)');
      report(errors.length === 0, 'f2-' + kind + count + ': no page error (' + errors.length + ')');
      for (const hp of [hub1, hub2]) if (kind === 'offline') signalTree(hp.pid, 'SIGCONT');
      console.log('RECOVERY kind=' + kind + ' peers=' + count + ' hog=' + (process.env.HOG || 'none') + ' first_agree_ms=' + re1Ms + ' second_agree_ms=' + re2Ms + ' second_hear_ms=' + hear2Ms + ' late_ms=' + late.ms);
    } finally { await closeAll(peers); }
  },

  async busy(who, count) {
    console.log('--- busy-' + who + '-' + count);
    const { peers } = await bootRoom(count);
    try {
      const agree = await waitHubAgreement(peers);
      report(!!agree, 'busy-' + who + count + ': ' + count + ' peers agree on hub ' + (agree ? name(peers, agree.hub) : '(none)'));
      const first = await settle(peers, 'before');
      report(first.ok, 'busy-' + who + count + ': everyone hears everyone before');
      const hubPeer = peers.find((p) => agree && p.pubkey === agree.hub);
      const target = who === 'hub' ? hubPeer : peers.find((p) => p !== hubPeer);
      const ms = Number(process.env.BUSY_MS || 9000);
      const before = await Promise.all(peers.map(hubEvents));
      await busyMainThread(target, ms);
      await wait(ms + 6000);
      const afterEv = await Promise.all(peers.map(hubEvents));
      const changed = peers.filter((p, i) => JSON.stringify(before[i]) !== JSON.stringify(afterEv[i])).map((p) => p.tag);
      const hubsNow = await hubOf(peers);
      const same = new Set(hubsNow.map(([, s]) => s.hub));
      report(changed.length === 0 && same.size === 1 && [...same][0] === agree.hub, 'busy-' + who + count + ': main thread of ' + target.tag + (target === hubPeer ? ' (the hub)' : '') + ' blocked ' + ms + ' ms, no hub change or loss on any peer (events changed on: ' + (changed.join(',') || 'none') + ')');
      const after = await settle(peers, 'after');
      report(after.ok, 'busy-' + who + count + ': everyone still hears everyone (' + after.ms + ' ms)');
    } finally { await closeAll(peers); }
  },

  async start(kind, count) {
    const { peers } = await bootRoom(Number(count || kind || 3));
    try {
      const r = await settle(peers, 'start');
      printMatrix(r.rows);
      if (process.env.DUMP_EL) for (const p of peers) console.log('      els ' + p.tag + ' ' + JSON.stringify(await p.page.evaluate(() => [...document.querySelectorAll('audio')].map((el) => ({ peer: el.dataset.voicePeer && el.dataset.voicePeer.slice(0, 6), cls: el.className, paused: el.paused, sid: el.srcObject && el.srcObject.id.slice(0, 6), tracks: el.srcObject && el.srcObject.getTracks().map((t) => t.id.slice(0, 6) + t.readyState), parent: el.parentElement && el.parentElement.tagName })))));
      report(r.ok, 'start' + peers.length + ': every listener hears every other peer with its own tone (' + r.ms + ' ms)');
    } finally { await closeAll(peers); }
  },

  async failoverThread(kind) {
    console.log('--- failover-thread-' + kind);
    if (!SPEECH_DIR) { report(false, 'failover-thread: SPEECH_DIR must name a directory of 48 kHz mono 16-bit wav speech clips'); return; }
    const peers = [];
    for (let i = 0; i < 3; i++) peers.push(await spawnPeer('P' + (i + 1), { speechOffset: i * 7 }));
    try {
      const sid = await evalPoll(peers[0].page, async () => { await window.__zellous.servers.create('thread-' + Date.now().toString(36)); return window.state.currentServerId; });
      await wait(3000);
      for (const p of peers.slice(1)) await joinServer(p, sid);
      await evalPoll(peers[0].page, () => window.channelManager.showCreateModal(null, null));
      await wait(400);
      await peers[0].page.selectOption('#ccType', 'voice-thread');
      await peers[0].page.fill('#ccName', 'thread-one');
      await peers[0].page.locator('#ccSubmit').click();
      await wait(4000);
      for (const p of peers) { await p.page.evaluate(() => { const a = [...document.querySelectorAll('.ca-rail-channels a')].find((x) => x.textContent.includes('thread-one')); a && a.click(); }); await wait(1200); }
      for (const p of peers) await p.page.locator('#frSkip').click({ timeout: 2500 }).catch(() => {});
      const t0 = Date.now();
      await Promise.all(peers.map((p) => p.page.locator('.ds-g3-vtbar .ds-g3-evb', { hasText: 'Join thread' }).click()));
      const agree = await waitHubAgreement(peers);
      report(!!agree, 'thread-' + kind + ': three peers in the thread agree on hub ' + (agree ? name(peers, agree.hub) : '(none)'));
      const hubPeer = peers.find((p) => agree && p.pubkey === agree.hub);
      const survivors = peers.filter((p) => p !== hubPeer);
      const [R, S] = survivors;
      const shorts = {};
      for (const p of peers) shorts[p.tag] = await p.page.evaluate(() => window.auth.npubShort());
      const lanesOf = (p) => p.page.evaluate(() => [...document.querySelectorAll('.ds-g3-vtlane')].map((l) => ({ name: (l.querySelector('.ds-g3-vtname') || {}).textContent, lag: (l.querySelector('.ds-g3-vtlag') || {}).textContent || '' })));
      const lagS = (text) => { const m = /(?:(\d+):)?([\d.]+)\s*s?\s*behind/.exec(text || ''); return m ? (m[1] ? Number(m[1]) * 60 : 0) + Number(m[2]) : 0; };
      const lagOf = (lanes, tag) => { const l = lanes.find((x) => x.name === shorts[tag]); return l ? lagS(l.lag) : 0; };
      console.log('      hub ' + hubPeer.tag + ' ' + shorts[hubPeer.tag] + ', listener R=' + R.tag + ', other survivor S=' + S.tag);
      const lead = Number(process.env.THREAD_LEAD_S || 30);
      const speechS = Number(process.env.THREAD_SPEECH_S || 24);
      const sample = async () => R.page.evaluate(() => { const own = document.querySelector('.ds-g3-vtstate'); return { own: !!own && own.classList.contains('own'), lanes: [...document.querySelectorAll('.ds-g3-vtlane')].map((l) => ({ name: (l.querySelector('.ds-g3-vtname') || {}).textContent, lag: (l.querySelector('.ds-g3-vtlag') || {}).textContent || '' })) }; });
      const killAt = t0 + (lead + 11) * 1000;
      let last = null;
      while (Date.now() < killAt) { await wait(500); last = await sample(); }
      const hubLagBefore = lagOf(last.lanes, hubPeer.tag);
      const sLagBefore = lagOf(last.lanes, S.tag);
      console.log('      at the failure: R own talk ' + last.own + ', lag of the hub lane ' + hubLagBefore + ' s, lag of ' + S.tag + ' lane ' + sLagBefore + ' s');
      if (kind === 'close') await hubPeer.page.close();
      else if (kind === 'crash') process.kill(hubPeer.pid, 'SIGKILL');
      else if (kind === 'offline') { await hubPeer.context.setOffline(true); signalTree(hubPeer.pid, 'SIGSTOP'); }
      if (kind !== 'none') hubPeer.alive = false;
      const tKill = Date.now();
      const re = kind === 'none' ? { hub: hubPeer.pubkey } : await waitHubAgreement(peers, { not: hubPeer.pubkey, limit: REELECT_LIMIT_MS });
      report(!!re, 'thread-' + kind + ': survivors agree on hub ' + (re ? name(peers, re.hub) : '(none)') + ' ' + (Date.now() - tKill) + ' ms after the failure');
      const speechEnd = t0 + (lead + speechS) * 1000;
      let hubLagMinWhileTalking = Infinity, sLagPeak = 0, hubLagPeak = 0;
      const trace = [];
      while (Date.now() < speechEnd + 2000) {
        await wait(500);
        const cur = await sample();
        const hubLag = lagOf(cur.lanes, hubPeer.tag);
        hubLagPeak = Math.max(hubLagPeak, hubLag);
        sLagPeak = Math.max(sLagPeak, lagOf(cur.lanes, S.tag));
        if (cur.own && Date.now() < speechEnd - 1500) hubLagMinWhileTalking = Math.min(hubLagMinWhileTalking, hubLag);
        trace.push(Math.round((Date.now() - tKill) / 1000) + 's own=' + cur.own + ' hub=' + hubLag + ' ' + S.tag + '=' + lagOf(cur.lanes, S.tag));
      }
      console.log('      trace ' + trace.filter((_, i) => i % 4 === 0).join(' | '));
      console.log('      while R was talking after the failure: hub lane lag min ' + hubLagMinWhileTalking + ' s, peak ' + hubLagPeak + ' s; ' + S.tag + ' lane lag peak ' + sLagPeak + ' s');
      report(last.own && hubLagBefore > 3, 'thread-' + kind + ': the hub lane held ' + hubLagBefore + ' s of queued audio while ' + R.tag + ' was talking when the hub died');
      report(hubLagMinWhileTalking >= hubLagBefore - 0.5, 'thread-' + kind + ': the dead hub lane keeps its queued audio across the failure (min after ' + hubLagMinWhileTalking + ' s, before ' + hubLagBefore + ' s)');
      report(sLagPeak > sLagBefore + 2, 'thread-' + kind + ': ' + S.tag + ' audio keeps arriving through the new hub (lane lag ' + sLagBefore + ' s -> peak ' + sLagPeak + ' s)');
      const stoppedAt = Date.now();
      let hubPlayedMs = null;
      let tick = 0;
      while (Date.now() - stoppedAt < 60000 && hubPlayedMs === null) {
        await wait(1000);
        const cur = await sample();
        if (++tick % 8 === 0) console.log('      after stop ' + Math.round((Date.now() - stoppedAt) / 1000) + 's own=' + cur.own + ' ' + JSON.stringify(cur.lanes.map((l) => l.name.slice(0, 8) + ':' + l.lag)));
        const hubLane = cur.lanes.find((l) => l.name === shorts[hubPeer.tag]);
        if (!cur.own && hubLane && /catching/.test(hubLane.lag)) hubPlayedMs = Date.now() - stoppedAt;
      }
      report(hubPlayedMs !== null, 'thread-' + kind + ': after ' + R.tag + ' stops talking the queued audio of the hub lane is played (lane shows catching up after ' + hubPlayedMs + ' ms)');
      if (kind === 'offline') signalTree(hubPeer.pid, 'SIGCONT');
    } finally { await closeAll(peers); }
  },

  async scale() {
    const counts = (process.env.SCALE_COUNTS || '2,3,4,5').split(',').map(Number);
    const mode = process.env.SCALE_MODE || 'hub';
    const seconds = Number(process.env.SCALE_SECONDS || 20);
    console.log('--- scale ' + mode + ' counts ' + counts.join(','));
    for (const n of counts) {
      const { peers } = await bootRoom(n, { mesh: mode === 'mesh' });
      try {
        if (mode !== 'mesh') await waitHubAgreement(peers);
        await settle(peers, 'warm', { limit: 40000 });
        const talkers = Number(process.env.SCALE_TALKERS || n);
        const talking = new Set(peers.slice(1, 1 + talkers));
        if (talkers >= n) peers.forEach((p) => talking.add(p));
        for (const p of peers.filter((x) => !talking.has(x))) await evalPoll(p.page, () => window.nostrVoice.setMuted(true));
        await wait(3000);
        const results = await Promise.all(peers.map((p) => p.page.evaluate((ms) => window.__upload(ms), seconds * 1000)));
        const hubKey = mode === 'mesh' ? null : (await stateOf(peers[0])).hub;
        results.forEach((r, i) => {
          const kbps = (v) => Math.round((v * 8) / seconds / 100) / 10;
          console.log('UPLOAD mode=' + mode + ' talkers=' + talkers + ' peers=' + n + ' peer=' + peers[i].tag + (peers[i].pubkey === hubKey ? '(hub)' : '') + ' connections=' + r.peersBefore + '/' + r.peersAfter + ' rtp_payload_kbps=' + kbps(r.payload) + ' rtp_payload_plus_header_kbps=' + kbps(r.payload + r.header) + ' transport_kbps=' + kbps(r.transport));
        });
        const silent = new Set(peers.filter((x) => !talking.has(x)).map((p) => p.tag));
        if (process.env.HUBLOG) for (const p of peers) console.log('      hublog ' + p.tag + ' ' + p.pubkey.slice(0, 6) + ' ' + JSON.stringify(await p.page.evaluate(() => window.__hubLog)));
        const aud = await settle(peers, 'end', { limit: 8000, silent });
        report(aud.ok, 'scale ' + mode + ' ' + n + ': ' + talkers + ' talking, everyone hears every talker during the measurement');
      } finally { await closeAll(peers); }
    }
  }
};

const wanted = process.argv.slice(2);
if (!wanted.length) { console.log('usage: node scripts/ship/voice-room.mjs room3 video3 failover:<close|crash|offline>:<3|4> scale clip'); process.exit(1); }
await startRig();
try {
  for (const w of wanted) {
    const [name2, kind, count] = w.split(':');
    if (name2 === 'failover2') await scenarios.failover2(kind, Number(count || 3));
    else if (name2 === 'busy') await scenarios.busy(kind, Number(count || 3));
    else if (name2 === 'failover') await scenarios.failover(kind, Number(count || 3));
    else if (['rejoin', 'latejoin'].includes(name2) && !['close', 'crash', 'offline'].includes(kind)) { console.log('usage: ' + name2 + ':<close|crash|offline>:<peers>'); failures.push(w); }
    else if (name2 === 'rejoin') await scenarios.rejoin(kind, Number(count || 3));
    else if (name2 === 'latejoin') await scenarios.latejoin(kind, Number(count || 3), w.endsWith(':rejoin'));
    else if (name2 === 'start') await scenarios.start(kind, count);
    else if (name2 === 'failover-thread') await scenarios.failoverThread(kind);
    else await scenarios[name2]();
  }
} catch (e) { report(false, 'error: ' + e.message + '\n' + e.stack); }
reapBrowsers();
stopRig();
console.log(failures.length ? 'VOICE_ROOM_FAIL ' + failures.length : 'VOICE_ROOM_OK');
process.exit(failures.length ? 1 : 0);
