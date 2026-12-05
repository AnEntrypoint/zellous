import { reportFailure } from '../failure.js';
import { keeping } from './keep-actions.js';
import { permissionMatrix } from './permission-matrix.js';

// Only permissions something in the app or wireweave actually asks about are offered.
const BITS = [
  ['send', 'Send messages', true], ['react', 'React', true], ['upload', 'Upload files', true], ['thread', 'Start threads', true],
  ['manage-messages', 'Delete others’ messages and read their reports (not slowed)', true],
  ['voice-join', 'Join voice', true], ['voice-speak', 'Speak', true], ['voice-video', 'Use the camera', true], ['screen-share', 'Share the screen', true], ['page-share', 'Share a page', true],
  ['cap-host:terminal', 'Share a terminal', true], ['cap-host:bot', 'Add and remove bots', true], ['cap-host:store', 'Add and remove file stores', true],
  ['invite', 'Make invites', false], ['admit', 'Let people in', false], ['timeout', 'Time people out', false], ['mute', 'Mute people in a channel', false],
  ['voice-moderate', 'Server mute, deafen and move', false], ['nicknames', 'Change others’ nicknames', false], ['kick', 'Disconnect from voice', false],
  ['ban', 'Ban and kick', false], ['manage-roles', 'Edit roles below their own', false], ['manage-server', 'Revoke anyone’s invites', false], ['view-audit', 'Read the audit log (entries written from then on)', false], ['automod', 'Run auto moderation while online', false],
];
const BUILT_IN = ['moderator', 'editor', 'admin'];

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

export const mayEditRoles = (serverId) => wire().roles.policy.decide(serverId, wire().auth.pubkey, 'manage-roles').allow;

const button = (textContent, id, fn, extra = '') => {
  const node = el('button', { type: 'button', className: 'modal-btn' + extra, textContent, ...(id ? { id } : {}) });
  node.addEventListener('click', async () => {
    node.disabled = true;
    try { await fn(); } catch (e) { reportFailure(textContent, e); window.ui.showToast(textContent + ' failed: ' + (e && e.message || 'unknown error'), 6000, 'error'); }
    node.disabled = false;
  });
  return node;
};
const select = (id, label, options, value) => {
  const node = el('select', { id, className: 'modal-input', ariaLabel: label }, ...options.map(([v, text]) => el('option', { value: v, textContent: text })));
  if (value !== undefined && options.some(([v]) => v === value)) node.value = value;
  return node;
};
const field = (label, node) => el('div', { className: 'modal-field' }, el('label', { className: 'modal-label', textContent: label, ...(node.id ? { htmlFor: node.id } : {}) }), node);
const check = (bit, label, checked, disabled) => {
  const box = el('input', { type: 'checkbox', checked, disabled });
  box.dataset.bit = bit;
  return el('div', {}, el('label', {}, box, ' ' + label));
};
const ticked = (root) => [...root.querySelectorAll('input[data-bit]:checked')].map((b) => b.dataset.bit);
const hint = (textContent) => el('div', { className: 'modal-hint', textContent });

