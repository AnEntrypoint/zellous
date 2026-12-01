export const RATE = 48000;

const lcg = (seed) => { let s = seed >>> 0; return () => { s = (Math.imul(s, 1664525) + 1013904223) >>> 0; return s / 4294967296; }; };

const resonator = (f, bw) => {
  const r = Math.exp(-Math.PI * bw / RATE); const th = 2 * Math.PI * f / RATE;
  const a1 = -2 * r * Math.cos(th), a2 = r * r, g = 1 - r;
  let y1 = 0, y2 = 0;
  return (x) => { const y = g * x - a1 * y1 - a2 * y2; y2 = y1; y1 = y; return y; };
};

const VOWELS = [[730, 1090, 2440], [270, 2290, 3010], [300, 870, 2240], [530, 1840, 2480], [660, 1720, 2410], [390, 1990, 2550]];

export const synthSpeech = (seconds, seed = 7, { fricatives = true } = {}) => {
  const n = Math.round(seconds * RATE); const out = new Float64Array(n); const rnd = lcg(seed);
  const f = [resonator(730, 90), resonator(1090, 110), resonator(2440, 160), resonator(3300, 250)];
  let phase = 0, t = 0, vow = 0, nextVow = 1, syl = 0, hiss = 0, hp1 = 0;
  const sylLen = Math.round(0.26 * RATE);
  const gate = (i) => { const k = (i % (sylLen * 5)); const s = k / sylLen; if (s >= 4) return 0; const x = s % 1; return Math.sin(Math.PI * Math.min(1, x * 1.15)) ** 0.7; };
  for (let i = 0; i < n; i++) {
    const sylIdx = Math.floor(i / sylLen); const x = (i % sylLen) / sylLen;
    if (sylIdx !== syl) { syl = sylIdx; vow = nextVow; nextVow = Math.floor(rnd() * VOWELS.length); }
    const a = VOWELS[vow], b = VOWELS[nextVow]; const m = Math.min(1, Math.max(0, (x - 0.55) / 0.45));
    const f0 = 118 + 28 * Math.sin(2 * Math.PI * i / (RATE * 2.1)) + 9 * Math.sin(2 * Math.PI * i / (RATE * 0.33)) + (rnd() - 0.5) * 1.5;
    phase += f0 / RATE; if (phase >= 1) phase -= 1;
    const glot = phase < 0.4 ? Math.sin(Math.PI * phase / 0.4) ** 2 : -0.35 * Math.sin(Math.PI * (phase - 0.4) / 0.6);
    const env = gate(i);
    const fr = [a[0] + (b[0] - a[0]) * m, a[1] + (b[1] - a[1]) * m, a[2] + (b[2] - a[2]) * m];
    const resp = [resonator, resonator, resonator];
    t++;
    if (t % 64 === 0) { f[0] = resonator(fr[0], 90); f[1] = resonator(fr[1], 110); f[2] = resonator(fr[2], 160); }
    const voiced = f[3](f[2](f[1](f[0](glot * env))));
    const white = rnd() - 0.5; const hpv = white - hp1; hp1 = white * 0.35 + hp1 * 0.65;
    const fric = fricatives && (x > 0.88 || x < 0.06) && env > 0.05 ? hpv * 0.5 : 0;
    hiss = hiss * 0.0 + fric;
    out[i] = voiced * 3.2 + (fricatives ? hiss * 0.5 * (env > 0 || x > 0.88 ? 1 : 0) : 0);
  }
  let pk = 0; for (const v of out) pk = Math.max(pk, Math.abs(v));
  const g = 0.9 / pk; for (let i = 0; i < n; i++) out[i] *= g;
  return Float32Array.from(out);
};

export const synthNoise = (seconds, seed = 11) => {
  const n = Math.round(seconds * RATE); const out = new Float32Array(n); const rnd = lcg(seed);
  let b0 = 0, b1 = 0, b2 = 0;
  for (let i = 0; i < n; i++) { const w = rnd() * 2 - 1; b0 = 0.99765 * b0 + w * 0.0990460; b1 = 0.963 * b1 + w * 0.2965164; b2 = 0.57 * b2 + w * 1.0526913; out[i] = (b0 + b1 + b2 + w * 0.1848) * 0.2 + 0.05 * Math.sin(2 * Math.PI * 50 * i / RATE) + 0.025 * Math.sin(2 * Math.PI * 150 * i / RATE); }
  return out;
};

