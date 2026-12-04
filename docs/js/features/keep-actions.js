import { reportFailure } from '../failure.js';

const NAMES = 5;
const WORDS = { ban: 'Bans', unban: 'Unbans', timeout: 'Timeouts', mute: 'Channel mutes', vmod: 'Server mutes and deafens', modnick: 'Nicknames', admit: 'People they let in' };

const el = (tag, props = {}, ...children) => {
  const node = Object.assign(document.createElement(tag), props);
  node.append(...children);
  return node;
};

const summary = (items) => Object.entries(WORDS).map(([ns, words]) => {
  const who = [...new Set(items.filter((i) => i.ns === ns).map((i) => window.chat.resolveProfile(i.pubkey)))];
  if (!who.length) return null;
  return el('div', { className: 'modal-hint', textContent: words + ': ' + who.slice(0, NAMES).join(', ') + (who.length > NAMES ? ' and ' + (who.length - NAMES) + ' more' : '') });
}).filter(Boolean);

const ask = (name, items) => new Promise((resolve) => {
  document.getElementById('keepActionsModal')?.remove();
  const button = (textContent, choice, extra = '') => {
    const node = el('button', { type: 'button', className: 'modal-btn' + extra, textContent });
    node.addEventListener('click', () => done(choice));
    return node;
  };
  const modal = el('div', { id: 'keepActionsModal', className: 'modal-overlay open' },
    el('div', { className: 'modal-box modal-box-400' },
      el('div', { className: 'modal-title', textContent: 'Keep what ' + name + ' did?' }),
      el('div', { className: 'modal-subtitle', textContent: 'With the new role these stop holding. Keeping signs them again as you.' }),
      ...summary(items),
      el('div', { className: 'modal-actions' }, button('Cancel', 'cancel', ' secondary'), button('Let them lapse', 'lapse', ' secondary'), button('Keep them', 'keep'))));
  document.body.appendChild(modal);
  window.ui.dialog.attach(modal, { onClose: () => done('cancel') });
  let answered = false;
  function done(choice) {
    if (answered) return;
    answered = true;
    modal.remove();
    resolve(choice);
  }
  modal.addEventListener('click', (e) => { if (e.target === modal) done('cancel'); });
});

export async function keeping(serverId, items, name, change) {
  const { bans } = window.__zellous.wireweave;
  const choice = items.length ? await ask(name, items) : 'lapse';
  if (choice === 'cancel') return false;
  if (choice === 'keep') {
    try { await bans.keep(serverId, items); } catch (e) { reportFailure('Could not keep their actions', e); throw new Error('their actions could not be kept, so the role is unchanged: ' + (e.message || 'unknown')); }
  }
  await change();
  return true;
}

export const changeRole = (serverId, pubkey, role, name) => {
  const { roles } = window.__zellous.wireweave;
  return keeping(serverId, roles.wouldLapse(serverId, pubkey, role), name, () => roles.setRole(serverId, pubkey, role));
};
