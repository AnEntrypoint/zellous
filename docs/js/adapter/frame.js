import { composerAdminOnly, trait } from '../modules/registry.js';
import { sealedLock } from '../features/private-channels.js';

import { dmSnapshot } from './dm.js';

const LOCK_ANNOUNCEMENT = { permission: true, reason: 'Only admins can post here', toast: 'Only admins can post in announcement channels' };
const LOCK_LOADING = { reason: 'Loading channels', toast: 'Channels are still loading, try again in a moment' };
const LOCK_ADMISSION = { reason: 'Waiting to be let in', toast: 'This server only lets invited people take part. The person who invited you, or its staff, lets you in when they are online.' };
const LOCK_NOSEND = { permission: true, reason: 'You cannot send in this channel', toast: 'You do not have permission to send in this channel' };
const sendReason = (sid, channel) => {
  const ww = window.__zellous && window.__zellous.wireweave;
  return !!ww && !!sid && !!ww.auth.pubkey && !(window.state && window.state.homeMode) ? ww.roles.policy.decide(sid, ww.auth.pubkey, 'send', { channel }).reason : 'ok';
};
const LOCK_BANNED = { reason: 'You are banned here', toast: 'You are banned from this server' };
// A timeout record carries its end, so the person is told it.
const timedOutLock = (sid) => {
  const ww = window.__zellous.wireweave;
  const until = ww.roles.policy.state(sid).timeouts.get(ww.auth.pubkey);
  const at = until ? new Date(until * 1000) : null;
  const when = at ? ' until ' + (at.toDateString() === new Date().toDateString() ? at.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : at.toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' })) : '';
  return { reason: 'You are timed out' + when, toast: 'You are timed out here' + when + ' and cannot send yet' };
};
export const LOCK_DM = { reason: 'Pick or start a conversation', toast: 'Start a conversation with New message in the direct messages list.' };

export function composerLock(v) {
  if (!!(window.state && window.state.homeMode) && !v('activeDmPeer', null)) return LOCK_DM;
  const curr = v('currentChannel', null);
  const sid = v('currentServerId', null);
  if (!(window.state && window.state.homeMode) && window.chat && window.chat.hasChannel && !window.chat.hasChannel()) return LOCK_LOADING;
  const refused = sendReason(sid, curr && curr.id);
  if (refused === 'banned') return LOCK_BANNED;
  if (refused === 'timed-out') return timedOutLock(sid);
  if (refused === 'not-admitted') return LOCK_ADMISSION;
  if (refused === 'missing-permission') return LOCK_NOSEND;
  v('privateVersion', 0);
  const sealed = !(window.state && window.state.homeMode) && sealedLock(sid, curr);
  if (sealed) return sealed;
  if (curr && composerAdminOnly(curr.type) && !(window.serverRoles && sid && window.serverRoles.isAdmin(sid))) return LOCK_ANNOUNCEMENT;
  return null;
}

export function resolveAuthor(pk) {
  if (!pk) return '';
  return (window.chat && window.chat.resolveProfile && window.chat.resolveProfile(pk))
    || (window.auth && window.auth.npubShort && window.auth.npubShort(pk))
    || '';
}

export function deriveFrame(v) {
  const homeMode = !!(window.state && window.state.homeMode);
  const dm = homeMode ? dmSnapshot(v) : null;
  const curr = dm ? dm.currentChannel : v('currentChannel', null);
  const sid = v('currentServerId', null);
  const isPage = curr && trait(curr.type, 'pageData');
  const pageData = isPage && window.serverPages
    ? (window.serverPages.getPages(curr._serverId || sid) || []).find(p => p.slug === curr._slug)
    : null;
  const canManage = !!(window.serverRoles && sid && window.serverRoles.isAdmin(sid));
  const lock = composerLock(v);
  const unreadCounts = (window.nostrUnread && window.nostrUnread.countsFor) ? window.nostrUnread.countsFor() : {};
  return { homeMode, dm, curr, sid, pageData, canManage, lock, unreadCounts };
}

export const helpers = {
  avatarColor: (id) => { const sid = window.state && window.state.currentServerId; const sr = window.nostrSelfRoles; const ids = sr && sid ? sr.roles(sid, id) : []; const rc = ids.length && sr.colorOf ? sr.colorOf(ids[0]) : null; return rc || (window.__zellous.helpers.getAvatarColor && window.__zellous.helpers.getAvatarColor(id)) || 'var(--accent)'; },
  initial: (n) => (window.__zellous.helpers.getInitial ? window.__zellous.helpers.getInitial(n) : String(n || '?').slice(0, 1).toUpperCase()),
  formatTime: (t) => (window.__zellous.helpers.formatTime ? window.__zellous.helpers.formatTime(t) : new Date(t || Date.now()).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })),
};
