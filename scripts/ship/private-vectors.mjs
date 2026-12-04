import path from 'node:path';
import { pathToFileURL } from 'node:url';

// Encrypted private channels: keys, wraps and the reading rule as pure functions, with real keys and real NIP-44.
const dir = path.resolve(process.env.WIREWEAVE_DIR || new URL('../../../wireweave', import.meta.url).pathname);
if (process.argv.includes('--red')) {
  const { mutated, redRun } = await import('./term-rig.mjs');
  const { rmSync } = await import('node:fs');
  const cases = [
    ['with anyone allowed to hand out keys', ['src/private.js', 'if (!mayManageKeys(state, event.pubkey, channel) || !verify(event)) continue;\n    (byN', 'if (!verify(event)) continue;\n    (byN'], 'priv-forge'],
    ['without the commitment check', ['src/private.js', 'if (await commitOf(key) !== epoch.commit)', 'if (false)'], 'priv-split'],
    ['without the channel check inside the ciphertext', ['src/private.js', "if (body.server !== server || body.channel !== channel || body.n !== found.n) return no('replay');", ''], 'priv-replay'],
    ['without the epoch window', ['src/private.js', '(next && event.created_at > next.made + EPOCH_SKEW_S)', 'false'], 'priv-ghost'],
    ['with the bridge given what everyone has', ['src/policy/resolve.js', 'if (held.some((r) => r.id === BRIDGE)) return new Set(BUILTIN_ROLES.bridge.allow);', ''], 'priv-bridge'],
    ['without the removed check before sending', ['src/private.js', "return no('waiting-new-keys');\n  if (seconds", "return { ok: true, why: 'ok', n: latest.n };\n  if (seconds"], 'priv-stale'],
    ['without the health rule', ['src/private.js', "if (!healthy) return no('policy-unreadable');", ''], 'priv-health'],
    ['without finding the own wrap first', ['src/private.js', 'own.has(b) - own.has(a) || ', ''], 'priv-lookup'],
    ['with the recipient named on the wrap', ['src/private.js', "['t', await wrapsTag(server, channel, n)]], await cipher", "['t', await wrapsTag(server, channel, n)], ['p', recipient]], await cipher"], 'priv-tags'],
  ];
  let ok = true;
  for (const [name, change, expect] of cases) {
    const broken = mutated(dir, [change]);
    ok = redRun(process.argv[1], { name, env: { WIREWEAVE_DIR: broken }, expect }) && ok;
    rmSync(broken, { recursive: true, force: true });
  }
  console.log(ok ? 'PRIVATE_RED_OK ' + cases.length : 'PRIVATE_RED_FAIL');
  process.exit(ok ? 0 : 1);
}

const load = (file) => import(pathToFileURL(dir + '/' + file).href);
const NT = { ...(await load('node_modules/nostr-tools/lib/esm/pure.js')), nip44: await load('node_modules/nostr-tools/lib/esm/nip44.js') };
const P = await load('src/private.js');
const { resolve } = await load('src/policy/resolve.js');
const { dtag } = await load('src/dtag.js');

const NOW = 1_800_000_000_000;
const T = NOW / 1000;
const person = () => { const sk = NT.generateSecretKey(); return { sk, pk: NT.getPublicKey(sk) }; };
const who = Object.fromEntries(['owner', 'admin', 'ana', 'ben', 'cy', 'eve', 'bridge'].map((n) => [n, person()]));
const server = who.owner.pk + ':private';
const channel = P.newChannelId();
const other = P.newChannelId();
const sign = (name, template) => NT.finalizeEvent(template, (who[name] || name).sk);
const policy = (name, d, body, at = T - 5000) => sign(name, { kind: 30078, created_at: at, tags: [['d', d], ['s', server]], content: JSON.stringify(body) });
const cipherOf = (identity) => P.localCipher({ nostrTools: NT, secretKey: identity.sk });
// What an outside signer offers: encrypt and decrypt, no way to name a wrap in advance.
const signerOf = (identity) => { const c = cipherOf(identity); return { encrypt: c.encrypt, decrypt: c.decrypt }; };
const verify = (e) => NT.verifyEvent(JSON.parse(JSON.stringify(e)));

