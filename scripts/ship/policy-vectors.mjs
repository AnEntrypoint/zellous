import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const wireweaveDir = path.resolve(process.env.WIREWEAVE_DIR || new URL('../../../wireweave', import.meta.url).pathname);
const NT = await import(wireweaveDir + '/node_modules/nostr-tools/lib/esm/pure.js');
const RED = process.argv.includes('--red');

const NOW = 1_800_000_000_000;
const T = NOW / 1000;
const keys = Object.fromEntries(['owner', 'admin', 'admin2', 'mod', 'member', 'other', 'bridge', 'stranger'].map((n) => { const sk = NT.generateSecretKey(); return [n, { sk, pk: NT.getPublicKey(sk) }]; }));
const pk = (n) => keys[n].pk;
const server = pk('owner') + ':vectors';

const run = async (dir, only = null) => {
  const P = await import(pathToFileURL(dir + '/src/policy/index.js').href);
  const { dtag } = await import(pathToFileURL(dir + '/src/dtag.js').href);
  const verify = (e) => NT.verifyEvent(JSON.parse(JSON.stringify(e)));
  const sign = (who, d, body, { at = T - 100, s = true } = {}) => NT.finalizeEvent({ kind: 30078, created_at: at, tags: [['d', d], ...(s ? [['s', server]] : [])], content: JSON.stringify(body) }, keys[who].sk);
  const legacy = (who, body, at) => sign(who, dtag('roles', server), body, { at, s: false });
  const role = (who, id, body, at) => sign(who, dtag('role', server, id), body, { at });
  const member = (who, target, roles, at) => sign(who, dtag('member', server, pk(target)), { roles }, { at });
  const override = (who, channel, target, body, at) => sign(who, dtag('override', server, channel, target), body, { at });
  const invited = (who, kind, ref, body = {}, at = T - 100) => NT.finalizeEvent({ kind: 30078, created_at: at, tags: [['d', dtag(kind, server, ref)], ['t', 'zellous-invite:' + server]], content: JSON.stringify(body) }, keys[who].sk);
  const mod = (who, ns, target, body = {}, at, channel = null) => sign(who, channel ? dtag(ns, server, channel, pk(target)) : dtag(ns, server, pk(target)), body, { at });
  const state = (events) => P.resolve({ events, server, now: NOW, verify });
  const ask = (s, who, permission, extra = {}) => P.decide({ state: s, subject: pk(who), permission, now: NOW, ...extra });
  const base = () => [legacy('owner', { admins: [pk('admin'), pk('admin2')], mods: [pk('mod')], editors: [] }, T - 1000)];
  const failures = [];
  const check = (name, ok, detail = '') => { if (only && !name.startsWith(only + ' ')) return; if (!RED) console.log((ok ? 'ok    ' : 'FAIL  ') + name + (detail ? '  ' + detail : '')); if (!ok) failures.push(name); };

  {
    const s = state(base());
    check('legacy the four arrays read as the built-in roles', ask(s, 'owner', 'ban').allow && ask(s, 'admin', 'ban').allow && ask(s, 'mod', 'timeout').allow && !ask(s, 'mod', 'ban').allow && ask(s, 'member', 'send').allow && !ask(s, 'member', 'timeout').allow);
    const t = state([...base(), mod('mod', 'timeout', 'member', { expiry: T + 600 })]);
    check('legacy a moderator timeout leaves view only', ask(t, 'member', 'send').reason === 'timed-out' && ask(t, 'member', 'view').allow);
    const m = state([...base(), mod('mod', 'mute', 'member', { action: 'mute', channelId: 'general' }, T - 50, 'general')]);
    check('legacy a mute holds in its channel only', ask(m, 'member', 'send', { channel: 'general' }).reason === 'muted' && ask(m, 'member', 'send', { channel: 'other' }).allow);
    const u = state([...base(), mod('admin', 'ban', 'member', {}, T - 60), mod('owner', 'unban', 'member', {}, T - 50)]);
    check('legacy a newer unban lifts a ban', ask(u, 'member', 'send').allow);
    const nothing = state([]);
    check('missing with no role data only the owner has authority', ask(nothing, 'owner', 'ban').allow && !ask(nothing, 'admin', 'ban').allow);
  }
  {
    const events = [...base(),
      role('owner', 'helper', { name: 'Helper', position: 500, allow: ['timeout', 'manage-roles', 'send'] }, T - 900),
      member('admin', 'member', ['helper'], T - 800), member('owner', 'other', ['moderator'], T - 700), member('admin', 'other', [], T - 600),
      role('admin', 'greeter', { name: 'Greeter', position: 100, allow: ['invite'] }, T - 500),
      member('member', 'stranger', ['greeter'], T - 400), override('admin', 'general', 'greeter', { deny: ['send'] }, T - 300),
      mod('member', 'timeout', 'stranger', { expiry: T + 900 }, T - 200), mod('admin', 'ban', 'mod', {}, T - 100),
      member('owner', 'admin2', [], T - 250), role('admin2', 'extra', { position: 50, allow: [] }, T - 245), member('admin2', 'other', ['moderator'], T - 240)];
    const key = (s) => JSON.stringify(['owner', 'admin', 'mod', 'member', 'other', 'stranger'].flatMap((n) => ['send', 'invite', 'timeout', 'ban'].map((b) => ask(s, n, b, { channel: 'general' }).reason)));
    const want = key(state(events));
    let differ = 0;
    for (let i = 0; i < 200; i++) { const mixed = events.map((e) => [Math.random(), e]).sort((a, b) => a[0] - b[0]).map((x) => x[1]); if (key(state(mixed)) !== want) differ++; }
    check('pol-order 200 shuffles of one event set decide alike', differ === 0, differ + ' differ');
    const s = state(events);
    check('pol-order a demotion by a higher author is settled before the demoted one is heard', !ask(s, 'other', 'timeout').allow && !ask(s, 'admin2', 'ban').allow);
    check('pol-order a role chain resolves downward', ask(s, 'stranger', 'send', { channel: 'general' }).allow === false && ask(s, 'stranger', 'send').reason === 'timed-out' && ask(s, 'mod', 'view').reason === 'banned');
  }
  {
    const s = state([...base(),
      member('mod', 'mod', ['admin'], T - 90), role('admin', 'boss', { position: 900, allow: ['ban'] }, T - 80), member('admin', 'member', ['admin'], T - 70),
      role('owner', 'helper', { position: 500, allow: ['manage-roles', 'timeout'] }, T - 900), member('owner', 'other', ['helper'], T - 890),
      role('other', 'sneaky', { position: 100, allow: ['ban'] }, T - 60), member('other', 'stranger', ['sneaky'], T - 50), override('other', 'general', pk('stranger'), { allow: ['ban'] }, T - 40)]);
    check('pol-escalate nobody raises themselves or grants what they lack', !ask(s, 'mod', 'ban').allow && !ask(s, 'member', 'ban').allow && !ask(s, 'stranger', 'ban').allow && !ask(s, 'stranger', 'ban', { channel: 'general' }).allow && !s.roles.has('boss'));
  }
  {
    const s = state([...base(), mod('admin', 'ban', 'owner', {}, T - 50), mod('admin', 'ban', 'admin2', {}, T - 40), member('admin', 'admin2', [], T - 30), member('admin', 'owner', [], T - 20)]);
    check('pol-owner the owner and an equal admin cannot be removed', ask(s, 'owner', 'ban').allow && ask(s, 'admin2', 'ban').allow);
    check('pol-owner an action needs a higher target rank', ask(s, 'admin', 'ban', { target: pk('admin2') }).reason === 'outranked' && ask(s, 'admin', 'ban', { target: pk('member') }).allow);
  }
  {
    const events = [legacy('owner', { admins: [], mods: [], editors: [] }, T - 10), mod('admin', 'ban', 'member', {}, T - 5000), member('admin', 'other', ['moderator'], T - 5000)];
    const s = state(events);
    check('pol-demoted a demoted admin has no power, backdated or not', ask(s, 'member', 'send').allow && !ask(s, 'other', 'timeout').allow);
  }
  {
    const s = state([...base(), mod('admin', 'ban', 'member', {}, T + 4000), role('owner', 'later', { position: 5, allow: [] }, T + 4000)]);
    check('pol-future an event dated past the skew is ignored', ask(s, 'member', 'send').allow && !s.roles.has('later'));
  }
  {
    const many = []; for (let i = 0; i < 105; i++) many.push(role('owner', 'r' + i, { position: 2, allow: [] }, T - 2000 + i));
    const s = state(many);
    check('pol-limits at most 100 custom roles, the oldest kept', [...s.roles.keys()].filter((k) => /^r\d/.test(k)).length === 100 && s.roles.has('r0') && !s.roles.has('r104'));
  }
  {
    const forged = { ...mod('owner', 'ban', 'member', {}, T - 50), sig: '0'.repeat(128) };
    const spoof = { ...mod('stranger', 'ban', 'other', {}, T - 50), pubkey: pk('owner') };
    const elsewhere = sign('owner', dtag('ban', pk('owner') + ':elsewhere', pk('admin')), {});
    const s = state([...base(), forged, spoof, elsewhere, mod('stranger', 'ban', 'mod', {}, T - 40)]);
    check('pol-forge forged, foreign-server and unauthorised events do nothing', ask(s, 'member', 'send').allow && ask(s, 'other', 'send').allow && ask(s, 'admin', 'send').allow && ask(s, 'mod', 'send').allow);
  }
  {
    const s = state([...base(), member('owner', 'bridge', ['bridge'], T - 500), member('admin', 'stranger', ['bridge'], T - 400),
      mod('bridge', 'ban', 'member', {}, T - 300), member('bridge', 'other', ['moderator'], T - 200), override('owner', 'general', pk('bridge'), { allow: ['ban'] }, T - 100)]);
    check('pol-bridge the bridge key only publishes bridge state', P.mayPublishBridgeState(s, pk('bridge')) && !ask(s, 'bridge', 'ban').allow && !ask(s, 'bridge', 'ban', { channel: 'general' }).allow && !ask(s, 'bridge', 'send').allow && ask(s, 'member', 'send').allow && !ask(s, 'other', 'timeout').allow);
    check('pol-bridge the role carries bridge state, voice, flag and bridged delete, and nothing else', P.BUILTIN_ROLES.bridge.allow.slice().sort().join() === 'bridge-admit,bridge-channels,bridge-delete,bridge-flag,publish-bridge-state,voice-join,voice-speak' && ask(s, 'bridge', 'voice-join', { channel: 'general' }).allow && ask(s, 'bridge', 'voice-speak').allow && !ask(s, 'bridge', 'voice-video').allow);
    const q = state([...base(), member('owner', 'bridge', ['bridge'], T - 500), override('owner', 'stage', 'everyone', { deny: ['voice-speak'] }, T - 100)]);
    check('pol-bridge a channel deny binds the bridge voice key too', !ask(q, 'bridge', 'voice-speak', { channel: 'stage' }).allow && ask(q, 'bridge', 'voice-join', { channel: 'stage' }).allow);
    check('pol-bridge only the owner assigns it and strangers cannot publish bridge state', !P.mayPublishBridgeState(s, pk('stranger')) && !P.mayPublishBridgeState(s, pk('member')) && !P.mayPublishBridgeState(s, pk('admin')) && P.mayPublishBridgeState(s, pk('owner')));
    check('pol-bridge the role also publishes the bridged channel list, admins and strangers do not', P.mayPublishBridgeChannels(s, pk('bridge')) && P.mayPublishBridgeChannels(s, pk('owner')) && !P.mayPublishBridgeChannels(s, pk('admin')) && !P.mayPublishBridgeChannels(s, pk('stranger')));
  }
  {
    const parents = new Map([['th-a', 'news']]);
    const events = [...base(), override('owner', 'news', 'everyone', { deny: ['send'] }, T - 300), mod('admin', 'mute', 'other', { action: 'mute', channelId: 'quiet' }, T - 250, 'quiet')];
    const s = { ...state(events), parents: new Map([...parents, ['th-b', 'quiet']]) };
    check('pol-thread a thread inherits its parent\u2019s denies and mutes, other channels do not', !ask(s, 'member', 'send', { channel: 'th-a' }).allow && ask(s, 'member', 'send', { channel: 'th-b' }).allow && ask(s, 'member', 'send', { channel: 'th-c' }).allow && ask(s, 'other', 'send', { channel: 'th-b' }).reason === 'muted' && ask(s, 'owner', 'send', { channel: 'th-a' }).allow);
    check('pol-thread the inherited denial is dated by the parent override', P.deniedSince({ state: s, subject: pk('member'), permission: 'send', channel: 'th-a' }) === T - 300);
    const own = { ...state([...events, override('owner', 'th-a', pk('member'), { allow: ['send'] }, T - 200), override('owner', 'th-a', pk('stranger'), { deny: ['send'] }, T - 100)]), parents };
    check('pol-thread an override on the thread itself is applied on top', ask(own, 'member', 'send', { channel: 'th-a' }).allow && !ask(own, 'member', 'send', { channel: 'news' }).allow && P.deniedSince({ state: own, subject: pk('stranger'), permission: 'send', channel: 'th-a' }) === T - 300);
  }
  {
    const C = await import(pathToFileURL(dir + '/src/capabilities/index.js').href);
    const session = 'a'.repeat(64);
    const relays = ['wss://a.example', 'wss://b.example', 'wss://c.example'];
    const body = (extra = {}) => ({ v: 1, host: pk('bridge'), dht: '', session, cap: 'terminal', server, channel: 'general', scopes: ['view', 'input'], admins: [pk('admin')], relays, label: 'shell\u202e', pair: 'p', exp: T + 3600, ...extra });
    const share = (who, extra = {}, { at = T - 100, r = session, d = session, s = server } = {}) => NT.finalizeEvent({ kind: 30078, created_at: at, tags: [['d', 'zellous-delegation:' + d], ['s', s], ['r', r]], content: JSON.stringify(body(extra)) }, keys[who].sk);
    const listed = (events) => C.shares({ events: [...base(), ...events], server, now: NOW, verify });
    const read = (event) => C.readDelegation(event, { now: NOW, verify });
    const good = listed([share('owner')]);
    check('cap-share the owner\u2019s delegation is read from its event, with only the listed fields', good.length === 1 && good[0].delegation.owner === pk('owner') && good[0].delegation.host === pk('bridge') && good[0].delegation.label === 'shell' && !('pair' in good[0].delegation) && listed([share('admin')]).length === 1);
    check('cap-share someone who may not share here is not listed, until they may', listed([share('member')]).length === 0 && listed([share('member'), role('owner', 'host', { position: 5, allow: ['cap-host:terminal'] }, T - 500), member('owner', 'member', ['host'], T - 400)]).length === 1);
    check('cap-share the newest event of a session decides: a revocation hides the share', listed([share('owner', {}, { at: T - 300 }), share('owner', { revoked: true }, { at: T - 50 })]).length === 0 && listed([share('owner', { revoked: true }, { at: T - 300 }), share('owner', {}, { at: T - 50 })]).length === 1);
    const bad = [share('owner', { exp: T - 1 }), share('owner', { exp: T + 90000 }), share('owner', { relays: relays.slice(0, 2) }), share('owner', { relays: ['ws://evil.example', ...relays.slice(0, 2)] }), share('owner', { scopes: ['view', 'full'] }), share('owner', { port: 22 }), share('owner', { cap: 'forward', scopes: ['read'] }), share('owner', {}, { r: 'b'.repeat(64) }), share('owner', { session: 'b'.repeat(64) }), share('owner', {}, { s: pk('owner') + ':elsewhere' }), share('owner', {}, { at: T + 4000 }), { ...share('owner'), sig: '0'.repeat(128) }];
    check('cap-share expired, overlong, mismatched, forged and under-relayed delegations are refused', bad.every((e) => read(e).delegation === null), bad.map((e, i) => (read(e).delegation ? i : '')).join(''));
    const [one] = good;
    const grant = NT.finalizeEvent({ kind: 30078, created_at: T - 20, tags: [['d', C.dTag.grant(session, pk('member'))], ['s', server], ['r', session]], content: JSON.stringify({ v: 1, cap: 'terminal', scope: 'view', target: { user: pk('member') }, host: pk('bridge'), session, exp: T + 600 }) }, keys.owner.sk);
    check('cap-share a delegation read this way resolves grants', C.decide({ events: [...base(), one.event, grant], delegation: one.delegation, subject: pk('member'), now: NOW, verify }).scope === 'view');
    const asked = C.shareFilters({ server, state: state(base()) }).at(-1);
    check('cap-share the subscription asks only people who may share', asked['#s'][0] === server && asked.authors.includes(pk('owner')) && asked.authors.includes(pk('admin')) && !asked.authors.includes(pk('member')));
  }
  {
    const { parseBridgeChannels, mergeBridgeChannels } = await import(pathToFileURL(dir + '/src/bridge-channels.js').href);
    const own = { categories: [{ id: 'general', name: 'TEXT', position: 0 }], channels: [{ id: 'general', name: 'general', type: 'text', categoryId: 'general', position: 0 }, { id: 'general-voice', name: 'Lounge', type: 'voice', categoryId: 'general', position: 1 }] };
    const list = parseBridgeChannels(JSON.stringify({ categories: [{ id: 'general', name: 'TAKEN' }, { id: 'dc', name: 'DISCORD' }], channels: [
      { id: 'general', name: 'renamed', type: 'text' }, { id: 'room-general', name: 'again', type: 'text' }, { id: 'v2', name: 'lounge', type: 'voice' },
      { id: 'th-0123456789abcdef-abcd', name: 'fake thread', type: 'text' }, { id: 'odd', name: 'odd', type: 'sharesies' },
      { id: 'dc-1', name: 'from-discord', type: 'text', categoryId: 'dc', restricted: false, createdBy: 'x', bridged: false }] }));
    const merged = mergeBridgeChannels(own, [list]);
    check('pol-bridgelist a bridged list adds channels and never renames, removes or reuses an owner one', merged.channels.map((c) => c.id + ':' + c.name).join() === 'general:general,general-voice:Lounge,dc-1:from-discord' && merged.categories.map((c) => c.name).join() === 'TEXT,DISCORD', merged.channels.map((c) => c.id).join());
    const added = merged.channels[2];
    check('pol-bridgelist every added entry is marked bridged and carries only listed fields', added.bridged === true && added.categoryId === 'dc' && !('createdBy' in added) && !('restricted' in added) && merged.channels.filter((c) => c.bridged).length === 1);
    const [marked, odd] = parseBridgeChannels(JSON.stringify({ channels: [{ id: 'a', name: 'a', type: 'text', topic: ' See <b>rules</b>\u202E in <#99> ' + 'x'.repeat(400), nsfw: true }, { id: 'b', name: 'b', type: 'text', topic: 7, nsfw: 'yes' }] })).channels;
    check('pol-bridgelist a topic is kept as bounded plain words and an age mark only when it is true', marked.nsfw === true && marked.topic.startsWith('See rules in x') && marked.topic.length === 300 && !('topic' in odd) && !('nsfw' in odd), marked.topic.slice(0, 30));
    check('pol-bridgelist junk is refused', parseBridgeChannels('{') === null && parseBridgeChannels('{"channels":1}') === null);
  }
  {
    const s = state([...base(), role('owner', 'quiet', { position: 3, allow: [] }, T - 500), member('owner', 'member', ['quiet'], T - 400),
      override('owner', 'news', 'everyone', { deny: ['send'] }, T - 300), override('owner', 'news', 'quiet', { allow: ['send'] }, T - 290), override('owner', 'news', pk('member'), { deny: ['send'] }, T - 280)]);
    check('override everyone, then roles, then the person', !ask(s, 'other', 'send', { channel: 'news' }).allow && !ask(s, 'member', 'send', { channel: 'news' }).allow && ask(s, 'member', 'send', { channel: 'general' }).allow && ask(s, 'owner', 'send', { channel: 'news' }).allow);
  }
  {
    const s = state([...base(), override('owner', 'news', 'everyone', { deny: ['send'] }, T - 300), override('owner', 'news', pk('mod'), { allow: ['send'] }, T - 200)]);
    const since = (who, channel, permission = 'send') => P.deniedSince({ state: s, subject: pk(who), permission, channel });
    check('since an override denial is dated by its override, so earlier messages stay', since('member', 'news') === T - 300 && since('mod', 'news') === null && since('owner', 'news') === null && since('member', 'general') === null && since('member', 'news', 'react') === null);
  }
  {
    const { judgeInvite } = await import(pathToFileURL(dir + '/src/invites.js').href);
    const ref = pk('member') + '.0123456789abcdef';
    const judge = (events, { by = 'other', policy = base() } = {}) => judgeInvite({ state: state(policy), server, param: ref, events, joiner: pk(by), now: NOW }).reason;
    const made = (body = {}) => invited('member', 'invite', ref, body, T - 500);
    check('pol-invite a made invite works and an unknown one does not', judge([made()]) === 'ok' && judge([]) === 'not-found' && judge([invited('stranger', 'invite', ref)]) === 'not-found');
    check('pol-invite its maker or an admin revokes it, nobody else', judge([made(), invited('member', 'invite-revoke', ref)]) === 'revoked' && judge([made(), invited('admin', 'invite-revoke', ref)]) === 'revoked' && judge([made(), invited('stranger', 'invite-revoke', ref)]) === 'ok' && judge([made(), invited('mod', 'invite-revoke', ref)]) === 'ok');
    check('pol-invite a banned maker leaves a dead invite', judge([made()], { policy: [...base(), mod('admin', 'ban', 'member', {}, T - 50)] }) === 'inviter-lost-permission');
    check('pol-invite expiry and use limit', judge([made({ expires: T - 1 })]) === 'expired' && judge([made({ maxUses: 1 }), invited('stranger', 'invite-use', ref, {}, T - 20)]) === 'used-up' && judge([made({ maxUses: 1 }), invited('other', 'invite-use', ref, {}, T - 20)]) === 'ok' && judge([made({ maxUses: 1 }), invited('stranger', 'invite-use', ref, {}, T - 30), invited('other', 'invite-use', ref, {}, T - 20)]) === 'used-up');
  }
  {
    const events = [...base(), mod('admin', 'ban', 'member', {}, T - 90), mod('mod', 'timeout', 'other', { expiry: T + 900 }, T - 80), mod('owner', 'ban', 'stranger', {}, T - 70), mod('admin', 'mute', 'bridge', { action: 'mute', channelId: 'general' }, T - 60, 'general')];
    const change = { pubkey: pk('owner'), tags: [['d', dtag('roles', server)]], content: JSON.stringify({ admins: [pk('admin2')], mods: [pk('mod')], editors: [] }) };
    const list = P.lapsing({ events, server, change, now: NOW });
    const kinds = list.map((i) => i.ns + ' ' + i.pubkey).sort().join();
    check('keep a demotion lists what would lapse and nothing else', kinds === ['ban ' + pk('member'), 'mute ' + pk('bridge')].sort().join() && list.find((i) => i.ns === 'mute').since === T - 60, kinds.length + '');
    const kept = state([...events, mod('owner', 'mute', 'bridge', { action: 'mute', channelId: 'general', since: T - 60 }, T - 5, 'general')]);
    check('keep a kept mute holds from when it began', kept.muted.get('general').get(pk('bridge')) === T - 60);
  }
  {
    const code = '0123456789abcdef';
    const rules = sign('owner', dtag('rules', server), { screening: { since: T - 500 } }, { at: T - 400 });
    const admit = (who, target, body, at = T - 100) => sign(who, dtag('admit', server, pk(target)), body, { at });
    const ticket = (who, target, extra = {}, at = T - 100) => admit(who, target, { invite: code, ...extra }, at);
    const revoke = (who, maker, keep, at = T - 50) => sign(who, dtag('invite-revoke', server, pk(maker) + '.' + code), { revoked: true, keep: keep.map(pk) }, { at });
    const on = (...events) => state([...base(), rules, ...events]);
    const may = (s, who) => ask(s, who, 'send').allow;
    const bare = on();
    check('pol-admit a screened server lets in the owner and role holders, others may only look', may(bare, 'owner') && may(bare, 'mod') && ask(bare, 'member', 'send').reason === 'not-admitted' && ask(bare, 'member', 'voice-join').reason === 'not-admitted' && ask(bare, 'member', 'view').allow && may(state(base()), 'member'));
    check('pol-admit refusal is dated from when screening began', P.deniedSince({ state: bare, subject: pk('member'), permission: 'send' }) === T - 500 && P.deniedSince({ state: bare, subject: pk('mod'), permission: 'send' }) === null);
    check('pol-admit staff let a person in and take it back, a member can do neither', may(on(admit('mod', 'member', { admitted: true })), 'member') && !may(on(admit('other', 'member', { admitted: true })), 'member') && !may(on(admit('mod', 'member', { admitted: true }, T - 90), admit('admin', 'member', { admitted: false }, T - 80)), 'member') && may(on(admit('mod', 'member', { admitted: true }), admit('other', 'member', { admitted: false }, T - 80)), 'member'));
    check('pol-admit an admitted maker\u2019s ticket lets in, a self-made or unadmitted one does not', may(on(admit('mod', 'member', {}), ticket('member', 'stranger')), 'stranger') && !may(on(ticket('member', 'stranger')), 'stranger') && !may(on(ticket('stranger', 'stranger')), 'stranger') && !may(on(invited('stranger', 'invite-use', pk('mod') + '.' + code)), 'stranger') && !may(on(ticket('member', 'stranger'), ticket('stranger', 'member')), 'stranger'));
    check('pol-admit a ticket dated back past a revocation does not count unless the revoker kept it', !may(on(ticket('mod', 'stranger', {}, T - 300), revoke('mod', 'mod', [])), 'stranger') && may(on(ticket('mod', 'stranger', {}, T - 300), revoke('admin', 'mod', ['stranger'])), 'stranger') && may(on(ticket('mod', 'stranger'), revoke('other', 'mod', [])), 'stranger'));
    check('pol-admit the maker\u2019s expiry and use limit hold', !may(on(ticket('mod', 'stranger', { expires: T - 200 })), 'stranger') && may(on(ticket('mod', 'stranger', { maxUses: 1 }, T - 90), ticket('mod', 'other', { maxUses: 1 }, T - 80)), 'stranger') && !may(on(ticket('mod', 'stranger', { maxUses: 1 }, T - 90), ticket('mod', 'other', { maxUses: 1 }, T - 80)), 'other'));
    check('pol-admit a banned maker\u2019s tickets stop counting', !may(on(ticket('mod', 'stranger'), mod('admin', 'ban', 'mod', {}, T - 20)), 'stranger'));
    const bridged = (...events) => on(member('owner', 'bridge', ['bridge'], T - 300), ...events);
    check('pol-admit the bridge lets its own authors in and can take nobody out', may(bridged(admit('bridge', 'stranger', {})), 'stranger') && !may(on(admit('bridge', 'stranger', {})), 'stranger') && may(bridged(admit('mod', 'stranger', {}, T - 90), admit('bridge', 'stranger', { admitted: false }, T - 80)), 'stranger'));
    const change = { pubkey: pk('owner'), tags: [['d', dtag('roles', server)]], content: JSON.stringify({ admins: [pk('admin'), pk('admin2')], mods: [], editors: [] }) };
    const lapse = P.lapsing({ events: [...base(), rules, admit('mod', 'member', {})], server, change, now: NOW });
    check('pol-admit demoting someone lists the people they let in', lapse.filter((i) => i.ns === 'admit').map((i) => i.pubkey).sort().join() === [pk('member'), pk('mod')].sort().join());
  }
  {
    const rules = sign('owner', dtag('rules', server), { slowmode: { general: 30 }, slowmodeSince: { general: T - 500 } }, { at: T - 400 });
    const s = state([...base(), rules]);
    const said = (id, who, at) => ({ id, userId: pk(who), timestamp: at * 1000 });
    const hidden = (list, channel = 'general', on = s) => [...P.slowmodeHidden(on, channel, list)].sort().join();
    const run3 = [said('a', 'member', T - 300), said('b', 'member', T - 290), said('c', 'member', T - 265), said('d', 'member', T - 200)];
    check('pol-slow a message sooner than the interval after the author\u2019s last is hidden', hidden(run3) === 'b,c' && hidden([...run3].reverse()) === 'b,c' && hidden(run3, 'other') === '', hidden(run3));
    check('pol-slow two authors are paced apart and staff are not paced', hidden([said('a', 'member', T - 300), said('b', 'other', T - 299), said('c', 'admin', T - 298), said('d', 'admin', T - 297)]) === '');
    check('pol-slow what was said before it was set stays', hidden([said('a', 'member', T - 700), said('b', 'member', T - 690), said('c', 'member', T - 495), said('d', 'member', T - 490)]) === 'd', hidden([said('a', 'member', T - 700), said('b', 'member', T - 690), said('c', 'member', T - 495), said('d', 'member', T - 490)]));
    const threaded = { ...s, parents: new Map([['t1', 'general']]) };
    check('pol-slow a thread takes its parent\u2019s interval', hidden(run3.slice(0, 2), 't1', threaded) === 'b');
    check('pol-slow only the owner sets it', hidden(run3, 'general', state([...base(), sign('admin', dtag('rules', server), { slowmode: { general: 30 } })])) === '');
    const kept = state([...base(), sign('owner', dtag('rules', server), { everyone: ['view'], everyoneSince: T - 800, slowmode: { general: 5 } }, { at: T - 20 })]);
    check('pol-slow changing the interval does not move the date of an everyone denial', P.deniedSince({ state: kept, subject: pk('member'), permission: 'send' }) === T - 800);
  }
  {
    const s = state([...base(), sign('owner', dtag('rules', server), { verification: 2, verificationSince: T - 500 })]);
    const owes = (who) => P.workOwed(s, pk(who));
    check('pol-work a member owes the work of the level; owner, staff and role holders do not', owes('member') === 14 && owes('stranger') === 14 && owes('owner') === 0 && owes('admin') === 0 && owes('mod') === 0);
    check('pol-work leading zero bits are counted exactly', P.workDone('0003ffff', 14) && !P.workDone('0004ffff', 14) && P.workDone('003fffff', 10) && !P.workDone('0040ffff', 10) && !P.workDone('', 10));
    check('pol-work what was posted before it was asked stays', !P.workMissing(s, pk('member'), null, 'ffff', T - 600) && P.workMissing(s, pk('member'), null, 'ffff', T - 400));
    check('pol-work only the owner asks for it', P.workOwed(state([...base(), sign('admin', dtag('rules', server), { verification: 3 })]), pk('member')) === 0);
  }
  {
    const s = state([...base(), sign('owner', dtag('rules', server), { automod: { words: ['cheap pills', 'scam'], links: true, burst: { count: 3, seconds: 10 }, action: 'delete', since: T - 500 } })]);
    const hit = (content, extra = {}) => P.automodRule(s, { pubkey: pk('member'), content, at: T - 10, ...extra });
    check('pol-auto words and phrases match on their own, in any case, through invisible characters', hit('buy CHEAP pills now') === 'word' && hit('sc\u200bam!') === 'word' && hit('scampi tonight') === '' && hit('hello') === '');
    check('pol-auto links and bursts', hit('see https://x.example') === 'link' && hit('four', { recent: [T - 12, T - 14, T - 16] }) === 'burst' && hit('three', { recent: [T - 12, T - 14] }) === '' && hit('old gap', { recent: [T - 60, T - 70, T - 80] }) === '');
    check('pol-auto staff, role holders and what came before the rules are left alone', P.automodRule(s, { pubkey: pk('mod'), content: 'scam', at: T - 10 }) === '' && P.automodRule(s, { pubkey: pk('owner'), content: 'scam', at: T - 10 }) === '' && hit('scam', { at: T - 600 }) === '');
    check('pol-auto a reader’s own words match the same way', P.holdsAnyWord('Buy Cheap Pills', ['cheap pills']) && !P.holdsAnyWord('scampi', ['scam']) && !P.holdsAnyWord('anything', ['', '  ']) && !P.holdsAnyWord('anything', []));
    check('pol-auto only the owner writes the rules', !state([...base(), sign('admin', dtag('rules', server), { automod: { words: ['scam'] } })]).rules.automod);
  }
  {
    const s = state([...base(), mod('admin', 'srvkick', 'member', { action: 'srvkick' }, T - 100)]);
    check('pol-kick a session older than a server kick is refused, a newer one is not', ask(s, 'member', 'send', { joinedAt: T - 200 }).reason === 'kicked' && ask(s, 'member', 'send', { joinedAt: T - 50 }).allow && ask(s, 'member', 'send').allow);
    check('pol-health the bridge imports the same health from the policy module', P.health({ lastGoodRead: NOW - 1000, now: NOW }) === 'full' && P.health({ lastGoodRead: NOW - 90000, now: NOW }) === 'reduced' && P.health({ lastGoodRead: NOW - 130000, now: NOW }) === 'closed' && P.health({ lastGoodRead: null, now: NOW }) === 'closed' && P.quorum(5) === 3);
  }
  return failures;
};

