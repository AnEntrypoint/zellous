import { reportFailure } from '../failure.js';
import { trait } from '../modules/registry.js';

const el = (tag, props = {}, ...children) => {
  const node = Object.assign(document.createElement(tag), props);
  node.append(...children.filter(Boolean));
  return node;
};
const hint = (text, id = '') => el('div', { className: 'modal-hint', textContent: text, ...(id ? { id } : {}) });
const button = (text, secondary = false, id = '') => el('button', { type: 'button', className: 'modal-btn' + (secondary ? ' secondary' : ''), textContent: text, ...(id ? { id } : {}) });
const field = (label, control) => el('div', { className: 'modal-field' }, el('label', { className: 'modal-label', textContent: label, htmlFor: control.id }), control);
const tick = (id, text, props = {}) => { const box = el('input', { type: 'checkbox', id, ...props }); return { box, node: el('label', { className: 'modal-hint' }, box, ' ' + text) }; };
const wire = () => window.__zellous && window.__zellous.wireweave;
const serverState = (serverId) => wire().roles.policy.state(serverId);

const LIST_WAIT_MS = 8000;
const SLOW_SIGNER = 'With a browser extension or a remote signer, opening a private channel can be slow: it may have to try up to 500 keys.';
export const LOST = [
  'Lost a device but kept your key (another device, or a backup): sign in with the key. The keys are on the relays and open again; nobody has to do anything.',
  'Lost your key: nothing can be recovered for it, by you, the owner or anyone else. Come back with a new key and ask for the role again; take the old key out of the roles.',
  'Device or key stolen: ask an admin to remove that key at once. What it could already read stays read; the new key protects what follows.',
];
const LIMITS = 'Relays see who posts here, when and how much, never the text or the name. Anyone with access can copy what they read. Someone removed keeps everything they could already read, for good: the encrypted posts stay on the relays. One leaked channel key opens everything posted under it.';
const WHY = {
  'no-cipher': 'This signer cannot encrypt (NIP-44), so it cannot read or post in private channels',
  'policy-unreadable': 'Most relays are not answering, so nothing is sent',
  'not-allowed': 'You do not have permission to send in this channel',
  'no-key': 'Waiting to be given this channel\u2019s key by someone who hands keys out',
  'waiting-new-keys': 'Waiting for a new key: someone who hands keys out has to be online',
};

export const isSealed = (channel) => !!channel && !!trait(channel.type, 'sealed');

const roomOf = (serverId, channelId) => { const ww = wire(); return ww && ww.auth.pubkey && /^[0-9a-f]{32}$/.test(channelId) ? ww.privateSessions.open(serverId, channelId) : null; };

export const sealedRefusal = (why) => WHY[why] || WHY['no-key'];

export const sealedLock = (serverId, channel) => {
  if (!isSealed(channel)) return null;
  const check = roomOf(serverId, channel.id)?.canSend() || { ok: false, why: 'no-cipher' };
  return check.ok ? null : { permission: check.why === 'not-allowed', reason: sealedRefusal(check.why), toast: sealedRefusal(check.why) };
};

const modal = (id, title, ...children) => {
  const { dialog } = window.__zellous.helpers;
  document.getElementById(id)?.remove();
  const status = hint('', id + 'Status');
  status.setAttribute('role', 'status');
  const actions = el('div', { className: 'modal-actions' });
  const overlay = el('div', { id, className: 'modal-overlay open' }, el('div', { className: 'modal-box' }, el('div', { className: 'modal-title', textContent: title }), ...children, status, actions));
  document.body.append(overlay);
  const dismiss = () => overlay.remove();
  const closing = button('Close', true, id + 'Close');
  closing.addEventListener('click', dismiss);
  actions.append(closing);
  window.ui.dialog.attach(overlay);
  return { actions, status, dismiss };
};

export const mayMakePrivate = (serverId) => !!wire() && !!wire().auth.pubkey && serverId.split(':')[0] === wire().auth.pubkey;

const listed = async (id) => {
  const end = Date.now() + LIST_WAIT_MS;
  const found = () => (window.state.channels || []).find((c) => c.id === id);
  while (!found() && Date.now() < end) await new Promise((resolve) => setTimeout(resolve, 100));
  return found();
};

const staysPublic = (name) => 'What was already posted in #' + name + ' stays public on the relays, for good.';

