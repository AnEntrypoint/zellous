import path from 'node:path';
import { pathToFileURL } from 'node:url';

// Bots as pure functions with real keys: pairing, grants, who may issue one, and what every reader then shows.
const dir = path.resolve(process.env.WIREWEAVE_DIR || new URL('../../../wireweave', import.meta.url).pathname);
if (process.argv.includes('--red')) {
  const { mutated, redRun } = await import('./term-rig.mjs');
  const { rmSync } = await import('node:fs');
  const B = 'src/policy/bots.js';
  const cases = [
    ['with the grant ignored when reading', [B, 'return (state.bots.get(key)?.windows || []).filter((w) => at >= w.from && at < w.to && line.some((id) => w.channels.includes(id)));', 'return [{ perMinute: 60, made: 0 }];'], 'bot-scope'],
    ['with grants that never end', [B, 'at >= w.from && at < w.to && ', 'at >= w.from && '], 'bot-expired'],
    ['without revocation', [B, 'const end = Math.min(Infinity, ...ends);', 'const end = Infinity;'], 'bot-revoked'],
    ['with anyone allowed to issue', [B, "if (author === key || !decide({ state, subject: author, permission: 'cap-host:bot', now }).allow) continue;", 'if (author === key) continue;'], ['src/policy/bots.js', "const channels = w.channels.filter((channel) => may(w.by, channel));", 'const channels = w.channels;'], 'bot-issue'],
    ['with a demoted issuer\u2019s bots kept', [B, "const channels = w.channels.filter((channel) => may(w.by, channel));", 'const channels = w.channels;'], 'bot-issuer'],
    ['without the per minute rule', [B, 'else if (times.length >= grant.perMinute) hidden.add(m.id);', ''], 'bot-rate'],
    ['with a bot treated as a member once its grant ends', ['src/policy/resolve.js', "if (state.bots.has(pubkey)) return new Set(BOT_BITS);", ''], 'bot-reach'],
    ['with any name accepted', [B, "if (RESERVED.some((word) => looks.includes(word))) return 'That name reads as staff';", ''], 'bot-name'],
    ['with names compared letter for letter', ['src/skeleton.js', ".split('').map((c) => CONFUSABLE[c] || c).join('')", ''], 'bot-lookalike'],
    ['with extra fields read from a pairing answer', ['src/bot-pairing.js', "return refuse('carries something a pairing answer may not');", ''], 'bot-token'],
    ['without the health rule', [B, '(goodAsOf === null || atSec <= goodAsOf) && ', ''], 'bot-health'],
    ['with one relay counted as enough', ['src/bans.js', 'const healthy = this.pool.connectedCount() >= quorum(total);', 'const healthy = this.pool.connectedCount() >= 1;'], 'bot-quorum'],
  ];
  let ok = true;
  for (const entry of cases) {
    const [name, ...rest] = entry;
    const expect = rest.pop();
    const broken = mutated(dir, rest);
    ok = redRun(process.argv[1], { name, env: { WIREWEAVE_DIR: broken }, expect }) && ok;
    rmSync(broken, { recursive: true, force: true });
  }
  console.log(ok ? 'BOT_RED_OK ' + cases.length : 'BOT_RED_FAIL');
  process.exit(ok ? 0 : 1);
}

const load = (file) => import(pathToFileURL(dir + '/' + file).href);
const NT = await load('node_modules/nostr-tools/lib/esm/pure.js');
const P = await load('src/policy/index.js');
const BP = await load('src/bot-pairing.js');
const { createPairing } = await load('src/capabilities/index.js');
const { Bans } = await load('src/bans.js');
const { mayHold } = await load('src/private.js');
const { dtag } = await load('src/dtag.js');

