import path from 'node:path';
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';
import { inspect } from 'node:util';
import { waitFor } from './wait-for.mjs';

// A private channel from end to end between real wireweave clients on a local relay: made, joined, read, answered,
// edited, deleted, a newcomer, a removal; and nothing readable on the relay, in what is printed or in what is stored.
const dir = path.resolve(process.env.WIREWEAVE_DIR || new URL('../../../wireweave', import.meta.url).pathname);
if (process.argv.includes('--red')) {
  const { mutated, redRun } = await import('./term-rig.mjs');
  const { rmSync } = await import('node:fs');
  const cases = [
    ['with a private channel sent like any other', ['src/wireweave.js', "const isPrivate = (sid, cid) => { const entry = entryOf(sid, cid); return entry ? entry.type === PRIVATE_TYPE : CHANNEL_ID.test(cid || ''); };", 'const isPrivate = () => false;'], 'priv-plain'],
    ['with the name left in the channel list', ['src/channels.js', 'const { name, topic, ...entry } = c; return entry;', 'return c;'], 'priv-plain'],
    ['with a key printed', ['src/private-session.js', "await this._epoch({ n: 1, key: P.newEpochKey(),", "const leaked = P.newEpochKey(); console.log('key', leaked); await this._epoch({ n: 1, key: leaked,"], 'priv-log'],
    ['without the key duty', ['src/private-session.js', 'if (!this._mayHandOut() || !this.epochs.size) return;', 'return;'], 'priv-newcomer'],
    ['with a newcomer given the key in use', ['src/private.js', "added.length && !history ? 'joined' : null", 'null'], 'priv-newcomer'],
    ['with files allowed in', ['src/media.js', "throw new Error('files cannot be sent in a private channel yet');", ''], 'priv-files'],
  ];
  let ok = true;
  for (const [name, change, expect] of cases) {
    const broken = mutated(dir, [change]);
    ok = redRun(process.argv[1], { name, env: { WIREWEAVE_DIR: broken }, expect }) && ok;
    rmSync(broken, { recursive: true, force: true });
  }
  console.log(ok ? 'PRIVATE_CHANNEL_RED_OK ' + cases.length : 'PRIVATE_CHANNEL_RED_FAIL');
  process.exit(ok ? 0 : 1);
}

const printed = [];
const shout = console.log.bind(console);
for (const level of ['log', 'info', 'warn', 'error', 'debug', 'trace']) console[level] = (...args) => printed.push(args.map((a) => (typeof a === 'string' ? a : inspect(a, { depth: 6 }))).join(' '));
for (const stream of [process.stderr]) { const write = stream.write.bind(stream); stream.write = (chunk, ...rest) => { printed.push(String(chunk)); return write(chunk, ...rest); }; }
const failed = [];
const check = (name, ok, detail = '') => { shout((ok ? 'ok    ' : 'FAIL  ') + name + (detail ? '  ' + detail : '')); if (!ok) failed.push(name); };

const need = createRequire(dir + '/package.json');
const load = (file) => import(pathToFileURL(dir + '/' + file).href);
const nostrTools = need('nostr-tools');
const own = createRequire(new URL('../../package.json', import.meta.url));
const xstate = await import(pathToFileURL(own.resolve('xstate')).href);
const { WebSocketServer, WebSocket } = own('ws');
const { createWireweave } = await load('src/wireweave.js');
const { EphemeralRelay } = await load('src/ephemeral-relay.js');
const relay = new EphemeralRelay({ WebSocketServer, verifyEvent: nostrTools.verifyEvent });

