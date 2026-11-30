const VOLUME_KEY = 'zellous-pref-sbvolume';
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

export const duckPeer = (pubkey, factor, ms) => {
  if (factor >= 1) return;
  const held = ducks.get(pubkey);
  if (held) clearTimeout(held.timer);
  for (const el of peerElements(pubkey)) el.volume = Math.max(0, Math.min(1, masterVolume() * factor));
  const timer = setTimeout(() => {
    ducks.delete(pubkey);
    for (const el of peerElements(pubkey)) el.volume = masterVolume();
  }, ms);
  ducks.set(pubkey, { timer });
};

export const releaseDucks = () => {
  for (const [pubkey, { timer }] of ducks) { clearTimeout(timer); for (const el of peerElements(pubkey)) el.volume = masterVolume(); }
  ducks.clear();
};
