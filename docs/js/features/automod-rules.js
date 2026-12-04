import { reportFailure } from '../failure.js';

const el = (tag, props = {}, ...children) => {
  const node = Object.assign(document.createElement(tag), props);
  node.append(...children);
  return node;
};
const wire = () => window.__zellous.wireweave;
const field = (label, node) => el('div', { className: 'modal-field' }, el('label', { className: 'modal-label', textContent: label, ...(node.id ? { htmlFor: node.id } : {}) }), node);
const number = (id, value) => el('input', { id, type: 'number', min: 0, className: 'modal-input', value: value || '' });
const hint = (textContent) => el('div', { className: 'modal-hint', textContent });

export function showAutomod(serverId) {
  const now = wire().roles.policy.state(serverId).rules.automod;
  document.getElementById('automodModal')?.remove();
  const words = el('textarea', { id: 'amWords', className: 'modal-input', rows: 4, value: (now?.words || []).join('\n') });
  const links = el('input', { type: 'checkbox', id: 'amLinks', checked: !!now?.links });
  const burstCount = number('amBurstCount', now?.burst?.count);
  const burstSeconds = number('amBurstSeconds', now?.burst?.seconds);
  const raidJoins = number('amRaidJoins', now?.raid?.joins);
  const raidSeconds = number('amRaidSeconds', now?.raid?.seconds);
  const action = el('select', { id: 'amAction', className: 'modal-input' }, ...[['flag', 'Put it in the report queue'], ['delete', 'Delete it'], ['timeout', 'Delete it and time the writer out for 10 minutes']].map(([value, textContent]) => el('option', { value, textContent })));
  action.value = now?.action || 'flag';
  const save = el('button', { type: 'button', id: 'amSave', className: 'modal-btn', textContent: 'Save' });
  const close = el('button', { type: 'button', className: 'modal-btn secondary', textContent: 'Close' });
  const modal = el('div', { id: 'automodModal', className: 'modal-overlay open' },
    el('div', { className: 'modal-box modal-box-520' },
      el('div', { className: 'modal-title', textContent: 'Auto moderation' }),
      hint('There is no server to run this. It runs while you, or someone with the auto moderation permission, has this server open; nothing is checked while nobody does. These rules are public, like the rest of the server settings. People with a role are not checked. Discord keeps its own AutoMod.'),
      field('Words and phrases, one per line', words),
      el('div', { className: 'modal-field' }, el('label', {}, links, ' Act on links')),
      field('Too fast: more than this many messages', burstCount), field('within this many seconds', burstSeconds),
      field('What to do', action),
      field('Raid: this many people joining', raidJoins), field('within this many seconds', raidSeconds),
      hint('On a raid the owner’s app starts asking proof of work before posting.'),
      el('div', { className: 'modal-actions' }, close, save)));
  document.body.appendChild(modal);
  window.ui.dialog.attach(modal);
  close.addEventListener('click', () => modal.remove());
  modal.addEventListener('click', (e) => { if (e.target === modal) modal.remove(); });
  save.addEventListener('click', async () => {
    save.disabled = true;
    try {
      const list = words.value.split('\n').map((w) => w.trim()).filter(Boolean);
      const pair = (a, b, name) => (Number(a.value) > 0 && Number(b.value) > 0 ? { [name]: Number(a.value), seconds: Number(b.value) } : null);
      const set = { words: list, links: links.checked, burst: pair(burstCount, burstSeconds, 'count'), raid: pair(raidJoins, raidSeconds, 'joins'), action: action.value };
      await wire().invites.setAutomod(serverId, list.length || set.links || set.burst || set.raid ? set : null);
      window.ui.showToast('Auto moderation saved', 4000, 'info');
      modal.remove();
    } catch (e) {
      reportFailure('Auto moderation could not be saved', e);
      window.ui.showToast('Could not save: ' + (e && e.message || 'unknown error'), 6000, 'error');
      save.disabled = false;
    }
  });
}