const NOW = Date.now();
const T = Math.floor(NOW / 1000);
const person = () => { const sk = NT.generateSecretKey(); return { sk, pk: NT.getPublicKey(sk) }; };
const who = Object.fromEntries(['owner', 'admin', 'mod', 'ana', 'bot', 'other'].map((n) => [n, person()]));
const server = who.owner.pk + ':bots';
const sign = (name, template) => NT.finalizeEvent(template, who[name].sk);
const verify = (e) => NT.verifyEvent(JSON.parse(JSON.stringify(e)));
const policy = (name, d, body, at = T - 9000) => sign(name, { kind: 30078, created_at: at, tags: [['d', d], ['s', server]], content: JSON.stringify(body) });
const base = [
  policy('owner', dtag('member', server, who.admin.pk), { roles: ['admin'] }),
  policy('owner', dtag('member', server, who.mod.pk), { roles: ['moderator'] }),
  policy('owner', dtag('override', server, 'news', 'everyone'), { deny: ['send'] }),
  policy('owner', dtag('override', server, 'news', 'admin'), { allow: ['send'] }),
];
const stateOf = (events, now = NOW) => P.resolve({ events, server, now, verify });
const clean = stateOf(base);
const grant = (issuer, over = {}, at = T - 3000, state = clean) => sign(issuer, P.botGrantTemplate({ state, issuer: who[issuer].pk, server, bot: who.bot.pk, name: 'Build robot', channels: ['news'], perMinute: 3, lasts: 3600, nonce: 'n' + at, now: at * 1000, ...over }));
const declared = sign('bot', P.botDeclaration({ server, bot: who.bot.pk, now: (T - 2990) * 1000 }));

const failed = [];
const check = (name, ok, detail = '') => { console.log((ok ? 'ok    ' : 'FAIL  ') + name + (detail ? '  ' + detail : '')); if (!ok) failed.push(name); };
const refusal = (fn) => { try { fn(); return ''; } catch (e) { return e.message; } };
const reader = (state, goodAsOf) => {
  const bans = new Bans({ relayPool: { subscribe() {}, unsubscribe() {}, publish() {} }, policy: { state: () => state, addEventListener() {}, decide: (s, subject, permission, o = {}) => P.decide({ state, subject, permission, channel: o.channel }) } });
  if (goodAsOf !== undefined) bans.goodAsOf = () => goodAsOf;
  return bans;
};
const shown = (state, at, channel = 'news', goodAsOf) => {
  const bans = reader(state, goodAsOf);
  const listed = !bans.tooSoon(server, channel, [{ id: 'x', userId: who.bot.pk, timestamp: at * 1000 }]).has('x');
  const counted = !bans.botRefuses(server, channel, who.bot.pk, at);
  if (listed !== counted) throw new Error('the list and the unread count disagree about a bot post');
  return listed;
};

const words = Array.from({ length: 2048 }, (_, i) => 'w' + i);
const pairing = await createPairing({ user: who.admin.pk, relays: ['wss://a.example'], now: NOW, encodeBytes: (p, b) => p + Buffer.from(b).toString('hex') });
const answer = async (extra = {}, tags = []) => {
  const template = await BP.botPairAnswer({ host: who.bot.pk, name: 'Build robot', nonce: pairing.nonce, user: pairing.user, expiry: pairing.expiry, id: pairing.id, now: NOW });
  return sign('bot', { ...template, tags: [...template.tags, ...tags], content: JSON.stringify({ ...JSON.parse(template.content), ...extra }) });
};
const read = async (event) => BP.readBotAnswer(event, pairing, { now: NOW, verify, words });
const good = await read(await answer());
check('bot-pair a program that read the code is answered with its key, name and six words', good.reason === 'ok' && good.answer.offer.host === who.bot.pk && good.answer.fingerprint.length === 6, good.reason);
const leaky = [await read(await answer({ token: 'f'.repeat(64) })), await read(await answer({ url: 'http://127.0.0.1:9/hook/abc' })), await read(await answer({}, [['token', 'x']]))];
check('bot-token an answer carrying a token, an address or anything else is refused unread', leaky.every((r) => !r.answer && /may not/.test(r.reason)), leaky.map((r) => r.reason).join(' | '));

