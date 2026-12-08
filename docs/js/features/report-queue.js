import { reportFailure } from '../failure.js';

export const el = (tag, props = {}, ...children) => {
  const node = Object.assign(document.createElement(tag), props);
  node.append(...children);
  return node;
};
const short = (pubkey) => { const npub = window.NostrTools.nip19.npubEncode(pubkey); return npub.slice(0, 12) + '…' + npub.slice(-6); };
export const nameOf = (pubkey) => {
  const name = String(window.chat.resolveProfile(pubkey) || '').replace(/[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u2028-\u202e\u2066-\u2069]/g, '').slice(0, 40);
  return name ? name + ' (' + short(pubkey) + ')' : short(pubkey);
};

const TIMEOUTS = [['10', '10 minutes'], ['60', '1 hour'], ['1440', '1 day'], ['10080', '1 week']];
const refsOf = (event) => (event.tags || []).filter((t) => t[0] === 'e' && t[3] !== 'reply').map((t) => t[1]);
const asMessage = (event) => ({ userId: event.pubkey, channelRefs: refsOf(event) });

const wire = () => (window.__zellous && window.__zellous.wireweave) || null;
const wide = (serverId, pubkey) => {
  const role = window.serverRoles.getRole(serverId, pubkey);
  return role === 'owner' || role === 'admin' || wire().roles.policy.decide(serverId, pubkey, 'manage-messages').allow;
};
const inChannel = (serverId, pubkey, channel) => !!channel && wire().roles.policy.decide(serverId, pubkey, 'manage-messages', { channel }).allow;

export const mayReadQueue = (serverId) => {
  const ww = wire();
  if (!ww || !ww.auth.pubkey || !window.serverRoles) return false;
  return wide(serverId, ww.auth.pubkey) || (window.state.channels || []).some((c) => inChannel(serverId, ww.auth.pubkey, c.id));
};

let held = null;

function createStore(serverId) {
  const ww = wire();
  const reports = window.__zellous.reports;
  const events = new Map();
  const targets = new Map();
  const wanted = new Set();
  const listeners = new Set();
  const suffix = serverId.slice(0, 24);
  let timer = null;
  const later = () => { timer = timer || setTimeout(() => { timer = null; for (const fn of listeners) fn(); }, 150); };
  const channelOf = (target) => { const event = targets.get(target); return event ? ww.channels.channelOf(serverId, refsOf(event)) : null; };
  const mayResolve = (pubkey, target) => wide(serverId, pubkey) || inChannel(serverId, pubkey, channelOf(target));
  const isFlagger = (pubkey) => window.serverRoles.bridgeKeys(serverId).includes(pubkey) && ww.roles.policy.decide(serverId, pubkey, 'bridge-flag').allow;
  const store = {
    serverId, targets,
    items() {
      const all = reports.queueOf({ events: [...events.values()], serverId, mayResolve, isFlagger, now: Date.now() });
      const fresh = all.map((i) => i.eventId).filter((id) => id && !wanted.has(id));
      if (fresh.length) {
        for (const id of fresh) wanted.add(id);
        ww.pool.subscribe('reported-' + suffix, [{ ids: [...wanted] }], (event) => { if (!targets.has(event.id)) { targets.set(event.id, event); later(); } });
      }
      return all.filter((item) => mayResolve(ww.auth.pubkey, item.target));
    },
    add(event) { if (!events.has(event.id)) { events.set(event.id, event); later(); } },
    listen(fn) { listeners.add(fn); return () => listeners.delete(fn); },
    stop() {
      clearTimeout(timer);
      listeners.clear();
      ww.pool.unsubscribe('reports-' + suffix);
      ww.pool.unsubscribe('reported-' + suffix);
    },
  };
  ww.pool.subscribe('reports-' + suffix, reports.reportFilters(serverId), (event) => store.add(event));
  return store;
}

export function reportStore(serverId) {
  if (held && held.serverId === serverId) return held;
  if (held) held.stop();
  held = serverId ? createStore(serverId) : null;
  return held;
}