export const rms = (a) => { let s = 0; for (const v of a) s += v * v; return Math.sqrt(s / a.length); };
export const mix = (s, n, snrDb) => { const g = rms(s) / rms(n) / Math.pow(10, snrDb / 20); const o = new Float32Array(s.length); for (let i = 0; i < s.length; i++) o[i] = s[i] + n[i % n.length] * g; let pk = 0; for (const v of o) pk = Math.max(pk, Math.abs(v)); const k = pk > 0.9 ? 0.9 / pk : 1; return { mixed: o.map((v) => v * k), noiseScale: g * k, speechScale: k }; };

export const wavBytes = (samples) => {
  const buf = Buffer.alloc(44 + samples.length * 2);
  buf.write('RIFF', 0); buf.writeUInt32LE(36 + samples.length * 2, 4); buf.write('WAVEfmt ', 8); buf.writeUInt32LE(16, 16); buf.writeUInt16LE(1, 20); buf.writeUInt16LE(1, 22);
  buf.writeUInt32LE(RATE, 24); buf.writeUInt32LE(RATE * 2, 28); buf.writeUInt16LE(2, 32); buf.writeUInt16LE(16, 34); buf.write('data', 36); buf.writeUInt32LE(samples.length * 2, 40);
  for (let i = 0; i < samples.length; i++) buf.writeInt16LE(Math.max(-32768, Math.min(32767, Math.round(samples[i] * 32767))), 44 + i * 2);
  return buf;
};

export const fft = (re, im, inverse = false) => {
  const n = re.length;
  for (let i = 1, j = 0; i < n; i++) { let bit = n >> 1; for (; j & bit; bit >>= 1) j ^= bit; j ^= bit; if (i < j) { [re[i], re[j]] = [re[j], re[i]]; [im[i], im[j]] = [im[j], im[i]]; } }
  for (let len = 2; len <= n; len <<= 1) {
    const ang = 2 * Math.PI / len * (inverse ? 1 : -1); const wr = Math.cos(ang), wi = Math.sin(ang);
    for (let i = 0; i < n; i += len) { let cr = 1, ci = 0; for (let k = 0; k < len / 2; k++) { const a = i + k, b = i + k + len / 2; const xr = re[b] * cr - im[b] * ci, xi = re[b] * ci + im[b] * cr; re[b] = re[a] - xr; im[b] = im[a] - xi; re[a] += xr; im[a] += xi; const t = cr * wr - ci * wi; ci = cr * wi + ci * wr; cr = t; } }
  }
  if (inverse) for (let i = 0; i < n; i++) { re[i] /= n; im[i] /= n; }
};

export const xcorrPeak = (ref, sig) => {
  let n = 1; while (n < ref.length + sig.length) n <<= 1;
  const ar = new Float64Array(n), ai = new Float64Array(n), br = new Float64Array(n), bi = new Float64Array(n);
  ar.set(ref); br.set(sig); fft(ar, ai); fft(br, bi);
  for (let i = 0; i < n; i++) { const r = ar[i] * br[i] + ai[i] * bi[i]; const im = ai[i] * br[i] - ar[i] * bi[i]; ar[i] = r; ai[i] = im; }
  fft(ar, ai, true);
  let best = -Infinity, at = 0;
  for (let i = 0; i <= ref.length - sig.length; i++) if (ar[i] > best) { best = ar[i]; at = i; }
  return at;
};

export const align = (source, rec) => {
  const tiled = new Float32Array(source.length * 3); for (let k = 0; k < 3; k++) tiled.set(source, k * source.length);
  const lag = xcorrPeak(tiled, rec.subarray(Math.round(RATE * 0.5), Math.round(RATE * 0.5) + RATE * 4));
  const start = lag - Math.round(RATE * 0.5);
  const base = start < 0 ? start + source.length : start;
  const out = new Float32Array(rec.length); for (let i = 0; i < rec.length; i++) out[i] = source[(base + i) % source.length];
  return { ref: out, lagSamples: lag };
};

const lsq2 = (y, a, b) => {
  let aa = 0, ab = 0, bb = 0, ya = 0, yb = 0;
  for (let i = 0; i < y.length; i++) { aa += a[i] * a[i]; ab += a[i] * b[i]; bb += b[i] * b[i]; ya += y[i] * a[i]; yb += y[i] * b[i]; }
  const det = aa * bb - ab * ab; return [(ya * bb - yb * ab) / det, (aa * yb - ab * ya) / det];
};

