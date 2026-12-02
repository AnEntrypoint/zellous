import { reportFailure } from '../failure.js';

const READ_KEY = 'zellous-dm-read';
const BASE_TITLE = typeof document !== 'undefined' ? document.title : '';

export const dmReadMap = () => { try { return JSON.parse(localStorage.getItem(READ_KEY) || '{}'); } catch (e) { reportFailure('Could not read the direct message read marks', e); return {}; } };

export const markDmRead = (peer) => {
  const map = dmReadMap();
  map[peer] = Date.now();
  try { localStorage.setItem(READ_KEY, JSON.stringify(map)); } catch (e) { reportFailure('Could not save the direct message read marks', e); }
};

export const dmUnreadByPeer = (messages, activePeer) => {
  const readAt = dmReadMap();
  const watching = !document.hidden && !!(window.state && window.state.homeMode) ? activePeer : null;
  const out = new Map();
  let seen = false;
  for (const m of messages || []) {
    if (m.mine || m.timestamp <= (readAt[m.peer] || 0)) continue;
    if (m.peer === watching) { seen = true; continue; }
    out.set(m.peer, (out.get(m.peer) || 0) + 1);
  }
  if (seen) markDmRead(watching);
  return out;
};

export const attentionCounts = ({ pings, counts, muted, dmByPeer }) => {
  const skip = new Set(muted || []);
  const sum = (map) => Object.entries(map || {}).reduce((n, [id, c]) => n + (skip.has(id) ? 0 : c), 0);
  const dms = [...(dmByPeer || new Map()).values()].reduce((n, c) => n + c, 0);
  return { mentions: sum(pings), unread: sum(counts), dms };
};

let shownBadge = null;

export const paintTitleAndBadge = ({ mentions, unread, dms }) => {
  const urgent = mentions + dms;
  const prefix = urgent > 0 ? '(' + (urgent > 99 ? '99+' : urgent) + ') ' : unread > 0 ? '\u2022 ' : '';
  const next = prefix + BASE_TITLE;
  if (document.title !== next) document.title = next;
  if (urgent === shownBadge || !navigator.setAppBadge) return;
  shownBadge = urgent;
  const done = urgent > 0 ? navigator.setAppBadge(urgent) : navigator.clearAppBadge();
  done.catch((e) => reportFailure('Could not update the app badge', e));
};