const MUTANTS = [
  ['pol-bridgelist', 'src/bridge-channels.js', "...(c.nsfw === true ? { nsfw: true } : {})", ''],
  ['cap-share', 'src/capabilities/delegation.js', 'delegation && (channel === null || delegation.channel === channel) && mayHost(delegation)', 'delegation', 'if (c.revoked) return refuse', 'if (false) return refuse'],
  ['pol-thread', 'src/policy/decide.js', 'return parent ? [parent, channel] : [channel];', 'return [channel];'],
  ['pol-bridgelist', 'src/bridge-channels.js', 'channelIds.has(bare(channel.id)) || voices.has(voiceName(channel))', 'false'],
  ['pol-kick', 'src/policy/decide.js', "(s.serverKickedAt.get(subject) || 0) >= joinedAt", 'false'],
  ['pol-invite', 'src/invites.js', "(e.pubkey === ref.author || may(e.pubkey, 'manage-server'))", 'true'],
  ['pol-admit', 'src/policy/admission.js', "!admitted.has(t.author) || !holds(state, t.author, 'invite')", 'false'],
  ['pol-admit', 'src/policy/admission.js', '(!revocations.length || kept.has(ticket.target))', 'true'],
  ['pol-admit', 'src/policy/admission.js', "const staff = holds(state, author, 'admit') &&", 'const staff = true &&'],
  ['pol-admit', 'src/policy/decide.js', "  if (screened(s, subject, permission)) return no('not-admitted');", ''],
  ['pol-slow', 'src/policy/slowmode.js', 'at - before >= set.seconds', 'true'],
  ['pol-slow', 'src/policy/slowmode.js', '|| before < set.since ', ''],
  ['pol-slow', 'src/policy/slowmode.js', "&& !decide({ state, subject, permission: 'manage-messages', channel }).allow", ''],
  ['pol-slow', 'src/policy/resolve.js', 'at: Math.floor(num(rules.everyoneSince) || 0) || owned.event.created_at', 'at: owned.event.created_at'],
  ['pol-work', 'src/policy/verification.js', 'return !!bits && !workDone(String(id || \'\'), bits);', 'return false;'],
  ['pol-work', 'src/policy/verification.js', 'if (atSec < (state.rules.verificationSince || 0)) return false;', ''],
  ['pol-work', 'src/policy/verification.js', 'return nibble < (1 << (4 - left));', 'return true;'],
  ['pol-auto', 'src/policy/automod.js', 'set.words.some((word) => holdsWord(text, word))', 'set.words.some((word) => text.includes(word))'],
  ['pol-auto', 'src/policy/automod.js', 'if (!set || at < set.since || automodExempt(state, pubkey, channel)) return', 'if (!set) return'],
  ['pol-order', 'src/policy/resolve.js', 'if (p > rank || (p === rank && candidate < author))', 'if (author === null)'],
  ['pol-escalate', 'src/policy/resolve.js', 'if (rankOf(was) >= rank || rankOf(wanted) >= rank) continue;', ''],
  ['pol-owner', 'src/policy/resolve.js', 'positionOf(state, author) <= positionOf(state, target)', 'false', 'if (!HEX64.test(target) || target === state.owner) continue;', 'if (!HEX64.test(target)) continue;'],
  ['pol-demoted', 'src/policy/resolve.js', "(!bitsOf(state, author).has(bit) || positionOf(state, author) <= positionOf(state, target))", 'false'],
  ['pol-future', 'src/policy/resolve.js', 'event.created_at > limit', 'false'],
  ['pol-limits', 'src/policy/resolve.js', 'custom.slice(MAX_ROLES)', '[]'],
  ['pol-forge', 'src/policy/resolve.js', '!object || !verify(event)', '!object'],
  ['pol-bridge', 'src/policy/resolve.js', 'if (held.some((r) => r.id === BRIDGE)) return new Set(BUILTIN_ROLES.bridge.allow);', '', "if (!isOwner && (wanted.includes(BRIDGE) || was.includes(BRIDGE))) continue;", ''],
];

