import { reportFailure } from '../failure.js';

export function installNetwork(ww) {
  const net = ww.pool;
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
  const startRelayGrace = () => {
    if (relayGraceTimer) clearTimeout(relayGraceTimer);
    state.relayGrace = true;
    relayGraceTimer = setTimeout(() => { relayGraceTimer = null; state.relayGrace = false; }, 3000);
  };
  const clearRelayGrace = () => {
    if (relayGraceTimer) { clearTimeout(relayGraceTimer); relayGraceTimer = null; }
    state.relayGrace = false;
  };
  startRelayGrace();
  if (window.appReady) startRelayGrace();
  else document.addEventListener('zellous:app-ready', startRelayGrace, { once: true });
  net.addEventListener('relay-message-error', (e) => reportFailure('Relay message from ' + e.detail.url + ' could not be handled', e.detail.message));
  net.addEventListener('relay-status', (e) => {
    const { url, status } = e.detail;
    const m = new Map(state.nostrRelayStatus || []);
    m.set(url, status);
    state.nostrRelayStatus = m;
    const anyOpen = net.isConnected();
    if (state.isConnected !== anyOpen) state.isConnected = anyOpen;
    if (anyOpen) clearRelayGrace();
    else if (!relayGraceTimer) startRelayGrace();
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
