import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
const require = createRequire(new URL('../../package.json', import.meta.url));

const OUT_DIR = process.env.WATCH_OUT || '/config/workspace/tmp/guests-watch';
const SERVER_ID = process.env.WATCH_SERVER_ID || '988af764450d7128e20e8d31004efb717fd10abfd79e57224465863d81468711:discord-367741339393327104';
const BASE = process.env.WATCH_BASE || 'https://anentrypoint.github.io/zellous/nostr-chat/';
const DURATION_S = Number(process.env.WATCH_SECONDS || 120);
const INTERVAL_MS = Number(process.env.WATCH_INTERVAL_MS || 500);
const PROFILE = process.env.WATCH_PROFILE || '/config/tmp/claude-1000/-config-workspace-zellous/9342f101-99ea-4864-87a5-c6714a6e416e/scratchpad/guests-watch-profile';
const hhmmss = (ms) => new Date(ms).toISOString().slice(11, 23);

export const analyze = (samples, events, rooms = []) => {
  const roomName = (id) => { const r = rooms.find((x) => x.roomId === id); return (id ? id.slice(0, 14) : 'no room') + (r ? ' (' + r.name + ')' : ''); };
  const lines = [];
  const rosters = events.filter((e) => e.kind === 30078).map((e) => ({ ...e, content: safeJson(e.content) })).filter((e) => e.content && Array.isArray(e.content.guests));
  const edges = events.filter((e) => e.kind === 20043).map((e) => ({ room: e.room, t: e.t, created_at: e.created_at, user: tag(e, 'u'), on: tag(e, 's') === '1', ms: Number(tag(e, 'ms')) || null, by: e.pubkey }));
  const names = new Map();
  for (const r of rosters) for (const g of r.content.guests) names.set(g.id, g.name);
  const byRow = new Map();
  for (const s of samples) for (const r of s.rows) { const k = r.name; if (!byRow.has(k)) byRow.set(k, []); byRow.get(k).push({ t: s.t, ...r }); }
  const guestRows = [...byRow.entries()].filter(([, v]) => v.some((x) => x.via));
  lines.push('samples ' + samples.length + ' from ' + (samples[0] ? hhmmss(samples[0].t) : '-') + ' to ' + (samples.length ? hhmmss(samples[samples.length - 1].t) : '-') + ', raw events ' + events.length + ' (roster ' + rosters.length + ', speaking edges ' + edges.length + ')');
  if (!guestRows.length) lines.push('no guest row was ever shown');
  for (const [name, rows] of guestRows) {
    const guestId = [...names.entries()].find(([, n]) => n === name);
    const id = guestId ? guestId[0] : null;
    lines.push('');
    lines.push('GUEST ' + name + (id ? ' (discord id ' + id + ')' : ''));
    const first = rows.find((r) => r.via);
    const avatar = rows.find((r) => r.img);
    lines.push('  first shown ' + hhmmss(first.t) + ', badge ' + (rows.some((r) => r.badge) ? 'yes' : 'NO') + ', avatar ' + (avatar ? avatar.img.slice(0, 80) : 'none (initial ' + first.initial + ')'));
    const changes = (key, label) => {
      let prev = null; const out = [];
      for (const r of rows) { if (r[key] !== prev) { out.push(hhmmss(r.t) + ' ' + label + ' ' + (r[key] ? 'ON' : 'off')); prev = r[key]; } }
      return out;
    };
    lines.push('  ring:  ' + (changes('talk', 'ring').join('; ') || 'never'));
    lines.push('  muted: ' + (changes('muted', 'mute').join('; ') || 'never'));
    const last = rows[rows.length - 1]; const lastSample = samples[samples.length - 1];
    lines.push('  last shown ' + hhmmss(last.t) + (lastSample && last.t < lastSample.t - INTERVAL_MS * 3 ? ', removed (absent from every sample after that, about ' + ((lastSample.t - last.t) / 1000).toFixed(1) + ' s before the end)' : ', still shown at the end'));
    if (id) {
      const mine = edges.filter((e) => e.user === id);
      lines.push('  bridge edges for this guest: ' + (mine.length ? mine.map((e) => hhmmss(e.t) + ' ' + (e.on ? 'start' : 'stop')).join('; ') : 'none'));
      const starts = mine.filter((e) => e.on); const stops = mine.filter((e) => !e.on);
      const ringOn = rows.filter((r, i) => r.talk && !(rows[i - 1] && rows[i - 1].talk)).map((r) => r.t);
      const ringOff = rows.filter((r, i) => !r.talk && rows[i - 1] && rows[i - 1].talk).map((r) => r.t);
      const lags = ringOn.map((t) => { const prior = starts.filter((s) => s.t <= t); return prior.length ? t - prior[prior.length - 1].t : null; }).filter((x) => x != null);
      if (lags.length) lines.push('  ring on after the nearest earlier start edge, per ring (' + lags.length + '): min ' + Math.min(...lags) + ' ms, max ' + Math.max(...lags) + ' ms (samples are ' + INTERVAL_MS + ' ms apart)');
      if (stops.length && ringOff.length) { const stopAfter = stops[stops.length - 1]; const off = ringOff.find((t) => t >= stopAfter.t - 1000); lines.push('  last stop edge to ring off: ' + (off ? (off - stopAfter.t) + ' ms' : 'ring did not go off after it')); }
      const lastStart = starts[starts.length - 1];
      if (lastStart && !stops.length) { const off = ringOff.find((t) => t >= lastStart.t); lines.push('  no stop edge seen; last start to ring off: ' + (off ? (off - lastStart.t) + ' ms (limit 4000)' : 'ring still on')); }
      const stuck = rows.filter((r) => r.talk && !mine.some((e) => e.on && e.t <= r.t && r.t - e.t < 4600));
      lines.push('  samples with the ring on and no start edge in the previous 4.6 s: ' + stuck.length);
      const mutedRing = rows.filter((r) => r.talk && r.muted).length;
      lines.push('  samples with the ring on while muted: ' + mutedRing);
    }
  }
  const rosterLine = rosters.map((r) => hhmmss(r.t) + ' room ' + roomName(r.room) + ' roster [' + r.content.guests.map((g) => g.name + (g.selfMute ? ' muted' : '') + (g.selfDeaf ? ' deaf' : '')).join(', ') + '] signed by ' + String(r.pubkey).slice(0, 8)).join('\n    ');
  lines.push('');
  lines.push('ROSTER EVENTS\n    ' + (rosterLine || 'none'));
  return lines.join('\n');
};
const safeJson = (s) => { try { return JSON.parse(s); } catch { return null; } };
const tag = (e, k) => ((e.tags || []).find((t) => t[0] === k) || [])[1];

