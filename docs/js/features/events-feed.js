// The events of a channel or a whole server, read by wireweave under the server's rules.
export async function subscribeChannelEvents(channelId, serverId, onList) {
  const events = window.nostrEvents;
  if (!events || !channelId || !serverId) { onList([]); return () => {}; }
  return events.watch(serverId, [channelId], onList);
}

export async function subscribeServerEvents(channelIds, serverId, onList) {
  const events = window.nostrEvents;
  if (!events || !channelIds.length || !serverId) { onList([]); return () => {}; }
  return events.watch(serverId, channelIds, onList);
}
