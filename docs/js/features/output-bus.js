const cfg = { limiter: true, thresholdDb: -3, sinkId: null };
let peerVolumes = {};
let mutedPeers = new Set();
let ctx = null;
let limiter = null;
const boosted = new Map();

export const peerGain = (pubkey, base) => (mutedPeers.has(pubkey) ? 0 : base * (peerVolumes[pubkey] == null ? 1 : peerVolumes[pubkey]));
export const setMutedPeers = (list) => { mutedPeers = new Set(list || []); };
export const setPeerVolumes = (map) => { peerVolumes = { ...(map || {}) }; };
export const peerVolumeOf = (pubkey) => (peerVolumes[pubkey] == null ? 1 : peerVolumes[pubkey]);

const route = (n) => { try { n.gain.disconnect(); } catch {} n.gain.connect(cfg.limiter ? limiter : ctx.destination); };

const ensureCtx = () => {
  if (ctx && ctx.state !== 'closed') return ctx;
  const Ctx = typeof AudioContext !== 'undefined' ? AudioContext : null;
  if (!Ctx) return null;
  ctx = new Ctx({ latencyHint: 'interactive' });
  limiter = ctx.createDynamicsCompressor();
  limiter.knee.value = 0; limiter.ratio.value = 20; limiter.attack.value = 0.003; limiter.release.value = 0.1;
  limiter.threshold.value = cfg.thresholdDb;
  limiter.connect(ctx.destination);
  if (cfg.sinkId && ctx.setSinkId) ctx.setSinkId(cfg.sinkId).catch(() => {});
  ctx.addEventListener('statechange', () => { if (ctx.state === 'running') for (const [el, n] of boosted) setElementGain(el, n.want); });
  return ctx;
};

const release = (el) => {
  const n = boosted.get(el);
  if (!n) return;
  try { n.src.disconnect(); n.gain.disconnect(); } catch {}
  boosted.delete(el);
};

export const setElementGain = (el, gain) => {
  const g = Math.max(0, Number.isFinite(gain) ? gain : 1);
  if (g <= 1) { if (boosted.has(el)) release(el); el.volume = g; return; }
  const stream = el.srcObject;
  const c = stream instanceof MediaStream ? ensureCtx() : null;
  if (!c) { el.volume = 1; return; }
  if (c.state === 'suspended') c.resume().catch(() => {});
  if (c.state !== 'running') { el.volume = 1; boosted.set(el, { want: g, pending: true, src: { disconnect() {} }, gain: { disconnect() {} } }); return; }
  let n = boosted.get(el);
  if (!n || n.pending || n.stream !== stream) {
    if (n) release(el);
    const src = c.createMediaStreamSource(stream);
    const gainNode = c.createGain();
    src.connect(gainNode);
    n = { src, gain: gainNode, stream, want: g };
    boosted.set(el, n);
    route(n);
  }
  n.want = g;
  n.gain.gain.value = g;
  el.volume = 0;
};

export const configureOutput = (next) => {
  Object.assign(cfg, next);
  if (!ctx) return;
  limiter.threshold.value = cfg.thresholdDb;
  for (const [, n] of boosted) if (n.stream) route(n);
  if ('sinkId' in next && ctx.setSinkId) ctx.setSinkId(cfg.sinkId || '').catch(() => {});
};

export const outputInfo = () => ({
  boosted: [...boosted.values()].filter((n) => n.stream).length,
  ctxState: ctx ? ctx.state : 'none',
  limiter: cfg.limiter, thresholdDb: cfg.thresholdDb,
  limiterThreshold: limiter ? limiter.threshold.value : null,
  gains: [...boosted.values()].filter((n) => n.stream).map((n) => n.gain.gain.value),
  sinkId: ctx && 'sinkId' in ctx ? ctx.sinkId : null,
});
