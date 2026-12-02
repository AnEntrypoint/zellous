export function installChannels(ww) {
  const a = ww.auth;
  const ch = ww.channels;
  const refreshCurrentChannel = (channels) => {
    const cur = (state.currentChannel && channels.find(c => c.id === state.currentChannel.id)) || channels.find(c => c.id === ww.currentChannelId);
    if (cur && cur !== state.currentChannel) state.currentChannel = cur;
  };
  const leaveRemovedThread = ({ channels, provisional }) => {
    const cur = state.currentChannel;
    if (provisional || !cur || !cur.parentChannelId || state.homeMode || channels.some((c) => c.id === cur.id)) return;
    const next = channels.find((c) => c.id === cur.parentChannelId);
    if (!next || !window.ui) return;
    window.ui.actions.switchChannel(next);
    window.ui.showToast('That thread was removed', 3500, 'info');
  };
  ch.addEventListener('updated', (e) => {
    state.channels = e.detail.channels; state.categories = e.detail.categories;
    if (window.ui) ui.render.all();
    if (state.voiceConnected && state.currentChannel) {
      const cur = (e.detail.channels || []).find(c => c.id === state.currentChannel.id);
      if (cur) {
        state.currentChannel = cur;
        document.dispatchEvent(new CustomEvent('zellous:voice-mode'));
      }
    }
    refreshCurrentChannel(e.detail.channels || []);
    leaveRemovedThread(e.detail);
  });
  window.channelManager = {
    isOwner: () => a.pubkey && state.currentServerId && a.pubkey === state.currentServerId.split(':')[0],
    loadChannels: (sid, onReady) => ch.load(sid, onReady),
    _setDefaults: () => ch._setDefaults(),
    _publishChannelList: () => ch._publish(),
    create: (n, t, c, x) => ch.create(n, t, c, x),
    createThread: (parentId, name) => ch.createThread(parentId, name),
    canCreateThread: (parentId) => ch.canCreateThread(parentId),
    canModerateThread: (id) => ch.canModerateThread(id),
    rename: (id, n) => ch.rename(id, n),
    update: (id, patch) => ch.update(id, patch),
    remove: (id) => ch.remove(id),
    createCategory: (n) => ch.createCategory(n),
    renameCategory: (id, n) => ch.renameCategory(id, n),
    deleteCategory: (id) => ch.deleteCategory(id),
    reorderChannels: (cat, ids) => ch.reorder(cat, ids),
    reorderCategories: (ids) => ch.reorderCategories(ids),
    hideContextMenu() {
      document.getElementById('channelContextMenu')?.remove();
      document.getElementById('categoryContextMenu')?.remove();
    }
  };
}
