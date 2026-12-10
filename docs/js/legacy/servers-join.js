serverManager.mountColorPicker = function(picker, colors, selected, onSelect) {
  var dots = colors.map(function(c) {
    var dot = document.createElement('div');
    dot.className = 'modal-swatch' + (c === selected ? ' selected' : '');
    dot.style.setProperty('--swatch', c);
    dot.setAttribute('tabindex', '0');
    dot.setAttribute('role', 'button');
    dot.setAttribute('aria-label', 'Select color ' + c);
    var pick = function() {
      onSelect(c);
      dots.forEach(function(d) { d.classList.toggle('selected', d === dot); });
    };
    dot.addEventListener('click', pick);
    dot.addEventListener('keydown', function(e) {
      if (e.key !== 'Enter' && e.key !== ' ') return;
      e.preventDefault();
      pick();
    });
    picker.appendChild(dot);
    return dot;
  });
};

var joinPreviewSeq = 0;

function reportJoinPreview(e) { console.warn('[join preview] the owner profile is not readable', e.message); }

serverManager.inviteServerId = function(text) {
  var raw = String(text || '').trim();
  try { return new URL(raw).searchParams.get('room') || raw; } catch (e) { return raw; }
};

serverManager.showJoinPreview = function(serverId, onConfirm, afterClose, invite) {
  document.getElementById('serverJoinPreviewModal')?.remove();
  var srv = (state.servers || []).find(function(s) { return s.id === serverId; });
  var name = srv ? srv.name : serverId.slice(0, 16) + '...';
  var modal = document.createElement('div');
  modal.id = 'serverJoinPreviewModal'; modal.className = 'modal-overlay open';
  modal.innerHTML = '<div class="modal-box modal-box-380 modal-box-center">' +
    '<div class="modal-title">Join Server?</div>' +
    '<div class="modal-subtitle" id="joinPreviewName">' + escHtml(name) + '</div>' +
    '<div class="modal-hint modal-hint-id" id="joinPreviewAbout" title="' + escHtml(serverId) + '">Invited by link</div>' +
    '<div class="modal-hint" id="joinPreviewRefusal" role="alert" hidden></div>' +
    '<div class="modal-actions"><button type="button" class="modal-btn secondary" id="joinPreviewCancel">Cancel</button><button class="modal-btn" id="joinPreviewConfirm">Join Server</button></div>' +
    '</div>';
  document.body.appendChild(modal);
  ui.dialog.attach(modal, { focus: '#joinPreviewConfirm' });
  if (afterClose) { var dismiss = modal.remove; modal.remove = function() { dismiss(); afterClose(); }; }
  var parts = serverId.split(':');
  if (parts.length >= 2) {
    var sub = 'preview-' + (++joinPreviewSeq) + '-' + serverId;
    var latest = {};
    var about = '';
    var owner = '';
    var paint = function() {
      var line = modal.querySelector('#joinPreviewAbout');
      if (line) line.textContent = about || 'Run by ' + (owner || window.chat.resolveProfile(parts[0]));
    };
    var detach = modal.remove;
    modal.remove = function() { nostrNet.unsubscribe(sub); detach(); };
    nostrNet.subscribe(sub, [{ kinds: [34550], '#d': [parts[1]], authors: [parts[0]] }, { kinds: [0], authors: [parts[0]] }], function(event) {
      if (event.pubkey !== parts[0] || (latest[event.kind] || 0) > event.created_at) return;
      latest[event.kind] = event.created_at;
      if (event.kind === 0) {
        try { var meta = JSON.parse(event.content); owner = String(meta.display_name || meta.name || '').slice(0, 60); } catch (e) { reportJoinPreview(e); }
        return paint();
      }
      var nameTag = event.tags.find(function(t) { return t[0] === 'name'; });
      if (nameTag) { var el = modal.querySelector('#joinPreviewName'); if (el) el.textContent = nameTag[1]; }
      var aboutTag = event.tags.find(function(t) { return t[0] === 'about' || t[0] === 'description'; });
      about = (aboutTag && aboutTag[1]) ? aboutTag[1].slice(0, 200) : '';
      paint();
    }, function() {});
  }
  var invites = window.__zellous.helpers.invites;
  var code = srv ? '' : invite || '';
  var confirm = modal.querySelector('#joinPreviewConfirm');
  var allowed = async function() {
    if (srv) return true;
    confirm.disabled = true;
    var refusal;
    try { refusal = await invites.refusal(serverId, code); } catch (e) { console.warn('[join preview] the invite could not be checked', e.message); refusal = code ? 'This invite could not be checked: ' + e.message : ''; }
    var line = modal.querySelector('#joinPreviewRefusal');
    line.textContent = refusal;
    line.hidden = !refusal;
    confirm.disabled = !!refusal;
    if (refusal && !modal.isConnected) window.ui.showToast(refusal, 6000, 'error');
    return !refusal;
  };
  allowed();
  confirm.addEventListener('click', async function() {
    if (!(await allowed())) return;
    modal.remove();
    await onConfirm();
    if (code) invites.noteUse(serverId, code);
  });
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
    '<form id="joinServerForm">' +
      '<div class="modal-field"><label class="modal-label" for="joinServerId">Invite link or server ID</label>' +
        '<input type="text" class="modal-input" id="joinServerId" placeholder="pubkey:identifier" autocomplete="off" spellcheck="false"></div>' +
      '<div class="modal-actions">' +
        '<button type="button" class="modal-btn secondary" id="cancelCreateOrJoin">Cancel</button>' +
        '<button type="submit" class="modal-btn">Join server</button>' +
      '</div>' +
    '</form>' +
    '</div>';
  document.body.appendChild(modal);
  ui.dialog.attach(modal);
  modal.querySelector('#createOrJoinCreateBtn').addEventListener('click', function() {
    modal.remove();
    serverManager.showCreateModal();
  });
  modal.querySelector('#joinServerForm').addEventListener('submit', function() {
    var idEl = document.getElementById('joinServerId');
    var id = serverManager.inviteServerId(idEl.value);
    if (!id) { _invalidInput(idEl); return; }
    modal.remove();
    serverManager.showJoinPreview(id, function() { return serverManager.join(id); }, null, window.__zellous.helpers.invites.param(idEl.value));
  });
  modal.querySelector('#cancelCreateOrJoin').addEventListener('click', function() { modal.remove(); });
  modal.addEventListener('click', function(e) { if (e.target === modal) modal.remove(); });
};

