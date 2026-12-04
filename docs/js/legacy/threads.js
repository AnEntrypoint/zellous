const threadManager = {
  _threads: new Map(),

  renderPanel() {},

  listFor(channelId) {
    return this._threads.get(channelId) || [];
  },

  _forumPost() {
    return window.zModules.trait(state.currentChannel?.type, 'forumPosts') ? state.activeThreadId : null;
  },

  _showReplies() {
    state.threads = window.nostrForum.repliesFor(state.activeThreadId).map((r) => ({ id: r.id, title: r.content, author: window.chat.resolveProfile(r.author), time: r.timestamp }));
  },

  // Replies arrive and removals take effect while a post is open.
  forumChanged() {
    const post = this._forumPost();
    if (!post || !state.threadPanelOpen) return;
    if (window.nostrForum.removed(post)) { state.activeThreadId = null; state.threads = []; return this.closePanel(); }
    this._showReplies();
  },

  _syncOpenPanel() {
    if (!state.threadPanelOpen) return;
    if (this._forumPost()) return this._showReplies();
    const parentId = state.currentChannel?.id;
    state.threads = this.listFor(parentId);
  },

  openPanel(channelId) {
    state.threadPanelOpen = true;
    this._syncOpenPanel();
  },

  closePanel() {
    state.threadPanelOpen = false;
  },

  setThreads(channelId, threads) {
    this._threads.set(channelId, threads);
    this._syncOpenPanel();
    this.renderPanel(channelId);
  },

  addThread(channelId, thread) {
    const existing = this._threads.get(channelId) || [];
    this._threads.set(channelId, [...existing, thread]);
    this._syncOpenPanel();
    this.renderPanel(channelId);
  },

  updateFromChannels() {
    const channels = state.channels || [];
    const threads = channels.filter(c => window.zModules.trait(c.type, 'threadParent') && c.parentChannelId);
    threads.forEach(t => {
      const parentId = t.parentChannelId;
      const existing = this._threads.get(parentId) || [];
      if (!existing.find(x => x.id === t.id)) {
        existing.push({ id: t.id, title: t.name, author: t.createdBy || '', time: t.createdAt || Date.now() });
        this._threads.set(parentId, existing);
      }
    });
    this._syncOpenPanel();
    if (state.threadPanelOpen) this.renderPanel(state.currentChannel?.id);
  },

  async create(parentChannelId, title) {
    if (!window.channelManager || !parentChannelId) return null;
    const name = title || `thread-${Date.now().toString(36)}`;
    const created = await window.channelManager.createThread(parentChannelId, name);
    if (!created) return null;
    const existing = this._threads.get(parentChannelId) || [];
    if (!existing.find((x) => x.id === created.id)) existing.push({ id: created.id, title: name, author: state.userId || '', time: Date.now() });
    this._threads.set(parentChannelId, existing);
    this._syncOpenPanel();
    return created;
  },

  select(threadId) {
    if (window.zModules.trait(state.currentChannel?.type, 'forumPosts')) return this.selectForumPost(threadId);
    const parentId = state.currentChannel?.id;
    const list = this.listFor(parentId);
    const thread = list.find(t => t.id === threadId);
    state.activeThreadId = threadId;
    const ch = (state.channels || []).find(c => c.id === threadId);
    if (ch && window.ui?.actions?.switchChannel) window.ui.actions.switchChannel(ch);
    return thread;
  },

  selectForumPost(postId) {
    if (!window.nostrForum) return null;
    state.activeThreadId = postId;
    window.nostrForum.loadReplies(postId);
    const posts = window.nostrForum.listFor(state.currentChannel?.id);
    const post = posts.find((p) => p.id === postId);
    this.openPanel(state.currentChannel?.id);
    return post;
  },

  async newForumPost(title, content) {
    if (!window.nostrForum || !window.zModules.trait(state.currentChannel?.type, 'forumPosts')) return null;
    return window.nostrForum.createPost(state.currentChannel.id, state.currentServerId, title, content);
  },

  async replyToForumPost(content) {
    if (!window.nostrForum || !state.activeThreadId) return null;
    const posts = window.nostrForum.listFor(state.currentChannel?.id);
    const post = posts.find((p) => p.id === state.activeThreadId);
    const result = await window.nostrForum.reply(state.activeThreadId, post?.author, content);
    window.nostrForum.loadReplies(state.activeThreadId);
    this._showReplies();
    return result;
  }
};

window.__zellous.threads = threadManager;