export function showReportQueue(serverId) {
  document.getElementById('reportQueueModal')?.remove();
  const ww = wire();
  const reports = window.__zellous.reports;
  const store = reportStore(serverId);
  const list = el('div', { id: 'reportQueueList', className: 'modal-field' });
  const close = el('button', { type: 'button', className: 'modal-btn secondary', textContent: 'Close' });
  const modal = el('div', { id: 'reportQueueModal', className: 'modal-overlay open' },
    el('div', { className: 'modal-box modal-box-520' },
      el('div', { className: 'modal-title', textContent: 'Report queue' }),
      el('div', { className: 'modal-hint', textContent: 'Reports from members and flags from the bridge. Dismissing keeps the message; a newer report brings it back. Anyone can read reports on the relays.' }),
      list,
      el('div', { className: 'modal-actions' }, close)));
  document.body.appendChild(modal);
  window.ui.dialog.attach(modal);

  const publish = async (template) => {
    const signed = await ww.auth.sign(template);
    ww.pool.publish(signed);
    return signed;
  };
  const resolve = async (item, action) => {
    store.add(await publish(reports.resolutionFor({ serverId, target: item.target, action, upTo: item.at, now: Date.now() })));
    ww.audit.record(serverId, 'report-resolved', { subject: item.pubkey, detail: action });
    draw();
  };
  const remove = async (item) => {
    if (window.state.chatMessages.some((m) => m.id === item.eventId)) await window.chat.deleteMessage(item.eventId);
    else {
      await publish({ kind: 5, created_at: Math.floor(Date.now() / 1000), tags: [['e', item.eventId]], content: 'deleted' });
      ww.audit.record(serverId, 'message-deleted', { subject: item.pubkey });
    }
    await resolve(item, 'deleted');
  };
  const act = (label, fn, quiet) => {
    const button = el('button', { type: 'button', className: quiet ? 'modal-btn secondary' : 'modal-btn', textContent: label });
    button.addEventListener('click', async () => {
      button.disabled = true;
      try { await fn(); } catch (e) { reportFailure('Report queue: ' + label, e); window.ui.showToast(label + ' failed: ' + (e && e.message || 'unknown error'), 5000, 'error'); }
      button.disabled = false;
    });
    return button;
  };
  const timeoutControls = (author) => {
    if (!author || !ww.roles.policy.decide(serverId, ww.auth.pubkey, 'timeout', { target: author }).allow) return [];
    const span = el('select', { className: 'modal-input', ariaLabel: 'Time out for' }, ...TIMEOUTS.map(([value, textContent]) => el('option', { value, textContent })));
    return [span, act('Time out author', async () => {
      await window.nostrBans.timeout(serverId, author, Number(span.value));
      window.ui.showToast(nameOf(author) + ' is timed out for ' + span.selectedOptions[0].textContent, 4000, 'info');
    }, true)];
  };
  const row = (item) => {
    const message = item.eventId ? store.targets.get(item.eventId) : null;
    const author = message ? message.pubkey : item.pubkey;
    const reasons = [...new Set(item.reports.map((r) => r.reason))].join(', ');
    const from = item.reports.map((r) => (r.flag ? 'the bridge ' : '') + nameOf(r.by)).join(', ');
    const canDelete = !!message && ww.chat.canModerate(serverId, asMessage(message));
    const node = el('div', { className: 'modal-field' },
      el('div', { className: 'modal-label', textContent: (item.flagged ? 'Flagged by the bridge: ' : 'Reported: ') + (item.eventId ? 'a message by ' : 'the person ') + (author ? nameOf(author) : 'someone') }),
      ...(item.eventId ? [el('div', { className: 'modal-hint', textContent: message ? message.content.slice(0, 280) : 'The message is not on your relays.' })] : []),
      el('div', { className: 'modal-hint', textContent: reasons + ' · ' + item.reports.length + (item.reports.length === 1 ? ' report from ' : ' reports from ') + from }),
      el('div', { className: 'modal-actions' }, ...(canDelete ? [act('Delete message', () => remove(item))] : []), ...timeoutControls(author), act('Dismiss', () => resolve(item, 'dismissed'), true)));
    node.dataset.target = item.target;
    return node;
  };
  let drawn = '';
  function draw() {
    const items = store.items();
    const key = JSON.stringify(items.map((i) => [i.target, i.reports.length, i.flagged, store.targets.has(i.eventId), ww.chat.canModerate(serverId, store.targets.has(i.eventId) ? asMessage(store.targets.get(i.eventId)) : { userId: i.pubkey, channelRefs: [] })]));
    if (key === drawn) return;
    drawn = key;
    list.replaceChildren(...items.map(row));
    if (!items.length) list.textContent = 'Nothing is waiting.';
  }
  const unlisten = store.listen(draw);
  const shut = () => { unlisten(); modal.remove(); };
  close.addEventListener('click', shut);
  modal.addEventListener('click', (e) => { if (e.target === modal) shut(); });
  new MutationObserver((_, observer) => { if (!modal.isConnected) { observer.disconnect(); unlisten(); } }).observe(document.body, { childList: true });
  draw();
}