const roles = [
  policy('owner', dtag('role', server, 'inner'), { name: 'Inner', position: 100, allow: [] }),
  policy('owner', dtag('member', server, who.admin.pk), { roles: ['admin'] }),
  policy('owner', dtag('member', server, who.bridge.pk), { roles: ['bridge'] }),
  ...['ana', 'ben', 'cy'].map((n) => policy('owner', dtag('member', server, who[n].pk), { roles: ['inner'] })),
  ...[channel, other].flatMap((id) => [
    policy('owner', dtag('override', server, id, 'everyone'), { deny: ['view'] }),
    policy('owner', dtag('override', server, id, 'inner'), { allow: ['view'] }),
    policy('owner', dtag('override', server, id, 'admin'), { allow: ['view'] }),
  ]),
];
const stateOf = (events) => resolve({ events, server, now: NOW, verify });
const before = stateOf(roles);
// Ben loses the role at T - 1000.
const after = stateOf([...roles, policy('owner', dtag('member', server, who.ben.pk), { roles: [] }, T - 1000)]);
const candidates = Object.values(who).map((p) => p.pk).filter((p) => p !== who.eve.pk);

const failed = [];
const check = (name, ok, detail = '') => { console.log((ok ? 'ok    ' : 'FAIL  ') + name + (detail ? '  ' + detail : '')); if (!ok) failed.push(name); };
const rejects = async (fn) => fn().then(() => '', (e) => e.message);

const secrets = { name: 'sekrit-plans', topic: 'nobody else may read this', text: 'the meeting moved to the cellar' };
const wraps = async (issuer, n, key, list, state, extra = {}) => Promise.all(list.map(async (recipient) => sign(issuer, await P.wrapTemplate({ server, channel, n, key, recipient, name: secrets.name, topic: secrets.topic, state, cipher: cipherOf(who[issuer]), now: NOW, ...extra }))));
const epoch = async (issuer, n, key, roster, made, id = channel) => sign(issuer, await P.epochTemplate({ server, channel: id, n, key, roster, reason: 'test', made, nostrTools: NT }));
const read = async (identity, events, state, id = channel) => {
  const epochs = await P.readEpochs({ events, server, channel: id, state, verify });
  return { epochs, ...await P.openWraps({ events, epochs, server, channel: id, state, cipher: cipherOf(identity), verify }) };
};

const first = P.keyPlan({ epochs: new Map(), held: new Map(), state: before, channel, candidates, nostrTools: NT, now: NOW });
check('priv-recipients only the owner, admins and role holders are given keys', first.rotate === 'first' && first.wrap.sort().join() === ['owner', 'admin', 'ana', 'ben', 'cy'].map((n) => who[n].pk).sort().join(), first.wrap.length + ' recipients');
const key1 = P.newEpochKey();
const e1 = await epoch('owner', 1, key1, first.wrap, T - 4000);
const w1 = await wraps('owner', 1, key1, first.wrap, before);
const ana = await read(who.ana, [e1, ...w1], before);
const eve = await read(who.eve, [e1, ...w1], before);
check('priv-join a member opens the key, a stranger opens nothing', ana.held.get(1)?.key === key1 && ana.held.get(1).name === secrets.name && !eve.held.size, 'member ' + ana.held.size + ', stranger ' + eve.held.size);

const said = async (name, key, n, at, text = secrets.text, id = channel) => sign(name, await P.messageTemplate({ server, channel: id, n, key, text, nostrTools: NT, now: at * 1000 }));
const open = (event, r, state, id = channel) => P.openMessage({ event, epochs: r.epochs, held: r.held, server, channel: id, state, nostrTools: NT, verify });
const m1 = await said('ben', key1, 1, T - 3000);
check('priv-read a member reads what another posted', (await open(m1, ana, before)).body?.text === secrets.text);
const stored = JSON.stringify([e1, ...w1, m1]);
check('priv-plain no key, name, topic or text is readable in any record', ![secrets.name, secrets.topic, secrets.text, key1].some((s) => stored.includes(s)), stored.length + ' bytes searched');
check('priv-tags wraps carry no recipient: one shared channel-epoch tag, a random name each, no p tag', w1.every((w) => !w.tags.some((t) => t[0] === 'p' || t.some((v) => candidates.some((c) => v.includes(c))))) && new Set(w1.map((w) => w.tags[1][1])).size === 1 && new Set(w1.map((w) => w.tags[0][1])).size === w1.length);

