import { registerModule, trait } from '../registry.js';
import { parseQuery, isEmptyQuery, matches, hasFile } from '../../features/message-search.js';
import { flashMessage, openMessage } from '../../features/message-link.js';
import { remindersFor } from '../../features/reminders.js';
import { savedList } from '../../features/saved.js';
import { isMentioned, mentionPeople } from '../../features/mentions.js';
import { openedPrivate } from '../../features/private-search.js';

const MENTION_LIMIT = 50;
const RESULT_LIMIT = 100;

registerModule({
  id: 'inbox', kind: 'service',
  setup(ctx) {
    const { S, v, call, state } = ctx;

    const searchVersion = ctx.signal('searchVersion', 0);
    const searchable = () => (state.channels || []).filter((c) => trait(c.type, 'history') && !trait(c.type, 'sealed'));
    const sealed = () => (state.channels || []).filter((c) => trait(c.type, 'sealed'));
    const serverWatch = () => {
      let watch = null;
      const stop = () => { if (watch) watch.handle.stop(); watch = null; };
      ctx.onDispose(stop);
      const watchFor = (serverId) => {
        const channels = serverId ? searchable() : [];
        const key = channels.length ? serverId + '|' + channels.map((c) => c.id).join(',') : null;
        if ((watch && watch.key) === key) return watch;
        stop();
        if (!key) return null;
        const entry = { key, data: { list: [], loading: true }, handle: null };
        entry.handle = window.chat.watchServer(serverId, channels.map((c) => c.id), (data) => { entry.data = data; searchVersion.value += 1; });
        watch = entry;
        return entry;
      };
      return { watchFor, stop };
    };
    const searchWatch = serverWatch();
    const mentionWatch = serverWatch();

    const mentions = () => {
      void searchVersion.value;
      const me = state.nostrPubkey || null;
      const open = v('gameSurface', null) === 'inbox' && v('inboxTab', 'mentions') === 'mentions';
      if (!me || !open) { mentionWatch.stop(); return { rows: [], loading: false }; }
      v('profilesVersion', 0);
      const serverId = state.currentServerId;
      const entry = mentionWatch.watchFor(serverId);
      const here = state.homeMode ? [] : (state.chatMessages || []).map((m) => ({ ...m, channelId: m.channelId || (state.currentChannel || {}).id }));
      const all = new Map([...((entry && entry.data.list) || []), ...here].map((m) => [m.id, m]));
      const people = mentionPeople();
      const everyoneRe = ctx.account && ctx.account.everyonePings() ? /(^|\s)@(everyone|here)(?![\w.-])/i : null;
      const names = new Map(searchable().map((c) => [c.id, c.name]));
      const rows = [...all.values()]
        .filter((m) => m.userId !== me && (isMentioned(m.content, m.mentions, people) || (everyoneRe && everyoneRe.test(String(m.content || '')))))
        .sort((a, b) => b.timestamp - a.timestamp)
        .slice(0, MENTION_LIMIT)
        .map((m) => ({ id: m.id, serverId, channelId: m.channelId, who: window.chat.resolveProfile(m.userId) || m.username || String(m.userId).slice(0, 8), where: '#' + (names.get(m.channelId) || 'channel'), text: m.content || '' }));
      return { rows, loading: !!(entry && entry.data.loading) };
    };

    const search = () => {
      void searchVersion.value;
      v('profilesVersion', 0);
      v('privateVersion', 0);
      const raw = v('chatSearch', '');
      const query = parseQuery(raw);
      const serverId = !isEmptyQuery(query) && !state.homeMode ? state.currentServerId : null;
      const entry = searchWatch.watchFor(serverId);
      if (!entry) return null;
      const names = new Map([...searchable(), ...sealed()].map((c) => [c.id, c.name]));
      const author = (m) => (m.bridgeUser && m.bridgeUser.name) || window.chat.resolveProfile(m.userId) || String(m.userId).slice(0, 8);
      const found = [...entry.data.list, ...openedPrivate(serverId, sealed())].filter((m) => matches(m, query, author(m))).sort((a, b) => b.timestamp - a.timestamp);
      return {
        query: raw,
        loading: entry.data.loading,
        total: found.length,
        results: found.slice(0, RESULT_LIMIT).reverse().map((m) => ({ id: m.id, channelId: m.channelId, channel: names.get(m.channelId) || 'channel', who: author(m), userId: m.userId, ts: m.timestamp, text: m.content || '', file: hasFile(m) ? (m.media && m.media.name) || 'file' : '' })),
      };
    };

    return {
      snapshot: () => {
        const counts = ctx.unread && ctx.unread.countsFor ? ctx.unread.countsFor() : {};
        v('savedVersion', 0);
        const found = mentions();
        return {
          unreadTotal: Object.values(counts).reduce((n, c) => n + (c || 0), 0),
          reminders: remindersFor(),
          savedMessages: savedList(),
          savedIds: savedList().map((x) => x.id),
          inboxTab: v('inboxTab', 'mentions'),
          mentions: found.rows,
          mentionsLoading: found.loading,
          chatSearch: v('chatSearch', ''),
          search: search(),
        };
      },
      actions: {
        markAllRead: () => call(() => {
          const u = ctx.unread;
          if (!u || !u.countsFor || !u.markRead) return;
          Object.keys(u.countsFor()).forEach((id) => u.markRead(id));
        }),
        jumpToMessage: (id) => call(() => { if (S.gameSurface) S.gameSurface.value = null; setTimeout(() => { if (!flashMessage(id)) ctx.toast('That message is not loaded in this channel', 2500); }, 50); }),
        openMention: (row) => call(() => {
          if (S.gameSurface) S.gameSurface.value = null;
          if (row.serverId && row.channelId) return openMessage(row);
          setTimeout(() => { if (!flashMessage(row.id)) ctx.toast('That message is not loaded in this channel', 2500); }, 50);
        }),
        openSearchResult: (channelId, id) => call(() => { if (S.chatSearch) S.chatSearch.value = ''; openMessage({ serverId: state.currentServerId, channelId, id }); }),
        setChatSearch: (q) => call(() => { if (S.chatSearch) S.chatSearch.value = String(q || ''); }),
        setInboxTab: (t) => call(() => { if (S.inboxTab) S.inboxTab.value = t; }),
      },
    };
  },
});
