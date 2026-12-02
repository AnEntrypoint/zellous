import { reportFailure } from '../failure.js';

const KEY = 'zellous-server-mutes';
const CHANNEL_KEY = 'zellous-channel-mute-until';
const MUTED_CHANNELS = 'zellous-muted-channels';
const FOREVER = 8.64e15;
const HOUR = 3600 * 1000;
const read = (key = KEY, empty = '{}') => { try { return JSON.parse(localStorage.getItem(key) || empty); } catch (e) { reportFailure('Could not read mutes', e); return JSON.parse(empty); } };
const write = (key, value) => { try { localStorage.setItem(key, JSON.stringify(value)); } catch (e) { reportFailure('Could not save mutes', e); } };

export const mutedUntil = (serverId) => { const until = read()[serverId] || 0; return until > Date.now() ? until : 0; };
export const isServerMuted = (serverId) => mutedUntil(serverId) > 0;

const tomorrowMorning = () => { const d = new Date(); d.setDate(d.getDate() + 1); d.setHours(8, 0, 0, 0); return d.getTime(); };
const SPANS = { '1h': () => Date.now() + HOUR, '8h': () => Date.now() + 8 * HOUR, tomorrow: tomorrowMorning, forever: () => FOREVER };
export const MUTE_SPANS = [['1h', 'For 1 hour'], ['8h', 'For 8 hours'], ['tomorrow', 'Until tomorrow'], ['forever', 'Until I turn it off']];

const untilWords = (until) => (until >= FOREVER ? 'until you turn it off' : 'until ' + new Date(until).toLocaleString([], { weekday: 'short', hour: 'numeric', minute: '2-digit' }));

let expiry = null;
export const watchMuteExpiry = (onChange) => {
  clearTimeout(expiry);
  releaseChannels();
  const soonest = Math.min(...[...Object.values(read()), ...Object.values(read(CHANNEL_KEY))].filter((t) => t > Date.now() && t < FOREVER));
  if (Number.isFinite(soonest)) expiry = setTimeout(() => { onChange(); watchMuteExpiry(onChange); }, soonest - Date.now() + 500);
};

const timed = (key, id, span) => {
  const map = read(key);
  for (const [other, until] of Object.entries(map)) if (until <= Date.now()) delete map[other];
  if (SPANS[span]) map[id] = SPANS[span](); else delete map[id];
  write(key, map);
  return map[id] || 0;
};

export const setServerMute = (serverId, span) => timed(KEY, serverId, span);

export const mutedLabel = (serverId) => { const until = mutedUntil(serverId); return until ? untilWords(until) : ''; };

export const channelMuteLabel = (channelId) => { const until = read(CHANNEL_KEY)[channelId] || 0; return until > Date.now() && until < FOREVER ? untilWords(until) : ''; };

export function setChannelMutes(ids, span) {
  for (const id of ids) timed(CHANNEL_KEY, id, span === 'forever' ? null : span);
  const muted = new Set(window.state.mutedChannels || []);
  for (const id of ids) if (SPANS[span]) muted.add(id); else muted.delete(id);
  window.state.mutedChannels = [...muted];
  write(MUTED_CHANNELS, window.state.mutedChannels);
}

function releaseChannels() {
  const map = read(CHANNEL_KEY);
  const over = Object.keys(map).filter((id) => map[id] <= Date.now());
  if (over.length) setChannelMutes(over, null);
}
