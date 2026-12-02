export const connectionNote = (v) => {
  v('outboxVersion', 0);
  const statuses = [...(v('nostrRelayStatus', new Map()) || new Map()).values()];
  const total = window.nostrNet ? window.nostrNet.relays.size : statuses.length;
  const open = statuses.filter((s) => s === 'connected').length;
  const waiting = window.nostrNet ? window.nostrNet.outboxCount() : 0;
  const head = v('netOnline', true) ? 'Reconnecting: ' + open + ' of ' + total + ' relays connected.' : 'You are offline.';
  const tail = waiting ? ' ' + waiting + (waiting === 1 ? ' message is' : ' messages are') + ' saved and will send on reconnect.' : ' New messages will be saved and sent on reconnect.';
  return head + tail;
};
