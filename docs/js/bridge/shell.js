import { reportFailure } from '../failure.js';

const WARM_AFTER_MS = 3000;

export function installShell() {
  if (!('serviceWorker' in navigator)) return;
  const register = async () => {
    await navigator.serviceWorker.register('sw.js');
    const ready = await navigator.serviceWorker.ready;
    const urls = [location.origin + location.pathname, ...performance.getEntriesByType('resource').map((e) => e.name)].filter((u) => u.startsWith('http'));
    ready.active.postMessage({ type: 'warm', urls: [...new Set(urls)] });
  };
  document.addEventListener('zellous:app-ready', () => setTimeout(() => register().catch((e) => reportFailure('Could not set up offline start', e)), WARM_AFTER_MS), { once: true });
}
