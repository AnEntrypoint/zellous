import { reportFailure } from '../failure.js';

const el = (tag, props = {}, ...children) => {
  const node = Object.assign(document.createElement(tag), props);
  node.append(...children);
  return node;
};
const failed = (what, e) => { reportFailure(what, e); window.ui.showToast(what + ': ' + (e && e.message || 'unknown error'), 5000, 'error'); };

export const publicKeyOf = (text) => {
  const raw = String(text || '').trim();
  if (/^[0-9a-f]{64}$/i.test(raw)) return raw.toLowerCase();
  try {
    const { type, data } = window.NostrTools.nip19.decode(raw);
    return type === 'npub' ? data : type === 'nprofile' ? data.pubkey : null;
  } catch { return null; }
};

export function showBridgeKeys(serverId) {
  document.getElementById('bridgeKeysModal')?.remove();
  const roles = window.serverRoles;
  const input = el('input', { className: 'modal-input modal-input-code', id: 'bridgeKey', placeholder: 'npub1... or 64 hex characters', ariaLabel: 'Bridge public key', autocomplete: 'off', spellcheck: false });
  const add = el('button', { type: 'submit', className: 'modal-btn', textContent: 'Give the Bridge role' });
  const close = el('button', { type: 'button', className: 'modal-btn secondary', textContent: 'Close' });
  const list = el('div', { id: 'bridgeKeysList', className: 'modal-field' });
  const form = el('form', { className: 'modal-field' }, input, add);
  const modal = el('div', { id: 'bridgeKeysModal', className: 'modal-overlay open' },
    el('div', { className: 'modal-box modal-box-400' },
      el('div', { className: 'modal-title', textContent: 'Bridge keys' }),
      el('div', { className: 'modal-hint', textContent: 'A key with the Bridge role may publish voice limits, guest rosters, speaking marks and its own list of bridged channels, join voice and speak. It cannot moderate anyone or change your channels. Give it only to a bridge you run.' }),
      form, list,
      el('div', { className: 'modal-actions' }, close)));
  document.body.appendChild(modal);
  window.ui.dialog.attach(modal);
  close.addEventListener('click', () => modal.remove());
  modal.addEventListener('click', (e) => { if (e.target === modal) modal.remove(); });
  const draw = () => {
    const keys = roles.bridgeKeys(serverId);
    list.replaceChildren(...keys.map((pubkey) => {
      const remove = el('button', { type: 'button', className: 'modal-btn secondary', textContent: 'Remove' });
      remove.addEventListener('click', () => change(pubkey, false, remove));
      const row = el('div', { className: 'modal-field' }, el('input', { className: 'modal-input modal-input-code', readOnly: true, ariaLabel: 'Key holding the Bridge role', value: window.NostrTools.nip19.npubEncode(pubkey) }), remove);
      row.dataset.pubkey = pubkey;
      return row;
    }));
    if (!keys.length) list.textContent = 'No key holds the Bridge role.';
  };
  const change = async (pubkey, on, button) => {
    button.disabled = true;
    try { await roles.setBridge(serverId, pubkey, on); if (on) input.value = ''; draw(); }
    catch (e) { failed('Could not change the Bridge role', e); }
    button.disabled = false;
  };
  form.addEventListener('submit', (e) => {
    e.preventDefault();
    const pubkey = publicKeyOf(input.value);
    if (!pubkey) { window.ui.showToast('That is not a valid npub or public key', 3000, 'error'); input.focus(); return; }
    change(pubkey, true, add);
  });
  draw();
}