const g = grant('admin');
const live = stateOf([...base, g, declared]);
check('bot-grant the grant makes a labelled bot with its issuer', live.bots.get(who.bot.pk)?.name === 'Build robot' && live.bots.get(who.bot.pk).issuer === who.admin.pk);
check('bot-post it posts in its channel, even one closed to everyone', shown(live, T - 100));
check('bot-scope it is hidden in every other channel, and before the grant', !shown(live, T - 100, 'general') && !shown(live, T - 4000), 'other channel ' + shown(live, T - 100, 'general') + ', before ' + shown(live, T - 4000));
const reach = ['react', 'upload', 'mention-everyone', 'invite', 'thread', 'manage-messages', 'kick', 'ban'].filter((permission) => P.decide({ state: live, subject: who.bot.pk, permission, channel: 'general' }).allow);
const over = stateOf([...base, g, declared, policy('owner', dtag('override', server, 'news', who.bot.pk), { allow: ['upload', 'mention-everyone'] }), policy('owner', dtag('member', server, who.bot.pk), { roles: ['admin'] })]);
check('bot-reach it can do nothing but post, whatever role or override it is given', !reach.length && !P.decide({ state: over, subject: who.bot.pk, permission: 'upload', channel: 'news' }).allow && !over.members.has(who.bot.pk) && !mayHold(over, who.bot.pk, 'news'), reach.join() || 'role ' + (over.members.get(who.bot.pk) || 'none'));
const later = stateOf([...base, g, declared], NOW + 7200000);
check('bot-expired after its end nothing more is shown, and what it said before stays', !shown(later, T - 3000 + 3601) && shown(later, T - 100) && later.bots.has(who.bot.pk));
const stopped = sign('admin', P.botRevokeTemplate({ server, bot: who.bot.pk, previous: JSON.parse(g.content), now: (T - 500) * 1000 }));
const gone = stateOf([...base, stopped, declared]);
check('bot-revoked after a revocation nothing more is shown, earlier posts stay', !shown(gone, T - 100) && shown(gone, T - 1000) && gone.bots.get(who.bot.pk).revoked);
const byOwner = sign('owner', P.botRevokeTemplate({ server, bot: who.bot.pk, previous: null, now: (T - 400) * 1000 }));
const again = grant('admin', {}, T - 300);
check('bot-revoked-above the owner\u2019s revocation holds against a later grant by someone ranking lower', !shown(stateOf([...base, g, byOwner, again, declared]), T - 100));
const kicked = stateOf([...base, g, declared, policy('mod', dtag('srvkick', server, who.bot.pk), { action: 'kick' }, T - 600)]);
const kickedByAdmin = stateOf([...base, g, declared, policy('admin', dtag('srvkick', server, who.bot.pk), { action: 'kick' }, T - 600)]);
check('bot-kick an admin\u2019s kick ends the grant', !shown(kickedByAdmin, T - 100) && shown(kickedByAdmin, T - 700), 'moderator without the right leaves it ' + shown(kicked, T - 100));

const modGrant = sign('mod', { ...g, id: undefined, sig: undefined, created_at: T - 3000, tags: g.tags, content: g.content });
const byMod = stateOf([...base, modGrant]);
const word = refusal(() => grant('mod'));
const closed = refusal(() => grant('admin', { channels: ['staff-only'] }, T - 3000, stateOf([...base, policy('owner', dtag('override', server, 'staff-only', 'admin'), { deny: ['send'] })])));
check('bot-issue someone without the permission, or for a channel they cannot post in, issues nothing', /may not/.test(word) && /may not/.test(closed) && !byMod.bots.has(who.bot.pk), word + ' | ' + closed);
const demoted = stateOf([...base, g, declared, policy('owner', dtag('member', server, who.admin.pk), { roles: [] }, T - 50)]);
const shut = stateOf([...base, g, declared, policy('owner', dtag('override', server, 'news', who.admin.pk), { deny: ['send'] }, T - 50)]);
check('bot-issuer a bot stops when its issuer loses the role, or may no longer post in its channel, and stays a bot', !shown(demoted, T - 100) && !shown(shut, T - 100) && demoted.bots.has(who.bot.pk) && !P.decide({ state: demoted, subject: who.bot.pk, permission: 'react' }).allow, 'role gone ' + shown(demoted, T - 100) + ', channel closed to the issuer ' + shown(shut, T - 100));
const lonely = stateOf([...base, declared]);
check('bot-lapsed a key that says it is a bot and holds no grant is hidden everywhere', lonely.bots.has(who.bot.pk) && !shown(lonely, T - 100, 'general'));
const victim = stateOf([...base, sign('admin', { kind: 30078, created_at: T - 100, tags: [['d', dtag('bot', server, who.mod.pk)], ['s', server]], content: g.content }), sign('other', { kind: 30078, created_at: T - 100, tags: [['d', dtag('bot', server, who.ana.pk)], ['s', server]], content: g.content })]);
check('bot-victim nobody turns a person with a role, or through a stranger\u2019s record anyone, into a bot', !victim.bots.size, [...victim.bots.keys()].length + ' marked');