const counted = async (identity, cipher) => {
  let calls = 0;
  const epochs = await P.readEpochs({ events: [e1], server, channel, state: before, verify });
  const found = await P.openWraps({ events: w1, epochs, server, channel, state: before, cipher: { ...cipher(identity), decrypt: (...a) => { calls++; return cipher(identity).decrypt(...a); } }, verify });
  return { calls, got: found.held.get(1)?.key === key1 };
};
const direct = await Promise.all(['admin', 'ana', 'ben', 'cy'].map((n) => counted(who[n], cipherOf)));
const filters = await P.ownWrapFilters({ server, channel, n: 1, distributors: [who.owner.pk], cipher: cipherOf(who.cy) });
const asked = w1.filter((w) => filters[0]['#d'].includes(w.tags[0][1]));
check('priv-lookup with local keys a member asks for one record and decrypts only it', direct.every((r) => r.got && r.calls === 1) && asked.length === 1, 'decryptions ' + direct.map((r) => r.calls).join() + ', records asked for ' + asked.length);
const signed = await wraps('owner', 1, key1, first.wrap, before, { cipher: signerOf(who.owner) });
const viaSigner = await P.openWraps({ events: signed, epochs: ana.epochs, server, channel, state: before, cipher: signerOf(who.ana), verify });
check('priv-signer an outside signer finds its wrap by trying, and asks for none by name', viaSigner.held.get(1)?.key === key1 && !(await P.ownWrapFilters({ server, channel, n: 1, distributors: [who.owner.pk], cipher: signerOf(who.ana) })).length);

const fake = P.newEpochKey();
const forged = await epoch('ana', 2, fake, first.wrap, T - 2000);
const forgedWrap = sign('ana', { ...(await P.wrapTemplate({ server, channel, n: 1, key: fake, recipient: who.cy.pk, state: before, cipher: cipherOf(who.ana), now: NOW + 5000 })) });
const cy = await read(who.cy, [e1, ...w1, forged, forgedWrap], before);
check('priv-forge an epoch or a wrap from someone without the permission is ignored', cy.epochs.size === 1 && cy.held.get(1)?.key === key1 && !cy.held.has(2), 'epochs ' + cy.epochs.size);

const splitKey = P.newEpochKey();
const split = await wraps('admin', 1, splitKey, [who.cy.pk], before, { now: NOW + 9000 });
const cySplit = await read(who.cy, [e1, ...w1, ...split], before);
check('priv-split a different key handed to one person does not match the commitment and is reported', cySplit.held.get(1)?.key === key1 && cySplit.rejected.some((r) => r.why === 'split' && r.from === who.admin.pk), JSON.stringify(cySplit.rejected.map((r) => r.why)));

const otherEpoch = await epoch('owner', 1, key1, first.wrap, T - 4000, other);
const elsewhere = await read(who.ana, [otherEpoch], before, other);
elsewhere.held.set(1, { key: key1 });
const replayed = sign('ben', { kind: P.PRIVATE_KIND, created_at: T - 2900, tags: m1.tags, content: m1.content });
const moved = await open(replayed, elsewhere, before, other);
check('priv-replay a ciphertext moved to another channel is refused', moved.why === 'replay', moved.why || 'shown');

const send = (r, state, identity, extra = {}) => P.sendCheck({ epochs: r.epochs, held: r.held, state, channel, me: identity.pk, healthy: true, nostrTools: NT, now: NOW, ...extra });
check('priv-send a current member may send', send(ana, before, who.ana).ok);
const stale = send(ana, after, who.ana);
check('priv-stale once a removal is seen, nobody sends under the old key', !stale.ok && stale.why === 'waiting-new-keys', stale.why);
check('priv-health with the policy unreadable nothing is sent', send(ana, before, who.ana, { healthy: false }).why === 'policy-unreadable');
check('priv-age a key older than 30 days waits for a new one', send(ana, before, who.ana, { now: NOW + 31 * 86400000 }).why === 'waiting-new-keys');

const anaAfter = await read(who.ana, [e1, ...w1], after);
const plan = P.keyPlan({ epochs: anaAfter.epochs, held: anaAfter.held, state: after, channel, candidates, nostrTools: NT, now: NOW });
check('priv-rotate a removal asks for a new key without the removed person', plan.rotate === 'removed' && plan.n === 2 && !plan.wrap.includes(who.ben.pk) && plan.wrap.includes(who.cy.pk), plan.rotate + ' ' + plan.wrap.length);
const key2 = P.newEpochKey();
const e2 = await epoch('owner', 2, key2, plan.wrap, T - 900);
const w2 = await wraps('owner', 2, key2, plan.wrap, after);
const all = [e1, ...w1, e2, ...w2];
const ben = await read(who.ben, all, after);
const cy2 = await read(who.cy, all, after);
const m2 = await said('cy', key2, 2, T - 800, 'after the removal');
check('priv-removed the removed member keeps the old key and cannot open what follows', ben.held.has(1) && !ben.held.has(2) && (await open(m2, ben, after)).why === 'no-key' && (await open(m2, cy2, after)).ok, 'removed holds ' + [...ben.held.keys()].join());
check('priv-resume after the rotation members send again', send(cy2, after, who.cy).ok && send(cy2, after, who.cy).n === 2);