export function showNewPrivate(serverId, from = null) {
  const ww = wire();
  const name = el('input', { type: 'text', id: 'privateName', className: 'modal-input', maxLength: 100, autocomplete: 'off', value: from ? from.name : '' });
  const hadAccess = (role) => (from ? !!serverState(serverId).overrides.get(from.id + ':' + role)?.allow.includes('view') : false) || role === 'admin';
  const roles = [...serverState(serverId).roles.values()].filter((r) => !['everyone', 'bridge'].includes(r.id) && !r.deleted).sort((a, b) => b.position - a.position);
  const picks = roles.map((r) => ({ id: r.id, ...tick('privateRole-' + r.id, r.name || r.id, { checked: hadAccess(r.id) }) }));
  const history = tick('privateHistory', 'New members can read the history. Once given, this cannot be taken back.');
  const { actions, status, dismiss } = modal('privateNew', from ? 'Continue #' + from.name + ' as a private channel' : 'New private channel',
    from ? hint(staysPublic(from.name) + ' This makes a new channel for what comes next; the old one stays as it is.', 'privateFrom') : null,
    hint('Encrypted: only the owner and the roles you pick can read it. ' + LIMITS), field('Name', name),
    el('div', { className: 'modal-field' }, el('span', { className: 'modal-label', textContent: 'Roles that may read and post' }), ...picks.map((p) => p.node)),
    history.node, hint(SLOW_SIGNER));
  const make = button('Make private channel', false, 'privateMake');
  actions.append(make);
  make.addEventListener('click', async () => {
    make.disabled = true;
    status.textContent = 'Making it and handing out keys…';
    try {
      const id = await ww.privateSessions.make({ serverId, channels: ww.channels, roles: ww.roles, name: name.value, categoryId: 'general', allow: picks.filter((p) => p.box.checked).map((p) => p.id), history: history.box.checked });
      const made = await listed(id);
      dismiss();
      if (made) window.ui.actions.switchChannel(made);
      else window.ui.showToast('The private channel was made. Open it from the channel list.', 5000, 'info');
      if (from) window.ui.showToast('Made. ' + staysPublic(from.name), 6000, 'info');
    } catch (e) {
      reportFailure('Could not make the private channel', e);
      status.textContent = e.message || String(e);
      make.disabled = false;
    }
  });
}

export function showPrivateInfo(serverId, channel) {
  const room = roomOf(serverId, channel.id);
  const check = room?.canSend() || { ok: false, why: 'no-cipher' };
  const epoch = room && room.epochs.size ? Math.max(...room.epochs.keys()) : 0;
  modal('privateInfo', 'Private channel: ' + channel.name,
    hint(check.ok ? 'You hold the current key (number ' + epoch + ').' : sealedRefusal(check.why) + '.', 'privateKeyState'),
    hint(LIMITS), hint(channel.history ? 'New members can read the history.' : 'New members read nothing posted before they were let in.'),
    el('div', { className: 'modal-field', id: 'privateLost' }, el('span', { className: 'modal-label', textContent: 'If you lose a device or a key' }), ...LOST.map((line) => hint(line))),
    hint(SLOW_SIGNER), hint('Search finds what this device has opened here since the page loaded; no relay is asked for the words. Unread marks come from the same opened messages, and a desktop notification says only that something arrived.'), hint('Files added here are encrypted before upload. Not built yet here: reactions and threads.'));
}

export const mayRenamePrivate = (serverId, channel) => isSealed(channel) && !!roomOf(serverId, channel.id)?.mayManage();

export function showRenamePrivate(serverId, channel) {
  const name = el('input', { type: 'text', id: 'privateRenameName', className: 'modal-input', maxLength: 100, autocomplete: 'off', value: channel.name });
  const { actions, status, dismiss } = modal('privateRename', 'Rename the private channel',
    hint('The name travels with the channel\u2019s key, so renaming makes a new key and hands it to everyone who may read. Those allowed see the new name; the old one stays readable to whoever had it.'), field('Name', name));
  const save = button('Rename', false, 'privateRenameSave');
  actions.append(save);
  save.addEventListener('click', async () => {
    save.disabled = true;
    status.textContent = 'Handing out a new key\u2026';
    try {
      await roomOf(serverId, channel.id).rename({ name: name.value });
      dismiss();
      window.ui.showToast('Renamed.', 3000, 'info');
    } catch (e) {
      reportFailure('Could not rename the private channel', e);
      status.textContent = e.message || String(e);
      save.disabled = false;
    }
  });
}
