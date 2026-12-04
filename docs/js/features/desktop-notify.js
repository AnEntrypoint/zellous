import { reportFailure } from '../failure.js';
import { hiddenForMe } from './word-filter.js';

const BODY_LIMIT = 180;
const SEEN_LIMIT = 300;
const startedSec = Math.floor(Date.now() / 1000) - 5;
const shown = new Set();

export const notificationsSupported = () => typeof Notification === 'function';

export const notificationsGranted = () => notificationsSupported() && Notification.permission === 'granted';

export const askForNotifications = async (toast) => {
  if (!notificationsSupported()) { toast('This browser cannot show desktop notifications', 4000, 'error'); return false; }
  let permission = Notification.permission;
  if (permission === 'default') {
    try { permission = await Notification.requestPermission(); } catch (e) { reportFailure('Could not ask for notification permission', e); }
  }
  if (permission === 'granted') return true;
  toast(permission === 'denied' ? 'Notifications are blocked for this site. Allow them in the browser site settings, then switch this on again.' : 'Notification permission was not granted', 6000, 'error');
  return false;
};

export const notify = ({ id, createdAt, title, body, onClick }) => {
  const st = window.state || {};
  if (!st.pref_desktop || !notificationsGranted() || !document.hidden) return false;
  if (createdAt && createdAt < startedSec) return false;
  const me = st.nostrPubkey;
  if (window.nostrPresence && me && window.nostrPresence.statusOf(me).status === 'dnd') return false;
  if (shown.has(id) || hiddenForMe(body, null)) return false;
  shown.add(id);
  if (shown.size > SEEN_LIMIT) shown.delete(shown.values().next().value);
  const text = st.messagePreviewEnabled === false ? '' : String(body || '').slice(0, BODY_LIMIT);
  try {
    const n = new Notification(title, { body: text, tag: id });
    n.onclick = () => { window.focus(); n.close(); if (onClick) onClick(); };
  } catch (e) { reportFailure('Could not show a notification', e); return false; }
  return true;
};
