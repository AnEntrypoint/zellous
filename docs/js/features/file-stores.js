import { reportFailure } from '../failure.js';
import { isSealed } from './private-channels.js';

const WORDS_URL = new URL('../../vendor/bip39-english-2.4.0.mjs', import.meta.url).href;
const DAY = 86400;
const LASTS = [[7, '7 days'], [30, '30 days'], [90, '90 days'], [180, '180 days']];
const MB = 1024 * 1024;
const TOTALS = [[256 * MB, '256 MB'], [1024 * MB, '1 GB'], [5 * 1024 * MB, '5 GB'], [20 * 1024 * MB, '20 GB']];
const PEOPLE = [[20 * MB, '20 MB'], [100 * MB, '100 MB'], [500 * MB, '500 MB'], [2048 * MB, '2 GB']];
const MARGIN_S = 60;
export const WARNING = 'A store is run by an admin on their own computer. They keep what you deposit, can see that you did, and see your network address.';

const el = (tag, props = {}, ...children) => {
  const node = Object.assign(document.createElement(tag), props);
  node.append(...children.filter(Boolean));
  return node;
};
const hint = (text, id = '') => el('div', { className: 'modal-hint', textContent: text, ...(id ? { id } : {}) });
const button = (text, secondary = false, id = '') => el('button', { type: 'button', className: 'modal-btn' + (secondary ? ' secondary' : ''), textContent: text, ...(id ? { id } : {}) });
const field = (label, control) => el('div', { className: 'modal-field' }, el('label', { className: 'modal-label', textContent: label, htmlFor: control.id }), control);
const check = (id, text, props = {}) => { const box = el('input', { type: 'checkbox', id, ...props }); return { box, node: el('label', { className: 'modal-hint' }, box, ' ' + text) }; };
const choice = (id, list, chosen) => el('select', { className: 'modal-input', id }, ...list.map(([value, words]) => el('option', { value: String(value), textContent: words, selected: value === chosen })));
const wire = () => window.__zellous.wireweave;
const policy = () => window.__zellous.policy;
const me = () => wire().auth.pubkey;
const stateOf = (serverId) => wire().roles.policy.state(serverId);
const short = (pubkey) => { const npub = window.NostrTools.nip19.npubEncode(pubkey); return npub.slice(0, 12) + '\u2026' + npub.slice(-6); };
const personName = (pubkey) => String(window.chat.resolveProfile(pubkey) || short(pubkey)).slice(0, 40);
const channelName = (id) => (window.state.channels || []).find((c) => c.id === id)?.name || id;
const size = (bytes) => (bytes >= 1024 * MB ? bytes / (1024 * MB) + ' GB' : bytes / MB + ' MB');
const servable = () => (window.state.channels || []).filter((c) => (c.type === 'text' || c.type === 'announcement') && !isSealed(c));
const mayIn = (serverId, channel) => ['cap-host:store', 'view', 'upload'].every((permission) => wire().roles.policy.decide(serverId, me(), permission, { channel }).allow);

export const mayAddStores = (serverId) => !!window.__zellous?.wireweave && !!me() && wire().roles.policy.decide(serverId, me(), 'cap-host:store').allow;

// The stores with a live grant for this channel that this person may fetch from, and whether they may deposit.
export const storesFor = (serverId, channelId) => {
  if (!me()) return [];
  const state = stateOf(serverId);
  const now = Date.now();
  return [...state.stores].map(([key, store]) => ({ key, name: store.name, grant: policy().storeGrant(state, key, { now }) }))
    .filter((s) => s.grant && policy().storeMayServe(state, s.key, me(), channelId, { now }))
    .map((s) => ({ ...s, mayTake: policy().storeMayTake(state, s.key, me(), channelId, { now }) }));
};

export const storeName = (serverId, key) => stateOf(serverId).stores.get(key)?.name || 'a store that was removed';

// Asked before the first connection to each store: it is then that the admin's machine learns an address.
export const warnedOf = async (store, name) => {
  const mark = 'zellous-store-warned:' + store;
  try { if (localStorage.getItem(mark)) return true; } catch (e) { reportFailure('Could not read what you accepted', e); }
  if (!await window.ui.confirm({ title: 'Use the store ' + name + '?', message: WARNING, confirmLabel: 'Use it' })) return false;
  try { localStorage.setItem(mark, '1'); } catch (e) { reportFailure('Could not remember what you accepted', e); }
  return true;
};

