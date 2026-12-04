import { hiddenForMe } from '../features/word-filter.js';
import { playPing, shouldPing } from '../features/notify.js';
import { notifyLevel } from '../features/notify-levels.js';
import { installMentions, isMentioned, noteBridged } from '../features/mentions.js';
import { isServerMuted } from '../features/server-mute.js';
import { installMessageLinks } from '../features/message-link.js';
import { isDnd } from '../features/quiet.js';
import { sealedRefusal } from '../features/private-channels.js';

export function installChat(ww) {
  installMentions(ww);
  installMessageLinks();
  const a = ww.auth;
  const msg = ww.message;
  window.message = {
    handlers: msg.handlers,
    handle: (m) => msg.handle(m),
    add: (text, audioData, userId, username) => {
      const r = msg.add(text, { audioData, userId, username });
      state.messages = msg.messages;
      if (window.ui) ui.render.messages?.();
      return r;
    }
  };
  msg.addEventListener('messages', (e) => { state.messages = e.detail.list; if (window.ui) ui.render.messages?.(); });

  const chat = ww.chat;
  let _pingChannel = null;
  let _pingSince = 0;
  let _pinged = new Set();
  const CHAT_MESSAGES_CAP = 500;
  const CHAT_HISTORY_CAP = 3000;
  chat.addEventListener('history', () => { state.historyVersion = (state.historyVersion || 0) + 1; });
  ww.privateSessions.addEventListener('changed', () => { state.privateVersion = (state.privateVersion || 0) + 1; if (window.ui) ui.render.all(); });
  chat.addEventListener('messages', (e) => {
    const list = e.detail.list || [];
    noteBridged(list);
    const channel = chat.activeChannelId;
    if (channel !== _pingChannel) {
      _pingChannel = channel;
      _pingSince = Math.floor(Date.now() / 1000) * 1000;
      _pinged = new Set(list.map((m) => m.id));
    } else {
      const me = state.nostrPubkey;
      for (const m of list) {
        if (_pinged.has(m.id)) continue;
        _pinged.add(m.id);
        if (m.timestamp < _pingSince || hiddenForMe(m.content, m.userId)) continue;
        if (shouldPing({
          text: m.content,
          fromSelf: m.userId === me,
          soundOn: state.soundEnabled && !(state.mutedChannels || []).includes(channel) && !isServerMuted(state.currentServerId) && !isDnd() && notifyLevel({ channelId: channel }) !== 'none',
          mentionsOnly: notifyLevel({ channelId: channel }) === 'default' ? state.pref_mentionsonly : notifyLevel({ channelId: channel }) === 'mentions',
          mentioned: isMentioned(m.content, m.mentions),
          everyone: !!(window.nostrAccount && window.nostrAccount.everyonePings()),
          alerts: String(state.pref_kw || '').split(',').map((w) => w.trim()).filter((w) => w.length > 1)
        })) playPing();
      }
    }
    const cap = chat.history && chat.history.olderLoaded ? CHAT_HISTORY_CAP : CHAT_MESSAGES_CAP;
    state.chatMessages = list.length > cap ? list.slice(list.length - cap) : list;
    _updateChatMembers(list); if (window.ui) ui.render.all();
  });
  ww.bans.addEventListener('updated', () => { _updateChatMembers(state.chatMessages || []); if (window.ui) ui.render.all(); });
  ww.account.addEventListener('nick', () => { _updateChatMembers(state.chatMessages || []); if (window.ui) ui.render.all(); });
  chat.addEventListener('typing', () => { state.typingVersion = (state.typingVersion || 0) + 1; });
  chat.addEventListener('profile', () => { state.profilesVersion = (state.profilesVersion || 0) + 1; _updateChatMembers(state.chatMessages || []); if (window.ui) ui.render.all(); });
  chat.addEventListener('working', () => { if (window.ui?.showToast) ui.showToast('Doing the proof of work this server asks before posting', 2000, 'info'); });
  chat.addEventListener('rate-limited', (e) => {
    const secs = Math.ceil((e.detail?.retryAfterMs || 0) / 1000);
    if (window.ui?.showToast) ui.showToast(secs > 0 ? `Sending too fast — your message is queued and goes out in ${secs}s` : 'Sending too fast — your message is queued', 2500, 'info');
  });
  chat.addEventListener('channel', (e) => {
    const next = (state.channels || []).find((c) => c.id === e.detail.channelId);
    if (next && (!state.currentChannel || state.currentChannel.id !== next.id || state.currentChannelId !== next.id)) { state.currentChannel = next; state.currentChannelId = next.id; }
  });
  chat.addEventListener('send-blocked', (e) => {
    const msg = String(e.detail?.reason || '').startsWith('private-')
      ? (e.detail.reason === 'private-elsewhere' ? 'Open the private channel to post in it' : sealedRefusal(e.detail.reason.slice(8)))
      : e.detail?.reason === 'announcement-admin-only'
      ? 'Only admins can post in announcement channels'
      : e.detail?.reason === 'server-deleted'
        ? 'This server was deleted by its owner, so nothing can be sent to it'
      : e.detail?.reason === 'no-server'
        ? 'Pick a server before sending a message'
      : e.detail?.reason === 'no-channel'
        ? 'Channels are still loading, try again in a moment'
        : e.detail?.reason === 'not-signed-in'
          ? 'Still signing in, try again in a moment'
        : e.detail?.reason === 'muted'
          ? 'You are muted in this channel'
        : e.detail?.reason === 'slowmode'
          ? 'Slowmode: you can post again in ' + Math.ceil((e.detail.retryAfterMs || 0) / 1000) + ' s'
        : e.detail?.reason === 'not-admitted'
          ? 'You have not been let in here yet'
        : e.detail?.reason === 'missing-permission'
          ? 'You do not have permission to send in this channel'
        : 'You cannot send messages in this server';
    if (window.ui?.showToast) ui.showToast(msg, 3000, 'error');
  });
  const ONLINE_WINDOW_MS = 5 * 60 * 1000;
  const MEMBERS_EXPIRY_SLACK_MS = 1000;
  let membersExpiryTimer = null;
  // A bot goes by the name its grant gave, wherever a name is shown, never by what its own profile claims.
  const nameFor = (pk) => { const bot = state.currentServerId && ww.bans?.botOf(state.currentServerId, pk); return bot ? bot.name + ' (bot)' : chat.resolveProfile(pk); };
  function _updateChatMembers(msgs) {
    const lastSeen = new Map();
    (msgs || []).forEach(m => {
      if (!m.userId) return;
      const ts = m.timestamp || 0;
      if (!lastSeen.has(m.userId) || ts > lastSeen.get(m.userId)) lastSeen.set(m.userId, ts);
    });
    const now = Date.now();
    if (a.pubkey) lastSeen.set(a.pubkey, now);
    for (const [id, ts] of lastSeen) { const kicked = window.nostrBans?.kickedFromServerAt(state.currentServerId, id) || 0; if (kicked && id !== a.pubkey && ts <= kicked * 1000) lastSeen.delete(id); }
    const members = Array.from(lastSeen.entries()).map(([id, ts]) => ({
      id, username: nameFor(id), online: (now - ts) <= ONLINE_WINDOW_MS
    }));
    clearTimeout(membersExpiryTimer);
    const nextExpiryMs = Math.min(...members.filter((m) => m.online && m.id !== a.pubkey).map((m) => lastSeen.get(m.id) + ONLINE_WINDOW_MS - now));
    if (Number.isFinite(nextExpiryMs)) membersExpiryTimer = setTimeout(() => { _updateChatMembers(state.chatMessages || []); if (window.ui) ui.render.all(); }, nextExpiryMs + MEMBERS_EXPIRY_SLACK_MS);
    const prev = state.roomMembers || [];
    const sameMembers = prev.length === members.length && members.every((m, i) => prev[i].id === m.id && prev[i].username === m.username && prev[i].online === m.online);
    if (sameMembers) return;
    const sameIds = prev.length === members.length && members.every((m, i) => prev[i].id === m.id);
    state.roomMembers = members;
    if (!sameIds && window.nostrPresence) window.nostrPresence.subscribe(members.map((m) => m.id));
  }
  window.chat = {
    get activeChannelId() { return chat.activeChannelId; },
    get messages() { return state.chatMessages || []; },
    set messages(v) { state.chatMessages = v; },
    send: (c, opts) => chat.send(c, opts),
    history: () => chat.history || null,
    loadOlder: () => chat.loadOlder(),
    watchServer: (serverId, channelIds, onChange) => chat.watchServer(serverId, channelIds, onChange),
    hasChannel: () => chat.hasChannel(),
    retrySend: (id) => chat.retrySend(id),
    sendAnnouncement: (t) => chat.send(t, { announcement: true }),
    sendFile: (file, opts) => window.nostrMedia.sendMedia(file, opts),
    sendImage(file) {
      return window.nostrMedia.sendMedia(file).catch((e) => { window.ui?.showToast?.('Upload failed: ' + (e && e.message || 'unknown error'), 4000, 'error'); });
    },
    async loadHistory(channelId) { await ww.setCurrentChannel(channelId); },
    deleteMessage: (id) => chat.deleteMessage(id),
    editMessage: (id, content, opts) => chat.editMessage(id, content, opts),
    resolveProfile: (pk) => nameFor(pk),
    typingPubkeys: () => chat.typingPubkeys(),
    sendTyping: () => chat.sendTyping(),
    updateProfile: (pk, p) => chat.updateProfile(pk, p),
    handleTextMessage(m) { chat._addMessage(m); },
    handleImageMessage() {}, handleFileShared() {}
  };

  const reactions = ww.reactions;
  reactions.addEventListener('updated', () => {
    if (window.ui) ui.render.all();
    state.reactionsVersion = (state.reactionsVersion || 0) + 1;
  });
  chat.addEventListener('messages', (e) => {
    const ids = (e.detail.list || []).map((m) => m.id).filter(Boolean);
    if (ids.length) reactions.subscribeMany(ids);
  });
  window.nostrReactions = {
    getFor: (id) => reactions.getFor(id),
    react: (id, authorPubkey, content) => reactions.react(id, authorPubkey, content),
    unreact: (id) => reactions.unreact(id)
  };
}
