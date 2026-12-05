import { registerModule } from '../registry.js';
import { TYPE_HOW, uncontained } from '../../features/terminal-share.js';
import { showTerminalAccess } from '../../features/terminal-access.js';
import { currentTerminalEntry, openTerminalShare } from '../../features/terminal-entry.js';
import { reportFailure } from '../../failure.js';
import { cachedVerify, createShareWatch, standingGrants } from './shares.js';
import { attachTerminal } from './terminal.js';

const PUBLIC_SERVER_ID = '0'.repeat(64) + ':public';
const TICK_MS = 2000;
const RENEW_MS = 5 * 60 * 1000;
const BUFFER_LIMIT = 200000;
const clean = (text) => String(text || '').replace(/[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u2028-\u202e\u2066-\u2069]/g, '').slice(0, 80);

// Shown from the moment of joining, so it is read before typing is ever given.
const typingWarning = (sandbox, mine) => {
  const caps = window.__zellous.capabilities;
  if (caps.isContained(sandbox)) return '';
  if (caps.isDangerConfirmed(sandbox)) return mine ? 'Warning: whoever types acts as you. Your computer runs what they type, without a sandbox, as your user.' : 'Warning: whoever types acts as the person sharing. Their computer runs what you type without a sandbox, as their user.';
  return 'Typing is off. ' + uncontained(sandbox) + ' ' + (mine ? 'End this share now. ' : 'Ask the sharer to end it. ') + TYPE_HOW;
};

