import { embedTarget } from './embed-target.js';
import { showChannel } from './message-link.js';

let applyTheme = null;
let serverName = '';

function readServerName() {
  const [owner, slug] = [embedTarget.serverId.slice(0, 64), embedTarget.serverId.slice(65)];
  let latest = 0;
  window.nostrNet.subscribe('embed-server', [{ kinds: [34550], '#d': [slug], authors: [owner] }], (event) => {
    if (event.pubkey !== owner || event.created_at < latest) return;
    latest = event.created_at;
    const tag = event.tags.find((t) => t[0] === 'name');
    if (!tag?.[1]) return;
    serverName = String(tag[1]).slice(0, 60);
    window.state.servers = [...(window.state.servers || [])];
  }, () => {});
}

const viewed = (snapshot) => {
  if (!serverName || (snapshot.servers || []).some((s) => s.id === embedTarget.serverId)) return snapshot.servers;
  return [...(snapshot.servers || []), { id: embedTarget.serverId, name: serverName }];
};

const isMember = () => !!window.auth?.isLoggedIn?.() && (window.state.servers || []).some((s) => s.id === embedTarget.serverId);
const readingAlong = () => window.state.currentServerId === embedTarget.serverId && !isMember() && !window.state.homeMode;

function join() {
  const { serverId } = embedTarget;
  const channelId = window.state.currentChannelId;
  const confirm = () => window.serverManager.showJoinPreview(serverId, async () => {
    await window.serverManager.join(serverId);
    if (channelId) await showChannel(serverId, channelId);
  });
  if (window.auth.isLoggedIn()) return confirm();
  window.__zellous.firstVisit.open(() => { if (window.auth.isLoggedIn()) confirm(); });
}

function wrapAdapter({ get, actions }, apply) {
  applyTheme = apply;
  if (embedTarget.theme) applyTheme(embedTarget.theme);
  return {
    get: () => {
      const snapshot = get();
      if (readingAlong() && !window.auth.isLoggedIn()) snapshot.currentUser = { id: '', username: 'Guest', displayName: 'Guest' };
      if (readingAlong()) Object.assign(snapshot, { servers: viewed(snapshot), composerLockedReason: 'Join the chat to post', composerLockedNope: false, composerLockedAction: 'Join the chat' });
      return snapshot;
    },
    actions: { ...actions, composerLockedAction: () => (readingAlong() ? join() : actions.composerLockedAction?.()) },
  };
}

export const embed = embedTarget && {
  ...embedTarget,
  wrapAdapter,
  open: () => {
    readServerName();
    if (embedTarget.channelId) showChannel(embedTarget.serverId, embedTarget.channelId);
  },
  openChannel: (channelId) => { showChannel(embedTarget.serverId, String(channelId || '')); return { ok: true }; },
  setTheme: (theme) => {
    embedTarget.theme = theme === 'light' ? 'light' : 'ink';
    if (applyTheme) applyTheme(embedTarget.theme);
    return { ok: true };
  },
};