const kicked = stateOf([...roles, policy('owner', dtag('mute', server, channel, who.ben.pk), { action: 'mute', channelId: channel, since: T - 100 }, T - 100)]);
const late = await said('cy', key1, 1, T - 700, 'posted with the old key');
const cyLate = await read(who.cy, all, after);
const ghost = await open(late, cyLate, after);
check('priv-ghost a post under the old key dated after the rotation is not shown', ghost.why === 'outside-epoch', ghost.why || 'shown');
const benLate = await open(await said('ben', key1, 1, T - 890, 'one last word'), cyLate, after);
check('priv-outsider a post from someone the rules no longer allow is not shown', benLate.why === 'not-allowed', benLate.why || 'shown');
const muted = await read(who.ana, [e1, ...w1], kicked);
check('priv-mute a muted member\u2019s earlier posts stay, later ones go', (await open(await said('ben', key1, 1, T - 200), muted, kicked)).ok && (await open(await said('ben', key1, 1, T - 50), muted, kicked)).why === 'not-allowed');

// A channel with no override at all, so everyone, the bridge's own role included, may see it.
const open3 = P.newChannelId();
const refused = await rejects(() => P.wrapTemplate({ server, channel: open3, n: 1, key: key1, recipient: who.bridge.pk, state: before, cipher: cipherOf(who.owner), now: NOW }));
const listedFor = P.recipientsFor({ state: before, channel: open3, candidates });
check('priv-bridge the bridge is never given a key, even where the rules would let it see the channel', /bridge is never given/.test(refused) && !listedFor.includes(who.bridge.pk) && listedFor.includes(who.ana.pk), refused || 'a key was wrapped for the bridge');

// A lost device with the key restored reads again from the relays alone; a lost key is a new person who must be let in again.
const restored = await read(who.ana, all, after);
check('priv-restore a member who restores their key on a new device opens every key again from the relays', [...restored.held.keys()].sort().join() === '1,2');
const fresh = person();
const readmitted = stateOf([...roles, policy('owner', dtag('member', server, fresh.pk), { roles: ['inner'] }, T - 20)]);
const nothing = await read(fresh, all, readmitted);
const current = P.keyPlan({ epochs: restored.epochs, held: restored.held, state: readmitted, channel, candidates: [...candidates.filter((p) => p !== who.ben.pk), fresh.pk], nostrTools: NT, now: NOW, history: true });
const closed = P.keyPlan({ epochs: restored.epochs, held: restored.held, state: readmitted, channel, candidates: [...candidates.filter((p) => p !== who.ben.pk), fresh.pk], nostrTools: NT, now: NOW });
check('priv-join-new-key with history off a newcomer asks for a new key, so the one in use stays closed to them', closed.rotate === 'joined' && closed.n === 3 && closed.wrap.includes(fresh.pk), closed.rotate + ' ' + closed.n);
const rewrap = sign('owner', await P.wrapTemplate({ server, channel, n: 2, key: key2, recipient: fresh.pk, state: readmitted, cipher: cipherOf(who.owner), now: NOW }));
const listed = await epoch('owner', 2, key2, [...plan.wrap, fresh.pk], T - 900);
const back = await read(fresh, [e1, ...w1, listed, ...w2, rewrap], readmitted);
check('priv-lost a member with a new key opens nothing until a distributor wraps again, and then only from the current key', !nothing.held.size && current.wrap.join() === fresh.pk && [...back.held.keys()].join() === '2' && P.rosterOf({ epoch: back.epochs.get(2), key: key2, nostrTools: NT }).includes(fresh.pk), 'before ' + nothing.held.size + ', after ' + [...back.held.keys()].join() + ', asked to wrap ' + current.wrap.length);
const history = sign('owner', await P.wrapTemplate({ server, channel, n: 2, key: key2, recipient: fresh.pk, earlier: [{ n: 1, key: key1 }], state: readmitted, cipher: cipherOf(who.owner), now: NOW + 1000 }));
const told = await read(fresh, [e1, listed, history], readmitted);
check('priv-history earlier keys come only when the distributor includes them, and each must match its commitment', [...told.held.keys()].sort().join() === '1,2');

const crowd = Array.from({ length: P.MAX_RECIPIENTS + 1 }, () => person().pk);
const open2 = stateOf(roles.filter((e) => !e.tags[0][1].includes(':everyone')));
check('priv-limit more than ' + P.MAX_RECIPIENTS + ' people is refused', await rejects(async () => P.recipientsFor({ state: open2, channel, candidates: crowd })).then((m) => /at most 500/.test(m)));

console.log(failed.length ? 'PRIVATE_VECTORS_FAIL ' + failed.length : 'PRIVATE_VECTORS_OK');
process.exit(failed.length ? 1 : 0);