export const connectStore = async (serverId, key) => {
  const ww = wire();
  const grant = policy().storeGrant(stateOf(serverId), key, { now: Date.now() });
  if (!grant) throw new Error('That store has no access here any more');
  const guest = window.__zellous.storeGuest({ store: key, server: serverId, relays: ww.pool.urls, exp: grant.exp, nostrTools: window.NostrTools, xstate: { createMachine: window.XState.createMachine, createActor: window.XState.createActor }, fsm: ww.fsm, sign: (template) => ww.auth.sign(template) });
  await guest.join();
  return guest;
};

const ownRecord = (serverId, store) => {
  const d = 'zellous-store:' + serverId + ':' + store;
  const event = wire().roles.policy.events(serverId).find((e) => e.pubkey === me() && e.tags.some((t) => t[0] === 'd' && t[1] === d));
  try { return event ? { event, body: JSON.parse(event.content) } : null; } catch { return null; }
};

const publish = async (serverId, template, previous) => {
  const ww = wire();
  const signed = await ww.auth.sign(previous ? { ...template, created_at: Math.max(template.created_at, previous.event.created_at + 1) } : template);
  ww.pool.publish(signed);
  ww.roles.policy.ingest(serverId, signed);
};

const takenNames = (serverId) => {
  const state = stateOf(serverId);
  const keys = new Set([state.owner, ...state.members.keys(), ...(window.state.roomMembers || []).map((m) => m.id)]);
  const account = wire().account;
  return [...keys].flatMap((k) => [window.chat.resolveProfile(k), account.nickFor(k, serverId), account.accountNameOf(k)]).filter(Boolean);
};

const described = (store) => {
  const grant = store.grants.find((g) => g.exp > Math.floor(Date.now() / 1000));
  if (!grant) return store.removed ? 'Removed. It serves and keeps nothing new.' : 'Its time ran out.';
  return 'Added by ' + personName(grant.by) + '. Serves ' + grant.channels.map((c) => '#' + channelName(c)).join(', ') + ' until ' + new Date(grant.exp * 1000).toLocaleDateString() + '. ' +
    (grant.mayDeposit ? 'Takes deposits from ' + (grant.deposit.server ? 'everyone who may upload there' : 'the roles chosen') + ': one file up to ' + size(grant.perFile) + ', ' + size(grant.perPerson) + ' a person, ' + size(grant.total) + ' in all.' : 'Takes no deposits.');
};

