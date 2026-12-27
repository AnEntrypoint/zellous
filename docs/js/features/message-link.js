import { embedTarget } from './embed-target.js';

const PARAMS = ['server', 'channel', 'msg'];
const OPEN_WAIT_MS = 12000;
const POLL_MS = 150;
const OLDER_PAGES = 40;
const FLASH_MS = 2400;
const BOOT_SETTLE_MS = 1500;

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

export function messageLink({ serverId, channelId, id }) {
  const url = new URL(location.pathname, location.origin);
  url.search = new URLSearchParams({ server: serverId, channel: channelId, msg: id }).toString();
  return url.href;
}

export function channelLink({ serverId, channelId }) {
  const url = new URL(location.pathname, location.origin);
  url.search = new URLSearchParams({ server: serverId, channel: channelId }).toString();
  return url.href;
}

export function parseMessageLink(href) {
  let url;
  try { url = new URL(href, location.href); } catch { return null; }
  if (url.origin !== location.origin || url.pathname !== location.pathname) return null;
  const [serverId, channelId, id] = PARAMS.map((p) => url.searchParams.get(p));
  return serverId && channelId && (!id || /^[0-9a-f]{64}$/.test(id)) ? { serverId, channelId, id: id || null } : null;
}

export function flashMessage(id) {
  const el = document.getElementById('m-' + id);
  if (!el) return false;
  el.scrollIntoView({ block: 'center' });
  el.dispatchEvent(new CustomEvent('ds-reveal', { bubbles: true }));
  el.classList.add('ds-g3-flash');
  setTimeout(() => el.classList.remove('ds-g3-flash'), FLASH_MS);
  return true;
}

const until = async (test) => {
  const end = Date.now() + OPEN_WAIT_MS;
  while (Date.now() < end) { if (test()) return true; await wait(POLL_MS); }
  return false;
};

export async function showChannel(serverId, channelId, stale = () => false) {
  const st = window.state;
  const channel = () => st.currentServerId === serverId && (st.channels || []).find((c) => c.id === channelId);
  if (!await until(() => stale() || channel()) || stale()) return false;
  if (!st.currentChannel || st.currentChannel.id !== channelId || window.chat.activeChannelId !== channelId) window.ui.actions.switchChannel(channel(), { join: false });
  return true;
}

let latest = 0;

export async function openMessage({ serverId, channelId, id }) {
  const run = ++latest;
  const stale = () => run !== latest;
  const st = window.state;
  const toast = (text) => window.ui.showToast(text, 3500, 'info');
  if (serverId !== embedTarget?.serverId && !(st.servers || []).some((s) => s.id === serverId)) {
    window.serverManager.showJoinPreview(serverId, async () => { await window.serverManager.join(serverId); await openMessage({ serverId, channelId, id }); });
    return;
  }
  if (st.homeMode || st.currentServerId !== serverId) { st.homeMode = false; window.serverManager.switchTo(serverId); }
  if (!await showChannel(serverId, channelId, stale)) { if (!stale()) toast('That channel is no longer there'); return; }
  if (!id) return;
  const settled = () => window.chat.activeChannelId === channelId && window.chat.history() && !window.chat.history().loading && !window.chat.history().olderLoading;
  const present = () => (window.chat.messages || []).some((m) => m.id === id);
  for (let page = 0; page <= OLDER_PAGES; page++) {
    if (!await until(() => stale() || present() || settled())) break;
    if (stale()) return;
    if (present() || window.chat.history().complete) break;
    await window.chat.loadOlder();
  }
  const shown = () => { if (document.getElementById('m-' + id)) return true; document.querySelector('.ca-app').dispatchEvent(new CustomEvent('ds-show-message', { bubbles: true, detail: { id } })); return false; };
  if (!present() || !await until(() => stale() || shown())) { toast('That message could not be found'); return; }
  if (stale()) return;
  await wait(POLL_MS * 2);
  flashMessage(id);
}

export function installMessageLinks() {
  openLinkedMessage();
  document.addEventListener('click', (e) => {
    if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    const anchor = e.target.closest && e.target.closest('a[href]');
    const target = anchor && parseMessageLink(anchor.href);
    if (!target) return;
    e.preventDefault();
    openMessage(target);
  }, true);
}

function openLinkedMessage() {
  if (embedTarget) return;
  const target = parseMessageLink(location.href);
  if (!target) return;
  const url = new URL(location.href);
  for (const p of PARAMS) url.searchParams.delete(p);
  window.history.replaceState(window.history.state, '', url.href);
  const ready = () => window.appReady && window.serverManager && window.state.nostrPubkey && (window.state.servers || []).some((s) => s.id === target.serverId);
  until(ready).then(() => until(() => window.appReady && window.serverManager)).then(async (up) => { if (up) { await wait(BOOT_SETTLE_MS); openMessage(target); } });
}
