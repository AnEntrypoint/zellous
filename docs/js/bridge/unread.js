import { mentionsName, mentionsEveryone, alertHit } from '../features/notify.js';
import { attentionCounts, dmUnreadByPeer, paintTitleAndBadge } from '../features/attention.js';
import { notify } from '../features/desktop-notify.js';

export function installUnread(ww) {
  const unread = ww.unread;
  let atBottom = true;
  const seen = () => !document.hidden && atBottom && !state.homeMode;
  const paint = () => paintTitleAndBadge(attentionCounts({ pings: unread.pingsFor(), counts: unread.countsFor(), muted: state.mutedChannels, dmByPeer: dmUnreadByPeer(state.dmMessages, state.activeDmPeer) }));
  const catchUp = () => { if (seen() && unread.activeChannelId) unread.catchUp(unread.activeChannelId); };
  unread.setSeenTest(seen);
  document.addEventListener('ds-thread-stick', (e) => { atBottom = !!e.detail.stick; catchUp(); });
  document.addEventListener('visibilitychange', () => { catchUp(); paint(); });
  unread.addEventListener('unread', () => { state.unreadVersion = (state.unreadVersion || 0) + 1; });
  unread.addEventListener('ping', (e) => {
    const { channelId, event } = e.detail;
    if ((state.mutedChannels || []).includes(channelId)) return;
    const channel = (state.channels || []).find((c) => c.id === channelId);
    const who = window.chat ? window.chat.resolveProfile(event.pubkey) : event.pubkey.slice(0, 8);
    notify({
      id: event.id,
      createdAt: event.created_at,
      title: who + ' in #' + (channel ? channel.name : 'a channel'),
      body: event.content,
      onClick: () => { const next = (state.channels || []).find((c) => c.id === channelId); if (next) window.ui.actions.switchChannel(next); },
    });
  });
  unread.setPingTest((event) => {
    const me = state.nostrPubkey;
    const name = me && window.chat ? window.chat.resolveProfile(me) : '';
    const alerts = String(state.pref_kw || '').split(',').map((w) => w.trim()).filter(Boolean);
    return mentionsName(event.content, name) || mentionsEveryone(event.content) || alertHit(event.content, alerts);
  });
  window.nostrUnread = {
    countsFor: () => unread.countsFor(),
    pingsFor: () => unread.pingsFor(),
    countFor: (id) => unread.countFor(id),
    markRead: (id) => unread.markRead(id),
    markUnread: (id, atSec) => unread.markUnread(id, atSec),
    boundaryFor: (id) => unread.boundaryFor(id),
    paint
  };
}
