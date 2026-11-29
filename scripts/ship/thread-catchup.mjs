import { fs, path, align, features, medianF0, toRate16k, unionCoverage, missingRunPresent, HOP, HOP_MS, evalPoll, chromium, generateSecretKey, getPublicKey, WORK, PORT, RATE, LEAD_S, MISSING_VOICED_LIMIT_MS, launchOptions, CLIP_WITNESS_PACING, wavBytes, speech, silence, join, captureInit, failures, report, startRig, stopRig, fetchCapture, decodeCapture, receivedStream, audibleSegments, analyseTimeline, runPair, frameMs, boundaries, printHeard, timelineReport, chunkedContinuity, runInPage, withoutRepeats, netMissing, baselineInterrupt, summariseRun } from './thread-catchup-rig.mjs';

const scenarios = {
  async interrupt(runName = 'interrupt', quiet = false, floor = []) {
    const a = speech(20, 0, 0);
    const b = speech(5, 30);
    const run = await runPair({ name: runName, shots: !quiet, mics: { A: join(silence(LEAD_S), a, silence(8)), R: join(silence(LEAD_S + 7), b, silence(14)) } });
    const tl = analyseTimeline(run.timeline);
    if (!process.env.REANALYSE) {
      const spliced = JSON.parse(fs.readFileSync(path.join(WORK, runName + '-events-R.json'), 'utf8')).filter((e) => e.type === 'clip-spliced').map((e) => JSON.parse(e.detail));
      console.log('      SPLICES ' + spliced.length + ' ' + JSON.stringify(spliced.map((s) => ({ mode: s.alignMode, back: s.alignShiftMs, front: s.frontShiftMs, corr: s.alignCorrelation, hole: s.holeFrames, ins: s.insertedFrames, filled: s.filledFrames, lead: s.leadingUnplacedMs }))));
    }
    const segments = audibleSegments(run.capture, Number(process.env.MIN_SEG_S || 0.25));
    const source = toRate16k(a, RATE);
    const r = align(withoutRepeats(segments, source), source);
    printHeard(segments, r, run.timeline[0].at);
    if (process.env.DEBUG_SEGS) for (const seg of segments) { const one = align(seg.samples, source); console.log('      seg ' + (seg.live ? 'live' : 'clip') + ' dur ' + frameMs(seg.samples.length) + ' aligned source ' + Math.round(one.startMs) + '..' + Math.round(one.endMs) + ' cost ' + one.meanVoicedCost.toFixed(2)); }
    for (const bd of boundaries(segments, r)) console.log('      boundary ' + bd.from + '->' + bd.to + ' source ' + bd.sourceBeforeMs + ' -> ' + bd.sourceAfterMs + ' ms');
    timelineReport('interrupt', tl);
    const received = align(receivedStream(run.capture), source);
    const planted = Number(process.env.PLANT_CUT_MS || 0);
    const heardSegments = segments.map((seg, i) => (planted && i === 2 ? join(seg.samples.subarray(0, Number(process.env.PLANT_AT_MS || 2000) * 16), seg.samples.subarray(Number(process.env.PLANT_AT_MS || 2000) * 16 + Math.round(planted * 16))) : seg.samples));
    const unionRaw = unionCoverage(heardSegments, source);
    const net = netMissing(unionRaw.missingRuns, floor);
    const union = { ...unionRaw, missingRuns: net.runs, missingVoicedMs: net.ms };
    console.log('      REPEATED_RUNS ' + JSON.stringify(unionRaw.repeatedRuns) + ' total ' + unionRaw.repeatedVoicedMs + ' ms');
    const metrics = { run: runName, repeatedVoicedMs: unionRaw.repeatedVoicedMs, playedMissingVoicedMs: union.missingVoicedMs, playedLongestMissingMs: r.longestMissingRunMs, receivedMissingVoicedMs: received.missingVoicedMs, receivedLongestMissingMs: received.longestMissingRunMs };
    console.log('      RUN_METRICS ' + JSON.stringify(metrics));
    if (process.env.DEBUG_COST) for (const [a, b] of r.missingRuns) console.log('      cost ' + a + '..' + b + ': ' + Array.from(r.costAt.slice(Math.round(a / HOP_MS) - 4, Math.round(b / HOP_MS) + 4)).map((c) => c.toFixed(0)).join(' '));
    console.log('      MISSING_RUNS played ' + JSON.stringify(union.missingRuns) + ' (sequential ' + JSON.stringify(r.missingRuns) + ') received ' + JSON.stringify(received.missingRuns));
    console.log('      the stream as received (muted or not) aligned to source ' + Math.round(received.startMs) + '..' + Math.round(received.endMs) + ' ms, cost ' + received.meanVoicedCost.toFixed(2) + ', windows damaged before our code saw them: [' + received.gapWindows.join(',') + '] and cost>6 at [' + received.windows.filter((w) => w.cost !== null && w.cost > 6).map((w) => w.second).join(',') + ']');
    const damaged = new Set(received.windows.filter((w) => w.voiced >= 10 && (w.cost === null || w.cost > 6)).map((w) => w.second));
    const ours = r.gapWindows.filter((w) => !damaged.has(w));
    report(segments.some((seg) => !seg.live), 'interrupt: a catch-up segment played');
    report(ours.length === 0, 'interrupt: no voiced source second is missing that the received stream itself had (heard gap windows ' + r.gapWindows.join(',') + ', of which damaged in transit ' + r.gapWindows.filter((w) => damaged.has(w)).join(',') + ')');
    report(r.endMs - r.startMs > 15000, 'interrupt: the played audio spans ' + Math.round((r.endMs - r.startMs) / 1000) + ' s of the 20 s source');
    const control = align(join(...segments.filter((seg) => seg.live).map((seg) => seg.samples)), source);
    report(control.endMs - control.startMs < 12000, 'interrupt: control, without the catch-up segments the heard audio spans only ' + Math.round((control.endMs - control.startMs) / 1000) + ' s of the 20 s source');
    report(union.missingVoicedMs <= MISSING_VOICED_LIMIT_MS, 'interrupt: ' + runName + ' missing voiced audio ' + union.missingVoicedMs + ' ms (longest run ' + r.longestMissingRunMs + ' ms, limit ' + MISSING_VOICED_LIMIT_MS + '; the received stream itself misses ' + received.missingVoicedMs + ' ms)');
    return metrics;
  },

  async interrupt10() {
    process.env.LOCK_RATE ||= '1';
    const table = [];
    const floor = process.env.REANALYSE ? JSON.parse(process.env.NOISE_FLOOR || '[]') : await baselineInterrupt();
    for (let n = 1; n <= 10; n++) table.push(await scenarios.interrupt('interrupt-' + n, true, floor));
    console.log('      RUN_TABLE run played_missing_ms played_longest_ms received_missing_ms');
    for (const m of table) console.log('      RUN_TABLE ' + m.run + ' ' + m.playedMissingVoicedMs + ' ' + m.playedLongestMissingMs + ' ' + m.receivedMissingVoicedMs);
    report(table.length === 10 && table.every((m) => m.playedMissingVoicedMs <= MISSING_VOICED_LIMIT_MS), 'interrupt10: every run missed at most ' + MISSING_VOICED_LIMIT_MS + ' ms of voiced audio (worst ' + Math.max(...table.map((m) => m.playedMissingVoicedMs)) + ' ms)');
  },

  async metric() {
    console.log('--- scenario metric');
    const source = toRate16k(speech(26, 7, 350), RATE);
    const at = (s) => Math.round(s * 16000);
    const noisy = (x) => Float32Array.from(x, (v, i) => v * 0.9 + 0.0002 * Math.sin(i * 0.37));
    const cut = (from, to) => noisy(source.subarray(at(from), at(to)));
    const gaps = [[9.2, 12.4], [17.0, 19.0]];
    const heard = [cut(12.4, 17.0), cut(0, 6.0), cut(19.0, 24.0), cut(4.4, 9.2)];
    const sf = features(source);
    const expected = gaps.map(([a, b]) => { let n = 0; for (let j = Math.ceil(a * 100) + 2; j < Math.floor(b * 100) - 2; j++) if (sf.countable[j]) n++; return n * 10; });
    const r = unionCoverage(heard, source);
    console.log('      planted gaps ' + JSON.stringify(gaps) + ' voiced ms inside ' + JSON.stringify(expected) + ' reported runs ' + JSON.stringify(r.missingRuns));
    const inside = gaps.map(([a, b]) => r.missingRuns.filter(([x, y]) => x >= a * 1000 - 60 && y <= b * 1000 + 60).reduce((n, [x, y]) => n + (y - x), 0));
    const outside = r.missingRuns.filter(([x, y]) => !gaps.some(([a, b]) => x >= a * 1000 - 60 && y <= b * 1000 + 60));
    gaps.forEach((g, i) => report(Math.abs(inside[i] - expected[i]) <= 80, 'metric: planted gap ' + g[0] + '-' + g[1] + ' s holds ' + expected[i] + ' voiced ms, reported ' + inside[i] + ' ms'));
    report(outside.length === 0, 'metric: no missing run outside the planted gaps (' + JSON.stringify(outside) + ')');
    const clean = unionCoverage([cut(0, 9), cut(8, 17), cut(16.5, 24)], source);
    report(clean.missingVoicedMs === 0, 'metric: three overlapping reordered pieces with no gap report ' + clean.missingVoicedMs + ' ms missing ' + JSON.stringify(clean.missingRuns));
    const countedBetween = (a, b) => { let n = 0; for (let j = Math.ceil(a * 100); j < Math.floor(b * 100); j++) if (sf.countable[j]) n++; return n * 10; };
    const plantedRepeat = countedBetween(8, 9) + countedBetween(16.5, 17);
    report(Math.abs(clean.repeatedVoicedMs - plantedRepeat) <= 150, 'metric: planted overlaps of 1000 and 500 ms hold ' + plantedRepeat + ' voiced ms, reported repeated ' + clean.repeatedVoicedMs + ' ms ' + JSON.stringify(clean.repeatedRuns));
    const voicedAfter = (from, frames) => { for (let j = Math.floor(from * 100); j < sf.count - frames - 8; j++) { let ok = true; for (let k = 0; k < frames + 8; k++) if (!sf.countable[j + k]) { ok = false; break; } if (ok) return j + 4; } return -1; };
    const planted = [[voicedAfter(5, 10), 10], [voicedAfter(13, 6), 6], [voicedAfter(20, 4), 4]].sort((x, y) => x[0] - y[0]);
    const pieces = [];
    let cursor = 0;
    for (const [frame, length] of planted) { pieces.push(noisy(source.subarray(cursor * HOP, frame * HOP))); cursor = frame + length; }
    pieces.push(noisy(source.subarray(cursor * HOP, at(25))));
    const small = unionCoverage(pieces, source);
    const found = planted.map(([frame, length]) => small.missingRuns.filter(([x, y]) => x >= frame * 10 - 20 && y <= (frame + length) * 10 + 20).reduce((n, [x, y]) => n + (y - x) + 10, 0));
    report(planted.every(([, length], i) => Math.abs(found[i] - length * 10) <= 10) && small.missingRuns.length === 3, 'metric: planted gaps of ' + planted.map(([f, l]) => (l * 10) + ' ms at ' + (f * 10)).join(', ') + ' are reported as ' + JSON.stringify(small.missingRuns));
    const adjacent = unionCoverage([cut(10, 17), cut(0, 10), cut(17, 24)], source);
    report(adjacent.missingVoicedMs === 0, 'metric: three exactly adjacent pieces report ' + adjacent.missingVoicedMs + ' ms missing ' + JSON.stringify(adjacent.missingRuns));
  },

  async baseline3(hubRoleChoice = 'self') {
    const hubRole = hubRoleChoice === 'other' ? 'A' : 'R';
    const uplinks = { A: 200, B: 200, R: 200, [hubRole]: 60000 };
    const a = speech(16, 0, 0);
    const b = speech(14, 30, 0);
    const run = await runPair({ name: 'baseline3-' + hubRoleChoice, shots: false, extraWaitS: 4, uplinks, mics: { A: join(silence(LEAD_S), a, silence(24)), B: join(silence(LEAD_S + 18), b, silence(6)), R: silence(LEAD_S + 40) } });
    const short = Object.fromEntries(Object.entries(run.identities).map(([k, v]) => [k, v.pubkey.slice(0, 8)]));
    const segments = audibleSegments(run.capture, 0.25);
    const sources = { A: toRate16k(a, RATE), B: toRate16k(b, RATE) };
    const floors = {};
    for (const k of ['A', 'B']) {
      const own = segments.filter((seg) => seg.live && seg.peer && seg.peer.startsWith(short[k]));
      const r = unionCoverage(own.map((seg) => seg.samples), sources[k]);
      floors[k] = r.missingRuns;
      console.log('      BASELINE ' + k + ' live segments ' + own.length + ' span ' + Math.round(r.startMs) + '..' + Math.round(r.endMs) + ' missing ' + r.missingVoicedMs + ' ms runs ' + JSON.stringify(r.missingRuns));
    }
    return floors;
  },

  async three(runName = 'three', hubRoleChoice = process.env.HUB_ROLE, floors = { A: [], B: [] }) {
    const hubRole = hubRoleChoice === 'other' ? 'A' : 'R';
    const generated = Array.from({ length: 3 }, () => { const sk = generateSecretKey(); return { sk: Buffer.from(sk).toString('hex'), pk: getPublicKey(sk) }; }).sort((x, y) => (x.pk > y.pk ? -1 : 1));
    const keys = { [hubRole]: generated[0].sk, ...Object.fromEntries(['A', 'B', 'R'].filter((k) => k !== hubRole).map((k, i) => [k, generated[i + 1].sk])) };
    const a = speech(16, 0, 0);
    const b = speech(14, 30, 0);
    const own = speech(5, 60);
    const uplinks = { A: 200, B: 200, R: 200, [hubRole === 'R' ? 'R' : 'A']: 60000 };
    const run = await runPair({ name: runName, shots: false, extraWaitS: 30, keys, uplinks, mics: { A: join(silence(LEAD_S), a, silence(8)), B: join(silence(LEAD_S + 2), b, silence(8)), R: join(silence(LEAD_S + 7), own, silence(16)) } });
    const sources = { A: toRate16k(a, RATE), B: toRate16k(b, RATE) };
    const tl = analyseTimeline(run.timeline);
    timelineReport(runName, tl);
    const events = Object.fromEntries(['A', 'B', 'R'].map((k) => [k, JSON.parse(fs.readFileSync(path.join(WORK, runName + '-events-' + k + '.json'), 'utf8'))]));
    const splices = events.R.filter((e) => e.type === 'clip-spliced').map((e) => JSON.parse(e.detail));
    console.log('      SPLICES ' + splices.length + ' ' + JSON.stringify(splices.map((s) => ({ sp: (s.speaker || '').slice(0, 8), why: s.alignWhy, mode: s.alignMode, back: s.alignShiftMs, front: s.frontShiftMs, corr: s.alignCorrelation, hole: s.holeFrames, ins: s.insertedFrames, filled: s.filledFrames, lead: s.leadingUnplacedMs, dbg: s.dbg }))));
    const lastHub = (k) => events[k].filter((e) => e.type === 'hub-changed').map((e) => JSON.parse(e.detail).hub).at(-1) || null;
    const short = Object.fromEntries(Object.entries(run.identities).map(([k, v]) => [k, v.pubkey.slice(0, 8)]));
    const hubViews = Object.fromEntries(['A', 'B', 'R'].map((k) => [k, Object.entries(short).find(([, pk]) => pk === lastHub(k))?.[0] || lastHub(k)]));
    console.log('      hub as seen by each peer ' + JSON.stringify(hubViews) + ' (final hub-changed event)');
    const segments = audibleSegments(run.capture, 0.25);
    const owner = (seg) => {
      if (seg.live) return Object.entries(short).find(([, pk]) => seg.peer && seg.peer.startsWith(pk))?.[0] || null;
      const costs = Object.fromEntries(Object.entries(sources).map(([k, src]) => [k, align(seg.samples, src).meanVoicedCost]));
      return costs.A <= costs.B ? 'A' : 'B';
    };
    const bySpeaker = { A: [], B: [] };
    for (const seg of segments) { const k = owner(seg); if (k && bySpeaker[k]) bySpeaker[k].push(seg); }
    const perSpeaker = {};
    for (const k of ['A', 'B']) {
      const segs = bySpeaker[k].sort((x, y) => x.start - y.start);
      console.log('      speaker ' + k + ' segments ' + segs.map((seg) => (seg.live ? 'live' : 'clip') + '@' + Math.round(seg.start - run.timeline[0].at) + ':' + frameMs(seg.samples.length)).join(' '));
      if (process.env.DEBUG_SEGS) for (const seg of segs) { const one = align(seg.samples, sources[k]); console.log('      seg ' + k + ' ' + (seg.live ? 'live' : 'clip') + ' start ' + Math.round(seg.start - run.timeline[0].at) + ' dur ' + frameMs(seg.samples.length) + ' source ' + Math.round(one.startMs) + '..' + Math.round(one.endMs) + ' cost ' + one.meanVoicedCost.toFixed(2)); }
      const rawUnion = unionCoverage(segs.map((seg) => seg.samples), sources[k]);
      const net = netMissing(rawUnion.missingRuns, floors[k]);
      const spanOf = new Map(segs.map((seg) => [seg, align(seg.samples, sources[k])]));
      const present = (run) => segs.some((seg) => { const one = spanOf.get(seg); return seg.rate === 1 && one.startMs - 100 <= run[0] && one.endMs + 100 >= run[1] && missingRunPresent(seg.samples, sources[k], one, run); });
      const confirmedRuns = net.runs.filter((run) => !present(run));
      const confirmedMs = confirmedRuns.reduce((n, [x, y]) => n + (y - x) + 10, 0);
      console.log('      speaker ' + k + ' MISSING_RAW ' + net.ms + ' ms ' + JSON.stringify(net.runs) + ' CONFIRMED_MISSING ' + confirmedMs + ' ms ' + JSON.stringify(confirmedRuns));
      const r = { ...rawUnion, missingRuns: confirmedRuns, missingVoicedMs: confirmedMs };
      if (process.env.SCATTER) {
        const planned = (run.planned?.stretches || []).map((p) => ({ p, one: align(p.samples, sources[k]) })).filter((x) => x.one.meanVoicedCost < 3 && x.one.meanVoicedCost !== Infinity);
        const own = segs.filter((s) => s.live)[0];
        const wallOffset = own ? own.start - align(own.samples, sources[k]).startMs : 0;
        const talk = run.timeline.filter((t) => t.ownTalk).map((t) => t.at - wallOffset);
        const talkWin = talk.length ? [Math.round(talk[0]), Math.round(talk[talk.length - 1])] : null;
        const spanInfo = segs.map((seg) => { const one = align(seg.samples, sources[k]); return { live: seg.live, from: Math.round(one.startMs), to: Math.round(one.endMs), at: Math.round(seg.start - wallOffset), dur: frameMs(seg.samples.length) }; });
        const diag = net.runs.map(([a, b]) => {
          const ja = Math.round(a / HOP_MS);
          const jb = Math.round(b / HOP_MS);
          const inPlan = planned.filter((x) => x.one.startMs - 50 <= a && x.one.endMs + 50 >= b).map((x) => { let m = 0; for (let j = ja; j <= jb; j++) if (x.one.matchedAt[j]) m++; return { span: [Math.round(x.one.startMs), Math.round(x.one.endMs)], matchedFrac: Number((m / (jb - ja + 1)).toFixed(2)) }; });
          const heard = spanInfo.filter((s) => s.from - 50 <= a && s.to + 50 >= b).map((s) => [s.live ? 'live' : 'clip', s.from, s.to]);
          const edge = spanInfo.map((s) => [Math.abs(a - s.from), Math.abs(b - s.to)]).reduce((m, e) => Math.min(m, e[0], e[1]), Infinity);
          return { gap: [a, b], plan: inPlan, heard, nearestSegmentEdgeMs: Math.round(edge) };
        });
        console.log('      SCATTER ' + k + ' talkWindowSourceMs ' + JSON.stringify(talkWin) + ' spans ' + JSON.stringify(spanInfo) + ' planned ' + planned.length + ' ' + JSON.stringify(planned.map((x) => [Math.round(x.one.startMs), Math.round(x.one.endMs)])));
        for (const d of diag) console.log('      SCATTER_GAP ' + k + ' ' + JSON.stringify(d));
      }
      r.meanVoicedCost = 0;
      r.gapWindows = [];
      console.log('      speaker ' + k + ' aligned ' + Math.round(r.startMs) + '..' + Math.round(r.endMs) + ' ms cost ' + r.meanVoicedCost.toFixed(2) + ' gap windows [' + r.gapWindows + '] MISSING_RUNS ' + JSON.stringify(r.missingRuns));
      for (const seg of segs.filter((s) => !s.live && s.samples.length >= 16000 * 1.5)) {
        const one = align(seg.samples, sources[k]);
        const sourceSpan = sources[k].subarray(Math.round(one.startJ * HOP), Math.min(sources[k].length, Math.round(one.endJ * HOP) + 400));
        const heardPitch = medianF0(seg.samples);
        const sourcePitch = medianF0(sourceSpan);
        const ratio = heardPitch.hz && sourcePitch.hz ? heardPitch.hz / sourcePitch.hz : null;
        console.log('      PITCH ' + k + ' clip rate ' + seg.rate + ' heard ' + frameMs(seg.samples.length) + ' ms of source span ' + Math.round(one.endMs - one.startMs) + ' ms (compression ' + ((one.endMs - one.startMs) / frameMs(seg.samples.length)).toFixed(2) + ') f0 heard ' + (heardPitch.hz && heardPitch.hz.toFixed(1)) + ' source ' + (sourcePitch.hz && sourcePitch.hz.toFixed(1)) + ' ratio ' + (ratio && ratio.toFixed(3)) + ' frames ' + heardPitch.frames + '/' + sourcePitch.frames);
      }
      const spans = segs.map((seg) => { const one = align(seg.samples, sources[k]); return { live: seg.live, from: one.startMs, to: one.endMs }; });
      const classOf = ([a, b]) => { const cover = spans.filter((s) => s.from <= a + 30 && s.to >= b - 30); return cover.length ? (cover.some((s) => s.live) ? 'inside-live' : 'inside-clip') : 'between-segments'; };
      console.log('      speaker ' + k + ' GAP_CLASS ' + JSON.stringify(net.runs.map((run) => [run[0], run[1] - run[0] + 10, classOf(run)])));
      console.log('      speaker ' + k + ' REPEATED_RUNS ' + JSON.stringify(rawUnion.repeatedRuns) + ' total ' + rawUnion.repeatedVoicedMs + ' ms');
      perSpeaker[k] = { missingMs: r.missingVoicedMs, repeatedMs: rawUnion.repeatedVoicedMs, runs: r.missingRuns, spanS: Math.round((r.endMs - r.startMs) / 1000) };
      report(r.missingVoicedMs <= MISSING_VOICED_LIMIT_MS && r.endMs - r.startMs > sources[k].length / 16 * 0.75, 'three: speaker ' + k + ' missed ' + r.missingVoicedMs + ' ms of voiced audio across ' + Math.round((r.endMs - r.startMs) / 1000) + ' s (limit ' + MISSING_VOICED_LIMIT_MS + ')');
    }
    const ownStart = run.timeline.find((t) => t.ownTalk);
    report(!!bySpeaker.A.find((seg) => seg.live && ownStart && seg.start < ownStart.at), 'three: speaker A was heard live while we were idle');
    report(bySpeaker.B.some((seg) => !seg.live), 'three: speaker B was queued and played after the live speech');
    const stacked = run.timeline.filter((t) => t.ownTalk && t.lanes.filter((l) => /behind|catching/.test(l.lag)).length >= 2);
    report(stacked.length > 0, 'three: while we talked ' + (stacked[0] ? stacked[0].lanes.length : 0) + ' lanes stacked behind (' + stacked.length + ' samples with two lanes behind)');
    const laneNames = new Set(run.timeline.flatMap((t) => t.lanes.map((l) => l.name)));
    report(laneNames.size >= 2, 'three: per-speaker lanes ' + [...laneNames].join(', '));
    const hubIsInterrupter = hubRole === 'R' ? Object.values(hubViews).filter((v) => v === 'R').length : null;
    console.log('      interrupter was hub in ' + hubIsInterrupter + ' of 3 views (HUB_ROLE ' + (process.env.HUB_ROLE || 'self') + ')');
    return { run: runName, hubViews, interrupterIsHub: hubViews.R === 'R', perSpeaker };
  },

  async three10() {
    process.env.LOCK_RATE ||= '1';
    const table = [];
    const floors = { self: await scenarios.baseline3('self'), other: await scenarios.baseline3('other') };
    for (const role of ['self', 'other']) for (let n = 1; n <= 5; n++) table.push(await scenarios.three('three-' + role + '-' + n, role, floors[role]));
    console.log('      THREE_TABLE run hub_views interrupter_is_hub A_missing_ms B_missing_ms');
    for (const m of table) console.log('      THREE_TABLE ' + m.run + ' ' + JSON.stringify(m.hubViews) + ' ' + m.interrupterIsHub + ' ' + m.perSpeaker.A.missingMs + ' ' + m.perSpeaker.B.missingMs + ' repeated ' + m.perSpeaker.A.repeatedMs + ' ' + m.perSpeaker.B.repeatedMs);
    report(table.every((m) => m.perSpeaker.A.missingMs <= MISSING_VOICED_LIMIT_MS && m.perSpeaker.B.missingMs <= MISSING_VOICED_LIMIT_MS), 'three10: every run missed at most ' + MISSING_VOICED_LIMIT_MS + ' ms per speaker');
  },

  async three15() {
    delete process.env.LOCK_RATE;
    const table = [];
    const floors = { self: await scenarios.baseline3('self'), other: await scenarios.baseline3('other') };
    for (const role of ['self', 'other']) for (let n = 1; n <= 5; n++) table.push(await scenarios.three('three15-' + role + '-' + n, role, floors[role]));
    console.log('      THREE15_TABLE run A_missing_ms B_missing_ms A_repeated_ms B_repeated_ms');
    for (const m of table) console.log('      THREE15_TABLE ' + m.run + ' ' + m.perSpeaker.A.missingMs + ' ' + m.perSpeaker.B.missingMs + ' ' + m.perSpeaker.A.repeatedMs + ' ' + m.perSpeaker.B.repeatedMs);
  },

  async two() {
    console.log('--- scenario two');
    const a = speech(20, 0);
    const b = speech(20, 40);
    const sources = { 'spk-a': toRate16k(a, RATE), 'spk-b': toRate16k(b, RATE) };
    const keys = Object.keys(sources);
    for (const k of keys) fs.writeFileSync(path.join(WORK, 'two-' + k + '.f32'), Buffer.from(sources[k].buffer, sources[k].byteOffset, sources[k].byteLength));
    const result = await runInPage({ sources, rate: 16000, own: process.env.TWO_OWN ? JSON.parse(process.env.TWO_OWN) : [[8000, 13000], [15600, 17600]], endSpeakMs: 20000, minRunMs: 21500, maxRunMs: 90000 });
    const sum = summariseRun(result, keys);
    const segments = audibleSegments(result.capture);
    report(sum.ends.length === 2 && keys.every((k) => sum.lagOf(sum.ends[0], k) > 3000), 'two: both lanes were ' + keys.map((k) => sum.lagOf(sum.ends[0], k)).join(' and ') + ' ms behind when we stopped talking');
    report(keys.every((k) => sum.lagOf(sum.starts[1], k) > 0), 'two: the re-interruption left each lane its own remainder (' + keys.map((k) => sum.lagOf(sum.starts[1], k)).join(' and ') + ' ms)');
    report(!!sum.liveAt, 'two: both lanes live again ' + (sum.liveAt ? Math.round(sum.liveAt.at - sum.finalEnd) : null) + ' ms after the last interruption');
    for (const key of keys) {
      const segs = segments.filter((seg) => seg.peer === key).sort((x, y) => x.start - y.start);
      const r = align(join(...segs.map((seg) => seg.samples)), sources[key]);
      console.log('      speaker ' + key + ' segments ' + segs.map((seg) => (seg.live ? 'live' : 'clip') + ':' + frameMs(seg.samples.length)).join(' '));
      printHeard(segs, r, 0);
      console.log('      MISSING_RUNS ' + key + ' ' + JSON.stringify(r.missingRuns));
      report(segs.some((seg) => !seg.live), 'two: ' + key + ' had its own catch-up playback');
      report(r.gapWindows.length === 0 && r.endMs - r.startMs > 17000, 'two: ' + key + ' heard in order without a content gap across ' + Math.round((r.endMs - r.startMs) / 1000) + ' s of its source (gap windows: ' + r.gapWindows.join(',') + ')');
    }
  },

  async profile() {
    console.log('--- scenario profile');
    for (const n of (process.env.PROFILE_STREAMS || '1,2,3,4').split(',').map(Number)) {
      const sources = Object.fromEntries(Array.from({ length: n }, (_, i) => ['spk-' + i, toRate16k(speech(20, 40 * i), RATE)]));
      const result = await runInPage({ sources, rate: 16000, own: [[8000, 13000]], endSpeakMs: 20000, minRunMs: 21500, maxRunMs: 90000 });
      const p = result.perf;
      const audioSeconds = (p.messages * 128) / 48000;
      const sorted = [...p.longTasks].sort((a, b) => b - a);
      console.log('      PROFILE streams ' + n + ' nodes ' + p.nodes + ' messages ' + p.messages + ' handler_ms_per_audio_s ' + (p.handlerMsTotal / audioSeconds).toFixed(2) + ' per_stream_main_thread_pct ' + ((100 * p.handlerMsTotal) / (p.spanMs * n)).toFixed(2) + ' main_busy_pct ' + p.mainBusyPct.toFixed(2) + ' main_script_pct ' + p.mainScriptPct.toFixed(2) + ' handler p50 ' + p.handlerP50.toFixed(3) + ' p99 ' + p.handlerP99.toFixed(3) + ' max ' + p.handlerMax.toFixed(2) + ' longtasks ' + p.longTasks.length + ' longest ' + JSON.stringify(sorted.slice(0, 5)) + ' loop_lag p50 ' + p.lagP50.toFixed(2) + ' p99 ' + p.lagP99.toFixed(2) + ' max ' + p.lagMax.toFixed(2) + ' lag_over_50ms ' + p.lagOver50 + ' playoutStats ' + JSON.stringify(p.playoutStats));
      const probe = p.probe || { calls: 0, jumps: 0, gaps: [] };
      const minutes = (probe.calls * 128) / 48000 / 60;
      const gapsOver = (ms) => probe.gaps.filter((g) => g >= ms).length;
      console.log('      RENDER_PROBE streams ' + n + ' quanta ' + probe.calls + ' seconds ' + ((probe.calls * 128) / 48000).toFixed(1) + ' frame_jumps ' + probe.jumps + ' gaps_12ms ' + gapsOver(12) + ' gaps_25ms ' + gapsOver(25) + ' gaps_50ms ' + gapsOver(50) + ' gaps_100ms ' + gapsOver(100) + ' max_gap_ms ' + Math.max(0, ...probe.gaps) + ' glitches_per_min_25ms ' + (gapsOver(25) / minutes).toFixed(2));
    }
  },

  async profilesplit() {
    console.log('--- scenario profilesplit');
    const browser = await chromium.launch(launchOptions(null));
    try {
      const page = await (await browser.newContext()).newPage();
      await page.goto('http://127.0.0.1:' + PORT + '/');
      const out = await evalPoll(page, async (speech) => {
        const vad = await import('/deps/wireweave/src/vad/index.js');
        const constants = await import('/deps/wireweave/src/vad/constants.js');
        const pitchMod = await import('/deps/wireweave/src/vad/pitch.js');
        const scoreMod = await import('/deps/wireweave/src/vad/rnnoise-score.js');
        const loader = vad.createRnnoiseLoader(() => import('/vendor/rnnoise/dist/generated/rnnoise-sync.js'));
        const scorer = await scoreMod.createVoiceScorer({ loader, smoothingFrames: 3 });
        const pitch = new pitchMod.PitchTracker();
        const bytes = Uint8Array.from(atob(speech), (c) => c.charCodeAt(0));
        const pcm = new Float32Array(bytes.buffer);
        const n = constants.RNNOISE_FRAME_SAMPLES;
        const frames = Math.floor(pcm.length / n);
        const time = (fn) => { const t0 = performance.now(); let count = 0; for (let k = 0; k < 3; k++) for (let f = 0; f < frames; f++) { fn(pcm.subarray(f * n, (f + 1) * n)); count++; } return (performance.now() - t0) / count; };
        const scoreMs = time((frame) => scorer.scoreFrame(frame));
        const pitchMs = time((frame) => pitch.push(frame));
        return { frames, frameSamples: n, rate: constants.RNNOISE_SAMPLE_RATE, scoreMsPerFrame: scoreMs, pitchMsPerFrame: pitchMs };
      }, Buffer.from(speech(12, 3, 0).buffer).toString('base64'));
      console.log('      PROFILESPLIT ' + JSON.stringify(out) + ' frame budget ' + (out.frameSamples / out.rate * 1000) + ' ms');
    } finally { await browser.close().catch(() => {}); }
  },

  async cap() {
    console.log('--- scenario cap');
    const a = speech(430, 0, 100);
    const source = toRate16k(a, RATE);
    const result = await runInPage({ sources: { 'spk-a': source }, rate: 16000, own: [[14000, 414000]], endSpeakMs: 430000, minRunMs: 440000, maxRunMs: 900000, pollMs: 250 });
    const sum = summariseRun(result, ['spk-a']);
    const segments = audibleSegments(result.capture);
    const clips = segments.filter((seg) => !seg.live);
    console.log('      clip segments ' + clips.length + ', heard ' + Math.round(clips.reduce((n, seg) => n + seg.samples.length, 0) / 16000) + ' s of catch-up audio, first ' + clips.slice(0, 4).map((seg) => frameMs(seg.samples.length)).join(',') + ' ms');
    const heard = join(...clips.map((seg) => seg.samples));
    const chunks = chunkedContinuity(heard, source);
    for (const c of chunks) console.log('      chunk source ' + c.startMs + '..' + c.endMs + ' ms cost ' + c.cost.toFixed(2) + ' loud source frames skipped before ' + c.skippedVoiced);
    const droppedS = Math.round(sum.dropped['spk-a'] / 1000);
    report(sum.peaks['spk-a'] > 295000 && sum.peaks['spk-a'] <= 305000, 'cap: the lag stops at the 5 minute cap (peak ' + Math.round(sum.peaks['spk-a'] / 1000) + ' s)');
    report(droppedS > 0, 'cap: the lane reports ' + droppedS + ' s of voiced audio dropped');
    report(!!sum.liveAt, 'cap: live again ' + (sum.liveAt ? Math.round((sum.liveAt.at - sum.finalEnd) / 1000) : null) + ' s after the interruption ended');
    report(chunks.length > 3 && chunks[0].startMs > 14000 + droppedS * 1000 * 0.6, 'cap: catch-up starts at source ' + (chunks[0] && Math.round(chunks[0].startMs / 1000)) + ' s, after the ' + droppedS + ' s of oldest voiced audio that was dropped from ' + 14 + ' s');
    report(chunks.slice(1).every((c) => c.skippedVoiced <= 100 && c.cost < 6), 'cap: after the drop playback is continuous (loud source frames skipped between chunks: ' + chunks.slice(1).map((c) => c.skippedVoiced).join(',') + ')');
    report(chunks.at(-1) && chunks.at(-1).endMs > 420000, 'cap: playback reaches the end of the source at ' + (chunks.at(-1) && Math.round(chunks.at(-1).endMs / 1000)) + ' s');
  },

  async clip() {
    console.log('--- scenario clip');
    const clipSource = speech(10, 5);
    const browser = await chromium.launch(launchOptions(null));
    try {
      const context = await browser.newContext();
      const page = await context.newPage();
      await page.addInitScript(captureInit);
      await page.goto('http://127.0.0.1:' + PORT + '/');
      const events = await evalPoll(page, async ({ b64, pacing }) => {
        const mod = await import('/deps/wireweave/src/modules/voice-thread.js');
        const bytes = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
        const sched = new mod.ThreadScheduler({ player: mod.createBlobPlayer(), ownTalkGraceMs: 0 });
        const log = [];
        const start = performance.now();
        for (const type of ['clip-started', 'clip-interrupted', 'clip-ended']) sched.addEventListener(type, (e) => log.push({ type, at: Math.round(performance.now() - start), offsetMs: Math.round(e.detail.offsetMs || 0) }));
        const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
        sched.enqueue({ id: 'c1', speaker: 'speaker01', name: 'X', seq: 1, durationMs: 10000, mime: 'audio/wav', bytes });
        for (let waited = 0; waited < 15000 && !(sched.current && sched.current.handle.position() >= 4000); waited += pacing.positionPollMs) await sleep(pacing.positionPollMs);
        sched.setLocalTalking(true);
        const queued = sched.snapshot().lanes[0].clips[0];
        log.push({ type: 'remainder-at-lane-head', at: Math.round(performance.now() - start), offsetMs: Math.round(queued.offsetMs), id: queued.id });
        await sleep(pacing.ownTalkMs);
        sched.setLocalTalking(false);
        await sleep(pacing.drainMs);
        return log;
      }, { b64: wavBytes(clipSource).toString('base64'), pacing: CLIP_WITNESS_PACING });
      for (const e of events) console.log('      ' + JSON.stringify(e));
      const dump = await fetchCapture(page);
      const segments = audibleSegments(decodeCapture(dump));
      const r = align(join(...segments.map((seg) => seg.samples)), toRate16k(clipSource, RATE));
      printHeard(segments, r, 0);
      const interrupted = events.find((e) => e.type === 'clip-interrupted');
      const remainder = events.find((e) => e.type === 'remainder-at-lane-head');
      const resumed = events.filter((e) => e.type === 'clip-started')[1];
      report(interrupted && Math.abs(interrupted.offsetMs - 4000) < 400, 'clip: interrupted at ' + (interrupted && interrupted.offsetMs) + ' ms of the 10 s clip');
      report(remainder && remainder.offsetMs === interrupted.offsetMs, 'clip: the remainder sits at the head of the lane at offset ' + (remainder && remainder.offsetMs) + ' ms');
      report(resumed && resumed.offsetMs === interrupted.offsetMs, 'clip: resumed at offset ' + (resumed && resumed.offsetMs) + ' ms');
      const total = segments.reduce((n, seg) => n + seg.parts.reduce((m, part) => m + part.length, 0), 0) / 16;
      report(Math.abs(total - 10000) < 800, 'clip: ' + Math.round(total) + ' ms of the 10 s clip were heard in total (' + segments.map((seg) => frameMs(seg.samples.length)).join(' + ') + ')');
      report(r.gapWindows.length === 0 && r.endMs - r.startMs > 8500, 'clip: heard in source order covering ' + Math.round((r.endMs - r.startMs) / 1000) + ' s of the clip with no gap window (' + r.gapWindows.join(',') + ')');
    } finally { await browser.close().catch(() => {}); }
  }
};

const wanted = process.argv.slice(2);
if (!wanted.includes('metric')) await startRig();
try {
  for (const name of wanted.length ? wanted : ['interrupt', 'clip', 'two']) await scenarios[name]();
} catch (e) { report(false, 'error: ' + e.message + '\n' + e.stack); }
stopRig();
console.log(failures.length ? 'THREAD_CATCHUP_FAIL ' + failures.length : 'THREAD_CATCHUP_OK');
process.exit(failures.length ? 1 : 0);
