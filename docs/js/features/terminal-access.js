import { reportFailure } from '../failure.js';
import { publicKeyOf } from './bridge-keys.js';

const el = (tag, props = {}, ...children) => {
  const node = Object.assign(document.createElement(tag), props);
  node.append(...children.filter(Boolean));
  return node;
};
const hint = (text, id = '') => el('div', { className: 'modal-hint', textContent: text, ...(id ? { id } : {}) });
const field = (label, control) => el('div', { className: 'modal-field' }, el('label', { className: 'modal-label', textContent: label, htmlFor: control.id }), control);

const WORDS = {
  terminal: { may: 'May type (you also confirm this person at the terminal)', admin: ' As a named admin you can let people watch, not type.', strong: ' may type', weak: ' may watch', given: 'Given. Confirm this person at your terminal when they join.', about: 'Watching shows the whole screen, including what is already on it.' },
  forward: { may: 'Full use: may send changes (you also confirm this person at the computer)', admin: ' As a named admin you can let people read, not change anything.', strong: ' has full use', weak: ' may read', given: 'Given. Confirm this person at your computer when they connect.', about: 'Whoever you let in reaches the app as if they were on the computer that shares it. Read only lets them open its pages.' },
};

export function showTerminalAccess({ forward = false, title, mine, mayType, members, roles, nameOf, standing, give, remove }) {
  document.getElementById('terminalAccessModal')?.remove();
  const words = WORDS[forward ? 'forward' : 'terminal'];
  const kind = el('select', { className: 'modal-input', id: 'accessKind' },
    el('option', { value: 'user', textContent: 'One person' }),
    roles.length ? el('option', { value: 'role', textContent: 'Everyone with a role' }) : null,
    el('option', { value: 'server', textContent: 'Everyone in the server' }));
  const people = el('datalist', { id: 'accessPeople' }, ...members.map((pubkey) => el('option', { value: window.NostrTools.nip19.npubEncode(pubkey), label: nameOf(pubkey) })));
  const person = el('input', { className: 'modal-input modal-input-code', id: 'accessPerson', placeholder: 'npub1... or pick from the list', autocomplete: 'off', spellcheck: false });
  person.setAttribute('list', 'accessPeople');
  const role = el('select', { className: 'modal-input', id: 'accessRole' }, ...roles.map((r) => el('option', { value: r.id, textContent: r.name })));
  const personField = field('Person', person);
  const roleField = field('Role', role);
  const typing = el('input', { type: 'checkbox', id: 'accessType' });
  const typingRow = el('label', { className: 'modal-hint' }, typing, ' ' + words.may);
  const status = hint('', 'accessStatus');
  status.setAttribute('role', 'status');
  const list = el('div', { className: 'modal-field', id: 'accessList' });
  const submit = el('button', { type: 'submit', className: 'modal-btn', id: 'accessGive', textContent: 'Give access' });
  const close = el('button', { type: 'button', className: 'modal-btn secondary', textContent: 'Close' });
  const form = el('form', {}, field('Who', kind), personField, roleField, people, mine && mayType ? typingRow : null, submit);
  const modal = el('div', { id: 'terminalAccessModal', className: 'modal-overlay open' },
    el('div', { className: 'modal-box modal-box-520' },
      el('div', { className: 'modal-title', textContent: title }),
      hint(words.about + ' Access lasts 15 minutes at a time and is renewed while you keep Zellous open.' + (mine ? '' : words.admin)),
      form, status, list,
      el('div', { className: 'modal-actions' }, close)));
  document.body.appendChild(modal);
  window.ui.dialog.attach(modal);
  const shape = () => {
    personField.hidden = kind.value !== 'user';
    roleField.hidden = kind.value !== 'role';
    typingRow.hidden = kind.value !== 'user';
    if (kind.value !== 'user') typing.checked = false;
  };
  const whoOf = (grantee) => (grantee === 'server' ? 'Everyone in the server' : grantee.startsWith('role.') ? 'Role ' + ((roles.find((r) => r.id === grantee.slice(5)) || {}).name || grantee.slice(5)) : nameOf(grantee));
  const draw = () => {
    const rows = standing();
    list.replaceChildren(...rows.map((grant) => {
      const stop = el('button', { type: 'button', className: 'modal-btn secondary', textContent: 'Remove' });
      stop.setAttribute('aria-label', 'Remove access of ' + whoOf(grant.grantee));
      stop.addEventListener('click', () => run(stop, () => remove(grant), 'Access removed.'));
      const row = el('div', { className: 'modal-field' }, el('span', { textContent: whoOf(grant.grantee) + (grant.strong ? words.strong : words.weak) }), stop);
      row.dataset.grantee = grant.grantee;
      return row;
    }));
    if (!rows.length) list.textContent = 'Nobody has access yet.';
  };
  const run = async (button, work, done) => {
    button.disabled = true;
    try { await work(); status.textContent = done; draw(); }
    catch (e) { reportFailure('Could not change terminal access', e); status.textContent = 'Could not change access: ' + (e && e.message || 'unknown error'); }
    button.disabled = false;
  };
  kind.addEventListener('change', shape);
  close.addEventListener('click', () => modal.remove());
  modal.addEventListener('click', (e) => { if (e.target === modal) modal.remove(); });
  form.addEventListener('submit', (e) => {
    e.preventDefault();
    let target;
    if (kind.value === 'user') {
      const pubkey = publicKeyOf(person.value);
      if (!pubkey) { status.textContent = 'That is not a valid npub or public key.'; person.focus(); return; }
      target = { user: pubkey };
    } else target = kind.value === 'role' ? { role: role.value } : { server: true };
    run(submit, async () => { await give(target, typing.checked); person.value = ''; }, typing.checked ? words.given : 'Given.');
  });
  shape();
  draw();
}
