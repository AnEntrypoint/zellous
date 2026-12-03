import { reportFailure } from '../failure.js';

const REFUSALS = {
  'not-found': 'This invite could not be found. Your relays may be unreachable.',
  revoked: 'This invite was revoked',
  expired: 'This invite has expired',
  'used-up': 'This invite has been used as many times as it allows',
  'inviter-lost-permission': 'The person who made this invite can no longer invite',
  banned: 'You are banned from this server'
};
const STATUS = { ok: 'works', revoked: 'revoked', expired: 'expired', 'used-up': 'used up', 'inviter-lost-permission': 'maker can no longer invite' };
const EXPIRIES = [['0', 'Never expires'], ['3600', 'Expires in 1 hour'], ['86400', 'Expires in 1 day'], ['604800', 'Expires in 7 days']];
const USES = [['0', 'No use limit'], ['1', '1 use'], ['5', '5 uses'], ['25', '25 uses']];

const api = () => window.__zellous.wireweave.invites;
const failed = (what, e) => { reportFailure(what, e); window.ui.showToast(what + ': ' + (e && e.message || 'unknown error'), 5000, 'error'); };

export const inviteUrl = (serverId, param = '') => location.origin + location.pathname + '?room=' + encodeURIComponent(serverId) + (param ? '&invite=' + param : '');

export const inviteParam = (text) => {
  try { return new URL(String(text || '').trim()).searchParams.get('invite') || ''; } catch { return ''; }
};

export const mintInvite = async (serverId, options) => {
  if (!/^[0-9a-f]{64}:/.test(serverId) || serverId.startsWith('0'.repeat(64))) return inviteUrl(serverId);
  return inviteUrl(serverId, await api().create(serverId, options));
};

export const copyInvite = async (serverId) => {
  try {
    const link = await mintInvite(serverId);
    const copied = await navigator.clipboard.writeText(link).then(() => true, () => false);
    window.ui.showToast(copied ? 'Invite link copied' : 'Copy this invite link', 12000, copied ? 'info' : 'error', copied ? '' : link);
  } catch (e) { failed('Could not make an invite', e); }
};

export const inviteRefusal = async (serverId, param) => {
  if (param) {
    const verdict = await api().check(serverId, param);
    return verdict.ok ? '' : REFUSALS[verdict.reason] || 'This invite does not work';
  }
  const gate = await api().screening(serverId);
  return gate.required && !gate.admitted ? 'This server is invite only. Ask for an invite link, or ask its staff to let you in.' : '';
};

export const noteInviteUse = (serverId, param) => api().use(serverId, param).catch((e) => failed('Could not record the invite', e));

const el = (tag, props = {}, ...children) => {
  const node = Object.assign(document.createElement(tag), props);
  node.append(...children);
  return node;
};
const select = (label, options) => {
  const node = el('select', { className: 'modal-input', ariaLabel: label });
  node.append(...options.map(([value, textContent]) => el('option', { value, textContent })));
  return node;
};
const describe = (invite) => [
  STATUS[invite.reason] || invite.reason,
  invite.uses + (invite.maxUses ? ' of ' + invite.maxUses : '') + ' used',
  invite.expires ? 'expires ' + new Date(invite.expires * 1000).toLocaleString() : 'no expiry',
  'by ' + window.chat.resolveProfile(invite.author)
].join(' · ');

export function showInvites(serverId) {
  document.getElementById('invitesModal')?.remove();
  const list = el('div', { id: 'invitesList', className: 'modal-field' });
  const expiry = select('Expiry', EXPIRIES);
  const uses = select('Use limit', USES);
  const make = el('button', { type: 'button', className: 'modal-btn', id: 'invitesCreate', textContent: 'New invite link' });
  const close = el('button', { type: 'button', className: 'modal-btn secondary', textContent: 'Close' });
  const link = el('input', { className: 'modal-input modal-input-code', id: 'invitesLink', readOnly: true, hidden: true, ariaLabel: 'Newest invite link' });
  const modal = el('div', { id: 'invitesModal', className: 'modal-overlay open' },
    el('div', { className: 'modal-box modal-box-400' },
      el('div', { className: 'modal-title', textContent: 'Invites' }),
      el('div', { className: 'modal-field' }, expiry, uses),
      make, link, list,
      el('div', { className: 'modal-actions' }, close)));
  document.body.appendChild(modal);
  window.ui.dialog.attach(modal);
  close.addEventListener('click', () => modal.remove());
  modal.addEventListener('click', (e) => { if (e.target === modal) modal.remove(); });
  let round = 0;
  const load = async () => {
    const mine = ++round;
    if (!list.childElementCount) list.textContent = 'Loading…';
    try {
      const invites = await api().list(serverId);
      if (mine !== round) return;
      list.replaceChildren(...invites.map((invite) => {
        const revoke = el('button', { type: 'button', className: 'modal-btn secondary', textContent: 'Revoke', disabled: invite.reason === 'revoked' });
        revoke.addEventListener('click', async () => {
          revoke.disabled = true;
          try { await api().revoke(serverId, invite.param); await load(); } catch (e) { revoke.disabled = false; failed('Could not revoke it', e); }
        });
        const row = el('div', { className: 'modal-field' }, el('div', { className: 'modal-hint', textContent: invite.code.slice(0, 6) + ' · ' + describe(invite) }), revoke);
        row.dataset.code = invite.code;
        return row;
      }));
      if (!invites.length) list.textContent = 'No invites yet.';
    } catch (e) { list.textContent = 'The invites could not be loaded.'; failed('Could not load the invites', e); }
  };
  make.addEventListener('click', async () => {
    make.disabled = true;
    try {
      link.value = await mintInvite(serverId, { expiresInS: Number(expiry.value), maxUses: Number(uses.value) });
      link.hidden = false;
      await navigator.clipboard.writeText(link.value).then(() => window.ui.showToast('Invite link copied', 3000, 'info'), () => link.select());
      await load();
    } catch (e) { failed('Could not make an invite', e); }
    make.disabled = false;
  });
  load();
}
