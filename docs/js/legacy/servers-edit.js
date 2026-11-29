serverManager.showEditModal = function(serverId) {
  var srv = (state.servers || []).find(function(s) { return s.id === serverId; });
  if (!srv) return;
  document.getElementById('serverEditModal')?.remove();
  var modal = document.createElement('div');
  modal.id = 'serverEditModal'; modal.className = 'modal-overlay open';
  modal.innerHTML = '<div class="modal-box" style="max-width:400px">' +
    '<div class="modal-title">Edit Server</div>' +
    '<form id="editServerForm" onsubmit="return false">' +
      '<div class="modal-field"><label class="modal-label">Server Name</label>' +
        '<input type="text" class="modal-input" id="editServerName" value="' + escHtml(srv.name) + '" maxlength="40" autofocus></div>' +
      '<div class="modal-field"><label class="modal-label">Icon Color</label>' +
        '<div id="editServerColorPicker" style="display:flex;gap:6px;flex-wrap:wrap"></div></div>' +
      '<div class="modal-actions"><button type="button" class="modal-btn secondary" id="cancelEditServer">Cancel</button><button type="submit" class="modal-btn">Save</button></div>' +
    '</form></div>';
  document.body.appendChild(modal);
  _a11yModal(modal);
  var colors = window.__zellous.helpers.AVATAR_COLORS.slice();
  var selectedColor = srv.iconColor || colors[0];
  var picker = modal.querySelector('#editServerColorPicker');
  colors.forEach(function(c) {
    var dot = document.createElement('div');
    dot.style.cssText = 'width:28px;height:28px;border-radius:50%;background:' + c + ';cursor:pointer;border:3px solid ' + (c === selectedColor ? 'var(--fg)' : 'transparent') + ';transition:border 0.15s';
    dot.setAttribute('tabindex', '0');
    dot.setAttribute('role', 'button');
    dot.setAttribute('aria-label', 'Select color ' + c);
    var pick = function() {
      selectedColor = c;
      picker.querySelectorAll('div').forEach(function(d) { d.style.borderColor = 'transparent'; });
      dot.style.borderColor = 'var(--fg)';
    };
    dot.addEventListener('click', pick);
    dot.addEventListener('keydown', function(e) {
      if (e.key !== 'Enter' && e.key !== ' ') return;
      e.preventDefault();
      pick();
    });
    picker.appendChild(dot);
  });
  var isAdmin = window.serverRoles && (serverRoles.isOwner(serverId) || serverRoles.isAdmin(serverId));
  if (isAdmin && window.serverSettings) {
    var bitrateField = document.createElement('div');
    bitrateField.className = 'modal-field';
    var curBitrate = serverSettings.getBitrate(serverId);
    bitrateField.innerHTML = '<label class="modal-label">Voice Quality (Opus bitrate)</label>' +
      '<select class="modal-input" id="editServerBitrate">' +
      [8000,16000,24000,48000,96000].map(function(b) {
        return '<option value="' + b + '"' + (b === curBitrate ? ' selected' : '') + '>' + (b/1000) + ' kbps</option>';
      }).join('') + '</select>';
    modal.querySelector('#editServerForm').insertBefore(bitrateField, modal.querySelector('.modal-actions'));
    var allowlistField = document.createElement('div');
    allowlistField.className = 'modal-field';
    var curAllowlist = serverSettings.getEmbedAllowlist(serverId).join(', ');
    allowlistField.innerHTML = '<label class="modal-label">Embedding Allow List</label>' +
      '<textarea class="modal-input" id="editServerAllowlist" placeholder="example.com, *.example.com, localhost:3000" style="resize:vertical;min-height:60px">' + escHtml(curAllowlist) + '</textarea>' +
      '<div style="font-size:11px;color:var(--fg-3);margin-top:4px">Comma-separated list of domains allowed to embed this server. Leave empty to allow all.</div>';
    modal.querySelector('#editServerForm').insertBefore(allowlistField, modal.querySelector('.modal-actions'));
  }
  modal.querySelector('#editServerForm').addEventListener('submit', async function() {
    var nameEl = document.getElementById('editServerName');
    var name = nameEl.value.trim();
    if (!name) { _invalidInput(nameEl); return; }
    var prevName = srv.name, prevColor = srv.iconColor;
    if (srv.ownerId === state.nostrPubkey) {
      try {
        await serverManager.rename(serverId, name, selectedColor);
        srv.name = name; srv.iconColor = selectedColor;
        state.servers = state.servers.slice();
        serverManager._persistServers();
      } catch (e) {
        srv.name = prevName; srv.iconColor = prevColor;
        window.ui && window.ui.showToast && window.ui.showToast('Rename failed: ' + (e && e.message || 'unknown'), 3000, 'error');
        return;
      }
    } else {
      srv.iconColor = selectedColor;
      state.servers = state.servers.slice();
      serverManager._persistServers();
    }
    if (isAdmin && window.serverSettings) {
      var saveBtn = modal.querySelector('[type="submit"]');
      var prevLabel = saveBtn ? saveBtn.textContent : null;
      if (saveBtn) { saveBtn.disabled = true; saveBtn.textContent = 'Saving...'; }
      try {
        var bitrateEl = document.getElementById('editServerBitrate');
        if (bitrateEl) await serverSettings.setBitrate(serverId, parseInt(bitrateEl.value)).catch(function(e) {
          window.ui && window.ui.showToast && window.ui.showToast('Bitrate save failed: ' + (e && e.message || 'unknown'), 3000, 'error');
        });
        var allowlistEl = document.getElementById('editServerAllowlist');
        if (allowlistEl) await serverSettings.setEmbedAllowlist(serverId, allowlistEl.value).catch(function(e) {
          window.ui && window.ui.showToast && window.ui.showToast('Embed allowlist save failed: ' + (e && e.message || 'unknown'), 3000, 'error');
        });
      } finally {
        if (saveBtn) { saveBtn.disabled = false; saveBtn.textContent = prevLabel; }
      }
    }
    modal.remove(); ui.render.all();
  });
  modal.querySelector('#cancelEditServer').addEventListener('click', function() { modal.remove(); });
  modal.addEventListener('click', function(e) { if (e.target === modal) modal.remove(); });
};