registerModule({
  id: 'terminal-shares',
  kind: 'service',
  setup(ctx) {
    const { ww } = ctx;
    const shares = ctx.signal('shares', []);
    const viewer = ctx.signal('viewer', null);
    const sharing = ctx.signal('sharing', []);
    const rights = ctx.signal('rights', 0);
    const renewals = new Map();
    let live = [];
    let current = null;
    let queued = null;
    let watch = null;
    let lastMay = '';
    let book = null;
    const asked = new Map();
    const told = new Set();

    const caps = () => window.__zellous.capabilities;
    const verify = cachedVerify((event) => window.NostrTools.verifyEvent(event));
    const nameOf = (pubkey) => (ctx.chat && ctx.chat.resolveProfile ? ctx.chat.resolveProfile(pubkey) : pubkey.slice(0, 8));
    const shortKey = (pubkey) => { const npub = window.NostrTools.nip19.npubEncode(pubkey); return npub.slice(0, 12) + '…' + npub.slice(-6); };
    const serverId = () => {
      const id = ctx.state.currentServerId;
      return id && id !== PUBLIC_SERVER_ID && ww.auth.pubkey ? id : '';
    };
    const isStaff = (server) => !!window.serverRoles && (window.serverRoles.isOwner(server) || window.serverRoles.isAdmin(server));
    const canGrant = (delegation) => delegation.owner === ww.auth.pubkey || (delegation.admins.includes(ww.auth.pubkey) && isStaff(delegation.server));
    const idOf = (delegation) => delegation.owner + '.' + delegation.session;
    const kindOf = (delegation) => caps().CAPS[delegation.cap];
    const forwardOf = (delegation) => (delegation.cap === 'forward' ? { port: delegation.port } : null);
    const find = (id) => live.find((s) => idOf(s.delegation) === id);
    const ready = () => !!window.__zellous && !!window.__zellous.capabilities && !!ww.roles;

    const publish = async (template) => {
      const signed = await ww.auth.sign(template);
      ww.pool.publish(signed);
      watch.add(signed);
      refresh();
      return signed;
    };

    const asksFor = (delegation, state) => {
      book = book || caps().createAskBook();
      const now = Date.now();
      const may = (subject, scope) => caps().decide({ events: watch.events(), delegation, subject, scope, parents: state.parents, now, verify }).allow;
      if (delegation.cap !== 'terminal') return [];
      const waiting = caps().readAsks({ events: watch.events(), delegation, now, verify }).filter((ask) => may(ask.subject, null) && !may(ask.subject, 'input'));
      return book.pending(delegation.session, waiting, now).map((ask) => {
        if (!told.has(ask.id)) { told.add(ask.id); window.ui.showToast(nameOf(ask.subject) + ' asks to type into your terminal', 6000); }
        const held = (state.members.get(ask.subject) || []).map((id) => (state.roles.get(id) || {}).name || id);
        return { subject: ask.subject, id: ask.id, name: nameOf(ask.subject), identity: shortKey(ask.subject) + ', roles: ' + (held.join(', ') || 'none') };
      });
    };

    const rows = () => {
      const server = serverId();
      const channel = ctx.state.currentChannel;
      if (!server || !channel || channel.bridged) return [];
      const state = ww.roles.policy.state(server);
      const owners = new Set();
      return live.filter(({ delegation }) => delegation.channel === channel.id && !owners.has(delegation.cap + delegation.owner) && owners.add(delegation.cap + delegation.owner))
        .map(({ delegation }) => {
          const mine = delegation.owner === ww.auth.pubkey;
          const access = mine ? null : caps().decide({ events: watch.events(), delegation, subject: ww.auth.pubkey, parents: state.parents, now: Date.now(), verify });
          return { session: idOf(delegation), forward: forwardOf(delegation), sharer: nameOf(delegation.owner), label: clean(delegation.label) || 'a program', mine, access: access && access.allow ? access.scope : null, canGrant: canGrant(delegation), canEnd: mine || isStaff(server), asks: mine && delegation.scopes.includes('input') ? asksFor(delegation, state) : [] };
        });
    };

    function refresh() {
      if (queued) return;
      queued = setTimeout(() => {
        queued = null;
        if (!ready()) return;
        watch = watch || createShareWatch({ ww, caps: caps(), verify, changed: refresh });
        live = watch.watch(serverId());
        const channels = [...new Set(live.filter(({ delegation }) => delegation.cap === 'terminal').map(({ delegation }) => delegation.channel))].sort();
        if (channels.join() !== sharing.value.join()) sharing.value = channels;
        const may = JSON.stringify(currentTerminalEntry());
        if (may !== lastMay) { lastMay = may; rights.value += 1; }
        heedRemoval();
        const next = rows();
        if (JSON.stringify(next) !== JSON.stringify(shares.value)) shares.value = next;
        paint();
      }, 120);
    }

    const heedRemoval = () => {
      if (!current || current.delegation.owner === ww.auth.pubkey) return;
      if (serverId() !== current.delegation.server) { current.had = false; return; }
      const { allow } = caps().decide({ events: watch.events(), delegation: current.delegation, subject: ww.auth.pubkey, parents: ww.roles.policy.state(serverId()).parents, now: Date.now(), verify });
      if (allow) current.had = true;
      else if (current.had) { current.had = false; current.guest.drop('your access was removed'); }
    };

    const paint = () => {
      if (!current) { if (viewer.value) viewer.value = null; return; }
      const { guest, delegation } = current;
      const view = guest.view;
      const { weak, strong } = kindOf(delegation);
      const scope = view ? view.you.scope : weak;
      const left = view && view.you.until ? Math.max(0, Math.round(view.you.until - Date.now() / 1000)) : 0;
      const mine = delegation.owner === ww.auth.pubkey;
      if ((asked.get(delegation.session) || 0) <= Date.now() || scope === strong) asked.delete(delegation.session);
      const sandbox = view && view.sandbox;
      const typable = !!view && caps().mayType(sandbox);
      const next = {
        session: idOf(delegation), forward: forwardOf(delegation), sharer: nameOf(delegation.owner), label: clean(delegation.label) || 'a program', mine,
        mayAsk: !mine && scope === 'view' && delegation.scopes.includes('input') && typable, asked: asked.has(delegation.session),
        state: guest.state === 'idle' ? 'signing' : guest.state, reason: guest.reason, scope,
        readOnly: scope === 'input' && !guest.canType,
        left: left > 90 ? Math.round(left / 60) + ' minutes' : left ? 'under two minutes' : '',
        note: [view && view.reason, current.skipped ? 'Output arrived faster than this screen could draw, so some of it was skipped.' : ''].filter(Boolean).join(' '),
        danger: delegation.cap === 'terminal' && view && delegation.scopes.includes('input') ? typingWarning(sandbox, mine) : '',
        watchers: view ? view.watchers.map((w) => ({ pubkey: w.pubkey, scope: w.scope, name: w.pubkey === ww.auth.pubkey ? 'you' : nameOf(w.pubkey), removable: canGrant(delegation) && w.pubkey !== ww.auth.pubkey, demotable: mine && w.scope === strong && w.pubkey !== ww.auth.pubkey })) : [],
      };
      if (JSON.stringify(next) !== JSON.stringify(viewer.value)) viewer.value = next;
      if (current.screen) current.screen.allow();
    };

    const leave = () => {
      if (!current) return;
      const gone = current;
      current = null;
      renewals.delete(gone.delegation.session + ' ' + gone.delegation.owner);
      gone.guest.leave();
      if (gone.screen) gone.screen.dispose();
      paint();
    };

    const join = async (session) => {
      const share = find(session);
      if (!share) throw new Error('That share has ended');
      leave();
      const { delegation } = share;
      // A forwarded app has no screen to watch here, so whoever may give access joins only to read who is connected.
      if (delegation.owner === ww.auth.pubkey || (delegation.cap === 'forward' && canGrant(delegation))) await give(delegation, { user: ww.auth.pubkey }, kindOf(delegation).weak);
      const guest = window.__zellous.terminalGuest({ delegation, nostrTools: window.NostrTools, xstate: ctx.xstate, fsm: ww.fsm, sign: (template) => ww.auth.sign(template) });
      const entry = { guest, delegation, buffer: [], held: 0, size: null, screen: null, node: null };
      current = entry;
      guest.addEventListener('output', (e) => {
        entry.buffer.push(e.detail.bytes);
        entry.held += e.detail.bytes.length;
        while (entry.held > BUFFER_LIMIT && entry.buffer.length > 1) entry.held -= entry.buffer.shift().length;
        if (entry.screen) entry.screen.write(e.detail.bytes);
      });
      guest.addEventListener('size', (e) => { entry.size = e.detail; if (entry.screen) entry.screen.size(e.detail); });
      guest.addEventListener('skipped', () => { if (!entry.skipped) { entry.skipped = true; if (current === entry) paint(); } });
      guest.addEventListener('state', () => { if (current === entry) paint(); });
      guest.addEventListener('view', () => { if (current === entry) paint(); });
      guest.addEventListener('fault', (e) => reportFailure('Terminal session', new Error(e.detail.message)));
      paint();
      await guest.join();
    };

    const attach = () => {
      if (!current) return;
      const node = document.querySelector('[data-terminal-view="' + idOf(current.delegation) + '"]');
      const entry = current;
      if (!node || entry.node === node) return;
      entry.node = node;
      if (entry.screen) { entry.screen.dispose(); entry.screen = null; }
      let seen = 0;
      const snapshot = entry.buffer.slice();
      seen = snapshot.length;
      attachTerminal(node, { buffer: snapshot, size: () => entry.size, canType: () => entry.guest.canType, input: (text) => entry.guest.input(text), resize: (cols, rows) => entry.guest.resize(cols, rows), skipped: () => { if (!entry.skipped) { entry.skipped = true; paint(); } } })
        .then((screen) => {
          if (current !== entry || entry.node !== node) { screen.dispose(); return; }
          for (const bytes of entry.buffer.slice(seen)) screen.write(bytes);
          entry.screen = screen;
          screen.allow();
        })
        .catch((e) => { entry.node = null; reportFailure('Could not draw the terminal', e); });
    };
    const observer = new MutationObserver(attach);
    observer.observe(document.body, { childList: true, subtree: true });

    const end = async (session) => {
      const share = find(session);
      if (!share) return;
      const { delegation, event } = share;
      if (delegation.owner === ww.auth.pubkey) await publish({ kind: event.kind, created_at: Math.max(Math.floor(Date.now() / 1000), event.created_at + 1), tags: event.tags, content: JSON.stringify({ ...JSON.parse(event.content), revoked: true }) });
      else await publish(caps().adminBlockFor({ delegation, grantee: '*', now: Date.now() }));
    };

    const revoke = async (delegation, target, grantee) => {
      renewals.delete(delegation.session + ' ' + grantee);
      if (delegation.owner === ww.auth.pubkey) await publish(caps().grantFor({ delegation, target, scope: kindOf(delegation).weak, revoked: true, now: Date.now() }));
      else await publish(caps().adminBlockFor({ delegation, grantee, now: Date.now() }));
    };

    const give = async (delegation, target, scope) => {
      const now = Date.now();
      await publish(caps().grantFor({ delegation, target, scope, now }));
      renewals.set(delegation.session + ' ' + caps().granteeOf(target), { session: idOf(delegation), target, scope, at: now });
    };

    const renew = () => {
      for (const [key, held] of renewals) {
        if (Date.now() - held.at < RENEW_MS) continue;
        const share = find(held.session);
        if (!share) { if (serverId()) renewals.delete(key); continue; }
        held.at = Date.now();
        give(share.delegation, held.target, held.scope).catch((e) => reportFailure('Could not renew terminal access', e));
      }
    };

    const ask = async (session) => {
      const share = find(session);
      if (!share) throw new Error('That share has ended');
      const key = share.delegation.session;
      if ((asked.get(key) || 0) > Date.now()) return;
      const template = caps().askFor({ delegation: share.delegation, now: Date.now() });
      asked.set(key, Number(template.tags.find((t) => t[0] === 'expiration')[1]) * 1000);
      try { await publish(template); } catch (e) { asked.delete(key); throw e; }
      paint();
    };

    const answer = async (session, subject, id, what) => {
      const share = find(session);
      if (!share || !book) return;
      if (what === 'allow') await give(share.delegation, { user: subject }, 'input');
      if (what === 'mute') book.mute(share.delegation.session, subject);
      else book.answer(share.delegation.session, subject, id);
      refresh();
    };

    const access = (session) => {
      const share = find(session);
      if (!share) throw new Error('That share has ended');
      const { delegation } = share;
      const state = ww.roles.policy.state(delegation.server);
      const members = [...new Set([...(ctx.state.roomMembers || []).map((m) => m.id), ...state.members.keys()])].filter((p) => /^[0-9a-f]{64}$/.test(p) && p !== ww.auth.pubkey);
      const { weak, strong } = kindOf(delegation);
      const forward = delegation.cap === 'forward';
      showTerminalAccess({
        forward,
        title: (forward ? 'Who may use ' : 'Who may watch ') + (clean(delegation.label) || (forward ? 'the web app' : 'the terminal')),
        mine: delegation.owner === ww.auth.pubkey,
        mayType: delegation.scopes.includes(strong) && !(current && idOf(current.delegation) === session && current.guest.view && !forward && !caps().mayType(current.guest.view.sandbox)),
        members, nameOf: (pubkey) => nameOf(pubkey) + ' (' + shortKey(pubkey) + ')',
        roles: [...state.roles.values()].filter((r) => r.id !== 'everyone').map((r) => ({ id: r.id, name: r.name })),
        standing: () => standingGrants({ events: watch.events(), delegation, verify, now: Date.now() }).map((grant) => ({ ...grant, strong: grant.scope === strong })),
        give: (target, typed) => give(delegation, target, typed ? strong : weak),
        remove: (grant) => revoke(delegation, grant.target, grant.grantee),
      });
    };

    const timer = setInterval(() => { refresh(); renew(); }, TICK_MS);
    const onPolicy = () => refresh();
    if (ww.roles && ww.roles.policy) ww.roles.policy.addEventListener('updated', onPolicy);
    ctx.onDispose(() => { clearInterval(timer); clearTimeout(queued); observer.disconnect(); if (ww.roles && ww.roles.policy) ww.roles.policy.removeEventListener('updated', onPolicy); leave(); if (watch) watch.stop(); });

    return {
      snapshot: () => ({ terminal: { shares: shares.value, viewer: viewer.value, channels: sharing.value }, terminalEntry: (rights.value, ready() ? currentTerminalEntry() : null) }),
      actions: {
        terminalShare: () => ctx.guard(() => openTerminalShare()),
        terminalWatch: (session) => ctx.guard(() => join(session)),
        terminalLeave: () => leave(),
        terminalAccess: (session) => ctx.guard(() => access(session)),
        terminalEnd: (session) => ctx.guard(() => end(session)),
        terminalAsk: (session) => ctx.guard(() => ask(session)),
        terminalAnswer: (session, subject, id, what) => ctx.guard(() => answer(session, subject, id, what)),
        terminalReadOnly: (session, pubkey) => ctx.guard(() => { const share = find(session); return share && give(share.delegation, { user: pubkey }, kindOf(share.delegation).weak); }),
        terminalRemove: (session, pubkey) => ctx.guard(() => { const share = find(session); return share && revoke(share.delegation, { user: pubkey }, pubkey); }),
      },
    };
  },
});
