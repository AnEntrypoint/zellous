import path from 'node:path';
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';
import { inspect } from 'node:util';
import { createServer } from 'node:http';
import { createHash } from 'node:crypto';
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
    ['without the key duty', ['src/private-session.js', 'if (!this._mayHandOut() || !this.epochs.size || !this.sessions.keeps(this.serverId)) return;', 'return;'], 'priv-newcomer'],
    ['with a newcomer given the key in use', ['src/private.js', "added.length && !history ? 'joined' : null", 'null'], 'priv-newcomer'],
    ['with files allowed into a message', ['src/media.js', "throw new Error('files cannot be attached to a message in a private channel yet; add them in its Files');", ''], 'priv-files'],
    ['with the file uploaded unencrypted', ['src/files.js', 'await this.media.upload(opaque(sealed.cipher), { signal, onProgress });', 'await this.media.upload(opaque(bytes), { signal, onProgress });'], 'priv-file-plain'],
    ['with the file uploaded under its name', ['src/files.js', "const opaque = (bytes) => new File([bytes], 'blob',", "const opaque = (bytes) => new File([bytes], 'sekrit-budget.txt',"], 'priv-file-plain'],
    ['with a private file listed in the open', ['src/files.js', 'if (room) return this._addPrivate(', 'if (false) return this._addPrivate('], 'priv-file-add'],
    ['with the removed file named in the log', ['src/files.js', "detail: this.room(serverId, channelId) ? '' : file.name", 'detail: file.name'], 'priv-file-remove'],
    ['with a removal taken from anyone in a private channel', ['src/files.js', 'if (!this.mayRemove(serverId, channelId, file)) throw', 'if (false) throw'], 'priv-file-remove'],
    ['with private channels not counted', ['src/unread.js', '    this._applySealed(held);\n  }\n\n  clearSealed', '  }\n\n  clearSealed'], 'priv-unread'],
    ['without the other servers\' private channels opened', ['src/wireweave.js', "    policy.subscribe(sid, 'private-elsewhere');\n    openElsewhere(sid);", ''], 'priv-unread-far'],
    ['with anyone able to rename', ['src/private-session.js', 'if (!this._mayHandOut() || !this.sessions.keeps(this.serverId) || !latest) throw', 'if (!latest) throw'], 'priv-rename'],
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

// A file server on this host that keeps everything it was sent, headers included.
const blobs = new Map();
const uploads = [];
const fileServer = createServer((req, res) => {
  const chunks = [];
  req.on('data', (c) => chunks.push(c));
  req.on('end', () => {
    if (req.method === 'PUT') {
      const body = Buffer.concat(chunks);
      const hash = createHash('sha256').update(body).digest('hex');
      const signed = Buffer.from(String(req.headers.authorization || '').slice(6), 'base64').toString();
      uploads.push(body.toString('latin1') + ' ' + JSON.stringify(req.headers) + ' ' + signed + ' ' + req.url);
      blobs.set(hash, body);
      res.writeHead(200, { 'content-type': 'application/json' });
      return res.end(JSON.stringify({ url: base + '/' + hash }));
    }
    const kept = blobs.get(req.url.slice(1));
    res.writeHead(kept ? 200 : 404);
    res.end(kept || 'no');
  });
});
await new Promise((r) => fileServer.listen(0, '127.0.0.1', r));
const base = 'http://127.0.0.1:' + fileServer.address().port;

const stores = [];
const person = () => {
  const kept = new Map();
  stores.push(kept);
  const ww = createWireweave({ nostrTools, xstate, relays: [relay.url], extension: null, mediaDevices: null, WebSocketImpl: WebSocket, storage: { getItem: (k) => kept.get(k) ?? null, setItem: (k, v) => kept.set(k, String(v)), removeItem: (k) => kept.delete(k) } });
  ww.pool.autoRotate = false;
  ww.pool.fallbackRelays = [];
  ww.auth.generateKey();
  ww.media.servers = [base];
  ww.files.addressOk = (url) => url.startsWith(base + '/');
  ww.pool.connect();
  return ww;
};
const until = (fn, ms = 15000) => waitFor(fn, { timeout: ms, interval: 100, what: 'condition' }).then(() => true, () => false);
const pause = (ms) => new Promise((r) => setTimeout(r, ms));

