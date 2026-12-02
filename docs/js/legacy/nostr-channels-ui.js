function _invalidInput(el) {
  if (!el) return;
  el.classList.remove('input-invalid');
  void el.offsetWidth;
  el.classList.add('input-invalid');
  el.focus();
  setTimeout(function() { el.classList.remove('input-invalid'); }, 500);
}


channelManager.showCreateModal = function(type, categoryId) {
  document.getElementById('channelCreateModal')?.remove();
  var cats = state.categories || [];
  var catOpts = cats.map(function(c) { return '<option value="' + escHtml(c.id) + '"' + (c.id === categoryId ? ' selected' : '') + '>' + escHtml(c.name) + '</option>'; }).join('');
  var modal = document.createElement('div');
  modal.id = 'channelCreateModal'; modal.className = 'modal-overlay open';
  modal.innerHTML = '<div class="modal-box modal-box-400"><div class="modal-title">Create Channel</div>' +
    '<div class="modal-error" id="ccErr" hidden></div><form id="ccForm" onsubmit="return false">' +
    '<div class="modal-field"><label class="modal-label">Channel Type</label><select class="modal-input" id="ccType">' + window.zModules.createOptions().map(function(o) { return '<option value="' + escHtml(o.value) + '">' + escHtml(o.label) + '</option>'; }).join('') + '</select></div>' +
    '<div class="modal-field"><label class="modal-label">Channel Name</label><input type="text" class="modal-input" id="ccName" placeholder="new-channel" maxlength="40" autofocus></div>' +
    '<div class="modal-field"><label class="modal-label">Category</label><select class="modal-input" id="ccCat"><option value="">No Category</option>' + catOpts + '</select></div>' +
    '<div class="modal-actions"><button type="button" class="modal-btn secondary" id="ccCancel">Cancel</button><button type="submit" class="modal-btn" id="ccSubmit">Create Channel</button></div></form></div>';
  document.body.appendChild(modal);
  ui.dialog.attach(modal);
  var errEl = modal.querySelector('#ccErr'), submitBtn = modal.querySelector('#ccSubmit');
  modal.querySelector('#ccForm').addEventListener('submit', async function() {
    var name = modal.querySelector('#ccName').value.trim();
    errEl.hidden = true;
    if (!name) { errEl.textContent = 'Channel name is required'; errEl.hidden = false; return; }
    submitBtn.disabled = true; submitBtn.textContent = 'Creating...';
    try { await channelManager.create(name, modal.querySelector('#ccType').value, modal.querySelector('#ccCat').value || null); modal.remove(); }
    catch (e) { errEl.textContent = e.message || 'Failed'; errEl.hidden = false; submitBtn.disabled = false; submitBtn.textContent = 'Create Channel'; }
  });
  modal.querySelector('#ccCancel').addEventListener('click', function() { modal.remove(); });
  modal.addEventListener('click', function(e) { if (e.target === modal) modal.remove(); });
};

