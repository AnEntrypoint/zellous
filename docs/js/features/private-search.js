// Search in private channels covers what this device has opened since the page loaded: the texts its channel rooms
// hold in memory. Nothing is asked of a relay with a word of the search, and nothing found is written anywhere.
const asked = new Set();

export const openedPrivate = (serverId, channels) => {
  const ww = window.__zellous.wireweave;
  if (!ww || !serverId) return [];
  const found = [];
  for (const channel of channels) {
    const room = ww.privateSessions.rooms.get(serverId + '|' + channel.id);
    if (!room) continue;
    const byId = new Map();
    for (const m of room.messages) {
      const { event } = m;
      if (ww.chat._refuses(serverId, channel.id, event)) continue;
      const original = m.edit ? byId.get(m.edit) : null;
      if (original) { if (original.userId === event.pubkey) original.content = m.text; continue; }
      const line = ww.privateSessions.lineOf(m);
      if (line === null) continue;
      byId.set(event.id, { id: event.id, userId: event.pubkey, content: line, timestamp: event.created_at * 1000, channelId: channel.id, sealed: true });
    }
    const list = [...byId.values()].filter((m) => !ww.chat._isGone(m, serverId));
    const unchecked = list.filter((m) => !asked.has(m.id));
    for (const m of unchecked) asked.add(m.id);
    if (unchecked.length) ww.chat._checkDeleted(unchecked);
    found.push(...list);
  }
  return found;
};
