const VOLUME_KEY = 'zellous-pref-sbvolume';
const REAPPLY_MS = 40;
const ducks = new Map();

export const listenVolume = () => {
  try { const n = Number(localStorage.getItem(VOLUME_KEY)); return localStorage.getItem(VOLUME_KEY) === null || !Number.isFinite(n) ? 1 : Math.min(1, Math.max(0, n)); } catch { return 1; }
};

export const storeListenVolume = (v) => {
  const n = Math.min(1, Math.max(0, Number(v)));
  try { localStorage.setItem(VOLUME_KEY, String(n)); } catch {}
  return n;
};

const masterVolume = () => (typeof window.state.masterVolume === 'number' ? window.state.masterVolume : 1);

const peerElements = (pubkey) => [...document.querySelectorAll('audio[data-voice-peer]')].filter((el) => el.dataset.voicePeer === pubkey);

const apply = (pubkey, factor) => {
  const target = Math.max(0, Math.min(1, masterVolume() * factor));
  for (const el of peerElements(pubkey)) if (el.volume !== target) el.volume = target;
};

const end = (pubkey) => {
  const held = ducks.get(pubkey);
  if (!held) return;
  clearInterval(held.timer);
  ducks.delete(pubkey);
  for (const el of peerElements(pubkey)) el.volume = masterVolume();
};

export const duckedVolume = (pubkey, master) => { const held = ducks.get(pubkey); return held ? Math.max(0, Math.min(1, master * held.factor)) : master; };

export const duckPeer = (pubkey, factor, ms) => {
  if (factor >= 1) return;
  const until = Date.now() + ms;
  const held = ducks.get(pubkey);
  if (held) { held.until = Math.max(held.until, until); held.factor = Math.min(held.factor, factor); apply(pubkey, held.factor); return; }
  const next = { until, factor, timer: null };
  next.timer = setInterval(() => { if (Date.now() >= next.until) end(pubkey); else apply(pubkey, next.factor); }, REAPPLY_MS);
  ducks.set(pubkey, next);
  apply(pubkey, factor);
};

export const releaseDucks = () => { for (const pubkey of [...ducks.keys()]) end(pubkey); };
