import { registerModule, trait } from '../registry.js';
import { parseQuery, isEmptyQuery, matches, hasFile } from '../../features/message-search.js';
import { flashMessage, openMessage } from '../../features/message-link.js';
import { remindersFor } from '../../features/reminders.js';
import { savedList } from '../../features/saved.js';
import { isMentioned, mentionPeople } from '../../features/mentions.js';

const MENTION_LIMIT = 50;
const RESULT_LIMIT = 100;

registerModule({
  id: 'inbox', kind: 'service',
  setup(ctx) {
    const { S, v, call, state } = ctx;

    const mentions = () => {
      const me = state.nostrPubkey || null;
      if (!me) return [];
      const people = mentionPeople();
      const everyoneRe = ctx.account && ctx.account.everyonePings() ? /(^|\s)@(everyone|here)(?![\w.-])/i : null;
      return (state.chatMessages || []).filter((m) => isMentioned(m.content, m.mentions, people) || (everyoneRe && everyoneRe.test(String(m.content || '')))).slice(-MENTION_LIMIT).reverse().map((m) => ({ id: m.id, who: m.username || m.userId, text: m.content }));
    };

    const searchVersion = ctx.signal('searchVersion', 0);
    let watch = null;
    const stopWatch = () => { if (watch) watch.handle.stop(); watch = null; };
    ctx.onDispose(stopWatch);

    const searchable = () => (state.channels || []).filter((c) => trait(c.type, 'history'));
    const watchFor = (serverId) => {
      const channels = serverId ? searchable() : [];
      const key = channels.length ? serverId + '|' + channels.map((c) => c.id).join(',') : null;
      if ((watch && watch.key) === key) return watch;
      stopWatch();
      if (!key) return null;
      const entry = { key, data: { list: [], loading: true }, handle: null };
      entry.handle = window.chat.watchServer(serverId, channels.map((c) => c.id), (data) => { entry.data = data; searchVersion.value += 1; });
      watch = entry;
      return entry;
    };

    const search = () => {
      void searchVersion.value;
      v('profilesVersion', 0);
      const raw = v('chatSearch', '');
      const query = parseQuery(raw);
      const serverId = !isEmptyQuery(query) && !state.homeMode ? state.currentServerId : null;
      const entry = watchFor(serverId);
      if (!entry) return null;
      const names = new Map(searchable().map((c) => [c.id, c.name]));
      const author = (m) => (m.bridgeUser && m.bridgeUser.name) || window.chat.resolveProfile(m.userId) || String(m.userId).slice(0, 8);
      const found = entry.data.list.filter((m) => matches(m, query, author(m)));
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
        return {
          unreadTotal: Object.values(counts).reduce((n, c) => n + (c || 0), 0),
          reminders: remindersFor(),
          savedMessages: savedList(),
          savedIds: savedList().map((x) => x.id),
          inboxTab: v('inboxTab', 'mentions'),
          mentions: mentions(),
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
        openSearchResult: (channelId, id) => call(() => { if (S.chatSearch) S.chatSearch.value = ''; openMessage({ serverId: state.currentServerId, channelId, id }); }),
        setChatSearch: (q) => call(() => { if (S.chatSearch) S.chatSearch.value = String(q || ''); }),
        setInboxTab: (t) => call(() => { if (S.inboxTab) S.inboxTab.value = t; }),
      },
    };
  },
});
