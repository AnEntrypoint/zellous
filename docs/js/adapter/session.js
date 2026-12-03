import { connectionNote } from '../features/connection.js';
export function buildSession({ v, call }) {
  const currentUser = () => {
    const pk = window.state && (window.state.userId || window.state.nostrPubkey);
    if (!pk) return v('currentUser', null);
    const resolved = window.chat && window.chat.resolveProfile && window.chat.resolveProfile(pk);
    return resolved ? { id: pk, username: resolved, displayName: resolved } : v('currentUser', null);
  };
  return {
    snapshot: () => ({
      currentUser: currentUser(),
      userId: (window.state && (window.state.userId || window.state.nostrPubkey)) || null,
      isConnected: v('netOnline', true) && (v('isConnected', true) ? true : !!v('relayGrace', true) && !(v('outboxVersion', 0) >= 0 && window.nostrNet && window.nostrNet.outboxCount())),
      connectionNote: connectionNote(v),
    }),
    actions: {
      retryConnection: () => call(() => { window.nostrNet.reconnectAll(); window.ui.showToast('Reconnecting...'); }),
    },
  };
}
