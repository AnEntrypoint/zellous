import { evalPoll, wait, report, bootRoom, closeAll, WITNESS_BASE } from './voice-room-rig.mjs';
import { startBlossom } from './blossom-local.mjs';
import { wavBytes, waitFor } from './soundboard-ui-scenario.mjs';

const BLOSSOM_PORT = Number(process.env.BLOSSOM_PORT || 7745);
const sbFn = (p, body, arg) => p.page.evaluate(async ({ body, arg }) => { const sb = window.__zellous.wireweave.soundboard; const sid = window.state.currentServerId; try { return { ok: true, value: await new Function('sb', 'sid', 'arg', 'return (async () => {' + body + '})()')(sb, sid, arg) }; } catch (e) { return { ok: false, error: String(e.message) }; } }, { body, arg });
const publish = (p, d, content, extraTags = []) => p.page.evaluate(async ({ d, content, extraTags }) => { const ww = window.__zellous.wireweave; const sig = await ww.auth.sign({ kind: 30078, created_at: Math.floor(Date.now() / 1000), tags: [['d', d], ...extraTags], content: JSON.stringify(content) }); ww.pool.publish(sig); return sig.id; }, { d, content, extraTags });

export const authScenario = async () => {
  console.log('--- sbauth: unauthorised play and edit refused on sender and receiver, plus defect checks' + (WITNESS_BASE ? ' on ' + WITNESS_BASE : ' (local rig)'));
  const blossom = WITNESS_BASE ? null : startBlossom(BLOSSOM_PORT);
  const { peers } = await bootRoom(3);
  const [A, B, C] = peers;
  try {
    for (const p of peers) {
      await evalPoll(p.page, (port) => { if (port) window.__zellous.wireweave.media.servers = ['http://127.0.0.1:' + port]; window.__toasts = []; const orig = window.ui.showToast; window.ui.showToast = function (m) { window.__toasts.push(String(m)); return orig.apply(this, arguments); }; window.nostrVoice.session().setMuted(true); }, blossom ? BLOSSOM_PORT : 0);
      await p.page.locator('#frSkip').click({ timeout: 1500 }).catch(() => {});
    }
    const clip = await sbFn(A, 'const f = new File([new Uint8Array(arg.bytes)], "auth.wav", { type: "audio/wav" }); const c = await sb.addClip(sid, f, { name: "owner clip", allow: "admins" }); return { key: sb.auth.pubkey + ":" + c.id, id: c.id, sha: c.sha256, url: c.url, bytes: c.bytes, durMs: c.durMs };', { bytes: [...wavBytes(640, 1.2)] });
    await waitFor(async () => (await sbFn(C, 'return sb.find(sid, arg) ? true : false', clip.value.key)).value);

    const edits = [];
    for (const [label, body] of [['rename', 'await sb.rename(sid, arg, "hijack")'], ['allow', 'await sb.setAllow(sid, arg, "all")'], ['volume', 'await sb.setVolume(sid, arg, 0.1)'], ['remove', 'await sb.remove(sid, arg)']]) edits.push([label, await sbFn(B, body, clip.value.id)]);
    report(edits.every(([, r]) => !r.ok && /only the author/.test(r.error)), 'sbauth: B\'s edits of A\'s clip are refused on send: ' + edits.map(([l, r]) => l + '=' + r.error).join('; '));

    await publish(B, 'zellous-soundboard:' + (await B.page.evaluate(() => window.state.currentServerId)), { v: 1, clips: [{ id: clip.value.id, name: 'hijack', url: clip.value.url, sha256: clip.value.sha, bytes: clip.value.bytes, durMs: clip.value.durMs, order: 0, allow: 'all' }] });
    await wait(2500);
    const view = await sbFn(C, 'return sb.list(sid, { includeHidden: true }).filter((c) => c.name === "owner clip" || c.name === "hijack").map((c) => ({ key: c.key, name: c.name, allow: c.allow }))');
    const orig = view.value.find((c) => c.key === clip.value.key);
    report(!!orig && orig.name === 'owner clip' && orig.allow === 'admins', 'sbauth: B\'s forged board event claiming A\'s clip id cannot change A\'s clip at C (A\'s entry stays "' + (orig && orig.name) + '", allow ' + (orig && orig.allow) + '; the forged copy is B\'s own entry: ' + JSON.stringify(view.value.filter((c) => c.name === 'hijack').map((c) => c.key.slice(0, 6))) + ')');

    const sid = await A.page.evaluate(() => window.state.currentServerId);
    await publish(B, 'zellous-soundboard-hide:' + sid, { v: 1, hidden: [clip.value.key] });
    await publish(B, 'zellous-soundboard-mute:' + sid, { v: 1, muted: [A.pubkey, C.pubkey] });
    await wait(2500);
    const after = await sbFn(C, 'return { hidden: sb.find(sid, arg.key).hidden, mutedA: sb.isPlayerMuted(sid, arg.a), mutedC: sb.isPlayerMuted(sid, arg.c) }', { key: clip.value.key, a: A.pubkey, c: C.pubkey });
    report(after.value.hidden === false && after.value.mutedA === false && after.value.mutedC === false, 'sbauth: hide and mute lists signed by member B are ignored at C (' + JSON.stringify(after.value) + ')');

    const prep = await sbFn(B, 'await sb.prepare(sid, arg)', clip.value.key);
    report(!prep.ok && /may not play/.test(prep.error), 'sbauth: B playing A\'s admins-only clip is refused on send (' + prep.error + ')');
    const play = await B.page.evaluate(async ({ key, sha }) => { const ww = window.__zellous.wireweave; const s = window.nostrVoice.session(); const [author, ...rest] = key.split(':'); const sig = await ww.auth.sign({ kind: 30078, created_at: Math.floor(Date.now() / 1000), tags: [['d', 'zellous-sound:' + s.roomId], ['s', window.state.currentServerId]], content: JSON.stringify({ v: 1, id: rest.join(':'), author, sha }) }); ww.pool.publish(sig); return { id: sig.id, by: ww.auth.pubkey, at: sig.created_at * 1000 }; }, { key: clip.value.key, sha: clip.value.sha });
    await wait(2000);
    const verdict = await sbFn(C, 'return sb.verifyPlay(sid, { id: arg.id, author: arg.author, sha: arg.sha, by: arg.by }) ? "accepted" : "refused"', { id: clip.value.id, author: A.pubkey, sha: clip.value.sha, by: B.pubkey });
    report(verdict.value === 'refused', 'sbauth: the same play seen at C is refused by the receiver (' + verdict.value + '); silence of its audio is witnessed by sbsilence');

    await A.page.locator('.ds-g3-sboard [role="button"]').first().click();
    await wait(900);
    const cap = await A.page.evaluate(() => { const el = document.querySelector('.ds-g3-sbwait'); return { text: el.textContent, hiddenNumber: !!el.querySelector('[aria-hidden="true"]'), spoken: [...el.childNodes].filter((n) => n.nodeType === 3).map((n) => n.textContent).join('').trim() }; });
    report(/cooldown/.test(cap.text) && cap.hiddenNumber && !/\d/.test(cap.spoken), 'sbauth: the cooldown caption hides its changing number from screen readers, so it does not announce every second (spoken part "' + cap.spoken + '")');

    const schema = await A.page.evaluate(async () => { const m = await import('wireweave'); const s = m.soundboardSchema; const base = { id: 'x1', name: 'n', sha256: 'a'.repeat(64), bytes: 10, durMs: 100 }; return { https: !!s.normalizeClip({ ...base, url: 'https://h.example/a.wav' }), http: !!s.normalizeClip({ ...base, url: 'http://h.example/a.wav' }), loop: !!s.normalizeClip({ ...base, url: 'http://127.0.0.1:1/a.wav' }) }; });
    report(schema.https && !schema.http && schema.loop, 'sbauth: a clip url must be https (http only for loopback): ' + JSON.stringify(schema));

    const exp = await sbFn(A, 'return sb.exportBoard(sid)');
    const imp = await sbFn(A, 'const r = await sb.importBoard(sid, arg); return r', exp.value);
    report(imp.ok && imp.value.added === 0 && imp.value.skipped.length === 1 && /already on your board/.test(imp.value.skipped[0].reason), 'sbauth: importing a board whose clips are already there adds nothing and says so (' + JSON.stringify(imp.value) + ')');

    const leak = await sbFn(A, 'sb.unsubscribe(sid); sb.subscribe(sid); sb.unsubscribe(sid); sb.subscribe(sid); let n = 0; const f = (e) => { if (e.detail.serverId === sid) n++; }; sb.addEventListener("updated", f); sb.roles.dispatchEvent(new CustomEvent("updated", { detail: { serverId: sid } })); sb.removeEventListener("updated", f); return n');
    report(leak.ok && leak.value === 1, 'sbauth: after two unsubscribe and subscribe cycles one roles update fires one board update (' + leak.value + ')');

    if (blossom) {
      const open = await sbFn(A, 'const f = new File([new Uint8Array(arg.bytes)], "open.wav", { type: "audio/wav" }); const c = await sb.addClip(sid, f, { name: "open clip", allow: "all" }); return sb.auth.pubkey + ":" + c.id', { bytes: [...wavBytes(555, 1)] });
      await waitFor(async () => (await sbFn(B, 'return sb.find(sid, arg) ? true : false', open.value)).value);
      blossom.state.stallGets = true;
      const stalled = await B.page.evaluate(async (key) => { const sb = window.__zellous.wireweave.soundboard; sb.buffers.clear(); const t0 = Date.now(); try { await sb.prepare(window.state.currentServerId, key, window.nostrVoice.session()); return { ok: true }; } catch (e) { return { ok: false, error: e.message, ms: Date.now() - t0 }; } }, open.value);
      blossom.state.stallGets = false;
      const recovered = await B.page.evaluate(async (key) => { try { await window.__zellous.wireweave.soundboard.prepare(window.state.currentServerId, key, window.nostrVoice.session()); return true; } catch (e) { return e.message; } }, open.value);
      report(!stalled.ok && /did not answer within 15 s/.test(stalled.error) && stalled.ms < 20000 && recovered === true, 'sbauth: a storage host that never answers fails the play after ' + stalled.ms + ' ms ("' + stalled.error + '") and the next play works (' + recovered + ')');
      const many = await sbFn(A, 'const keys = []; for (let i = 0; i < 18; i++) { const bytes = new Uint8Array(arg.base.slice()); bytes[44 + i * 2] = 7 + i; const c = await sb.addClip(sid, new File([bytes], "m" + i + ".wav", { type: "audio/wav" }), { name: "many " + i, allow: "all" }); keys.push(sb.auth.pubkey + ":" + c.id); } return keys', { base: [...wavBytes(300, 0.5)] });
      await waitFor(async () => (await sbFn(B, 'return sb.list(sid).filter((c) => /^many/.test(c.name)).length', null)).value === 18, 30000);
      const size = await B.page.evaluate(async (keys) => { const sb = window.__zellous.wireweave.soundboard; for (const k of keys) await sb.prepare(window.state.currentServerId, k, window.nostrVoice.session()); return sb.buffers.size; }, many.value);
      report(many.ok && size <= 16, 'sbauth: after preparing 18 distinct clips the decoded cache holds ' + size + ' buffers (limit 16)');
    }
  } finally {
    if (blossom) blossom.close();
    await closeAll(peers);
  }
};
