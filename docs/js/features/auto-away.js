const IDLE_MS = 10 * 60 * 1000;
const CHECK_MS = 5000;
const ACTIVITY = ['pointerdown', 'pointermove', 'keydown', 'wheel', 'touchstart'];

export function installAutoAway() {
  let last = Date.now();
  let away = false;
  const mine = () => (window.state.nostrPubkey && window.nostrPresence ? window.nostrPresence.statusOf(window.state.nostrPubkey) : null);
  const set = (status, custom) => window.nostrPresence.set(status, custom);
  const active = () => {
    last = Date.now();
    if (!away) return;
    away = false;
    const now = mine();
    if (now && now.status === 'idle') set('online', now.custom);
  };
  for (const type of ACTIVITY) document.addEventListener(type, active, { passive: true, capture: true });
  document.addEventListener('visibilitychange', () => { if (!document.hidden) active(); });
  const timer = setInterval(() => {
    const now = mine();
    if (away || Date.now() - last < IDLE_MS || !now || now.status !== 'online' || window.state.voiceConnected) return;
    away = true;
    set('idle', now.custom);
  }, CHECK_MS);
  window.addEventListener('pagehide', () => clearInterval(timer), { once: true });
}
