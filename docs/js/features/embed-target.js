const SERVER_ID = /^[0-9a-f]{64}:.+$/;

function read() {
  if (typeof location === 'undefined') return null;
  const q = new URLSearchParams(location.search);
  if (q.get('embed') !== '1') return null;
  const serverId = q.get('room') || q.get('server') || '';
  if (!SERVER_ID.test(serverId)) return null;
  const theme = q.get('theme');
  return { serverId, channelId: q.get('channel') || '', theme: theme === 'light' ? 'light' : theme ? 'ink' : '' };
}

export const embedTarget = read();