const posts = [0, 5, 10, 15, 20, 75].map((s, i) => ({ id: 'm' + i, userId: who.bot.pk, timestamp: (T - 200 + s) * 1000 }));
const hidden = [...reader(live).tooSoon(server, 'news', posts)].sort();
check('bot-rate past three a minute every reader hides the rest', hidden.join() === 'm3,m4', hidden.join() || 'nothing hidden');
const events = new EventTarget();
let connected = 0;
const flaky = new Bans({ relayPool: { urls: ['a', 'b', 'c'], connectedCount: () => connected, addEventListener: (...a) => events.addEventListener(...a) }, policy: { state: () => live, addEventListener() {}, dispatchEvent: () => events.dispatchEvent(new Event('redraw')), servers: new Map([[server, 1]]) } });
let redraws = 0;
events.addEventListener('redraw', () => redraws++);
const held = () => flaky.botRefuses(server, 'news', who.bot.pk, T - 100);
const atStart = held();
connected = 2; events.dispatchEvent(new Event('relay-status'));
const with2 = held();
connected = 1; events.dispatchEvent(new Event('relay-status'));
check('bot-quorum posts wait until most relays answer, come back then, and older ones stay when it is lost again', atStart && !with2 && !held() && flaky.botRefuses(server, 'news', who.bot.pk, T + 60) && redraws === 2, 'start held ' + atStart + ', redraws ' + redraws);
check('bot-health with the policy unreadable, nothing newer than the last good read is shown', shown(live, T - 400, 'news', T - 300) && !shown(live, T - 100, 'news', T - 300));
const names = ['Server Admin', 'moderator', 'Аdmin', 'x\u200by', 'Ana'].map((n) => [n, P.botNameRefusal(n, ['ana'])]);
check('bot-name a name that reads as staff, hides characters or copies a member is refused', names.every(([, r]) => r), names.map(([n, r]) => JSON.stringify(n) + (r ? '' : ' accepted')).join(' '));

const staffAlikes = ['4dmin', 'Adm1n', 'adrnin', 'AdmIn', 'M0derator', 'mod3rator', '0wner', '0VVNER', '5taff', 'Supp0rt', '5yst3m', '0ff1c1al', 'Every0ne', 'a.d-m_i n'];
const members = ['Ana', '\u0410l\u0456\u0441\u0435', 'Bo\u200bris', '\uff23\uff41\uff52\uff4c', 'Zo\u00eb', 'Willow'];
const memberAlikes = ['4na', 'A.NA', 'Alice', 'A1ice', 'Boris', 'B0ris', 'Carl', 'Zoe', 'Z0E', 'VVillow', 'Wil1ow'];
const passed = [...staffAlikes.map((n) => [n, /staff/]), ...memberAlikes.map((n) => [n, /already has/])].filter(([n, why]) => !why.test(P.botNameRefusal(n, members))).map(([n]) => n);
const blocked = ['Build robot', 'Deploy 101', 'Anna', 'Weather', 'Modem status', 'Ownership'].filter((n) => P.botNameRefusal(n, members));
check('bot-lookalike digits for letters, other scripts, hidden characters, accents and case do not get a name past', !passed.length && blocked.join() === 'Ownership', 'passed: ' + (passed.join(' ') || 'none') + ' | refused: ' + (blocked.join(', ') || 'none'));

const renewed = grant('admin', { previous: JSON.parse(g.content), lasts: 3600 }, T + 4000, stateOf([...base, g], NOW + 4000000));
const after = stateOf([...base, renewed, declared], NOW + 5000000);
check('bot-renew a grant renewed after it lapsed keeps the old posts and not the gap', shown(after, T - 100) && !shown(after, T + 2000) && shown(after, T + 4500));
check('bot-bridge posts cross to Discord only when the grant says so', !P.botBridged(live, who.bot.pk, 'news', T - 100) && P.botBridged(stateOf([...base, grant('admin', { bridge: true }), declared]), who.bot.pk, 'news', T - 100));
check('bot-ask every reader asks for bot records whoever wrote them', P.filters({ server, state: live }).some((f) => !f.authors && f['#t']?.[0] === P.BOT_TAG));

console.log(failed.length ? 'BOT_VECTORS_FAIL ' + failed.length : 'BOT_VECTORS_OK');
process.exit(failed.length ? 1 : 0);
