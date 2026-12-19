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
    ['with votes counted from anyone', ['src/polls.js', '!this.rules.refused(meta, v.author, v.ts) && ', ''], 'poll-refused'],
    ['with reading enough to vote', ['src/wireweave.js', " || bans.refuses(serverId, channelId, pubkey, 'send', atSec));", ');'], 'poll-grant'],
    ['with votes still counted after the close', ['src/polls.js', 'const votes = close ? this._named(pollId, close) :', 'const votes = false ? [] :'], 'poll-closed'],
    ['with a close believed on its word', ['src/polls.js', '&& at <= close.created_at && this.NT.verifyEvent(event)', ''], 'poll-close-forge'],
    ['with the latest close winning', ['src/polls.js', 'return earliest(this._records(pollId, closeTag(meta.serverId, pollId))).find', 'return earliest(this._records(pollId, closeTag(meta.serverId, pollId))).reverse().find'], 'poll-same'],
    ['with a role limit ignored', ['src/polls.js', '(!limit || this.rules.holds(meta.serverId, v.author, limit))', 'true'], 'poll-roles'],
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
  const heldNoise = () => relay.events.filter((e) => e.kind === 31925 && e.pubkey === eve.auth.pubkey).length;
  const noise = async (n) => { for (let i = 0; i < n; i++) { eve.pool.publish(await eve.auth.sign({ kind: 31925, created_at: Math.floor(Date.now() / 1000) + 1, tags: [['d', 'n' + i], ['a', '31923:' + eve.auth.pubkey + ':n' + i], ['status', 'accepted']], content: '' })); if (i % 50 === 49) await until(() => heldNoise() >= i + 1, 30000); } return until(() => heldNoise() >= n, 30000); };
  await ben.events.rsvp(find(ben, 'supper'), true);
  await pause(300);
  const noiseHeld = await noise(620);
  check('ev-crowd-setup the relay holds all the answers to other events', noiseHeld, heldNoise() + ' held');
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
  await ana.events.delete(find(ana, 'walk') || walk, { serverId: server });
  await pause(700);
  const stayed = titles(owner) === 'supper walk';
  await mod.events.delete(find(mod, 'walk') || walk, { serverId: server });
  const moderated = await until(() => titles(owner) === 'supper' && titles(late) === 'supper');
  await pause(500);
  const log = JSON.stringify(await owner.audit.read(server));
  await ana.events.delete(find(ana, 'supper') || walk, { serverId: server });
  const own_ = await until(() => titles(owner) === '');
  check('ev-cancel an event is cancelled only by its author or someone who may remove, whose cancellation is recorded', stayed && moderated && own_ && log.includes('event-cancelled'), 'others ignored ' + stayed + ', moderator ' + moderated + ', author ' + own_ + ', recorded ' + log.includes('event-cancelled'));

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
  check('poll-refused a vote from a banned key is counted by nobody, and every reader counts the same', tallied === '1,0' && same === tallied && /not counted/.test(mine), 'owner ' + tallied + ', member ' + same + '; own app: ' + mine);

  // Polls with a message behind them. eve may read the channel but not post there.
  const everyone = [owner, ana, mod, eve];
  const poll = (id, author = ana) => { const meta = { serverId: server, channelId: channel, author: author.auth.pubkey, question: id }; const full = id.padEnd(64, '0'); for (const w of everyone) w.polls.subscribe(full, meta); return full; };
  const counts = (id, who = everyone) => who.map((w) => w.polls.tally(id, 2).counts.join());
  const alike = (id, want, who = everyone) => until(() => counts(id, who).every((c) => c === want), 8000);
  const forged = async (w, id, tag, content, at = Math.floor(Date.now() / 1000)) => { const ev = await w.auth.sign({ kind: 30078, created_at: at, tags: [['d', tag]], content: JSON.stringify(content) }); w.pool.publish(ev); return ev; };
  const { closeTag, limitTag } = await load('src/polls.js');

  const open = poll('1111');
  await pause(600);
  await ana.polls.vote(open, 0, 2);
  const eveSaid = await said(eve.polls.vote(open, 1, 2));
  await forged(eve, open, dtag('polls', open), { i: 1 });
  const onlyPosters = await alike(open, '1,0');
  await pause(500);
  check('poll-grant a vote from someone who may read but not post there is counted by nobody', onlyPosters && counts(open).every((c) => c === '1,0') && /not counted/.test(eveSaid), counts(open).join(' ') + '; own app: ' + eveSaid);

  const early = Math.floor(Date.now() / 1000) - 30;
  const badClose = { channel, votes: [[mod.auth.pubkey, early, 1, '0'.repeat(128), 0], [owner.auth.pubkey, early, 1, 'a'.repeat(128), 1]], counts: [0, 50] };
  await forged(eve, open, closeTag(server, open), badClose, early);
  await pause(700);
  const outsider = everyone.every((w) => !w.polls.tally(open, 2).closed) && counts(open).every((c) => c === '1,0');
  await mod.polls.vote(open, 1, 2);
  await alike(open, '1,1');
  await ana.polls.close(open, 2);
  const shut = await until(() => everyone.every((w) => w.polls.tally(open, 2).closed?.by === ana.auth.pubkey));
  const lateSaid = await said(mod.polls.vote(open, 0, 2));
  await forged(owner, open, dtag('polls', open), { i: 1 });
  await forged(mod, open, dtag('polls', open), { i: 0 }, early);
  await pause(900);
  const held = counts(open);
  const late2 = person();
  await until(() => late2.pool.connectedCount() === 1);
  await late2.servers.join(server, { name: 'Event house' });
  await pause(800);
  late2.polls.subscribe(open, { serverId: server, channelId: channel, author: ana.auth.pubkey, question: '1111' });
  const newcomer = await until(() => late2.polls.tally(open, 2).counts.join() === '1,1' && !!late2.polls.tally(open, 2).closed);
  check('poll-closed after the close a new or backdated vote changes nothing, for those there and for a newcomer, though a voter has since replaced a counted vote', shut && held.every((c) => c === '1,1') && newcomer && /closed/.test(lateSaid), held.join(' ') + '; newcomer ' + late2.polls.tally(open, 2).counts.join() + '; own app: ' + lateSaid);

  const second = poll('2222');
  await pause(600);
  await ana.polls.vote(second, 0, 2);
  await alike(second, '1,0');
  const lies = { channel, votes: [[mod.auth.pubkey, early, 1, '0'.repeat(128), 0]], counts: [0, 9] };
  await forged(mod, second, closeTag(server, second), lies);
  const recounted = await until(() => everyone.every((w) => !!w.polls.tally(second, 2).closed));
  await pause(500);
  check('poll-close-forge a close by someone who may not is ignored, and a close naming votes nobody signed counts none of them', outsider && recounted && counts(second).every((c) => c === '0,0'), 'outsider ignored ' + outsider + '; forged names counted as ' + counts(second).join(' '));

  const third = poll('3333');
  await pause(600);
  await ana.polls.vote(third, 0, 2);
  await alike(third, '1,0');
  const t = Math.floor(Date.now() / 1000);
  await forged(mod, third, closeTag(server, third), { channel, votes: [], counts: [0, 0] }, t + 5);
  await pause(300);
  await pause(500);
  // A second close, dated earlier, arriving after the first has been honoured.
  await forged(ana, third, closeTag(server, third), { channel, votes: [], counts: [0, 0] }, t);
  const agreed = await until(() => everyone.every((w) => w.polls.tally(third, 2).closed?.by === ana.auth.pubkey));
  await pause(500);
  check('poll-same where two closes stand every reader takes the earliest', agreed && counts(third).every((c) => c === '0,0'), counts(third).join(' '));

  const bySteward = poll('4444');
  await pause(600);
  await mod.polls.close(bySteward, 2);
  const logged = await until(async () => JSON.stringify(await owner.audit.read(server)).includes('poll-closed'));
  check('poll-close a moderator may close another\u2019s poll and it is recorded, someone else may not', logged && /cannot close/.test(await said(eve.polls.close(poll('4545'), 2))), 'recorded ' + logged);

  const gated = poll('5555');
  await pause(600);
  const notMine = await said(mod.polls.limit(gated, ['admin']));
  await ana.polls.limit(gated, ['admin']);
  await until(() => everyone.every((w) => !!w.polls.tally(gated, 2).limit));
  const outRole = await said(ana.polls.vote(gated, 0, 2));
  await forged(ana, gated, dtag('polls', gated), { i: 0 });
  await forged(eve, gated, limitTag(server, gated), { channel, roles: ['everyone'] }, early);
  await mod.polls.vote(gated, 1, 2);
  const roleOnly = await alike(gated, '0,1');
  await pause(500);
  check('poll-roles a poll its author limited to a role counts only that role, whatever others publish', roleOnly && counts(gated).every((c) => c === '0,1') && /only the author/.test(notMine) && /certain roles/.test(outRole), counts(gated).join(' ') + '; ' + outRole);
} catch (error) {
  check('ev-run the run finished', false, error.stack.split('\n').slice(0, 5).join(' / '));
}
console.log(failed.length ? 'EVENTS_FAIL ' + failed.length : 'EVENTS_OK');
for (const w of clients) w.pool.disconnect?.();
relay.wss.close();
process.exit(failed.length ? 1 : 0);
