import { evalPoll, wait, report, bootRoom, closeAll, WITNESS_BASE } from './voice-room-rig.mjs';
import { startBlossom } from './blossom-local.mjs';
import { wavBytes } from './soundboard-ui-scenario.mjs';

const BLOSSOM_PORT = Number(process.env.BLOSSOM_PORT || 7743);
const LOW = 900;
const HIGH = 1500;
const TOL_HZ = 25;

const tapInit = () => {
  const taps = new WeakMap();
  let ctx = null;
  window.__elBands = async (pk, ms, hzs) => {
    ctx = ctx || new AudioContext({ sampleRate: 48000 });
    if (ctx.state !== 'running') await ctx.resume();
    const els = [...document.querySelectorAll('audio[data-voice-peer]')].filter((e) => e.dataset.voicePeer === pk && e.srcObject);
    const analysers = els.map((el) => {
      if (!taps.has(el) || taps.get(el).stream !== el.srcObject) { const an = ctx.createAnalyser(); an.fftSize = 2048; an.smoothingTimeConstant = 0; ctx.createMediaStreamSource(el.srcObject).connect(an); taps.set(el, { an, stream: el.srcObject }); }
      return { an: taps.get(el).an, el };
    });
    const peak = Object.fromEntries(hzs.map((h) => [h, 0]));
    const end = performance.now() + ms;
    while (performance.now() < end) {
      await new Promise((r) => setTimeout(r, 80));
      for (const { an, el } of analysers) {
        const gain = el.muted ? 0 : el.volume;
        const f = new Float32Array(an.frequencyBinCount); an.getFloatFrequencyData(f);
        for (const hz of hzs) {
          let p = 0;
          for (let k = Math.floor((hz - 30) * 2048 / 48000); k <= Math.ceil((hz + 30) * 2048 / 48000); k++) p += Math.pow(10, f[k] / 10);
          peak[hz] = Math.max(peak[hz], Math.sqrt(p) * gain);
        }
      }
    }
    return { peak, elements: els.length, volume: els.length ? els[0].volume : null };
  };
};

const listen = (p, sender, ms) => p.page.evaluate(({ pk, ms, hzs }) => window.__elBands(pk, ms, hzs), { pk: sender.pubkey, ms, hzs: [LOW, HIGH] });
const sbFn = (p, body, arg) => p.page.evaluate(async ({ body, arg }) => { const sb = window.__zellous.wireweave.soundboard; const sid = window.state.currentServerId; return await new Function('sb', 'sid', 'arg', 'return (async () => {' + body + '})()')(sb, sid, arg); }, { body, arg });
const forgePlay = (p, key, sha, createdAt, lead) => p.page.evaluate(async ({ key, sha, createdAt, lead }) => {
  const ww = window.__zellous.wireweave; const s = window.nostrVoice.session(); const sb = ww.soundboard; const sid = window.state.currentServerId;
  const [author, ...rest] = key.split(':');
  const sig = await ww.auth.sign({ kind: 30078, created_at: createdAt || Math.floor(Date.now() / 1000), tags: [['d', 'zellous-sound:' + s.roomId], ['s', sid]], content: JSON.stringify({ v: 1, id: rest.join(':'), author, sha }) });
  ww.pool.publish(sig);
  if (lead === null) return sig.created_at;
  await new Promise((r) => setTimeout(r, lead));
  const entry = sb.find(sid, key);
  const buf = await sb.buffer(entry, s);
  return { created: sig.created_at, played: s.playClip(buf, 1) };
}, { key, sha, createdAt, lead });
const shaOf = (p, key) => sbFn(p, 'return sb.find(sid, arg).sha256', key);
const waitFor = async (fn, limit = 12000) => { const t0 = Date.now(); while (Date.now() - t0 < limit) { if (await fn()) return Date.now() - t0; await wait(250); } return null; };