if (!RED) {
  const failures = await run(wireweaveDir);
  console.log(failures.length ? 'POLICY_VECTORS_FAIL ' + failures.length : 'POLICY_VECTORS_OK');
  process.exit(failures.length ? 1 : 0);
}
const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'policy-red-'));
let bad = 0;
try {
  for (const [name, file, ...swaps] of MUTANTS) {
    const dir = path.join(scratch, name);
    fs.cpSync(wireweaveDir + '/src', dir + '/src', { recursive: true });
    fs.writeFileSync(dir + '/package.json', '{"type":"module"}');
    let text = fs.readFileSync(path.join(dir, file), 'utf8');
    for (let i = 0; i < swaps.length; i += 2) {
      if (!text.includes(swaps[i])) throw new Error(name + ': safeguard not found: ' + swaps[i]);
      text = text.replace(swaps[i], () => swaps[i + 1]);
    }
    fs.writeFileSync(path.join(dir, file), text);
    const failures = await run(dir, name);
    if (!failures.length) bad++;
    console.log((failures.length ? 'ok    ' : 'FAIL  ') + 'red ' + name + ': without the safeguard ' + (failures.length ? 'the vector fails' : 'the vector still passes'));
  }
} finally { fs.rmSync(scratch, { recursive: true, force: true }); }
console.log(bad ? 'POLICY_RED_FAIL ' + bad : 'POLICY_RED_OK ' + MUTANTS.length);
process.exit(bad ? 1 : 0);
