import { hiddenForMe } from '../features/word-filter.js';
import { mentionsEveryone, alertHit } from '../features/notify.js';
import { notifyLevel } from '../features/notify-levels.js';
import { eventMentionsMe } from '../features/mentions.js';
import { attentionCounts, dmUnreadByPeer, paintTitleAndBadge } from '../features/attention.js';
import { notify } from '../features/desktop-notify.js';
import { isServerMuted, setServerMute, watchMuteExpiry } from '../features/server-mute.js';

export function installUnread(ww) {
  const unread = ww.unread;
  let atBottom = true;
  const seen = () => !document.hidden && atBottom && !state.homeMode;
  const others = () => {
    const muted = new Set(state.mutedChannels || []);
    const out = new Map();
    for (const e of unread.otherCounts()) {
      if (muted.has(e.channelId) || isServerMuted(e.serverId)) continue;
      const sum = out.get(e.serverId) || { unread: 0, pings: 0 };
      sum.unread += e.unread;
      sum.pings += e.pings;
      out.set(e.serverId, sum);
    }
    return out;
  };
  const paint = () => {
    const quiet = isServerMuted(state.currentServerId);
    const here = attentionCounts({ pings: quiet ? {} : unread.pingsFor(), counts: quiet ? {} : unread.countsFor(), muted: state.mutedChannels, dmByPeer: dmUnreadByPeer(state.dmMessages, state.activeDmPeer) });
    for (const sum of others().values()) { here.unread += sum.unread; here.mentions += sum.pings; }
    paintTitleAndBadge(here);
  };
  const catchUp = () => { if (seen() && unread.activeChannelId) unread.catchUp(unread.activeChannelId); };
  unread.setSeenTest(seen);
  const muteChanged = () => { state.unreadVersion = (state.unreadVersion || 0) + 1; paint(); };
  document.addEventListener('ds-thread-stick', (e) => { atBottom = !!e.detail.stick; catchUp(); });
  document.addEventListener('visibilitychange', () => { catchUp(); paint(); });
  unread.addEventListener('unread', () => { state.unreadVersion = (state.unreadVersion || 0) + 1; });
  unread.addEventListener('ping', (e) => {
    const { channelId, serverId, event } = e.detail;
    if ((state.mutedChannels || []).includes(channelId) || isServerMuted(serverId || state.currentServerId) || notifyLevel({ channelId, serverId }) === 'none') return;
    const channel = serverId ? null : (state.channels || []).find((c) => c.id === channelId);
    const server = serverId ? (state.servers || []).find((s) => s.id === serverId) : null;
    const who = window.chat ? window.chat.resolveProfile(event.pubkey) : event.pubkey.slice(0, 8);
    // A notification leaves the page for the system's own history, so one from a private channel carries no text and no channel name.
    const where = serverId ? (server && server.name) || 'another server' : '#' + (channel ? channel.name : 'a channel');
    notify({
      id: event.id,
      createdAt: event.created_at,
      title: who + ' in ' + (event.sealed ? 'a private channel' : where),
      body: event.sealed ? 'Open Zellous to read it.' : event.content,
      onClick: () => {
        if (serverId) { state.homeMode = false; window.serverManager.switchTo(serverId); return; }
        const next = (state.channels || []).find((c) => c.id === channelId);
        if (next) window.ui.actions.switchChannel(next, { join: false });
      },
    });
  });
  unread.setPingTest((event, at) => {
    if (hiddenForMe(event.content, event.pubkey)) return false;
    if (notifyLevel(at) === 'all') return true;
    const alerts = String(state.pref_kw || '').split(',').map((w) => w.trim()).filter(Boolean);
    return eventMentionsMe(event) || mentionsEveryone(event.content) || alertHit(event.content, alerts);
  });
  window.nostrUnread = {
    countsFor: () => unread.countsFor(),
    otherServers: () => others(),
    markServerRead: (id) => unread.markServerRead(id),
    muteServer: (id, span) => { setServerMute(id, span); watchMuteExpiry(muteChanged); muteChanged(); },
    muteChanged: () => { watchMuteExpiry(muteChanged); muteChanged(); },
    pingsFor: () => unread.pingsFor(),
    countFor: (id) => unread.countFor(id),
    markRead: (id) => unread.markRead(id),
    markUnread: (id, atSec) => unread.markUnread(id, atSec),
    boundaryFor: (id) => unread.boundaryFor(id),
    paint
  };
  watchMuteExpiry(muteChanged);
}
