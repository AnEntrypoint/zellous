export function installForum(ww) {
  const forum = ww.forum;
  const changed = () => { state.forumVersion = (state.forumVersion || 0) + 1; window.__zellous.threads?.forumChanged(); };
  forum.addEventListener('posts', changed);
  forum.addEventListener('replies', changed);
  window.nostrForum = {
    listFor: (channelId) => forum.listFor(channelId),
    repliesFor: (postId) => forum.repliesFor(postId),
    removed: (postId) => forum.removed(postId),
    loadChannel: (channelId, serverId) => forum.loadChannel(channelId, serverId),
    loadReplies: (postId) => forum.loadReplies(postId),
    createPost: (channelId, serverId, title, content) => forum.createPost(channelId, serverId, title, content),
    reply: (postId, authorPubkey, content) => forum.reply(postId, authorPubkey, content)
  };
}
