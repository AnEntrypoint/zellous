serverManager.showJoinPreview = function(serverId, onConfirm) {
  document.getElementById('serverJoinPreviewModal')?.remove();
  var srv = (state.servers || []).find(function(s) { return s.id === serverId; });
  var name = srv ? srv.name : serverId.slice(0, 16) + '...';
  var modal = document.createElement('div');
  modal.id = 'serverJoinPreviewModal'; modal.className = 'modal-overlay open';
  modal.innerHTML = '<div class="modal-box" style="max-width:380px;text-align:center">' +
    '<div class="modal-title">Join Server?</div>' +
    '<div class="modal-subtitle" id="joinPreviewName">' + escHtml(name) + '</div>' +
    '<div style="font-size:11px;color:var(--fg-3);margin-bottom:16px;word-break:break-all">' + escHtml(serverId) + '</div>' +
    '<div class="modal-actions"><button type="button" class="modal-btn secondary" id="joinPreviewCancel">Cancel</button><button class="modal-btn" id="joinPreviewConfirm">Join Server</button></div>' +
    '</div>';
  document.body.appendChild(modal);
  _a11yModal(modal);
  var parts = serverId.split(':');
  if (parts.length >= 2) {
    nostrNet.subscribe('preview-' + serverId, [{ kinds: [34550], '#d': [parts[1]], authors: [parts[0]] }], function(event) {
      var nameTag = event.tags.find(function(t) { return t[0] === 'name'; });
      if (nameTag) { var el = modal.querySelector('#joinPreviewName'); if (el) el.textContent = nameTag[1]; }
    }, function() {});
  }
  modal.querySelector('#joinPreviewConfirm').addEventListener('click', async function() { modal.remove(); await onConfirm(); });
  modal.querySelector('#joinPreviewCancel').addEventListener('click', function() { modal.remove(); });
  modal.addEventListener('click', function(e) { if (e.target === modal) modal.remove(); });
};

serverManager.showCreateOrJoinModal = function() {
  document.getElementById('serverCreateOrJoinModal')?.remove();
  var modal = document.createElement('div');
  modal.id = 'serverCreateOrJoinModal'; modal.className = 'modal-overlay open';
  modal.innerHTML = '<div class="modal-box">' +
    '<div class="modal-title">Add a server</div>' +
    '<button type="button" class="modal-btn block" id="createOrJoinCreateBtn">Create a new server</button>' +
    '<div class="modal-divider">or join one</div>' +
    '<form id="joinServerForm" onsubmit="return false">' +
      '<div class="modal-field"><label class="modal-label" for="joinServerId">Server ID</label>' +
        '<input type="text" class="modal-input" id="joinServerId" placeholder="pubkey:identifier" autocomplete="off" spellcheck="false"></div>' +
      '<div class="modal-actions">' +
        '<button type="button" class="modal-btn secondary" id="cancelCreateOrJoin">Cancel</button>' +
        '<button type="submit" class="modal-btn">Join server</button>' +
      '</div>' +
    '</form>' +
    '</div>';
  document.body.appendChild(modal);
  _a11yModal(modal);
  modal.querySelector('#createOrJoinCreateBtn').addEventListener('click', function() {
    modal.remove();
    serverManager.showCreateModal();
  });
  modal.querySelector('#joinServerForm').addEventListener('submit', function() {
    var idEl = document.getElementById('joinServerId');
    var id = idEl.value.trim();
    if (!id) { _invalidInput(idEl); return; }
    modal.remove();
    serverManager.showJoinPreview(id, function() { return serverManager.join(id); });
  });
  modal.querySelector('#cancelCreateOrJoin').addEventListener('click', function() { modal.remove(); });
  modal.addEventListener('click', function(e) { if (e.target === modal) modal.remove(); });
};

serverManager.showCreateModal = function() {
  document.getElementById('serverCreateModal')?.remove();
  var modal = document.createElement('div');
  modal.id = 'serverCreateModal'; modal.className = 'modal-overlay open';
  modal.innerHTML = '<div class="modal-box" style="max-width:400px">' +
    '<div class="modal-title">Create a Server</div>' +
    '<div class="modal-subtitle">Give your server a name</div>' +
    '<form id="createServerForm" onsubmit="return false">' +
      '<div class="modal-field"><label class="modal-label">Server Name</label>' +
        '<input type="text" class="modal-input" id="newServerName" placeholder="My Server" maxlength="40" autofocus></div>' +
      '<div class="modal-field"><label class="modal-label">Icon Color</label>' +
        '<div id="serverColorPicker" style="display:flex;gap:6px;flex-wrap:wrap"></div></div>' +
      '<div class="modal-actions"><button type="button" class="modal-btn secondary" id="cancelCreateServer">Cancel</button><button type="submit" class="modal-btn">Create</button></div>' +
    '</form></div>';
  document.body.appendChild(modal);
  _a11yModal(modal);
  var colors = window.__zellous.helpers.AVATAR_COLORS.slice();
  var selectedColor = colors[0];
  var picker = modal.querySelector('#serverColorPicker');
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
  modal.querySelector('#newServerName').focus();
  var creating = false;
  modal.querySelector('#createServerForm').addEventListener('submit', async function() {
    if (creating) return;
    var nameEl = document.getElementById('newServerName');
    var name = nameEl.value.trim();
    if (!name) { _invalidInput(nameEl); return; }
    creating = true;
    try { await serverManager.create(name, selectedColor); modal.remove(); }
    catch (e) { creating = false; window.ui && window.ui.showToast && window.ui.showToast('Create server failed: ' + (e && e.message || 'unknown'), 3000, 'error'); }
  });
  modal.querySelector('#cancelCreateServer').addEventListener('click', function() { modal.remove(); });
  modal.addEventListener('click', function(e) { if (e.target === modal) modal.remove(); });
};
