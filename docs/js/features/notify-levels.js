import { reportFailure } from '../failure.js';

const KEY = 'zellous-notify-levels';
export const NOTIFY_LEVELS = [['default', 'Use the app setting'], ['all', 'All messages'], ['mentions', 'Only @mentions'], ['none', 'Nothing']];
const read = () => { try { return JSON.parse(localStorage.getItem(KEY) || '{}'); } catch (e) { reportFailure('Could not read notification levels', e); return {}; } };
const bare = (id) => String(id).split(':').pop();

export const serverScope = (serverId) => 's:' + serverId;
export const categoryScope = (serverId, categoryId) => 'g:' + serverId + ':' + bare(categoryId);
export const channelScope = (serverId, channelId) => 'c:' + serverId + ':' + channelId;

export const scopeLevel = (scope) => read()[scope] || 'default';

export function setScopeLevels(scopes, level) {
  const map = read();
  for (const scope of scopes) if (level === 'default') delete map[scope]; else map[scope] = level;
  try { localStorage.setItem(KEY, JSON.stringify(map)); } catch (e) { reportFailure('Could not save notification levels', e); }
}

export function notifyLevel({ channelId, serverId } = {}) {
  const sid = serverId || window.state.currentServerId;
  if (!sid) return 'default';
  const channel = sid === window.state.currentServerId ? (window.state.channels || []).find((c) => c.id === channelId) : null;
  const map = read();
  return (channelId && map[channelScope(sid, channelId)]) || (channel && channel.categoryId != null && map[categoryScope(sid, channel.categoryId)]) || map[serverScope(sid)] || 'default';
}
