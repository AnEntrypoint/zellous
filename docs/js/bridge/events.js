export function installEvents(ww) {
  const events = ww.events;
  window.nostrEvents = {
    create: (sid, ch, fields) => events.create(sid, ch, fields),
    rsvp: (ev, accepted) => events.rsvp(ev, accepted),
    delete: (ev, serverId) => events.delete(ev, { serverId }),
    watch: (serverId, channelIds, onList) => events.watch(serverId, channelIds, onList)
  };
}
