import { reportFailure } from '../failure.js';

const KEY = 'zellous-server-mutes';
const HOUR = 3600 * 1000;
const read = () => { try { return JSON.parse(localStorage.getItem(KEY) || '{}'); } catch (e) { reportFailure('Could not read server mutes', e); return {}; } };

export const mutedUntil = (serverId) => { const until = read()[serverId] || 0; return until > Date.now() ? until : 0; };
export const isServerMuted = (serverId) => mutedUntil(serverId) > 0;

const tomorrowMorning = () => { const d = new Date(); d.setDate(d.getDate() + 1); d.setHours(8, 0, 0, 0); return d.getTime(); };
const SPANS = { '1h': () => Date.now() + HOUR, '8h': () => Date.now() + 8 * HOUR, tomorrow: tomorrowMorning };

let expiry = null;
export const watchMuteExpiry = (onChange) => {
  clearTimeout(expiry);
  const soonest = Math.min(...Object.values(read()).filter((t) => t > Date.now()));
  if (Number.isFinite(soonest)) expiry = setTimeout(() => { onChange(); watchMuteExpiry(onChange); }, soonest - Date.now() + 500);
};

export const setServerMute = (serverId, span) => {
  const map = read();
  for (const [id, until] of Object.entries(map)) if (until <= Date.now()) delete map[id];
  if (SPANS[span]) map[serverId] = SPANS[span](); else delete map[serverId];
  try { localStorage.setItem(KEY, JSON.stringify(map)); } catch (e) { reportFailure('Could not save server mutes', e); }
  return map[serverId] || 0;
};

export const mutedLabel = (serverId) => { const until = mutedUntil(serverId); return until ? 'until ' + new Date(until).toLocaleString([], { weekday: 'short', hour: 'numeric', minute: '2-digit' }) : ''; };