export const alignBlocks = (source, rec, block = RATE / 2, search = 1500) => {
  const tiled = new Float32Array(source.length * 4); for (let k = 0; k < 4; k++) tiled.set(source, k * source.length);
  const g = align(source, rec);
  let base = g.lagSamples - Math.round(RATE * 0.5); if (base < 0) base += source.length; base += source.length;
  const ref = new Float32Array(rec.length); let used = 0; const lags = [];
  for (let p = 0; p + block <= rec.length; p += block) {
    const r = rec.subarray(p, p + block);
    const from = base + p - search;
    const cand = tiled.subarray(from, from + block + 2 * search);
    const off = xcorrPeak(cand, r);
    lags.push(off - search);
    ref.set(cand.subarray(off, off + block), p); used = p + block;
  }
  return { ref: ref.subarray(0, used), rec: rec.subarray(0, used), lags };
};

export const alignDirect = (pre, post, block = RATE / 2, search = 2400) => {
  const head = post.subarray(RATE, RATE * 4);
  const g = xcorrPeak(pre.subarray(0, pre.length - 0), head);
  const ref = new Float32Array(post.length); let used = 0;
  for (let p = 0; p + block <= post.length; p += block) {
    const from = Math.max(0, g - RATE + p - search);
    const cand = pre.subarray(from, Math.min(pre.length, from + block + 2 * search));
    if (cand.length < block) break;
    const off = xcorrPeak(cand, post.subarray(p, p + block));
    ref.set(cand.subarray(off, off + block), p); used = p + block;
  }
  return { ref: ref.subarray(0, used), rec: post.subarray(0, used), delaySamples: g - RATE };
};

export const bandSnr = (ref, rec, f0, f1) => {
  let n = 1; while (n < ref.length) n <<= 1;
  const filt = (x) => { const re = new Float64Array(n), im = new Float64Array(n); re.set(x); fft(re, im); const k0 = Math.round(f0 / (RATE / n)), k1 = Math.round(f1 / (RATE / n)); for (let k = 0; k < n; k++) { const kk = k <= n / 2 ? k : n - k; if (kk < k0 || kk >= k1) { re[k] = 0; im[k] = 0; } } fft(re, im, true); return re.subarray(0, x.length); };
  const r = snrDb(filt(ref), filt(rec)); return Math.round(r.snr * 10) / 10;
};

export const bandSep = (rec, sp, nz, f0, f1) => {
  let n = 1; while (n < rec.length) n <<= 1;
  const filt = (x) => { const re = new Float64Array(n), im = new Float64Array(n); re.set(x); fft(re, im); const k0 = Math.round(f0 / (RATE / n)), k1 = Math.round(f1 / (RATE / n)); for (let k = 0; k < n; k++) { const kk = k <= n / 2 ? k : n - k; if (kk < k0 || kk >= k1) { re[k] = 0; im[k] = 0; } } fft(re, im, true); return Float32Array.from(re.subarray(0, x.length)); };
  const s = separate(filt(rec), filt(sp), filt(nz)); return { speechGainDb: Math.round(s.speechGainDb * 10) / 10, noiseGainDb: Math.round(s.noiseGainDb * 10) / 10, snrOut: Math.round(s.snrOut * 10) / 10 };
};

export const segSnr = (ref, rec, frame = 480) => {
  const vals = [];
  for (let p = 0; p + frame <= ref.length; p += frame) {
    let s = 0, e = 0; for (let i = 0; i < frame; i++) { s += ref[p + i] * ref[p + i]; const d = rec[p + i] - ref[p + i]; e += d * d; }
    if (s / frame < 1e-5) continue;
    vals.push(Math.max(-10, Math.min(35, 10 * Math.log10(s / (e + 1e-12)))));
  }
  return vals.length ? Math.round((vals.reduce((a, b) => a + b, 0) / vals.length) * 10) / 10 : null;
};

export const snrDb = (ref, rec) => {
  let rr = 0, rc = 0; for (let i = 0; i < ref.length; i++) { rr += ref[i] * ref[i]; rc += ref[i] * rec[i]; }
  const a = rc / rr; let sig = 0, err = 0; for (let i = 0; i < ref.length; i++) { const e = rec[i] - a * ref[i]; sig += a * a * ref[i] * ref[i]; err += e * e; }
  return { snr: 10 * Math.log10(sig / err), gainDb: 20 * Math.log10(Math.abs(a)) };
};