serverManager.showCreateModal = function() {
  document.getElementById('serverCreateModal')?.remove();
  var modal = document.createElement('div');
  modal.id = 'serverCreateModal'; modal.className = 'modal-overlay open';
  modal.innerHTML = '<div class="modal-box modal-box-400">' +
    '<div class="modal-title">Create a Server</div>' +
    '<div class="modal-subtitle">Give your server a name</div>' +
    '<form id="createServerForm">' +
      '<div class="modal-field"><label class="modal-label">Server Name</label>' +
        '<input type="text" class="modal-input" id="newServerName" placeholder="My Server" maxlength="40" autofocus></div>' +
      '<div class="modal-field"><label class="modal-label">Icon Color</label>' +
        '<div id="serverColorPicker" class="modal-swatches"></div></div>' +
      '<div class="modal-actions"><button type="button" class="modal-btn secondary" id="cancelCreateServer">Cancel</button><button type="submit" class="modal-btn">Create</button></div>' +
      '<button type="button" class="modal-btn secondary block" id="createFromTemplate">Start from a template file</button>' +
    '</form></div>';
  document.body.appendChild(modal);
  ui.dialog.attach(modal);
  var colors = window.__zellous.helpers.AVATAR_COLORS.slice();
  var selectedColor = colors[0];
  var picker = modal.querySelector('#serverColorPicker');
  serverManager.mountColorPicker(picker, colors, selectedColor, function(c) { selectedColor = c; });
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
  modal.querySelector('#createFromTemplate').addEventListener('click', function() {
    modal.remove();
    import('../features/server-files.js').then(function(files) { return files.templateDialog(); }).catch(function(e) { window.ui.showToast('Could not open the template dialog: ' + (e && e.message || 'unknown'), 3000, 'error'); });
  });
  modal.addEventListener('click', function(e) { if (e.target === modal) modal.remove(); });
};