if (process.argv[2] === '--analyze') {
  const dir = process.argv[3];
  const samples = fs.readFileSync(path.join(dir, 'samples.jsonl'), 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l));
  const events = fs.existsSync(path.join(dir, 'events.jsonl')) ? fs.readFileSync(path.join(dir, 'events.jsonl'), 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)) : [];
  const metaPath = path.join(dir, 'meta.json');
  const rooms = fs.existsSync(metaPath) ? (safeJson(fs.readFileSync(metaPath, 'utf8')) || {}).rooms || [] : [];
  console.log(analyze(samples, events, rooms));
  process.exit(0);
}

const { chromium } = require('playwright');
const stamp = new Date().toISOString().replace(/[:.]/g, '-');
const dir = path.join(OUT_DIR, stamp);
fs.mkdirSync(dir, { recursive: true });
fs.mkdirSync(PROFILE, { recursive: true });
const samplesFile = path.join(dir, 'samples.jsonl'); const eventsFile = path.join(dir, 'events.jsonl'); const metaFile = path.join(dir, 'meta.json');
const log = (s) => console.log('GUESTS_WATCH ' + hhmmss(Date.now()) + ' ' + s);

const ctx = await chromium.launchPersistentContext(PROFILE, { headless: true, args: ['--no-sandbox', '--deny-permission-prompts'], ...(process.env.CHROME_EXE ? { executablePath: process.env.CHROME_EXE } : {}), viewport: { width: 1440, height: 900 }, permissions: [] });
await ctx.addInitScript(() => {
  window.__blocked = { events: [], media: 0, rtc: 0 };
  const send = WebSocket.prototype.send;
  WebSocket.prototype.send = function (data) {
    if (typeof data === 'string' && data.startsWith('["EVENT"')) { try { const e = JSON.parse(data)[1]; window.__blocked.events.push({ kind: e.kind, at: Date.now(), tags: (e.tags || []).map((t) => t.slice(0, 2).map((x) => String(x).slice(0, 40))), text: String(e.content || '').slice(0, 80) }); } catch { window.__blocked.events.push({ kind: '?', at: Date.now() }); } return; }
    return send.call(this, data);
  };
  if (navigator.mediaDevices) navigator.mediaDevices.getUserMedia = async () => { window.__blocked.media++; throw new DOMException('blocked by the read-only watcher', 'NotAllowedError'); };
  window.RTCPeerConnection = function () { window.__blocked.rtc++; throw new Error('blocked by the read-only watcher'); };
});
const page = ctx.pages()[0] || await ctx.newPage();
const errs = []; page.on('pageerror', (e) => errs.push(e.message));
await page.goto(BASE + '?cb=' + Date.now());
await page.waitForFunction(() => window.appReady === true, null, { timeout: 60000 });
await page.evaluate(() => { const b = document.querySelector('#frSkip'); if (b) b.click(); });
const me = await page.evaluate(() => window.__zellous.wireweave.auth.pubkey);
await page.evaluate(async (sid) => { await window.__zellous.servers.join(sid, { name: '247420' }); }, SERVER_ID);
const found = await page.waitForFunction(() => (window.state.channels || []).some((c) => c.type === 'voice') ? window.state.channels.filter((c) => c.type === 'voice').map((c) => c.name) : false, null, { timeout: 60000, polling: 500 }).then((h) => h.jsonValue()).catch(() => null);
log('identity ' + me.slice(0, 8) + ' (plain member, no microphone, no events sent), server ' + SERVER_ID.slice(0, 12) + '... voice channels ' + JSON.stringify(found));
if (!found) { log('NO_VOICE_CHANNELS: the server did not load its channels'); await ctx.close(); process.exit(3); }
const rooms = await page.evaluate(async (sid) => {
  const out = [];
  for (const c of window.state.channels.filter((x) => x.type === 'voice')) {
    const hex = Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(sid + ':voice:' + c.name))), (b) => b.toString(16).padStart(2, '0')).join('');
    out.push({ name: c.name, roomId: 'zellous' + hex.slice(0, 16) });
  }
  window.__rooms = out; window.__ev = []; window.__samples = [];
  const ww = window.__zellous.wireweave;
  ww.pool.subscribe('guest-evidence', [{ kinds: [30078], '#d': out.map((r) => 'zellous-voice-guests:' + r.roomId) }, { kinds: [20043], '#r': out.map((r) => r.roomId) }], (e) => window.__ev.push({ t: Date.now(), kind: e.kind, pubkey: e.pubkey, created_at: e.created_at, tags: e.tags, content: e.content.slice(0, 4000), room: ((e.tags.find((x) => x[0] === 'r') || e.tags.find((x) => x[0] === 'd') || [])[1] || '').replace('zellous-voice-guests:', '') }));
  const sample = () => {
    const rows = [];
    for (const el of document.querySelectorAll('.ca-rail-channels .vu')) {
      let p = el.previousElementSibling; while (p && p.classList.contains('vu')) p = p.previousElementSibling;
      const channel = p ? (p.textContent || '').trim().slice(0, 40) : '';
      const mo = el.querySelector('.mo');
      const img = el.querySelector('img');
      const initial = img ? '' : ((el.querySelector('.ds-g3-vu-av') || {}).textContent || '');
      const clone = el.cloneNode(true); clone.querySelectorAll('.mo, .ds-g3-vu-via, .ds-g3-vu-av').forEach((n) => n.remove());
      rows.push({ channel, name: clone.textContent.trim(), via: el.dataset.via === 'discord', badge: !!el.querySelector('.ds-g3-vu-via'), talk: el.classList.contains('talk'), muted: !!mo && getComputedStyle(mo).display !== 'none', img: img ? img.src : '', initial });
    }
    window.__samples.push({ t: Date.now(), rows });
  };
  window.__sampler = setInterval(sample, 500);
  return out;
}, SERVER_ID);
log('rooms ' + JSON.stringify(rooms));
fs.writeFileSync(metaFile, JSON.stringify({ start: Date.now(), me, serverId: SERVER_ID, base: BASE, rooms, durationS: DURATION_S, intervalMs: INTERVAL_MS }, null, 1));
const t0 = Date.now(); let nS = 0; let nE = 0;
const drain = async () => {
  const d = await page.evaluate(() => { const s = window.__samples.splice(0); const e = window.__ev.splice(0); return { s, e }; });
  for (const s of d.s) fs.appendFileSync(samplesFile, JSON.stringify(s) + '\n');
  for (const e of d.e) fs.appendFileSync(eventsFile, JSON.stringify(e) + '\n');
  nS += d.s.length; nE += d.e.length;
};
while (Date.now() - t0 < DURATION_S * 1000) {
  await new Promise((r) => setTimeout(r, 2000));
  await drain();
}
await drain();
const blocked = await page.evaluate(() => { clearInterval(window.__sampler); return window.__blocked; });
fs.writeFileSync(metaFile, JSON.stringify({ start: t0, end: Date.now(), me, serverId: SERVER_ID, rooms, durationS: DURATION_S, intervalMs: INTERVAL_MS, samples: nS, events: nE, blockedOutgoingEvents: blocked.events.length, blockedKinds: blocked.events.map((e) => e.kind), mediaRequests: blocked.media, peerConnections: blocked.rtc, pageErrors: errs.slice(0, 5) }, null, 1));
await ctx.close();
const samples = fs.readFileSync(samplesFile, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l));
const events = fs.existsSync(eventsFile) ? fs.readFileSync(eventsFile, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)) : [];
const table = analyze(samples, events, rooms) + '\n\nSAFETY outgoing EVENT frames dropped by the watcher: ' + blocked.events.length + ' ' + JSON.stringify(blocked.events.map((e) => ({ kind: e.kind, tags: e.tags, text: e.text }))) + ', microphone requests ' + blocked.media + ', peer connections ' + blocked.rtc + ', page errors ' + errs.length;
fs.writeFileSync(path.join(dir, 'table.txt'), table + '\n');
console.log(table);
log('evidence in ' + dir);
process.exit(0);
