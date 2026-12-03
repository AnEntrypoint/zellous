import { showServerMenu, showChannelMenu, showCategoryMenu } from '../features/place-menus.js';
import { trait } from '../modules/registry.js';
import { attentionCounts, dmUnreadByPeer } from '../features/attention.js';
import { isServerMuted, mutedLabel, mutedUntil } from '../features/server-mute.js';
const PAGE_CHANNEL_POSITION_BASE = 1000;
const knownChannels = {};

export function buildRail({ v, S, call }) {
  const pageChannels = () => {
    const sid = v('currentServerId', null);
    if (!window.serverPages || !sid) return [];
    return (window.serverPages.getPages(sid) || []).map((p, i) => ({
      id: 'page:' + p.slug, name: p.title || p.slug, type: 'page',
      position: PAGE_CHANNEL_POSITION_BASE + i,
      _serverId: sid, _slug: p.slug, updatedAt: p.updatedAt,
    }));
  };

  return {
    snapshot(f) {
      const unreadCounts = f.unreadCounts;
      const live = v('channels', []) || [];
      if (f.sid && live.length) knownChannels[f.sid] = live.filter((c) => c && trait(c.type, 'inRail'));
      const pingCounts = (window.nostrUnread && window.nostrUnread.pingsFor) ? window.nostrUnread.pingsFor() : {};
      const muted = v('mutedChannels', []) || [];
      const withUnread = (list) => list.map((c) => ({ ...c, unreadCount: unreadCounts[c.id] || 0, pingCount: pingCounts[c.id] || 0, muted: muted.includes(c.id) }));
      const here = (v('channels', []) || []).map((c) => c.id);
      const only = (map) => Object.fromEntries(Object.entries(map).filter(([id]) => here.includes(id)));
      const quiet = isServerMuted(f.sid);
      const attention = attentionCounts({ pings: quiet ? {} : only(pingCounts), counts: quiet ? {} : only(unreadCounts), muted, dmByPeer: dmUnreadByPeer(v('dmMessages', []), v('activeDmPeer', null)) });
      const others = window.nostrUnread && window.nostrUnread.otherServers ? window.nostrUnread.otherServers() : new Map();
      return {
        serverMutedUntil: mutedUntil(f.sid),
        serverMutedLabel: mutedLabel(f.sid),
        homeUnread: attention.dms,
        channels: f.dm ? [] : withUnread([...v('channels', []).filter((c) => c && trait(c.type, 'inRail')), ...pageChannels()]),
        knownChannels: Object.entries(knownChannels).flatMap(([serverId, list]) => list.map((c) => ({ ...c, serverId }))),
        categories: v('categories', []),
        servers: v('servers', []).map((sv) => ({ ...sv, isPublic: /^0{64}:public$/.test(sv.id), unreadCount: sv.id === f.sid ? attention.unread : (others.get(sv.id) || {}).unread || 0, pingCount: sv.id === f.sid ? attention.mentions : (others.get(sv.id) || {}).pings || 0 })),
        currentChannel: f.curr,
        currentServerId: f.sid,
        canManage: f.canManage,
        homeMode: (window.state && window.state.homeMode) || false,
        mobileMenuOpen: v('mobileMenuOpen', false),
      };
    },
    actions: {
      muteServer: (span) => call(() => window.nostrUnread.muteServer(window.state.currentServerId, span)),
      switchChannel: (ch) => call(() => {
        if (S.mobileMenuOpen) S.mobileMenuOpen.value = false;
        window.ui.actions.switchChannel(ch);
      }),
      openMobileMenu: () => call(() => {
        if (v('mobileMenuOpen', false)) window.ui.actions.closeMobileMenu();
        else window.ui.actions.openMobileMenu();
      }),
      closeMobileMenu: () => call(() => window.ui.actions.closeMobileMenu && window.ui.actions.closeMobileMenu()),
      goHome: () => call(() => {
        if (S.mobileMenuOpen) S.mobileMenuOpen.value = false;
        window.state.homeMode = true;
        window.state.currentServerId = null;
        window.state.currentChannelId = null;
        window.state.currentChannel = null;
        window.state.channels = [];
        window.state.categories = [];
        window.state.chatMessages = [];
        if (window.chat) window.chat.messages = [];
        setTimeout(() => window.dm && window.dm.maybeSendReceipt(), 300);
      }),
      openServers: () => call(() => {
        if (S.mobileMenuOpen) S.mobileMenuOpen.value = false;
        if (window.state.homeMode) {
          const first = (window.state.servers || [])[0];
          if (first) { window.state.homeMode = false; window.serverManager.switchTo(first.id); }
        } else {
          window.state.homeMode = true; window.state.currentServerId = null;
        }
      }),
      switchServer: (id) => call(() => {
        if (S.mobileMenuOpen) S.mobileMenuOpen.value = false;
        window.state.homeMode = false; window.serverManager.switchTo(id);
      }),
      createOrJoinServer: () => call(() => window.serverManager.showCreateOrJoinModal()),
      channelContext: (id, x, y) => call(() => showChannelMenu(id, x, y)),
      createChannel: () => call(() => window.channelManager.showCreateModal(null, null)),
      createCategory: () => call(() => window.channelManager.showCreateCategoryModal()),
      categoryContext: (id, x, y, group) => call(() => showCategoryMenu(id, x, y, group)),
      reorderChannel: (id, arg) => call(() => {
        const channels = window.state.channels || [];
        if (!channels.some((c) => c.id === id)) return;
        const siblings = (cat) => channels.filter((c) => !c.bridged && (c.categoryId || null) === (cat || null)).sort((a, b) => (a.position || 0) - (b.position || 0)).map((c) => c.id);
        let cat = (channels.find((c) => c.id === id) || {}).categoryId || null;
        let ids;
        if (typeof arg === 'number') {
          ids = siblings(cat);
          const from = ids.indexOf(id), to = from + arg;
          if (from === -1 || to < 0 || to >= ids.length) return;
          ids.splice(from, 1); ids.splice(to, 0, id);
        } else {
          const target = channels.find((c) => c.id === arg);
          if (!target || arg === id) return;
          cat = target.categoryId || null;
          ids = siblings(cat).filter((cid) => cid !== id);
          ids.splice(ids.indexOf(arg), 0, id);
        }
        return window.channelManager.reorderChannels(cat, ids);
      }, 'Reorder'),
      serverContext: (id, x, y) => call(() => showServerMenu(id, x, y)),
    },
  };
}
