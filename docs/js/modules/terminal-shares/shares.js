const KEYS = (e) => JSON.stringify([e.id, e.sig, e.pubkey, e.created_at, e.kind, e.tags, e.content]);
const REMEMBERED = 20000;

export const cachedVerify = (verify) => {
  const seen = new Set();
  return (event) => {
    const key = KEYS(event);
    if (seen.has(key)) return true;
    if (!verify(event)) return false;
    seen.add(key);
    if (seen.size > REMEMBERED) seen.delete(seen.values().next().value);
    return true;
  };
};

export function createShareWatch({ ww, caps, verify, changed }) {
  const held = new Map();
  const subs = new Map();
  let server = '';

  const take = (event) => {
    if (held.has(event.id)) return;
    held.set(event.id, event);
    changed();
  };
  const listen = (id, filters) => {
    const text = JSON.stringify(filters);
    if (subs.get(id) === text) return;
    subs.set(id, text);
    ww.pool.subscribe(id, filters, take);
  };
  const drop = (keep) => {
    for (const id of [...subs.keys()]) if (!keep.has(id)) { ww.pool.unsubscribe(id); subs.delete(id); }
  };

  const events = () => [...(server ? ww.roles.policy.events(server) : []), ...held.values()];

  return {
    events,
    add: take,
    watch(next) {
      if (next !== server) { drop(new Set()); held.clear(); server = next; }
      if (!server) return [];
      const state = ww.roles.policy.state(server);
      const id = 'term-shares-' + server.slice(0, 40);
      listen(id, caps.shareFilters({ server, state }));
      const now = Date.now();
      const all = events();
      const live = caps.shares({ events: all, server, parents: state.parents, now, verify });
      const wanted = new Set([id]);
      for (const { delegation } of live) {
        const access = 'term-access-' + delegation.session.slice(0, 32);
        wanted.add(access);
        listen(access, [...caps.filters({ events: all, delegation, now, verify }), ...caps.askFilters({ delegation })]);
      }
      drop(wanted);
      return live;
    },
    stop() { drop(new Set()); },
  };
}

export const standingGrants = ({ events, delegation, verify, now }) => {
  const head = 'zellous-grant:' + delegation.session + ':';
  const newest = new Map();
  for (const event of events) {
    const d = (event.tags.find((t) => t[0] === 'd') || [])[1] || '';
    if (event.kind !== 30078 || !d.startsWith(head) || !verify(event)) continue;
    const key = event.pubkey + ' ' + d;
    if (!newest.has(key) || newest.get(key).created_at < event.created_at) newest.set(key, event);
  }
  return [...newest.values()].flatMap((event) => {
    try {
      const content = JSON.parse(event.content);
      if (content.revoked || content.target?.user === delegation.owner || !(content.exp * 1000 > now) || (event.pubkey !== delegation.owner && !delegation.admins.includes(event.pubkey))) return [];
      return [{ author: event.pubkey, grantee: (event.tags.find((t) => t[0] === 'd') || [])[1].slice(head.length), scope: content.scope, target: content.target }];
    } catch { return []; }
  });
};