export function showStores(serverId) {
  document.getElementById('storesModal')?.remove();
  const ww = wire();
  const list = el('div', { id: 'storesList', className: 'modal-field' });
  const body = el('div', { id: 'storesAdd', className: 'modal-field' });
  const status = hint('', 'storesStatus');
  status.setAttribute('role', 'status');
  const actions = el('div', { className: 'modal-actions' });
  const modal = el('div', { id: 'storesModal', className: 'modal-overlay open' },
    el('div', { className: 'modal-box modal-box-520' },
      el('div', { className: 'modal-title', textContent: 'File stores' }),
      hint('A file store is a program an admin runs on their own computer. It keeps copies of files shared in the channels you name and hands them to people who can see those channels. Whoever runs it answers for what is kept there.'),
      list, body, status, actions));
  document.body.appendChild(modal);
  window.ui.dialog.attach(modal);

  let listening = '';
  let timer = null;
  let settling = null;
  const stop = () => {
    if (listening) ww.pool.unsubscribe(listening);
    listening = '';
    clearInterval(timer);
    clearTimeout(settling);
  };
  const redraw = (e) => { if (!modal.isConnected) ww.roles.policy.removeEventListener('updated', redraw); else if (e.detail.serverId === serverId) draw(); };
  const close = () => { stop(); ww.roles.policy.removeEventListener('updated', redraw); modal.remove(); };
  const closer = (text = 'Close') => { const b = button(text, true, 'storesClose'); b.addEventListener('click', close); return b; };
  modal.addEventListener('click', (e) => { if (e.target === modal) close(); });
  const fail = (what, e) => { reportFailure(what, e); status.textContent = what + ': ' + (e && e.message || 'unknown error'); };

  function draw() {
    const rows = [...stateOf(serverId).stores].map(([key, store]) => {
      const row = el('div', { className: 'modal-field bots-row' }, el('div', { textContent: store.name + ' (' + short(key) + ')' }), hint(described(store)));
      row.dataset.store = key;
      if (!store.removed && mayAddStores(serverId)) {
        const remove = button('Remove', true);
        remove.classList.add('stores-remove');
        remove.setAttribute('aria-label', 'Remove the store ' + store.name);
        remove.addEventListener('click', async () => {
          remove.disabled = true;
          try {
            const previous = ownRecord(serverId, key);
            await publish(serverId, policy().storeRevokeTemplate({ server: serverId, store: key, previous: previous?.body, now: Date.now() }), previous);
            ww.audit.record(serverId, 'store-revoked', { subject: key, detail: store.name });
            status.textContent = 'Removed ' + store.name + '. What it already kept stays on that computer until its admin deletes it.';
            draw();
          } catch (e) { remove.disabled = false; fail('Could not remove the store', e); }
        });
        row.append(remove);
      }
      return row;
    });
    list.replaceChildren(...rows);
    if (!rows.length) list.append(hint('No file stores here yet.', 'storesNone'));
  }

  const confirm = (answer, wanted) => {
    const { offer, fingerprint } = answer;
    const name = el('input', { className: 'modal-input', id: 'storeName', value: offer.name, maxLength: 32 });
    body.replaceChildren(
      hint('A program answered your code. Continue only if its terminal shows the same six words.'),
      el('div', { className: 'modal-title', id: 'storeWords', textContent: fingerprint.join(' ') }),
      hint('Its key: ' + short(offer.host)),
      field('Name shown beside files', name),
      hint(wanted.summary, 'storeSummary'));
    status.textContent = 'Check the words, then add it.';
    const add = button('The words match: add the store', false, 'storeConfirm');
    add.addEventListener('click', async () => {
      add.disabled = true;
      try {
        const previous = ownRecord(serverId, offer.host);
        const template = policy().storeGrantTemplate({ state: stateOf(serverId), issuer: me(), server: serverId, store: offer.host, name: name.value.trim(), ...wanted.grant, previous: previous?.body, taken: takenNames(serverId), now: Date.now() });
        await publish(serverId, template, previous);
        ww.audit.record(serverId, 'store-granted', { subject: offer.host, detail: name.value.trim() });
        stop();
        body.replaceChildren();
        status.textContent = 'Added ' + name.value.trim() + '.';
        actions.replaceChildren(closer());
        draw();
      } catch (e) { add.disabled = false; fail('Could not add the store', e); }
    });
    actions.replaceChildren(closer('Cancel'), add);
  };

  const pair = async (wanted) => {
    const { wordlist } = await import(WORDS_URL);
    const caps = window.__zellous.capabilities;
    const pairing = await caps.createPairing({ user: me(), relays: ww.pool.urls, now: Date.now(), encodeBytes: window.NostrTools.nip19.encodeBytes });
    if (!modal.isConnected) return;
    const code = el('textarea', { className: 'modal-input modal-input-code', id: 'storeCommand', readOnly: true, rows: 5, value: caps.sharesiesStoreCommand(pairing.code, wanted.name), ariaLabel: 'Command that starts the store' });
    const copy = button('Copy command', false, 'storeCopy');
    copy.addEventListener('click', () => navigator.clipboard.writeText(code.value).then(() => { copy.textContent = 'Copied'; }, (e) => fail('Could not copy', e)));
    body.replaceChildren(hint('Run this on a computer you control that has Node.js and stays on. It starts sharesies store, which asks you to type yes and then shows six words. The command holds a pairing code: never run a store, or paste a code, that someone else gave you.'), code, copy);
    status.textContent = 'Waiting for the program. The code works for 5 minutes.';
    actions.replaceChildren(closer('Cancel'));
    const answers = new Map();
    const burn = (text) => { stop(); body.replaceChildren(); status.textContent = text; actions.replaceChildren(closer()); };
    listening = 'zstore-' + pairing.id.slice(0, 24);
    ww.pool.subscribe(listening, caps.pairFilters(pairing), async (event) => {
      try {
        const { answer } = await window.__zellous.storePairing.readStoreAnswer(event, pairing, { now: Date.now(), verify: window.NostrTools.verifyEvent, words: wordlist });
        if (!answer || !listening) return;
        answers.set(answer.offer.host, answer);
        if (answers.size > 1) { burn('Someone else has your pairing code: two different programs answered. Close this and start again.'); return; }
        if (settling) return;
        status.textContent = 'A program answered. Checking that it is the only one...';
        settling = setTimeout(() => { if (listening && modal.isConnected) confirm([...answers.values()][0], wanted); }, caps.PAIR_SETTLE_MS);
      } catch (e) { fail('Could not read an answer', e); }
    });
    timer = setInterval(() => {
      if (!modal.isConnected) { stop(); return; }
      if (Math.floor(Date.now() / 1000) >= pairing.expiry) burn('The code has expired. Close this and start again.');
    }, 500);
  };

  const begin = () => {
    if (!mayAddStores(serverId)) { actions.replaceChildren(closer()); return; }
    if (!window.__zellous.capabilities.sharesiesStoreCommand('x', 'x')) {
      body.replaceChildren(hint('A store cannot be added yet: the program that keeps one is in a sharesies release that is not out. This page will offer the command when it is.', 'storesNotYet'));
      actions.replaceChildren(closer());
      return;
    }
    const channels = servable().filter((c) => mayIn(serverId, c.id)).map((c, i) => ({ id: c.id, ...check('storeChannel' + i, '#' + c.name) }));
    const deposits = check('storeDeposits', 'People may deposit files in it', { checked: true });
    const roles = [...stateOf(serverId).roles.values()].filter((r) => !['everyone', 'bridge'].includes(r.id) && !r.deleted).sort((a, b) => b.position - a.position)
      .map((r) => ({ id: r.id, ...check('storeRole-' + r.id, r.name || r.id) }));
    const total = choice('storeTotal', TOTALS, 1024 * MB);
    const perPerson = choice('storePerPerson', PEOPLE, 100 * MB);
    const lasts = choice('storeLasts', LASTS, 30);
    const called = el('input', { type: 'text', className: 'modal-input', id: 'storeWantedName', maxLength: 32, value: 'Shelf', autocomplete: 'off' });
    const next = button('Get the command', false, 'storePair');
    next.addEventListener('click', () => {
      const chosen = channels.filter((c) => c.box.checked).map((c) => c.id);
      if (!chosen.length) { status.textContent = 'Choose at least one channel.'; return; }
      const only = roles.filter((r) => r.box.checked).map((r) => r.id);
      const days = Number(lasts.value);
      const grant = { channels: chosen, deposits: deposits.box.checked, deposit: only.length ? { roles: only } : { server: true }, total: Number(total.value), perPerson: Math.min(Number(perPerson.value), Number(total.value)), lasts: days * DAY - MARGIN_S };
      const summary = 'It serves ' + chosen.map((c) => '#' + channelName(c)).join(', ') + ' for ' + days + ' days. ' + (grant.deposits ? 'Deposits from ' + (only.length ? 'the roles chosen' : 'everyone who may upload there') + ', up to ' + size(grant.perPerson) + ' a person and ' + size(grant.total) + ' in all.' : 'No deposits.');
      next.disabled = true;
      pair({ name: called.value, grant, summary }).catch((e) => fail('Could not start pairing', e));
    });
    body.replaceChildren(
      el('div', { className: 'modal-label', textContent: 'Add a file store' }),
      hint('Private channels cannot be served yet.'),
      el('div', { className: 'modal-field', id: 'storeChannels' }, el('div', { className: 'modal-label', textContent: 'Channels it serves' }), ...channels.map((c) => c.node)),
      field('Name for the store', called), deposits.node,
      roles.length ? el('div', { className: 'modal-field' }, el('div', { className: 'modal-label', textContent: 'Only these roles may deposit (none ticked: everyone who may upload)' }), ...roles.map((r) => r.node)) : null,
      field('Space in all, at most', total), field('Space for one person, at most', perPerson), field('Lasts', lasts));
    actions.replaceChildren(closer(), next);
  };

  ww.roles.policy.addEventListener('updated', redraw);
  draw();
  begin();
}
