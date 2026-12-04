import { createRequire } from 'node:module';
import path from 'node:path';
import { createServer } from 'node:http';
import { createHash } from 'node:crypto';
import { pathToFileURL } from 'node:url';
import { waitFor } from './wait-for.mjs';

// Shared files: the reading rules with real clients over a relay on this host, and bytes on a file server on this host.
const dir = path.resolve(process.env.WIREWEAVE_DIR || new URL('../../../wireweave', import.meta.url).pathname);
if (process.argv.includes('--red')) {
  const { mutated, redRun } = await import('./term-rig.mjs');
  const { rmSync } = await import('node:fs');
  const cases = [
    ['with one timestamp counter for every role change', ['src/roles.js', 'created_at: replaceableTs(d), tags: [[\'d\', d], [\'s\', serverId]], content: JSON.stringify(body) });', 'created_at: replaceableTs(), tags: [[\'d\', d], [\'s\', serverId]], content: JSON.stringify(body) });'], 'file-grant'],
    ['with records listed whoever made them', ['src/files.js', 'if ((!urls.length && !stores.length) || refused(event)) continue;', 'if (!urls.length && !stores.length) continue;'], 'file-grant'],
    ['with a removal taken from anyone', ['src/files.js', 'event.pubkey === author || mayRemove(event.pubkey, author)', 'true'], 'file-remove'],
    ['without the channel in the record being checked', ['src/files.js', 'if (!body || body.channel !== channel) continue;', 'if (!body) continue;'], 'file-replay'],
    ['with any version allowed to replace any file', ['src/files.js', '|| (old.author !== file.author && !mayRemove(file.author, old.author))', ''], 'file-version'],
    ['with one page of the list read', ['src/policy/paging.js', 'const MAX_PAGES = 200;', 'const MAX_PAGES = 1;'], 'file-page'],
    ['without the hash of the bytes being checked', ['src/files.js', 'if (plain && await verifyBytes(plain, file.sha256)) return plain;', 'return got.bytes;'], 'file-bytes'],
  ];
  let ok = true;
  for (const [name, change, expect] of cases) {
    const broken = mutated(dir, [change]);
    ok = redRun(process.argv[1], { name, env: { WIREWEAVE_DIR: broken }, expect }) && ok;
    rmSync(broken, { recursive: true, force: true });
  }
  console.log(ok ? 'FILES_RED_OK ' + cases.length : 'FILES_RED_FAIL');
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
const F = await load('src/files.js');
const relay = new EphemeralRelay({ WebSocketServer, verifyEvent: nostrTools.verifyEvent });

const blobs = new Map();
const fileServer = createServer((req, res) => {
  const chunks = [];
  req.on('data', (c) => chunks.push(c));
  req.on('end', () => {
    if (req.method === 'PUT') {
      const body = Buffer.concat(chunks);
      const hash = createHash('sha256').update(body).digest('hex');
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

const clients = [];
const person = () => {
  const kept = new Map();
  const ww = createWireweave({ nostrTools, xstate, relays: [relay.url], extension: null, mediaDevices: null, WebSocketImpl: WebSocket, storage: { getItem: (k) => kept.get(k) ?? null, setItem: (k, v) => kept.set(k, String(v)), removeItem: (k) => kept.delete(k) } });
  ww.pool.autoRotate = false;
  ww.pool.fallbackRelays = [];
  ww.auth.generateKey();
  ww.media.servers = [base];
  ww.files.addressOk = (url) => url.startsWith(base + '/');
  ww.pool.connect();
  clients.push(ww);
  return ww;
};
const failed = [];
const check = (name, ok, detail = '') => { console.log((ok ? 'ok    ' : 'FAIL  ') + name + (detail ? '  ' + detail : '')); if (!ok) failed.push(name); };
const until = (fn, ms = 10000) => waitFor(fn, { timeout: ms, interval: 100, what: 'condition' }).then(() => true, () => false);
const pause = (ms) => new Promise((r) => setTimeout(r, ms));
const refusedAdd = (ww, args) => ww.files.add(args).then(() => '', (e) => e.message);

try {
  const [owner, ana, ben, eve, mod, kim] = [person(), person(), person(), person(), person(), person()];
  await until(() => clients.every((w) => w.pool.connectedCount() === 1));
  await owner.servers.create('File house');
  const server = owner.servers.currentServerId;
  await until(() => owner.channels.serverId === server && owner.channels.channels.length);
  const channel = owner.channels.channels.find((c) => c.type === 'text').id;
  await owner.channels.create('elsewhere', 'text');
  const other = owner.channels.channels.find((c) => c.name === 'elsewhere').id;
  await owner.roles.saveRole(server, { id: 'sharer', name: 'Sharer', position: 100, allow: [] });
  await owner.roles.setOverride(server, channel, 'everyone', { deny: ['upload'] });
  await owner.roles.setOverride(server, channel, 'sharer', { allow: ['upload'] });
  for (const w of [ana, ben, kim]) await owner.roles.setMemberRoles(server, w.auth.pubkey, ['sharer']);
  await owner.roles.setMemberRoles(server, mod.auth.pubkey, ['sharer', 'admin']);
  for (const w of [ana, ben, eve, mod, kim]) await w.servers.join(server, { name: 'File house' });
  await until(() => [ana, ben, eve, mod, kim].every((w) => w.policy.state(server).members.has(ana.auth.pubkey) && w.policy.state(server).overrides));
  await pause(2500);
  const reader = person();
  await until(() => reader.pool.connectedCount() === 1);
  await reader.servers.join(server, { name: 'File house' });
  await pause(800);
  const listed = async (w = reader, c = channel) => w.files.list(server, c);
  const names = async (w, c) => (await listed(w, c)).map((f) => f.name).sort().join(' ');
  const settled = async (want, w = reader, c = channel) => { for (let i = 0; i < 50; i++) { if ((await names(w, c)) === want) return true; await pause(100); } return false; };

  const text = (name, body) => new File([body], name, { type: 'text/plain' });
  await ana.files.add({ serverId: server, channelId: channel, file: text('plan.txt', 'first plan'), folder: 'notes' });
  const crafted = async (w, { name, at, channelId = channel, tagChannel = channelId, id = F.newFileId(), replaces = null }) => {
    const template = await F.fileTemplate({ server, channel: channelId, id, name, size: 4, type: 'text/plain', sha256: 'ab'.repeat(32), urls: [base + '/x'], replaces, addressOk: w.files.addressOk });
    template.tags.find((t) => t[0] === 't')[1] = await F.filesTag(server, tagChannel);
    if (at) template.created_at = at;
    const signed = await w.auth.sign(template);
    w.pool.publish(signed);
    return signed;
  };
  const refusal = await refusedAdd(eve, { serverId: server, channelId: channel, file: text('mine.txt', 'x') });
  await crafted(eve, { name: 'uninvited.txt' });
  await reader.pool.publish(await (async () => { const e = await ana.auth.sign({ kind: 30078, created_at: Math.floor(Date.now() / 1000), tags: [['d', 'zellous-file:' + server + ':' + F.newFileId()], ['s', server], ['t', await F.filesTag(server, channel)]], content: JSON.stringify({ v: 1, channel, name: 'forged.txt', size: 4, sha256: 'cd'.repeat(32), urls: [base + '/x'] }) }); return { ...e, content: e.content.replace('forged', 'forgery') }; })());
  await pause(1100);
  await crafted(ben, { name: 'before-denial.txt' });
  await mod.files.add({ serverId: server, channelId: channel, file: text('banned.txt', 'soon gone') });
  const first = await settled('banned.txt before-denial.txt plan.txt');
  await pause(1100);
  // A burst of unrelated changes just before: with one counter for all of them the denial would be dated ahead of what follows it.
  for (let i = 0; i < 12; i++) await owner.roles.setMemberRoles(server, nostrTools.getPublicKey(nostrTools.generateSecretKey()), ['sharer']);
  await owner.roles.setOverride(server, channel, ben.auth.pubkey, { deny: ['upload'] });
  await pause(1100);
  await crafted(ben, { name: 'after-denial.txt' });
  const denied = await settled('banned.txt before-denial.txt plan.txt');
  await pause(400);
  const granting = denied && (await names()) === 'banned.txt before-denial.txt plan.txt';
  await owner.roles.setMemberRoles(server, ben.auth.pubkey, ['sharer']);
  await crafted(mod, { name: 'later.txt' });
  await settled('banned.txt before-denial.txt later.txt plan.txt');
  await owner.bans.ban(server, mod.auth.pubkey);
  const banned = await settled('before-denial.txt plan.txt');
  check('file-grant only a record from someone who could add there at its time is listed, and a ban hides what its subject added, as with messages', first && granting && banned && /cannot add here/.test(refusal), 'at first ' + first + ', after the denial ' + granting + ', after the ban: ' + (await names()) + '; own app: ' + refusal);
  await owner.bans.unban(server, mod.auth.pubkey);
  await settled('banned.txt before-denial.txt later.txt plan.txt');
  for (const f of (await listed(owner)).filter((x) => x.author === mod.auth.pubkey)) await owner.files.remove(server, channel, f);
  await settled('before-denial.txt plan.txt');

  const plan = (await listed()).find((f) => f.name === 'plan.txt') || { id: F.newFileId(), author: ana.auth.pubkey };
  eve.pool.publish(await eve.auth.sign(await F.removeTemplate({ server, channel, id: plan.id, author: plan.author })));
  await crafted(eve, { name: 'renamed-by-eve.txt', id: plan.id });
  await pause(800);
  const kept = (await names()) === 'before-denial.txt plan.txt';
  const eveRemove = await listed(eve).then((l) => eve.files.remove(server, channel, l.find((f) => f.name === 'plan.txt'))).then(() => '', (e) => e.message);
  const eveRename = await listed(eve).then((l) => eve.files.rename(server, channel, l.find((f) => f.name === 'plan.txt'), 'mine now')).then(() => '', (e) => e.message);
  const act = (done) => done.catch((e) => console.log('note  ' + e.message));
  await act(listed(ana).then((l) => ana.files.rename(server, channel, l.find((f) => f.name === 'plan.txt'), 'plan-two.txt')));
  const renamed = await settled('before-denial.txt plan-two.txt');
  await ana.files.add({ serverId: server, channelId: channel, file: text('spare.txt', 'spare') });
  await settled('before-denial.txt plan-two.txt spare.txt', ana);
  await act(listed(ana).then((l) => ana.files.remove(server, channel, l.find((f) => f.name === 'spare.txt'))));
  const ownGone = await settled('before-denial.txt plan-two.txt');
  await settled('before-denial.txt plan-two.txt', mod);
  await act(listed(mod).then((l) => mod.files.remove(server, channel, l.find((f) => f.name === 'before-denial.txt'))));
  const modGone = await settled('plan-two.txt');
  await pause(500);
  const log = (await owner.audit.read(server)).entries.filter((e) => e.type === 'file-removed' && e.by === mod.auth.pubkey);
  check('file-remove removal and rename only by the author or someone who may remove, and a moderator removal is recorded', kept && /may not remove/.test(eveRemove) && /only whoever added/.test(eveRename) && renamed && ownGone && modGone && log.filter((e) => e.detail === 'before-denial.txt').length === 1, 'stranger ignored ' + kept + ', rename ' + renamed + ', own removal ' + ownGone + ', moderator ' + modGone + ', audit entries ' + log.length);

  await crafted(ana, { name: 'moved.txt', channelId: channel, tagChannel: other });
  ana.pool.publish(await ana.auth.sign({ ...(await F.removeTemplate({ server, channel: other, id: plan.id, author: plan.author })), tags: [['d', 'zellous-file-remove:' + server + ':' + plan.id + ':' + plan.author], ['s', server], ['t', await F.filesTag(server, channel)]] }));
  await ana.files.add({ serverId: server, channelId: other, file: text('there.txt', 'there') });
  const there = await settled('there.txt', reader, other);
  await pause(400);
  check('file-replay a record of one channel is not listed in, and does not remove from, another', there && (await names(reader, other)) === 'there.txt' && (await names()).includes('plan-two.txt'), 'other channel: ' + (await names(reader, other)) + '; first: ' + (await names()));

  await settled('plan-two.txt', kim);
  const current = (await listed()).find((f) => f.name === 'plan-two.txt');
  await crafted(kim, { name: 'kims-version.txt', replaces: current.id, at: Math.floor(Date.now() / 1000) + 2 });
  const beside = await settled('kims-version.txt plan-two.txt');
  const stayed = (await listed()).find((f) => f.name === 'plan-two.txt')?.versions.length === 0;
  await ana.files.add({ serverId: server, channelId: channel, file: text('plan-three.txt', 'third plan'), replaces: current.id });
  const versioned = await settled('kims-version.txt plan-three.txt');
  const chain = (await listed()).find((f) => f.name === 'plan-three.txt')?.versions.map((v) => v.name).join();
  check('file-version a version replaces a file only for its author or a remover', beside && stayed && versioned && chain === 'plan-two.txt', 'beside ' + beside + ', mine stayed ' + stayed + ', own version chain: ' + chain);

  const latest = (await listed()).find((f) => f.name === 'plan-three.txt') || { urls: [base + '/none'], sha256: '0'.repeat(64) };
  const good = await reader.files.bytes(latest).then((b) => Buffer.from(b).toString(), (e) => e.code);
  blobs.set(latest.sha256, Buffer.from('something else entirely'));
  const swapped = await reader.files.bytes(latest).then((b) => 'gave ' + b.length + ' bytes', (e) => e.code);
  blobs.delete(latest.sha256);
  const gone = await reader.files.bytes(latest).then(() => 'gave bytes', (e) => e.code);
  check('file-bytes the bytes shared are given, different ones and missing ones are not', good === 'third plan' && swapped === 'different' && gone === 'gone', [good, swapped, gone].join(' / '));

  const MANY = 1203;
  const now = Math.floor(Date.now() / 1000);
  await owner.channels.create('archive', 'text');
  const archive = owner.channels.channels.find((c) => c.name === 'archive').id;
  for (let i = 0; i < MANY; i++) await crafted(owner, { name: 'f' + String(i).padStart(4, '0') + '.txt', channelId: archive, at: now - MANY + i });
  await until(() => relay.events.length > MANY, 20000);
  const late = person();
  await until(() => late.pool.connectedCount() === 1);
  await late.servers.join(server, { name: 'File house' });
  await pause(800);
  const all = await late.files.list(server, archive);
  check('file-page a list longer than one relay answer is read to the end', all.length === MANY && all[0].name === 'f' + (MANY - 1) + '.txt', all.length + ' of ' + MANY);
} catch (e) {
  check('file-run reached the end', false, String(e?.stack || e).split('\n').slice(0, 3).join(' | '));
}
for (const w of clients) w.pool.disconnect?.();
relay.close?.();
fileServer.close();
console.log(failed.length ? 'FILES_FAIL ' + failed.length : 'FILES_OK');
process.exit(failed.length ? 1 : 0);