export const separate = (rec, speech, noise) => {
  const [a, b] = lsq2(rec, speech, noise);
  let s = 0, nn = 0, res = 0; for (let i = 0; i < rec.length; i++) { const e = rec[i] - a * speech[i] - b * noise[i]; s += a * a * speech[i] * speech[i]; nn += b * b * noise[i] * noise[i]; res += e * e; }
  return { speechGainDb: 20 * Math.log10(Math.abs(a)), noiseGainDb: 20 * Math.log10(Math.abs(b) + 1e-12), snrOut: 10 * Math.log10(s / (nn + res)), residualDb: 10 * Math.log10(res / (s + 1e-12)) };
};

const FFT_N = 2048;
const hann = Float64Array.from({ length: FFT_N }, (_, i) => 0.5 - 0.5 * Math.cos(2 * Math.PI * i / FFT_N));
export const spectra = (x, ref) => {
  const bins = FFT_N / 2 + 1; const sum = new Float64Array(bins), sumRef = new Float64Array(bins); let frames = 0; let lsdAcc = 0, lsdN = 0;
  const lo = Math.round(100 / (RATE / FFT_N)), hi = Math.round(16000 / (RATE / FFT_N));
  for (let p = 0; p + FFT_N <= x.length; p += FFT_N / 2) {
    const re = new Float64Array(FFT_N), im = new Float64Array(FFT_N), rr = new Float64Array(FFT_N), ri = new Float64Array(FFT_N);
    for (let i = 0; i < FFT_N; i++) { re[i] = x[p + i] * hann[i]; rr[i] = ref[p + i] * hann[i]; }
    fft(re, im); fft(rr, ri);
    let e = 0; for (let k = 0; k < bins; k++) { const px = re[k] * re[k] + im[k] * im[k], pr = rr[k] * rr[k] + ri[k] * ri[k]; sum[k] += px; sumRef[k] += pr; e += pr; }
    frames++;
    if (e / FFT_N > 1e-6) {
      let mx = 0; for (let k = lo; k < hi; k++) mx = Math.max(mx, rr[k] * rr[k] + ri[k] * ri[k]);
      let d = 0, c = 0;
      for (let k = lo; k < hi; k++) { const px = re[k] * re[k] + im[k] * im[k] + 1e-12, pr = rr[k] * rr[k] + ri[k] * ri[k] + 1e-12; if (pr < mx * 1e-6) continue; const l = 10 * Math.log10(px / pr); d += l * l; c++; }
      if (c) { lsdAcc += Math.sqrt(d / c); lsdN++; }
    }
  }
  return { sum, sumRef, frames, lsd: lsdN ? lsdAcc / lsdN : null };
};

export const bandDb = (sum, sumRef, edges) => edges.map(([f0, f1]) => { const k0 = Math.round(f0 / (RATE / FFT_N)), k1 = Math.round(f1 / (RATE / FFT_N)); let a = 0, b = 0; for (let k = k0; k < k1; k++) { a += sum[k]; b += sumRef[k]; } return Math.round(10 * Math.log10((a + 1e-12) / (b + 1e-12)) * 10) / 10; });

export const bandwidthHz = (sum, floorDb = 40) => {
  const smooth = new Float64Array(sum.length); const w = 8;
  for (let k = 0; k < sum.length; k++) { let a = 0, c = 0; for (let j = Math.max(0, k - w); j <= Math.min(sum.length - 1, k + w); j++) { a += sum[j]; c++; } smooth[k] = a / c; }
  let pk = 0; for (let k = 5; k < sum.length; k++) pk = Math.max(pk, smooth[k]);
  let top = 0; for (let k = 5; k < sum.length; k++) if (10 * Math.log10(smooth[k] / pk + 1e-30) > -floorDb) top = k;
  return Math.round(top * RATE / FFT_N);
};

export const BANDS = [[100, 4000], [4000, 8000], [8000, 12000], [12000, 16000], [16000, 20000], [20000, 24000]];
export const metrics = (ref, rec) => {
  const s = snrDb(ref, rec); const sp = spectra(rec, ref);
  return { snr: Math.round(s.snr * 10) / 10, gainDb: Math.round(s.gainDb * 10) / 10, lsd: sp.lsd == null ? null : Math.round(sp.lsd * 10) / 10, bands: bandDb(sp.sum, sp.sumRef, BANDS), bw: bandwidthHz(sp.sum), refBw: bandwidthHz(sp.sumRef) };
};
