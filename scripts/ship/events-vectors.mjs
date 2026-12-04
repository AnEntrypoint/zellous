import path from 'node:path';
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';
import { waitFor } from './wait-for.mjs';

// Events and poll votes under the server's rules (zellous docs/notes/polls-and-events.md): real clients over a relay on this host.
const dir = path.resolve(process.env.WIREWEAVE_DIR || new URL('../../../wireweave', import.meta.url).pathname);
if (process.argv.includes('--red')) {
  const { mutated, redRun } = await import('./term-rig.mjs');
  const { rmSync } = await import('node:fs');
  const cases = [
    ['with an event listed whoever made it', ['src/events.js', '|| rules.refused(channelId, ev)) continue;', ') continue;'], 'ev-grant'],
    ['with a cancellation taken from anyone', ['src/events.js', 'who === ev.pubkey || rules.mayCancel(channelId, who, ev.pubkey)', 'true'], 'ev-cancel'],
    ['with answers counted from anyone', ['src/events.js', '!entry || rules.unwelcome(entry.channelId, r)) continue;', '!entry) continue;'], 'ev-rsvp'],
    ['with answers asked for unfiltered', ['src/events.js', "[{ kinds: [RSVP_KIND], '#a': addresses, limit: ANSWERS },", '[{ kinds: [RSVP_KIND], limit: ANSWERS },'], 'ev-crowd'],
    ['with events published from a private channel', ['src/events.js', "if (this.sealed(serverId, channelId)) throw new Error('Events are not built for private channels yet, so nothing was published');", ''], 'ev-private'],
    ['with votes counted from anyone', ['src/polls.js', 'if (this.refused(author, v.ts)) continue;', ''], 'poll-refused'],
  ];
  let ok = true;
  for (const [name, change, expect] of cases) {
    const broken = mutated(dir, [change]);
    ok = redRun(process.argv[1], { name, env: { WIREWEAVE_DIR: broken }, expect }) && ok;
    rmSync(broken, { recursive: true, force: true });
  }
  console.log(ok ? 'EVENTS_RED_OK ' + cases.length : 'EVENTS_RED_FAIL');
  process.exit(ok ? 0 : 1);
}

const need = createRequire(dir + '/package.json');
const load = (file) => import(pathToFileURL(dir + '/' + file).href);
const nostrTools = need('nostr-tools');
const own = createRequire(new URL('../../package.json', import.meta.url));
const xstate = await import(pathToFileURL(own.resolve('xstate')).href);
const { WebSocketServer, WebSocket } = own('ws');
const { createWireweave } = await load('src/wireweave.js');
const { EphemeralRelay } = await load('src/ephemeral-relay.js');
const { hexChannelId } = await load('src/channel-hex.js');
const relay = new EphemeralRelay({ WebSocketServer, verifyEvent: nostrTools.verifyEvent });

const clients = [];
const person = () => {
  const kept = new Map();
  const ww = createWireweave({ nostrTools, xstate, relays: [relay.url], extension: null, mediaDevices: null, WebSocketImpl: WebSocket, storage: { getItem: (k) => kept.get(k) ?? null, setItem: (k, v) => kept.set(k, String(v)), removeItem: (k) => kept.delete(k) } });
  ww.pool.autoRotate = false;
  ww.pool.fallbackRelays = [];
  ww.auth.generateKey();
  ww.pool.connect();
  clients.push(ww);
  return ww;
};
const failed = [];
const check = (name, ok, detail = '') => { console.log((ok ? 'ok    ' : 'FAIL  ') + name + (detail ? '  ' + detail : '')); if (!ok) failed.push(name); };
const until = (fn, ms = 10000) => waitFor(fn, { timeout: ms, interval: 100, what: 'condition' }).then(() => true, () => false);
const pause = (ms) => new Promise((r) => setTimeout(r, ms));
const said = (done) => done.then(() => '', (e) => e.message);