const stores = [];
const person = () => {
  const kept = new Map();
  stores.push(kept);
  const ww = createWireweave({ nostrTools, xstate, relays: [relay.url], extension: null, mediaDevices: null, WebSocketImpl: WebSocket, storage: { getItem: (k) => kept.get(k) ?? null, setItem: (k, v) => kept.set(k, String(v)), removeItem: (k) => kept.delete(k) } });
  ww.pool.autoRotate = false;
  ww.pool.fallbackRelays = [];
  ww.auth.generateKey();
  // A refused upload must be refused before it reaches a media server; there is none to reach here anyway.
  ww.media.servers = ['http://127.0.0.1:1'];
  ww.pool.connect();
  return ww;
};
const until = (fn, ms = 15000) => waitFor(fn, { timeout: ms, interval: 100, what: 'condition' }).then(() => true, () => false);
const pause = (ms) => new Promise((r) => setTimeout(r, ms));

const secret = { name: 'sekrit-plans', first: 'the meeting moved to the cellar', answer: 'bring the other lantern', edited: 'bring both lanterns', after: 'ana is not to know about thursday' };
const [owner, ana, ben, eve] = [person(), person(), person(), person()];
const keys = new Set();
const noteKeys = (ww, id) => { for (const h of ww.privateSessions.rooms.get(server + '|' + id)?.held.values() ?? []) keys.add(h.key); };
let server = '';
try {
  await until(() => [owner, ana, ben, eve].every((w) => w.pool.connectedCount() === 1));
  await owner.servers.create('Private house');
  server = owner.servers.currentServerId;
  await until(() => owner.channels.serverId === server && owner.channels.channels.length);
  await owner.roles.saveRole(server, { id: 'inner', name: 'Inner', position: 100, allow: [] });
  await owner.roles.setMemberRoles(server, ana.auth.pubkey, ['inner']);
  const id = await owner.privateSessions.make({ serverId: server, channels: owner.channels, roles: owner.roles, name: secret.name, allow: ['inner'] });
  for (const w of [ana, eve]) await w.servers.join(server, { name: 'Private house' });
  const listed = (w) => w.channels.channels.find((c) => c.id === id);
  const joined = await until(() => listed(ana)?.name === secret.name);
  await pause(500);
  check('priv-make a member sees the channel under its name and a stranger does not see it', joined && !listed(eve), 'member: ' + (listed(ana)?.name ?? 'nothing') + ', stranger: ' + (listed(eve)?.name ?? 'nothing'));

  const texts = (w) => w.chat.messages.map((m) => m.content);
  await owner.setCurrentChannel(id);
  await ana.setCurrentChannel(id);
  await until(() => owner.privateSessions.rooms.get(server + '|' + id)?.canSend().ok);
  await owner.chat.send(secret.first);
  check('priv-read what one member posts the other reads', await until(() => texts(ana).includes(secret.first)), texts(ana).join(' | '));
  await until(() => ana.privateSessions.rooms.get(server + '|' + id)?.canSend().ok);
  const parent = ana.chat.messages.find((m) => m.content === secret.first);
  await ana.chat.send(secret.answer, { replyTo: parent });
  const answered = await until(() => owner.chat.messages.find((m) => m.content === secret.answer)?.replyTo?.content === secret.first);
  const mine = ana.chat.messages.find((m) => m.content === secret.answer);
  if (mine) await ana.chat.editMessage(mine.id, secret.edited);
  const edited = await until(() => texts(owner).includes(secret.edited) && !texts(owner).includes(secret.answer));
  const latest = ana.chat.messages.find((m) => m.content === secret.edited);
  if (latest) await ana.chat.deleteMessage(latest.id);
  check('priv-reply a reply, an edit and a delete behave as elsewhere', answered && edited && await until(() => !texts(owner).includes(secret.edited) && !texts(owner).includes(secret.answer)), 'answered ' + answered + ', edited ' + edited + ', left: ' + texts(owner).join(' | '));

  await owner.roles.setMemberRoles(server, ben.auth.pubkey, ['inner']);
  await ben.servers.join(server, { name: 'Private house' });
  const let_ = await until(() => listed(ben)?.name === secret.name);
  if (let_) await ben.setCurrentChannel(id);
  await pause(800);
  check('priv-newcomer someone given the role later is handed the key and none of what came before', let_ && !texts(ben).includes(secret.first), 'let in ' + let_ + ', reads: ' + texts(ben).join(' | '));
  noteKeys(owner, id);

  await owner.roles.setMemberRoles(server, ana.auth.pubkey, []);
  const rotated = await until(() => { const r = owner.privateSessions.rooms.get(server + '|' + id); return r && r.epochs.size === 3 && r.canSend().ok; });
  noteKeys(owner, id);
  if (rotated) await owner.chat.send(secret.after);
  const heard = await until(() => texts(ben).includes(secret.after));
  const blocked = [];
  ana.chat.addEventListener('send-blocked', (e) => blocked.push(e.detail.reason));
  await ana.chat.send('still here?');
  await pause(500);
  const anaRoom = ana.privateSessions.rooms.get(server + '|' + id);
  check('priv-removed after a removal the key changes: the one removed reads nothing new and cannot post', rotated && heard && !texts(ana).includes(secret.after) && !anaRoom?.held.has(3) && blocked.length === 1, 'rotated ' + rotated + ', member reads ' + heard + ', removed holds epochs ' + [...anaRoom?.held.keys() ?? []].join(',') + ', refused: ' + blocked.join());

  const outside = [];
  eve.chat.addEventListener('send-blocked', (e) => outside.push(e.detail.reason));
  await eve.setCurrentChannel(id);
  await eve.chat.send('let me in');
  check('priv-stranger someone without the role reads nothing and cannot post', !eve.chat.messages.length && outside.length === 1, outside.join());

  const upload = await owner.media.sendMedia({ name: 'plan.txt', type: 'text/plain', size: 4, arrayBuffer: async () => new TextEncoder().encode('plan').buffer }, { serverId: server, channelId: id }).then(() => 'sent', (e) => e.message);
  await owner.chat.sendTyping();
  check('priv-files a file is refused rather than uploaded in the clear', /private channel/.test(upload), upload);

  // The list is published again after the name is known, which is when a name could slip into it.
  await owner.channels.create('lobby');
  await pause(500);
  const events = relay.events;
  const onRelay = JSON.stringify(events);
  const words = [...Object.values(secret), 'still here?', 'let me in', 'plan.txt'];
  const readable = words.filter((w) => onRelay.includes(w)).concat([...keys].filter((k) => onRelay.includes(k)).map(() => 'a key'));
  const { hexChannelId } = await load('src/channel-hex.js');
  const hex = await hexChannelId(id, server);
  const clear = events.filter((e) => [42, 20042].includes(e.kind) && e.tags.some((t) => t[1] === hex));
  check('priv-plain no name, text or key is readable in any event the relay was given', keys.size === 3 && !readable.length && !clear.length && events.some((e) => e.kind === 4401), events.length + ' events, ' + keys.size + ' keys; readable: ' + (readable.join(', ') || 'none') + '; posts in the clear: ' + clear.length);
  const said = printed.join('\n');
  const stored = stores.map((s) => [...s].filter(([k]) => k !== 'zn_sk').map(([k, v]) => k + '=' + v).join('\n')).join('\n');
  const leaked = (where, text) => [...words, ...keys].filter((w) => text.includes(w)).map((w) => where + (keys.has(w) ? ' a key' : ' "' + w + '"'));
  const leaks = [...leaked('printed', said), ...leaked('stored', stored)];
  check('priv-log over the whole run no key, name or text was printed or written to storage', !leaks.length, leaks.slice(0, 4).join('; ') || printed.length + ' lines printed, ' + stored.length + ' bytes stored');
} catch (error) {
  check('priv-run the run finished', false, error.stack.split('\n').slice(0, 5).join(' / '));
}
shout(failed.length ? 'PRIVATE_CHANNEL_FAIL ' + failed.length : 'PRIVATE_CHANNEL_OK');
relay.wss.close();
process.exit(failed.length ? 1 : 0);
