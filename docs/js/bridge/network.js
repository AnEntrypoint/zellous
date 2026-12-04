import { reportFailure } from '../failure.js';
import { browserSavesData } from '../features/os-prefs.js';

const BOOT_GRACE_MS = 3000;
const DROP_GRACE_MS = 800;

export function installNetwork(ww) {
  const net = ww.pool;
  // Subscribing runs it once now, so the limit stands before the first request.
  window.stateSignals.pref_datasaver.subscribe((on) => net.setReadLimit(on ? 3 : 0));
  navigator.connection?.addEventListener?.('change', () => { if (localStorage.getItem('zellous-pref-datasaver') === null) window.stateSignals.pref_datasaver.value = browserSavesData(); });
  window.nostrNet = {
    connect: () => net.connect(),
    disconnect: () => net.disconnect(),
    subscribe: (id, filters, onEvent, onEose) => net.subscribe(id, filters, onEvent, onEose),
    unsubscribe: (id) => net.unsubscribe(id),
    publish: (event) => net.publish(event),
    isConnected: () => net.isConnected(),
    reconnectAll: () => net.heal(),
    outboxCount: () => net.outboxCount(),
    get relays() { return new Map(net.relays); }
  };
  let relayGraceTimer = null;
  const startRelayGrace = (ms = BOOT_GRACE_MS) => {
    if (relayGraceTimer) clearTimeout(relayGraceTimer);
    state.relayGrace = true;
    relayGraceTimer = setTimeout(() => { relayGraceTimer = null; state.relayGrace = false; }, ms);
  };
  const clearRelayGrace = () => {
    if (relayGraceTimer) { clearTimeout(relayGraceTimer); relayGraceTimer = null; }
    state.relayGrace = false;
  };
  startRelayGrace();
  if (window.appReady) startRelayGrace();
  else document.addEventListener('zellous:app-ready', () => startRelayGrace(), { once: true });
  net.addEventListener('relay-message-error', (e) => reportFailure('Relay message from ' + e.detail.url + ' could not be handled', e.detail.message));
  net.addEventListener('relay-status', (e) => {
    const { url, status } = e.detail;
    const m = new Map(state.nostrRelayStatus || []);
    m.set(url, status);
    state.nostrRelayStatus = m;
    const anyOpen = net.isConnected();
    const dropped = state.isConnected && !anyOpen;
    if (state.isConnected !== anyOpen) state.isConnected = anyOpen;
    if (anyOpen) clearRelayGrace();
    else if (dropped) startRelayGrace(DROP_GRACE_MS);
    if (window.ui) ui.render.all();
  });
  net.addEventListener('outbox', (e) => {
    if (e.detail.error) reportFailure('Could not save unsent messages', e.detail.error);
    else state.outboxVersion = (state.outboxVersion || 0) + 1;
  });
  state.netOnline = navigator.onLine !== false;
  window.addEventListener('offline', () => { state.netOnline = false; });
  window.addEventListener('online', () => { state.netOnline = true; net.heal(); });
  window.__debugNet = { get relays() { return net.status(); } };
}