try {
  const [owner, ana, ben, eve, mod] = [person(), person(), person(), person(), person()];
  await until(() => clients.every((w) => w.pool.connectedCount() === 1));
  await owner.servers.create('Event house');
  const server = owner.servers.currentServerId;
  await until(() => owner.channels.serverId === server && owner.channels.channels.length);
  const channel = owner.channels.channels.find((c) => c.type === 'text').id;
  await owner.channels.create('elsewhere', 'text');
  const other = owner.channels.channels.find((c) => c.name === 'elsewhere').id;
  await owner.roles.saveRole(server, { id: 'caller', name: 'Caller', position: 100, allow: [] });
  await owner.roles.setOverride(server, channel, 'everyone', { deny: ['send'] });
  await owner.roles.setOverride(server, channel, 'caller', { allow: ['send'] });
  for (const w of [ana, ben]) await owner.roles.setMemberRoles(server, w.auth.pubkey, ['caller']);
  await owner.roles.setMemberRoles(server, mod.auth.pubkey, ['caller', 'admin']);
  const secretId = await owner.privateSessions.make({ serverId: server, channels: owner.channels, roles: owner.roles, name: 'closed', allow: [] });
  for (const w of [ana, ben, eve, mod]) await w.servers.join(server, { name: 'Event house' });
  await until(() => [ana, ben, eve, mod].every((w) => w.policy.state(server).members.has(mod.auth.pubkey)));
  await pause(1500);

  const lists = new Map();
  const watch = (w, channels = [channel, other]) => w.events.watch(server, channels, (list) => lists.set(w, list));
  for (const w of [owner, ana, ben, eve, mod]) watch(w);
  const titles = (w) => (lists.get(w) || []).map((e) => e.title).sort().join(' ');
  const find = (w, title) => (lists.get(w) || []).find((e) => e.title === title);
  const start = Math.floor(Date.now() / 1000) + 3600;
  const crafted = async (w, title, tagOf = channel, tagServer = server, kind = 31923) => {
    const signed = await w.auth.sign({ kind, created_at: Math.floor(Date.now() / 1000), tags: [['d', title], ['title', title], ['start', String(start)], ['e', await hexChannelId(tagOf, tagServer)]], content: '' });
    w.pool.publish(signed);
    return signed;
  };

  await ana.events.create(server, channel, { title: 'supper', start });
  await ben.events.create(server, channel, { title: 'walk', start });
  const refusal = await said(eve.events.create(server, channel, { title: 'uninvited', start }));
  await crafted(eve, 'forced');
  await crafted(ana, 'abroad', channel, server + 'x');
  const first = await until(() => [owner, ana, eve].every((w) => titles(w) === 'supper walk'));
  await pause(500);
  check('ev-grant only an event from someone who could post in its channel is listed, and the app refuses the others', first && titles(owner) === 'supper walk' && /cannot add an event/.test(refusal), titles(owner) + '; own app: ' + refusal);
  check('ev-replay an event tagged for another server is not listed here', first && !titles(owner).includes('abroad'), titles(owner));

  // Answers and cancellations of other events, more than one relay answer holds.
  const noise = async (n) => { for (let i = 0; i < n; i++) eve.pool.publish(await eve.auth.sign({ kind: 31925, created_at: Math.floor(Date.now() / 1000) + 1, tags: [['d', 'n' + i], ['a', '31923:' + eve.auth.pubkey + ':n' + i], ['status', 'accepted']], content: '' })); };
  await ben.events.rsvp(find(ben, 'supper'), true);
  await pause(300);
  await noise(620);
  await pause(800);
  const late = person();
  await until(() => late.pool.connectedCount() === 1);
  await late.servers.join(server, { name: 'Event house' });
  await pause(800);
  watch(late);
  const counted = await until(() => find(late, 'supper')?.going.includes(ben.auth.pubkey));
  check('ev-crowd an answer is found among hundreds given to other events', counted, 'going ' + (find(late, 'supper')?.going.length ?? 'no event'));

  const walk = find(eve, 'walk');
  await eve.events.delete(walk, { serverId: server });
  await ana.events.delete(find(ana, 'walk'), { serverId: server });
  await pause(700);
  const stayed = titles(owner) === 'supper walk';
  await mod.events.delete(find(mod, 'walk'), { serverId: server });
  const moderated = await until(() => titles(owner) === 'supper' && titles(late) === 'supper');
  await pause(500);
  const log = JSON.stringify(await owner.audit.read(server));
  await ana.events.delete(find(ana, 'supper') || walk, { serverId: server });
  const own_ = await until(() => titles(owner) === '');
  check('ev-cancel an event is cancelled only by its author or someone who may remove, whose cancellation is recorded', stayed && moderated && own_ && log.includes('event-cancelled') && find(owner, 'x') === undefined && !(find(ana, 'walk')), 'others ignored ' + stayed + ', moderator ' + moderated + ', author ' + own_ + ', recorded ' + log.includes('event-cancelled'));

  await ana.events.create(server, channel, { title: 'meet', start });
  await until(() => find(eve, 'meet') && find(owner, 'meet'));
  await ben.events.rsvp(find(ben, 'meet') || { id: 'x', addr: 'x' }, true);
  await until(() => find(owner, 'meet')?.going.includes(ben.auth.pubkey));
  await owner.bans.ban(server, ben.auth.pubkey);
  const dropped = await until(() => find(owner, 'meet') && !find(owner, 'meet').going.includes(ben.auth.pubkey));
  check('ev-rsvp an answer from someone banned stops counting', dropped, 'going ' + JSON.stringify(find(owner, 'meet')?.going.map((p) => p.slice(0, 6))));

  const inSecret = await said(owner.events.create(server, secretId, { title: 'whispered-gala', start }));
  await pause(500);
  check('ev-private no event is published from a private channel', /private channels/.test(inSecret) && !JSON.stringify(relay.events).includes('whispered-gala'), inSecret);

  // Votes: ana and ben vote, ben then is already banned; eve votes in a channel she may view.
  for (const w of [owner, ana]) await w.setCurrentChannel(channel);
  const pollId = 'f'.repeat(64);
  for (const w of [owner, ana]) w.polls.subscribe(pollId);
  const vote = async (w, i) => w.pool.publish(await w.auth.sign({ kind: 30078, created_at: Math.floor(Date.now() / 1000), tags: [['d', 'wireweave:polls:' + pollId]], content: JSON.stringify({ i }) }));
  const { dtag } = await load('src/dtag.js');
  const real = async (w, i) => w.pool.publish(await w.auth.sign({ kind: 30078, created_at: Math.floor(Date.now() / 1000), tags: [['d', dtag('polls', pollId)]], content: JSON.stringify({ i }) }));
  await real(ana, 0);
  await real(ben, 1);
  await real(eve, 1);
  await until(() => owner.polls.votes.get(pollId)?.size === 3);
  const tallied = owner.polls.tally(pollId, 2).counts.join();
  const same = ana.polls.tally(pollId, 2).counts.join();
  const mine = await said(ben.setCurrentChannel(channel).then(() => ben.polls.vote(pollId, 1, 2)));
  check('poll-refused a vote from a banned key is counted by nobody, and every reader counts the same', tallied === '1,1' && same === tallied && /not counted/.test(mine), 'owner ' + tallied + ', member ' + same + '; own app: ' + mine);
} catch (error) {
  check('ev-run the run finished', false, error.stack.split('\n').slice(0, 5).join(' / '));
}
console.log(failed.length ? 'EVENTS_FAIL ' + failed.length : 'EVENTS_OK');
for (const w of clients) w.pool.disconnect?.();
relay.wss.close();
process.exit(failed.length ? 1 : 0);
