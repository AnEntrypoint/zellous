import { reportFailure } from '../failure.js';

const SAID = {
  ban: 'banned', unban: 'unbanned', 'server-kick': 'kicked', timeout: 'timed out', 'timeout-lifted': 'lifted the timeout of', mute: 'muted', unmute: 'unmuted',
  'voice-disconnect': 'disconnected from voice', 'voice-moderate': 'changed server mute or deafen for', nickname: 'changed the nickname of', role: 'saved a role', 'role-deleted': 'deleted a role',
  'member-roles': 'set the roles of', 'channel-permissions': 'changed channel permissions', rules: 'changed the server rules', admit: 'let in', refuse: 'removed the admission of',
  'message-deleted': 'deleted a message by', 'event-cancelled': 'cancelled an event of', 'poll-closed': 'closed a poll of', 'report-resolved': 'resolved a report about',
  'share-start': 'started a share', 'grant-used': 'used a grant', join: 'let a viewer join', leave: 'saw a viewer leave', 'input-enabled': 'enabled typing for', denied: 'refused', revoke: 'revoked', panic: 'pressed panic', 'share-end': 'ended a share', requests: 'recorded forwarded requests',
  'bot-granted': 'added the bot', 'bot-revoked': 'removed the bot', 'bot-started': 'started', 'bot-stopped': 'stopped', 'bot-refused': 'refused calls', 'bot-limited': 'hit its rate limit',
  'store-granted': 'added the file store', 'store-revoked': 'removed the file store', 'store-started': 'started', 'store-deposit': 'kept', 'store-delete': 'deleted', 'store-refused': 'refused requests',
};
const bytes = (n) => (n < 1024 ? n + ' B' : n < 1048576 ? (n / 1024).toFixed(1) + ' KB' : (n / 1048576).toFixed(1) + ' MB');
const kept = (files) => files.map((f) => 'a file of ' + bytes(f.size) + ' (' + f.sha256.slice(0, 8) + ')' + (f.subject ? ' from ' + nameOf(f.subject) : '')).join(', ');

const el = (tag, props = {}, ...children) => {
  const node = Object.assign(document.createElement(tag), props);
  node.append(...children);
  return node;
};
const short = (pubkey) => { const npub = window.NostrTools.nip19.npubEncode(pubkey); return npub.slice(0, 12) + '…' + npub.slice(-6); };
export const nameOf = (pubkey) => {
  const name = String(window.chat.resolveProfile(pubkey) || '').replace(/[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u2028-\u202e\u2066-\u2069]/g, '').slice(0, 40);
  return name ? name + ' (' + short(pubkey) + ')' : short(pubkey);
};
const wire = () => window.__zellous.wireweave;
const channelName = (id) => (window.state.channels || []).find((c) => c.id === id)?.name || id;

export const mayReadAudit = (serverId) => wire().roles.policy.decide(serverId, wire().auth.pubkey, 'view-audit').allow;

const sentence = (e) => (e.store ? ['The file store', nameOf(e.by), SAID[e.type] || e.type, kept(e.files || []), e.count ? e.count + ' times' : ''].filter(Boolean).join(' ') : e.bot ? ['The bot', nameOf(e.by), SAID[e.type] || e.type, e.count ? e.count + ' times' : ''].filter(Boolean).join(' ') : [
  e.host ? 'Share host of ' + nameOf(e.by) : nameOf(e.by),
  SAID[e.type] || e.type,
  e.subject && /^[0-9a-f]{64}$/.test(e.subject) ? nameOf(e.subject) : '',
  e.channel ? 'in #' + channelName(e.channel) : '',
  e.minutes ? 'for ' + e.minutes + ' min' : '',
  [e.cap, e.label, e.scope, e.reason, e.detail].filter(Boolean).join(', '),
].filter(Boolean).join(' '));

export function showAudit(serverId) {
  document.getElementById('auditModal')?.remove();
  const list = el('div', { id: 'auditList', className: 'modal-field' }, 'Reading…');
  const kind = el('select', { id: 'auditType', className: 'modal-input', ariaLabel: 'Kind of entry' });
  const text = el('input', { id: 'auditFind', className: 'modal-input', ariaLabel: 'Find in entries', placeholder: 'Find a name or word' });
  const left = el('div', { id: 'auditLeft', className: 'modal-hint' });
  const all = el('input', { type: 'checkbox', id: 'auditAll' });
  const close = el('button', { type: 'button', className: 'modal-btn secondary', textContent: 'Close' });
  const save = el('button', { type: 'button', id: 'auditExport', className: 'modal-btn secondary', textContent: 'Save as a file', disabled: true });
  const modal = el('div', { id: 'auditModal', className: 'modal-overlay open' },
    el('div', { className: 'modal-box modal-box-520' },
      el('div', { className: 'modal-title', textContent: 'Audit log' }),
      el('div', { className: 'modal-hint', textContent: 'Entries are encrypted to the owner and to those who could read the log when each was written. Relays keep them for as long as they choose. An app that skips writing one leaves no entry.' }),
      kind, text, el('div', {}, el('label', {}, all, ' Also show entries from keys that hold nothing here (anyone can write those)')), list, left,
      el('div', { className: 'modal-actions' }, save, close)));
  document.body.appendChild(modal);
  window.ui.dialog.attach(modal);
  close.addEventListener('click', () => modal.remove());
  modal.addEventListener('click', (e) => { if (e.target === modal) modal.remove(); });

  let entries = [];
  const NOTE = { lapsed: ' · the author does not hold this permission now', none: ' · from a key that holds nothing here: it may be made up' };
  const shown = () => entries.filter((e) => (all.checked || e.standing !== 'none') && (!kind.value || e.type === kind.value) && (!text.value || sentence(e).toLowerCase().includes(text.value.toLowerCase())));
  const draw = () => {
    const rows = shown().map((e) => {
      const row = el('div', { className: 'modal-field' },
        el('div', { textContent: sentence(e) }),
        el('div', { className: 'modal-hint', textContent: new Date(e.at * 1000).toLocaleString() + (NOTE[e.standing] || '') }));
      row.dataset.type = e.type;
      return row;
    });
    list.replaceChildren(...rows);
    if (!rows.length) list.textContent = entries.length ? 'Nothing matches.' : 'No entries you can read yet.';
  };
  kind.addEventListener('change', draw);
  text.addEventListener('input', draw);
  all.addEventListener('change', draw);
  save.addEventListener('click', () => {
    const url = URL.createObjectURL(new Blob([JSON.stringify(shown(), null, 2)], { type: 'application/json' }));
    el('a', { href: url, download: 'audit-log.json' }).click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  });
  wire().audit.read(serverId).then((found) => {
    entries = found.entries;
    kind.replaceChildren(el('option', { value: '', textContent: 'All kinds' }), ...[...new Set(entries.map((e) => e.type))].sort().map((t) => el('option', { value: t, textContent: t })));
    save.disabled = !entries.length;
    const strangers = entries.filter((e) => e.standing === 'none').length;
    left.textContent = [found.unreadable ? found.unreadable + ' entries are not addressed to you' : '', strangers ? strangers + ' from keys that hold nothing here' : ''].filter(Boolean).join('; ');
    draw();
  }, (e) => { reportFailure('Could not read the audit log', e); list.textContent = 'Could not read the audit log: ' + (e && e.message || 'unknown error'); });
}
