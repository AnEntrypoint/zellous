import { reportFailure } from '../failure.js';

const el = (tag, props = {}, ...children) => {
  const node = Object.assign(document.createElement(tag), props);
  node.append(...children);
  return node;
};
const short = (pubkey) => { const npub = window.NostrTools.nip19.npubEncode(pubkey); return npub.slice(0, 12) + '…' + npub.slice(-6); };
const nameOf = (pubkey) => {
  const name = String(window.chat.resolveProfile(pubkey) || '').replace(/[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u2028-\u202e\u2066-\u2069]/g, '').slice(0, 40);
  return name ? name + ' (' + short(pubkey) + ')' : short(pubkey);
};
const keyOf = (text) => {
  const value = String(text || '').trim();
  if (/^[0-9a-f]{64}$/.test(value)) return value;
  try { const { type, data } = window.NostrTools.nip19.decode(value); return type === 'npub' ? data : ''; } catch { return ''; }
};
const wire = () => window.__zellous.wireweave;
const stateOf = (serverId) => wire().roles.policy.state(serverId);

export const screens = (serverId) => !!stateOf(serverId).rules.screening;
export const mayAdmit = (serverId) => screens(serverId) && wire().roles.policy.decide(serverId, wire().auth.pubkey, 'admit').allow;

const requests = new Map();
const listeners = new Set();
export const noteRequest = (serverId, request) => {
  const list = requests.get(serverId) || requests.set(serverId, new Map()).get(serverId);
  if (list.has(request.joiner)) return;
  list.set(request.joiner, request);
  for (const fn of listeners) fn();
};
export const waitingFor = (serverId) => {
  if (!mayAdmit(serverId)) return [];
  const state = stateOf(serverId);
  return [...(requests.get(serverId)?.values() || [])].filter((r) => !state.admitted.has(r.joiner) && !state.banned.has(r.joiner));
};

const dialog = (id, title, ...body) => {
  document.getElementById(id)?.remove();
  const close = el('button', { type: 'button', className: 'modal-btn secondary', textContent: 'Close' });
  const modal = el('div', { id, className: 'modal-overlay open' },
    el('div', { className: 'modal-box modal-box-520' }, el('div', { className: 'modal-title', textContent: title }), ...body, el('div', { className: 'modal-actions' }, close)));
  document.body.appendChild(modal);
  window.ui.dialog.attach(modal);
  close.addEventListener('click', () => modal.remove());
  modal.addEventListener('click', (e) => { if (e.target === modal) modal.remove(); });
  return modal;
};
const act = (label, fn, props = {}) => {
  const button = el('button', { type: 'button', className: 'modal-btn', textContent: label, ...props });
  button.addEventListener('click', async () => {
    button.disabled = true;
    try { await fn(); } catch (e) { reportFailure(label, e); window.ui.showToast(label + ' failed: ' + (e && e.message || 'unknown error'), 5000, 'error'); }
    button.disabled = false;
  });
  return button;
};

export function showScreening(serverId) {
  const me = wire().auth.pubkey;
  const required = el('input', { type: 'checkbox', id: 'screenOn', checked: screens(serverId) });
  const present = () => [...new Set((window.state.roomMembers || []).map((m) => m.id))].filter((id) => id !== me && !stateOf(serverId).admitted.has(id));
  const keep = el('input', { type: 'checkbox', id: 'screenKeep', checked: true });
  const here = screens(serverId) ? 0 : present().length;
  const bridged = window.serverRoles.bridgeKeys(serverId).length > 0;
  const work = el('select', { id: 'screenWork', className: 'modal-input', ariaLabel: 'Proof of work' }, ...[['0', 'None'], ['1', 'Light: a moment per message'], ['2', 'Medium: a second or two per message'], ['3', 'Heavy: several seconds per message']].map(([value, textContent]) => el('option', { value, textContent })));
  const workNow = String(stateOf(serverId).rules.verification || 0);
  work.value = workNow;
  const save = act('Save', async () => {
    const turningOn = required.checked && !screens(serverId);
    const members = turningOn && keep.checked ? present() : [];
    if (required.checked !== screens(serverId)) await wire().invites.setScreening(serverId, required.checked);
    for (const member of members) await wire().invites.admit(serverId, member);
    if (work.value !== workNow) await wire().invites.setVerification(serverId, Number(work.value));
    window.ui.showToast(required.checked ? 'Only people let in can take part now' : 'Anyone who joins can take part now', 4000, 'info');
    modal.remove();
  }, { id: 'screenSave' });
  const modal = dialog('screeningModal', 'Who may take part',
    el('div', { className: 'modal-field' }, el('label', {}, required, ' Only people let in can post, react, speak or share')),
    el('div', { className: 'modal-hint', textContent: 'People are let in by you or your staff, or by the person who invited them while that person is online. Everyone can still read: this is not secrecy.' }),
    ...(here ? [el('div', { className: 'modal-field' }, el('label', {}, keep, ' Let in the ' + here + (here === 1 ? ' person' : ' people') + ' seen here now'))] : []),
    ...(bridged ? [el('div', { className: 'modal-hint', textContent: 'Not working yet: messages mirrored from Discord are hidden while this is on, until the bridge lets its authors in.' })] : []),
    el('div', { className: 'modal-field' }, el('label', { className: 'modal-label', htmlFor: 'screenWork', textContent: 'Proof of work before posting' }), work),
    el('div', { className: 'modal-hint', textContent: 'Each message then costs the sender’s device some computing, which makes floods slow. People with a role are not asked. Posts from apps that skip it are hidden' + (bridged ? ', and that includes messages mirrored from Discord until the bridge does the work' : '') + '.' }),
    el('div', { className: 'modal-actions' }, save));
}

export function showAdmissions(serverId) {
  const list = el('div', { id: 'admissionList', className: 'modal-field' });
  const key = el('input', { className: 'modal-input', id: 'admissionKey', ariaLabel: 'Public key to let in', placeholder: 'npub…' });
  const letIn = async (pubkey) => {
    await wire().invites.admit(serverId, pubkey);
    window.ui.showToast(nameOf(pubkey) + ' is let in', 4000, 'info');
    draw();
  };
  const modal = dialog('admissionModal', 'Waiting to be let in', list,
    el('div', { className: 'modal-field' }, key, act('Let in by key', async () => {
      const pubkey = keyOf(key.value);
      if (!pubkey) throw new Error('that is not a public key');
      await letIn(pubkey);
      key.value = '';
    }, { id: 'admissionByKey' })));
  function draw() {
    const waiting = waitingFor(serverId);
    list.replaceChildren(...waiting.map((r) => {
      const row = el('div', { className: 'modal-field' }, el('div', { className: 'modal-hint', textContent: nameOf(r.joiner) + ' used an invite from ' + nameOf(r.param.split('.')[0]) }), el('div', { className: 'modal-actions' }, act('Let in', () => letIn(r.joiner))));
      row.dataset.joiner = r.joiner;
      return row;
    }));
    if (!waiting.length) list.textContent = 'Nobody is waiting.';
  }
  const changed = () => { if (!modal.isConnected) { listeners.delete(changed); wire().roles.policy.removeEventListener('updated', changed); return; } draw(); };
  listeners.add(changed);
  wire().roles.policy.addEventListener('updated', changed);
  draw();
}