export function showRoles(serverId) {
  const ww = wire();
  const { roles, invites } = ww;
  const policy = roles.policy;
  const me = ww.auth.pubkey;
  const state = () => policy.state(serverId);
  const holds = (bit) => policy.decide(serverId, me, bit).allow;
  const rankOf = (pubkey) => (pubkey === state().owner ? 1000 : (state().members.get(pubkey) || []).reduce((top, id) => Math.max(top, state().roles.get(id)?.position || 0), 0));
  const custom = () => [...state().roles.values()].filter((r) => !['everyone', 'bridge', ...BUILT_IN].includes(r.id)).sort((a, b) => b.position - a.position || (a.name < b.name ? -1 : 1));
  const below = () => [...custom(), ...BUILT_IN.map((id) => state().roles.get(id))].filter((r) => r.position < rankOf(me));
  const people = () => [...new Set([...(window.state.roomMembers || []).map((m) => m.id), ...state().members.keys()])].filter((id) => /^[0-9a-f]{64}$/.test(id) && id !== state().owner && id !== me);
  const channels = () => (window.state.channels || []).filter((c) => c.type !== 'category' && !c.bridged);

  document.getElementById('rolesModal')?.remove();
  const body = el('div', { id: 'rolesBody' });
  const close = el('button', { type: 'button', className: 'modal-btn secondary', textContent: 'Close' });
  const tabs = el('div', { className: 'modal-actions' });
  const modal = el('div', { id: 'rolesModal', className: 'modal-overlay open' },
    el('div', { className: 'modal-box modal-box-520' }, el('div', { className: 'modal-title', textContent: 'Roles and permissions' }), tabs, body, el('div', { className: 'modal-actions' }, close)));
  document.body.appendChild(modal);
  window.ui.dialog.attach(modal);
  close.addEventListener('click', () => modal.remove());
  modal.addEventListener('click', (e) => { if (e.target === modal) modal.remove(); });
  const done = (said) => window.ui.showToast(said, 4000, 'info');

  const editRole = (role) => {
    const everyone = role && role.id === 'everyone';
    const name = el('input', { id: 'roleName', className: 'modal-input', maxLength: 40, value: role ? role.name : '', placeholder: 'Role name' });
    const color = el('input', { id: 'roleColor', type: 'color', value: role?.color && role.color.length === 7 ? role.color : '#5865f2' });
    const position = el('input', { id: 'rolePosition', type: 'number', className: 'modal-input', min: 1, max: rankOf(me) - 1, value: role ? role.position : 200 });
    const boxes = el('div', { className: 'modal-field' }, ...BITS.map(([bit, label]) => check(bit, label, !!role?.allow.includes(bit), !holds(bit) && !role?.allow.includes(bit))));
    const save = async () => {
      // Permissions this editor does not list are carried as they were.
      const unlisted = (role?.allow || []).filter((bit) => !BITS.some(([b]) => b === bit));
      const allow = [...unlisted, ...ticked(boxes)];
      if (everyone) await invites.setEveryone(serverId, allow);
      else {
        if (!name.value.trim()) throw new Error('give the role a name');
        const id = role ? role.id : (name.value.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 24) || 'role') + '-' + Math.random().toString(16).slice(2, 6);
        await roles.saveRole(serverId, { id, name: name.value.trim(), color: color.value, position: Number(position.value), allow });
      }
      done('Saved');
      showTab('roles');
    };
    body.replaceChildren(
      ...(everyone ? [hint('What everyone may do who has joined.')] : [field('Name', name), field('Colour', color), field('Rank (1 to ' + (rankOf(me) - 1) + '; higher outranks lower; Editor 400, Moderator 600, Admin 800)', position)]),
      boxes,
      el('div', { className: 'modal-actions' },
        button('Back', 'roleBack', () => showTab('roles'), ' secondary'),
        ...(role && !everyone ? [button('Delete role', 'roleDelete', async () => {
          if (!await window.ui.confirm({ title: 'Delete the role ' + role.name + '?', message: 'People who hold it lose what it gave them.', confirmLabel: 'Delete', danger: true })) return;
          await roles.saveRole(serverId, { ...role, deleted: true });
          done('Deleted');
          showTab('roles');
        }, ' secondary')] : []),
        button('Save role', 'roleSave', save)));
  };

  const rolesTab = () => {
    const rows = custom().map((r) => {
      const row = el('div', { className: 'modal-actions' }, el('span', { textContent: r.name + ' (rank ' + r.position + ')' }), ...(r.position < rankOf(me) ? [button('Edit', '', () => editRole(r), ' secondary')] : []));
      row.dataset.role = r.id;
      return row;
    });
    body.replaceChildren(
      ...(rows.length ? rows : [hint('No roles of your own yet. Moderator, Editor and Admin are built in.')]),
      el('div', { className: 'modal-actions' },
        ...(me === state().owner ? [button('What everyone may do', 'roleEveryone', () => editRole(state().roles.get('everyone')), ' secondary')] : []),
        button('New role', 'roleNew', () => editRole(null))));
  };

  const peopleTab = (chosen) => {
    const person = select('rolePerson', 'Person', [['', 'Choose a person'], ...people().filter((id) => rankOf(id) < rankOf(me)).map((id) => [id, nameOf(id)])], chosen);
    const key = el('input', { id: 'rolePersonKey', className: 'modal-input', placeholder: 'or paste an npub', ariaLabel: 'Public key' });
    const boxes = el('div', { className: 'modal-field', id: 'rolePersonRoles' });
    const who = () => keyOf(key.value) || person.value;
    const draw = () => {
      const held = state().members.get(who()) || [];
      boxes.replaceChildren(...(who() ? below().map((r) => check(r.id, r.name, held.includes(r.id), false)) : []));
    };
    person.addEventListener('change', draw);
    key.addEventListener('input', draw);
    draw();
    body.replaceChildren(field('Person', person), key, boxes, el('div', { className: 'modal-actions' }, button('Save their roles', 'personSave', async () => {
      const pubkey = who();
      if (!pubkey) throw new Error('choose a person first');
      const kept = (state().members.get(pubkey) || []).filter((id) => !below().some((r) => r.id === id));
      const wanted = [...kept, ...ticked(boxes)];
      const saved = await keeping(serverId, roles.lapseOf(serverId, 'member', [pubkey], { roles: wanted }), nameOf(pubkey), () => roles.setMemberRoles(serverId, pubkey, wanted));
      if (saved) done('Saved');
    })));
  };

  const channelTab = () => {
    const channel = select('ovChannel', 'Channel', channels().map((c) => [c.id, (c.parentChannelId ? 'thread ' : '#') + c.name]), window.state.currentChannelId);
    const targets = [state().roles.get('everyone'), ...below()].map((r) => [r.id, r.name]);
    const who = select('ovWho', 'Role or person', [...targets, ...people().filter((id) => rankOf(id) < rankOf(me)).map((id) => [id, nameOf(id)])]);
    const rows = el('div', { className: 'modal-field', id: 'ovRows' });
    const draw = () => {
      const now = state().overrides.get(channel.value + ':' + who.value);
      rows.replaceChildren(...BITS.filter(([, , perChannel]) => perChannel).map(([bit, label]) => {
        const pick = select('ov-' + bit, label, [['', 'As their roles say'], ['allow', 'Allow'], ['deny', 'Deny']], now?.allow.includes(bit) ? 'allow' : now?.deny.includes(bit) ? 'deny' : '');
        pick.dataset.bit = bit;
        if (!holds(bit)) pick.querySelector('option[value="allow"]').disabled = true;
        return field(label, pick);
      }));
    };
    channel.addEventListener('change', draw);
    who.addEventListener('change', draw);
    draw();
    body.replaceChildren(field('Channel', channel), field('Role or person', who), rows, hint('Deny hides what is sent after you save; it removes nothing from relays.'), el('div', { className: 'modal-actions' }, button('Save channel permissions', 'ovSave', async () => {
      const now = state().overrides.get(channel.value + ':' + who.value);
      const unlisted = (list) => (list || []).filter((bit) => !BITS.some(([b, , perChannel]) => perChannel && b === bit));
      const chosen = (value) => [...rows.querySelectorAll('select[data-bit]')].filter((s) => s.value === value).map((s) => s.dataset.bit);
      await roles.setOverride(serverId, channel.value, who.value, { allow: [...unlisted(now?.allow), ...chosen('allow')], deny: [...unlisted(now?.deny), ...chosen('deny')] });
      done('Saved');
    })));
  };

  const matrixTab = () => body.replaceChildren(...permissionMatrix(state(), channels().filter((c) => !c.parentChannelId), [['view', 'See the channel'], ...BITS, ['mention-everyone', 'Mention everyone']]));

  const TABS = [['roles', 'Roles', rolesTab], ['people', 'People', peopleTab], ['channels', 'Channels', channelTab], ['matrix', 'Overview', matrixTab]];
  function showTab(id) {
    for (const node of tabs.children) node.setAttribute('aria-pressed', String(node.dataset.tab === id));
    TABS.find((t) => t[0] === id)[2]();
  }
  tabs.replaceChildren(...TABS.map(([id, label]) => { const node = button(label, 'rolesTab-' + id, () => showTab(id), ' secondary'); node.dataset.tab = id; return node; }));
  showTab('roles');
}