const secret = { name: 'sekrit-plans', first: 'the meeting moved to the cellar', answer: 'bring the other lantern', edited: 'bring both lanterns', after: 'ana is not to know about thursday',
  file: 'sekrit-budget.txt', folder: 'sekrit-folder', contents: 'the budget is nine lanterns', mine: 'sekrit-draft.txt', second: 'a draft about rope', renamedFile: 'sekrit-final.txt', laterFile: 'sekrit-later.txt', later: 'later figures about oil', ping: 'lantern check for you', far: 'a word while you are away', newName: 'sekrit-cellar' };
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

  const fileKeys = new Set();
  const listFiles = async (w) => { const files = await w.files.list(server, id); for (const f of files.flatMap((x) => [x, ...x.versions])) fileKeys.add(f.secret); return files; };
  const named = async (w) => (await listFiles(w)).map((f) => f.name).sort().join(',');
  const copy = () => new File([secret.contents], secret.file, { type: 'text/plain' });
  const read = async (w, name) => { const f = (await listFiles(w)).find((x) => x.name === name); return f ? new TextDecoder().decode(await w.files.bytes(f)) : ''; };
  const settled = async (what) => { for (let i = 0; i < 100; i += 1) { if (await what().catch(() => false)) return true; await pause(150); } return false; };
  await owner.files.add({ serverId: server, channelId: id, file: copy(), folder: secret.folder });
  const listedFile = await settled(async () => await read(ana, secret.file) === secret.contents);
  const folder = (await listFiles(ana))[0]?.folder;
  check('priv-file-add a file added is listed to another member under its name and folder, and opens to the same bytes', listedFile && folder === secret.folder && uploads.length === 1, 'listed ' + listedFile + ', folder ' + folder + ', uploads ' + uploads.length);
  check('priv-file-line the channel says a file was added, under its name, to those who hold the key', await until(() => texts(ana).some((t) => t.includes(secret.file))), texts(ana).join(' | '));

  const mineFile = new File([secret.second], secret.mine, { type: 'text/plain' });
  await ana.files.add({ serverId: server, channelId: id, file: mineFile });
  const hers = (await listFiles(ana)).find((f) => f.name === secret.mine);
  if (hers) await ana.files.rename(server, id, hers, secret.renamedFile);
  const renamed = await settled(async () => await named(owner) === [secret.renamedFile, secret.file].sort().join(','));
  const lines = owner.chat.messages.filter((m) => m.content.includes('Added a file')).length;
  check('priv-file-rename a rename by its author is what everyone lists, once, and is not another line in the channel', renamed && lines === 2, await named(owner) + '; lines ' + lines);

  const owners = (await listFiles(ana)).find((f) => f.name === secret.file);
  const refused = owners ? await ana.files.remove(server, id, owners).then(() => '', (e) => e.message) : 'no file';
  const target = (await listFiles(owner)).find((f) => f.name === secret.renamedFile);
  if (target) await owner.files.remove(server, id, target);
  const removed = await settled(async () => await named(ana) === secret.file);
  await pause(500);
  const logged = JSON.stringify(await owner.audit.read(server));
  const noted = logged.includes('file-removed') && !logged.includes(secret.renamedFile);
  check('priv-file-remove only its author or someone who may remove takes a file out, and the server log names no file', /may not remove/.test(refused) && removed && noted, 'member: ' + refused + '; left: ' + await named(ana) + '; logged without the name: ' + noted);

  blobs.clear();
  const lost = await read(ana, secret.file).then(() => 'read', (e) => e.code);
  await ana.files.restore((await listFiles(ana))[0], copy());
  check('priv-file-restore a copy put back by anyone holding the file opens again under the same record', lost === 'gone' && await read(owner, secret.file) === secret.contents, 'before: ' + lost);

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

  check('priv-file-newcomer files added before a newcomer was let in are not listed to them, and later ones are', !(await named(ben)) , 'listed to newcomer: ' + (await named(ben) || 'nothing'));
  check('priv-file-gone the one removed is listed no file added since', await (async () => {
    await owner.files.add({ serverId: server, channelId: id, file: new File([secret.later], secret.laterFile, { type: 'text/plain' }) });
    const kept = await settled(async () => (await named(ben)).includes(secret.laterFile));
    return kept && !(await named(ana)).includes(secret.laterFile);
  })(), 'newcomer: ' + await named(ben) + '; removed member: ' + await named(ana));

  // Unread marks: ben looks elsewhere, first in the same server, then from a server of their own.
  await owner.channels.create('hall');
  const hall = () => ben.channels.channels.find((c) => c.name === 'hall');
  await until(hall);
  await ben.setCurrentChannel(hall().id);
  await pause(1200);
  const pinged = [];
  ben.unread.setPingTest((event) => (event.content || '').includes(secret.ping));
  ben.unread.addEventListener('ping', (e) => pinged.push(e.detail.channelId));
  await owner.chat.send(secret.ping);
  const counted = await until(() => ben.unread.countFor(id) === 1);
  check('priv-unread a message in a private channel one is not looking at is counted and can ping', counted && pinged.join() === id, 'count ' + ben.unread.countFor(id) + ', pings ' + pinged.length);
  await ben.setCurrentChannel(id);
  await pause(600);
  // The same person on a page just opened, in a server of their own: nothing of the private channel is open yet.
  const later = person();
  later.auth.importKey(ben.auth.nsecEncode());
  await until(() => later.pool.connectedCount() === 1);
  await later.servers.create('Away');
  const away = later.servers.currentServerId;
  await later.servers.join(server, { name: 'Private house', select: false });
  await until(() => later.channels.serverId === away);
  await pause(2500);
  await owner.chat.send(secret.far);
  const farOf = () => later.unread.otherCounts().find((e) => e.channelId === id);
  const far = await until(() => farOf()?.unread >= 1);
  check('priv-unread-far from another server the private channel still shows its mark', far, JSON.stringify(farOf() || null));

  const room = owner.privateSessions.rooms.get(server + '|' + id);
  const before = room.epochs.size;
  const byMember = await ben.privateSessions.open(server, id).rename({ name: 'ben-was-here' }).then(() => 'renamed', (e) => e.message);
  await room.rename({ name: secret.newName });
  const renamedChannel = await until(() => listed(owner)?.name === secret.newName && ben.privateSessions.rooms.get(server + '|' + id)?.name === secret.newName);
  noteKeys(owner, id);
  check('priv-rename whoever hands out the keys renames the channel under a new key, and a member who does not cannot', renamedChannel && room.epochs.size === before + 1 && /hands out the keys/.test(byMember), 'owner ' + listed(owner)?.name + ', keys ' + before + ' to ' + room.epochs.size + '; member: ' + byMember);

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
  const words = [...Object.values(secret), 'still here?', 'let me in', 'plan.txt', 'ben-was-here'];
  const sent = uploads.join('\n');
  const inBodies = [...words, ...fileKeys].filter((w) => sent.includes(w));
  check('priv-file-plain no file name, folder, content or key is in any body or header a file server was sent', uploads.length === 4 && fileKeys.size === 3 && !inBodies.length, uploads.length + ' uploads, ' + fileKeys.size + ' file keys; readable: ' + (inBodies.map((w) => (fileKeys.has(w) ? 'a key' : w)).join(', ') || 'none'));
  const readable = words.filter((w) => onRelay.includes(w)).concat([...keys, ...fileKeys].filter((k) => onRelay.includes(k)).map(() => 'a key'));
  const { hexChannelId } = await load('src/channel-hex.js');
  const hex = await hexChannelId(id, server);
  const clear = events.filter((e) => [42, 20042].includes(e.kind) && e.tags.some((t) => t[1] === hex));
  check('priv-plain no name, text or key is readable in any event the relay was given', keys.size === 4 && !readable.length && !clear.length && events.some((e) => e.kind === 4401), events.length + ' events, ' + keys.size + ' keys; readable: ' + (readable.join(', ') || 'none') + '; posts in the clear: ' + clear.length);
  const said = printed.join('\n');
  const stored = stores.map((s) => [...s].filter(([k]) => k !== 'zn_sk').map(([k, v]) => k + '=' + v).join('\n')).join('\n');
  const leaked = (where, text) => [...words, ...keys, ...fileKeys].filter((w) => text.includes(w)).map((w) => where + (keys.has(w) || fileKeys.has(w) ? ' a key' : ' "' + w + '"'));
  const leaks = [...leaked('printed', said), ...leaked('stored', stored)];
  check('priv-log over the whole run no key, name or text was printed or written to storage', !leaks.length, leaks.slice(0, 4).join('; ') || printed.length + ' lines printed, ' + stored.length + ' bytes stored');
} catch (error) {
  check('priv-run the run finished', false, error.stack.split('\n').slice(0, 5).join(' / '));
}
shout(failed.length ? 'PRIVATE_CHANNEL_FAIL ' + failed.length : 'PRIVATE_CHANNEL_OK');
relay.wss.close();
fileServer.close();
process.exit(failed.length ? 1 : 0);