export const silenceScenario = async () => {
  console.log('--- sbsilence: refused plays make no audio at any receiver' + (WITNESS_BASE ? ' on ' + WITNESS_BASE : ' (local rig)'));
  const blossom = WITNESS_BASE ? null : startBlossom(BLOSSOM_PORT);
  const { peers } = await bootRoom(3);
  const [A, B, C] = peers;
  const LEAD = 350;
  try {
    for (const p of peers) {
      await p.page.addInitScript(tapInit);
      await p.page.evaluate(tapInit);
      await evalPoll(p.page, (port) => { if (port) window.__zellous.wireweave.media.servers = ['http://127.0.0.1:' + port]; window.__toasts = []; window.nostrVoice.session().setMuted(true); }, blossom ? BLOSSOM_PORT : 0);
      await p.page.locator('#frSkip').click({ timeout: 1500 }).catch(() => {});
    }
    const add = (name, hz, secs, allow) => sbFn(A, 'const f = new File([new Uint8Array(arg.bytes)], arg.name + ".wav", { type: "audio/wav" }); const c = await sb.addClip(sid, f, { name: arg.name, allow: arg.allow }); return sb.auth.pubkey + ":" + c.id;', { bytes: [...wavBytes(hz, secs)], name, allow });
    const freeKey = await add('free high', HIGH, 1.5, 'all');
    const lowKey = await add('free low', LOW, 1.5, 'all');
    const adminKey = await add('admin only', LOW, 1.5, 'admins');
    const hiddenKey = await add('to hide', LOW, 1.5, 'all');
    await waitFor(async () => (await sbFn(C, 'return sb.list(sid).length')) >= 10);
    await wait(1500);
    const shaFree = await shaOf(A, freeKey), shaLow = await shaOf(A, lowKey), shaAdmin = await shaOf(A, adminKey), shaHidden = await shaOf(A, hiddenKey);

    const control = Promise.all([listen(A, B, 4200), listen(C, B, 4200)]);
    await wait(300);
    await B.page.evaluate((label) => { const el = [...document.querySelectorAll('.ds-g3-sboard [role="button"]')].find((x) => x.textContent.includes(label)); el.click(); }, 'free high');
    const [cA, cC] = await control;
    report(cA.peak[HIGH] > 0.001 && cC.peak[HIGH] > 0.001, 'sbsilence: control, an allowed play by B is audible at A (' + cA.peak[HIGH].toExponential(2) + ') and at C (' + cC.peak[HIGH].toExponential(2) + ') at the speaker (decoded stream energy times the element volume, element volume ' + cA.volume + ')');
    const floor = Math.min(cA.peak[HIGH], cC.peak[HIGH]) / 20;
    await wait(3000);

    const refuse = async (label, key, sha, setup) => {
      if (setup) await setup();
      await wait(1200);
      const r = Promise.all([listen(A, B, 4200), listen(C, B, 4200)]);
      await wait(200);
      const res = await forgePlay(B, key, sha, 0, LEAD);
      const [a, c] = await r;
      report(res.played.ok && a.peak[LOW] < floor && c.peak[LOW] < floor, 'sbsilence: ' + label + ': B publishes the play and plays the clip (local playClip ok=' + res.played.ok + '), A hears ' + a.peak[LOW].toExponential(2) + ' and C hears ' + c.peak[LOW].toExponential(2) + ' at ' + LOW + ' Hz, below the allowed-play level / 20 (' + floor.toExponential(2) + ')');
      await wait(3000);
    };
    await refuse('an admins-only clip refused by the allow list', adminKey, shaAdmin);
    await refuse('a clip hidden by the owner', hiddenKey, shaHidden, async () => { await sbFn(A, 'await sb.setHidden(sid, arg, true)', hiddenKey); await waitFor(async () => await sbFn(B, 'return sb.find(sid, arg).hidden', hiddenKey)); });

    const base = Math.floor(Date.now() / 1000) + 2;
    const r3 = Promise.all([listen(A, B, 6000), listen(C, B, 6000)]);
    await wait(200);
    await forgePlay(B, freeKey, shaFree, base, LEAD);
    await wait(400);
    const second = await forgePlay(B, lowKey, shaLow, base + 1, LEAD);
    const [a3, c3] = await r3;
    report(second.played.ok && a3.peak[HIGH] > floor && c3.peak[HIGH] > floor && a3.peak[LOW] < floor && c3.peak[LOW] < floor, 'sbsilence: cooldown: B plays one admitted clip then a second play 1 s later; A and C hear the first (' + a3.peak[HIGH].toExponential(2) + ', ' + c3.peak[HIGH].toExponential(2) + ' at ' + HIGH + ' Hz) and not the second (' + a3.peak[LOW].toExponential(2) + ', ' + c3.peak[LOW].toExponential(2) + ' at ' + LOW + ' Hz)');

    await wait(11000);
    const t0 = Date.now();
    for (const [p, at, key, sha] of [[A, 0, freeKey, shaFree], [B, 800, freeKey, shaFree], [A, 2600, freeKey, shaFree], [B, 3400, freeKey, shaFree], [A, 5200, freeKey, shaFree], [B, 6000, freeKey, shaFree]]) {
      const d = at - (Date.now() - t0); if (d > 0) await wait(d);
      await forgePlay(p, key, sha, 0, null);
    }
    await wait(800);
    const r4 = Promise.all([listen(A, C, 4200), listen(B, C, 4200)]);
    await wait(200);
    const capRes = await forgePlay(C, lowKey, shaLow, 0, LEAD);
    const [a4, b4] = await r4;
    report(capRes.played.ok && a4.peak[LOW] < floor && b4.peak[LOW] < floor, 'sbsilence: room cap: with six plays admitted in the last 10 s a seventh play by C is silent at A (' + a4.peak[LOW].toExponential(2) + ') and B (' + b4.peak[LOW].toExponential(2) + ')');

    await wait(11000);
    const r5 = Promise.all([listen(A, C, 4200), listen(B, C, 4200)]);
    await wait(200);
    await C.page.evaluate((label) => { const el = [...document.querySelectorAll('.ds-g3-sboard [role="button"]')].find((x) => x.textContent.includes(label)); el.click(); }, 'free low');
    const [a5, b5] = await r5;
    report(a5.peak[LOW] > floor && b5.peak[LOW] > floor, 'sbsilence: after the window C\'s allowed play is audible again at A (' + a5.peak[LOW].toExponential(2) + ') and B (' + b5.peak[LOW].toExponential(2) + ')');
    await wait(3000);
    const restored = await A.page.evaluate((pk) => [...document.querySelectorAll('audio[data-voice-peer]')].filter((e) => e.dataset.voicePeer === pk).map((e) => +e.volume.toFixed(2)), C.pubkey);
    const master = await A.page.evaluate(() => window.state.masterVolume);
    report(restored.length > 0 && restored.every((v) => Math.abs(v - (typeof master === 'number' ? master : 1)) < 0.01), 'sbsilence: after every silence window the element volume is back at the master volume (' + restored.join(',') + ' of ' + master + ')');
  } finally {
    if (blossom) blossom.close();
    await closeAll(peers);
  }
};
