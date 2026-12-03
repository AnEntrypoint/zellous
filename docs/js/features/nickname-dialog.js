import { reportFailure } from '../failure.js';

export function showNicknameDialog(serverId, pubkey, name) {
  document.getElementById('nicknameModal')?.remove();
  const modal = document.createElement('div');
  modal.id = 'nicknameModal';
  modal.className = 'modal-overlay open';
  modal.innerHTML = '<div class="modal-box modal-box-360"><div class="modal-title">Change nickname</div>' +
    '<div class="modal-subtitle" id="nickWho"></div>' +
    '<form id="nickForm"><div class="modal-field"><label class="modal-label" for="nickInput">Nickname on this server</label>' +
    '<input type="text" class="modal-input" id="nickInput" maxlength="32" placeholder="Leave empty to reset"></div>' +
    '<div class="modal-subtitle">Apps show it to everyone here; they can set their own again afterwards.</div>' +
    '<div class="modal-actions"><button type="button" class="modal-btn secondary" id="nickCancel">Cancel</button><button type="submit" class="modal-btn">Save</button></div></form></div>';
  modal.querySelector('#nickWho').textContent = name;
  document.body.appendChild(modal);
  window.ui.dialog.attach(modal, { focus: '#nickInput' });
  modal.querySelector('#nickForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    try {
      const set = await window.nostrBans.setNickname(serverId, pubkey, modal.querySelector('#nickInput').value);
      modal.remove();
      window.ui.showToast(set ? name + ' is now ' + set + ' here' : 'Nickname reset', 3000, 'info');
    } catch (err) {
      reportFailure('Could not change the nickname', err);
      window.ui.showToast('Could not change the nickname: ' + (err && err.message || 'unknown error'), 5000, 'error');
    }
  });
  modal.querySelector('#nickCancel').addEventListener('click', () => modal.remove());
  modal.addEventListener('click', (e) => { if (e.target === modal) modal.remove(); });
}
