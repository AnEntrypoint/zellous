import path from 'node:path';
import { existsSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

// File stores as pure functions with real keys: pairing, grants, who may issue one, who may deposit and fetch, the
// record that names a store, and the audit entries read back. With a sharesies checkout (SHARESIES_DIR) their own
// pairing answer and grant reader are run against ours.
const dir = path.resolve(process.env.WIREWEAVE_DIR || new URL('../../../wireweave', import.meta.url).pathname);
const peer = path.resolve(process.env.SHARESIES_DIR || new URL('../../../sharesies', import.meta.url).pathname);
if (process.argv.includes('--red')) {
  const { mutated, redRun } = await import('./term-rig.mjs');
  const { rmSync } = await import('node:fs');
  const S = 'src/policy/stores.js';
  const cases = [
    ['with extra fields read from a pairing answer', ['src/store-pairing.js', "if (Object.keys(c).some((k) => !FIELDS.includes(k)) || ", 'if ('], 'store-pair'],
    ['with anyone allowed to issue', [S, "if (author === key || !decide({ state, subject: author, permission: 'cap-host:store', now }).allow) continue;", 'if (author === key) continue;'], 'store-issue', [S, "['cap-host:store', 'view', 'upload'].every((permission) => decide({ state, subject: issuer, permission, channel, now }).allow);", 'true;']],
    ['without the issuer being able to upload there', [S, "['cap-host:store', 'view', 'upload'].every", "['cap-host:store'].every"], 'store-issuer'],
    ['without revocation above', [S, '|| positionOf(state, grant.by) < positionOf(state, s.by)', ''], 'store-revoked-above'],
    ['with a banned store served', [S, '!g.revoked && !ended(g) && !state.banned.has(key)', '!g.revoked && !ended(g)'], 'store-ban'],
    ['with any admin\u2019s grant given to the program', [S, '(!issuer || g.by === issuer)', 'true'], 'store-own'],
    ['with deposit open to anyone', [S, '&& grant.mayDeposit && named(grant, state, subject)', ''], 'store-take'],
    ['with serving open to people who cannot view', [S, "return !!grant && grant.channels.includes(channel) && decide({ state, subject, permission: 'view', channel, now: options.now }).allow;", 'return !!grant && grant.channels.includes(channel);'], 'store-serve'],
    ['with a private channel\u2019s id admitted', [S, 'const PRIVATE_ID = /^[0-9a-f]{32}$/;', 'const PRIVATE_ID = /^pv-/;'], 'store-bounds'],
    ['with sizes unbounded', [S, '!count(body.perFile, 1, STORE_FILE_MAX) || ', ''], 'store-bounds'],
    ['with a record needing a public address', ['src/files.js', 'if ((!urls.length && !stores.length) || refused(event)) continue;', 'if (!urls.length || refused(event)) continue;'], 'store-record'],
    ['with audit entries taken from any key', ['src/audit.js', 'if (!state.stores.has(event.pubkey)) { unreadable++; continue; }', ''], 'store-audit'],
  ];
  let ok = true;
  for (const [name, change, expect, ...more] of cases) {
    const broken = mutated(dir, [change, ...more]);
    ok = redRun(process.argv[1], { name, env: { WIREWEAVE_DIR: broken, SHARESIES_DIR: '/nowhere' }, expect }) && ok;
    rmSync(broken, { recursive: true, force: true });
  }
  console.log(ok ? 'STORE_RED_OK ' + cases.length : 'STORE_RED_FAIL');
  process.exit(ok ? 0 : 1);
}

const load = (file) => import(pathToFileURL(dir + '/' + file).href);
const NT = await load('node_modules/nostr-tools/lib/esm/pure.js');
const P = await load('src/policy/index.js');
const SP = await load('src/store-pairing.js');
const F = await load('src/files.js');
const { createPairing } = await load('src/capabilities/index.js');
const { Audit } = await load('src/audit.js');
const { dtag } = await load('src/dtag.js');

const NOW = Date.now();
const T = Math.floor(NOW / 1000);
const person = () => { const sk = NT.generateSecretKey(); return { sk, pk: NT.getPublicKey(sk) }; };
const who = Object.fromEntries(['owner', 'admin', 'mod', 'ana', 'ben', 'keeper', 'store', 'other'].map((n) => [n, person()]));
const server = who.owner.pk + ':stores';
const sign = (name, template) => NT.finalizeEvent(template, who[name].sk);
const verify = (e) => NT.verifyEvent(JSON.parse(JSON.stringify(e)));
const policy = (name, d, body, at = T - 9000) => sign(name, { kind: 30078, created_at: at, tags: [['d', d], ['s', server]], content: JSON.stringify(body) });
const base = [
  policy('owner', dtag('member', server, who.admin.pk), { roles: ['admin'] }),
  policy('owner', dtag('member', server, who.mod.pk), { roles: ['moderator'] }),
  policy('owner', dtag('role', server, 'keepers'), { name: 'Keepers', position: 100, allow: ['cap-host:store'] }, T - 9100),
  policy('owner', dtag('member', server, who.keeper.pk), { roles: ['keepers'] }),
  policy('owner', dtag('override', server, 'news', 'everyone'), { deny: ['upload'] }),
  policy('owner', dtag('override', server, 'news', 'admin'), { allow: ['upload'] }),
  policy('owner', dtag('override', server, 'staff', 'everyone'), { deny: ['view'] }),
];
const stateOf = (events, now = NOW) => P.resolve({ events, server, now, verify });
const clean = stateOf(base);
const grant = (issuer, over = {}, at = T - 3000, state = clean) => sign(issuer, P.storeGrantTemplate({ state, issuer: who[issuer].pk, server, store: who.store.pk, name: 'Shelf', channels: ['general', 'news'], lasts: 3600, now: at * 1000, ...over }));
const live = (state, issuer = null, now = NOW) => P.storeGrant(state, who.store.pk, { issuer: issuer && who[issuer].pk, now });
const raw = (issuer, body, at = T - 3000) => sign(issuer, { kind: 30078, created_at: at, tags: [['d', dtag('store', server, who.store.pk)], ['s', server], ['r', who.store.pk], ['t', P.STORE_TAG]], content: JSON.stringify(body) });

const failed = [];
const check = (name, ok, detail = '') => { console.log((ok ? 'ok    ' : 'FAIL  ') + name + (detail ? '  ' + detail : '')); if (!ok) failed.push(name); };
const refusal = (fn) => { try { fn(); return ''; } catch (e) { return e.message; } };

const words = Array.from({ length: 2048 }, (_, i) => 'w' + i);
const pairing = await createPairing({ user: who.admin.pk, relays: ['wss://a.example'], now: NOW, encodeBytes: (p, b) => p + Buffer.from(b).toString('hex') });
const answer = async (extra = {}, tags = []) => {
  const template = await SP.storePairAnswer({ host: who.store.pk, name: 'Shelf', nonce: pairing.nonce, user: pairing.user, expiry: pairing.expiry, id: pairing.id, now: NOW });
  return sign('store', { ...template, tags: [...template.tags, ...tags], content: JSON.stringify({ ...JSON.parse(template.content), ...extra }) });
};
const read = async (event) => SP.readStoreAnswer(event, pairing, { now: NOW, verify, words });
const good = await read(await answer());
const bad = [await read(await answer({ token: 'f'.repeat(64) })), await read(await answer({ name: 'Server Admin' })), await read(await answer({ cap: 'bot' })), await read(await answer({}, [['token', 'x']])), await read(await answer({ name: 'Other shelf' }))];
check('store-pair a store that read the code is answered with its key, name and six words, and nothing else is read', good.reason === 'ok' && good.answer.offer.host === who.store.pk && good.answer.fingerprint.length === 6 && bad.every((r) => !r.answer), bad.map((r) => r.reason).join(' | '));

const g = grant('admin');
const on = stateOf([...base, g]);
const got = live(on);
check('store-grant the grant names channels, budgets, who may deposit and who gave it', got?.by === who.admin.pk && got.mayDeposit && got.channels.join() === 'general,news' && got.perFile === P.STORE_FILE_MAX && on.stores.get(who.store.pk).name === 'Shelf', JSON.stringify(got?.channels));
const body = JSON.parse(g.content);
const hidden = (await load('src/private.js')).newChannelId();
const outOfBounds = [{ perFile: P.STORE_FILE_MAX + 1 }, { total: P.STORE_TOTAL_MAX + 1 }, { exp: T + P.STORE_MAX_S + 999 }, { scopes: ['deposit'] }, { channels: [] }, { channels: [hidden] }];
const accepted = outOfBounds.filter((over) => live(stateOf([...base, raw('admin', { ...body, ...over })])));
const refusedHere = [refusal(() => grant('admin', { perFile: P.STORE_FILE_MAX + 1 })), refusal(() => grant('admin', { channels: [hidden] })), refusal(() => grant('admin', { name: 'moderator' })), refusal(() => grant('admin', { store: who.mod.pk }))];
check('store-bounds a grant out of bounds, for a private channel or for a key with a role is neither written nor read', !accepted.length && refusedHere.every(Boolean), accepted.map((o) => JSON.stringify(o)).join(' ') || refusedHere.join(' | '));
const strangers = [stateOf([...base, raw('mod', body)]), stateOf([...base, raw('other', body)]), stateOf([...base, raw('store', body)])];
check('store-issue only a holder of the permission issues, a custom role with it included', strangers.every((s) => !live(s)) && !!live(stateOf([...base, grant('keeper', { channels: ['general'] })])), strangers.map((s) => String(!!live(s))).join());
const narrow = live(stateOf([...base, raw('keeper', body)]));
const demoted = stateOf([...base, g, policy('owner', dtag('member', server, who.admin.pk), { roles: [] }, T - 50)]);
check('store-issuer a grant covers only channels its issuer may upload to, and stops when the issuer loses the role', narrow?.channels.join() === 'general' && !live(demoted), (narrow?.channels.join() || 'none') + ' | demoted ' + !!live(demoted));
const stopped = sign('admin', P.storeRevokeTemplate({ server, store: who.store.pk, previous: body, now: (T - 500) * 1000 }));
const ownerStop = sign('owner', P.storeRevokeTemplate({ server, store: who.store.pk, previous: null, now: (T - 400) * 1000 }));
check('store-revoked a removal ends it', !live(stateOf([...base, stopped])) && !live(stateOf([...base, g, ownerStop])) && stateOf([...base, stopped]).stores.get(who.store.pk).removed);
const again = grant('admin', {}, T - 300);
check('store-revoked-above the owner\u2019s removal holds against a later grant by someone ranking lower', !live(stateOf([...base, ownerStop, again])) && !!live(stateOf([...base, ownerStop, grant('owner', {}, T - 200)])));
const kicked = stateOf([...base, g, policy('admin', dtag('srvkick', server, who.store.pk), { action: 'kick' }, T - 600)]);
const banned = stateOf([...base, g, policy('owner', dtag('ban', server, who.store.pk), { action: 'ban' }, T - 600)]);
const lapsed = live(on, null, NOW + 7200000);
check('store-ban a banned or kicked store and an ended grant serve nothing', !live(banned) && !live(kicked) && !lapsed, 'banned ' + !!live(banned) + ', kicked ' + !!live(kicked) + ', lapsed ' + !!lapsed);
const two = stateOf([...base, g, grant('owner', { channels: ['general'] }, T - 100)]);
check('store-own the program asks for the grant of the admin who paired it and gets no other', live(two)?.by === who.owner.pk && live(two, 'admin')?.by === who.admin.pk && !live(on, 'owner'), live(on, 'owner') ? 'another admin\u2019s grant was given' : '');

const at = { now: NOW };
const take = (state, name, channel) => P.storeMayTake(state, who.store.pk, who[name].pk, channel, at);
const serve = (state, name, channel) => P.storeMayServe(state, who.store.pk, who[name].pk, channel, at);
const only = stateOf([...base, grant('admin', { deposit: { server: false, users: [who.ana.pk], roles: ['keepers'] } })]);
const readOnly = stateOf([...base, grant('admin', { deposits: false })]);
const muted = stateOf([...base, g, policy('mod', dtag('timeout', server, who.ana.pk), { expiry: T + 3600 })]);
check('store-take deposits follow the grant and the person\u2019s own right to add there', take(on, 'ana', 'general') && !take(on, 'ana', 'news') && take(only, 'ana', 'general') && take(only, 'keeper', 'general') && !take(only, 'ben', 'general') && !take(readOnly, 'ana', 'general') && !take(muted, 'ana', 'general') && !take(on, 'ana', 'other-channel'));
const hiddenState = stateOf([...base, grant('owner', { channels: ['staff'] })]);
check('store-serve a file is served only in a named channel to someone who can view it', serve(on, 'ben', 'news') && serve(readOnly, 'ben', 'general') && !serve(on, 'ben', 'other-channel') && !serve(hiddenState, 'ben', 'staff') && serve(hiddenState, 'owner', 'staff') && !serve(hiddenState, 'admin', 'staff'));

const hash = 'a'.repeat(64);
const template = await F.fileTemplate({ server, channel: 'general', id: '1'.repeat(32), name: 'map.png', size: 4, sha256: hash, urls: [], stores: [who.store.pk, 'junk', who.store.pk] });
const listed = await F.readFiles({ events: [sign('ana', template)], server, channel: 'general', verify, refused: () => false, mayRemove: () => false, isStaff: () => false });
const nothing = await F.fileTemplate({ server, channel: 'general', id: '2'.repeat(32), name: 'x', size: 4, sha256: hash, urls: [], stores: ['junk'] }).then(() => 'written', (e) => e.message);
check('store-record a record naming a store and no public address is listed, and junk keys are dropped', listed.length === 1 && !listed[0].urls.length && listed[0].stores.join() === who.store.pk && /no address/.test(nothing), JSON.stringify(listed[0]?.stores) + ' ' + nothing);

const entry = (name, type, extra) => sign(name, { kind: 4400, created_at: T - 10, tags: [['s', server]], content: JSON.stringify({ zellous: 'audit', v: 1, to: { [who.owner.pk]: JSON.stringify({ zellous: 'audit', v: 1, type, at: T - 10, ...extra }) } }) });
const logged = [entry('store', 'store-deposit', { entries: [{ sha256: hash, size: 4, subject: who.ana.pk, path: '/etc' }, { sha256: 'no', size: 1 }], note: 'words' }), entry('other', 'store-refused', { count: 9 })];
const audit = new Audit({ relayPool: {}, auth: { pubkey: who.owner.pk }, policy: { state: () => on, decide: () => ({ allow: true }) }, nostrTools: NT });
audit._open = async (sender, text) => text;
audit._fetch = async (filters) => (filters[0].kinds[0] === 4400 ? logged : []);
const book = await audit.read(server);
check('store-audit entries are taken only from a store\u2019s key, with hashes, sizes and who, and nothing else', book.entries.length === 1 && book.unreadable === 1 && JSON.stringify(book.entries[0].files) === JSON.stringify([{ sha256: hash, size: 4, subject: who.ana.pk }]) && !('note' in book.entries[0]), JSON.stringify(book.entries.map((e) => e.type)) + ' unreadable ' + book.unreadable);

if (existsSync(peer + '/src/store/pair.js')) {
  const theirs = await import(pathToFileURL(peer + '/src/store/pair.js').href);
  const reader = await import(pathToFileURL(peer + '/src/store/grant.js').href);
  const answered = await theirs.storeAnswer({ key: who.store.sk, name: 'Shelf', code: { nonce: pairing.nonce, user: pairing.user, expiry: pairing.expiry }, now: () => NOW });
  const { wordlist } = await import(pathToFileURL(peer + '/node_modules/@scure/bip39/wordlists/english.js').href);
  const theirsRead = await SP.readStoreAnswer(answered.event, pairing, { now: NOW, verify, words: wordlist });
  check('store-peer the sharesies store\u2019s own answer is read and its six words match', theirsRead.reason === 'ok' && theirsRead.answer.offer.host === who.store.pk && theirsRead.answer.fingerprint.join(' ') === answered.fingerprint.join(' '), theirsRead.reason);
  const theirGrant = reader.readStoreGrant({ events: [...base, g], server, store: who.store.pk, admin: who.admin.pk, state: on, now: NOW, verify });
  check('store-peer-grant the sharesies reader takes the grant we write, with the same channels and budgets', theirGrant.reason === 'ok' && theirGrant.grant.channels.join() === got.channels.join() && theirGrant.grant.perPerson === got.perPerson && theirGrant.grant.mayDeposit, theirGrant.reason);
} else console.log('skip  store-peer: no sharesies checkout at ' + peer);

console.log(failed.length ? 'STORE_VECTORS_FAIL ' + failed.length : 'STORE_VECTORS_OK');
process.exit(failed.length ? 1 : 0);
