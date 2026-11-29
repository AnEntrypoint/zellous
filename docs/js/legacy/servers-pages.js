serverManager.showCreatePageModal = function(serverId) {
  document.getElementById('pageCreateModal')?.remove();
  var modal = document.createElement('div');
  modal.id = 'pageCreateModal'; modal.className = 'modal-overlay open';
  modal.innerHTML = '<div class="modal-box modal-box-400"><div class="modal-title">Create Page</div>' +
    '<div class="modal-error" id="pcErr" hidden></div><form id="pcForm" onsubmit="return false">' +
    '<div class="modal-field"><label class="modal-label">Page Title</label><input type="text" class="modal-input" id="pcTitle" placeholder="About" maxlength="60" autofocus></div>' +
    '<div class="modal-actions"><button type="button" class="modal-btn secondary" id="pcCancel">Cancel</button><button type="submit" class="modal-btn" id="pcSubmit">Create Page</button></div></form></div>';
  document.body.appendChild(modal);
  ui.dialog.attach(modal);
  var errEl = modal.querySelector('#pcErr'), submitBtn = modal.querySelector('#pcSubmit');
  modal.querySelector('#pcForm').addEventListener('submit', async function() {
    if (submitBtn.disabled) return;
    var title = modal.querySelector('#pcTitle').value.trim();
    errEl.hidden = true;
    if (!title) { errEl.textContent = 'Page title is required'; errEl.hidden = false; return; }
    var slug = title.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '') || 'page';
    submitBtn.disabled = true; submitBtn.textContent = 'Creating...';
    try { await window.serverPages.publish(serverId, slug, title, ''); modal.remove(); }
    catch (e) { errEl.textContent = e.message || 'Failed'; errEl.hidden = false; submitBtn.disabled = false; submitBtn.textContent = 'Create Page'; }
  });
  modal.querySelector('#pcCancel').addEventListener('click', function() { modal.remove(); });
  modal.addEventListener('click', function(e) { if (e.target === modal) modal.remove(); });
};

serverManager.showEditPageModal = function(serverId, slug, title, html) {
  document.getElementById('pageEditModal')?.remove();
  var modal = document.createElement('div');
  modal.id = 'pageEditModal'; modal.className = 'modal-overlay open';
  modal.innerHTML = '<div class="modal-box modal-box-520"><div class="modal-title">Edit Page</div>' +
    '<div class="modal-error" id="peErr" hidden></div><form id="peForm" onsubmit="return false">' +
    '<div class="modal-field"><label class="modal-label">Page Title</label><input type="text" class="modal-input" id="peTitle" value="' + escHtml(title) + '" maxlength="60"></div>' +
    '<div class="modal-field"><label class="modal-label">Content</label><textarea class="modal-input modal-input-code" id="peHtml" rows="10" autofocus>' + escHtml(html) + '</textarea>' +
    '<div class="modal-hint">Paste text or HTML.</div></div>' +
    '<div class="modal-actions"><button type="button" class="modal-btn secondary" id="peCancel">Cancel</button><button type="submit" class="modal-btn" id="peSubmit">Save</button></div></form></div>';
  document.body.appendChild(modal);
  ui.dialog.attach(modal);
  var errEl = modal.querySelector('#peErr'), submitBtn = modal.querySelector('#peSubmit');
  modal.querySelector('#peForm').addEventListener('submit', async function() {
    if (submitBtn.disabled) return;
    var newTitle = modal.querySelector('#peTitle').value.trim() || title;
    var newHtml = modal.querySelector('#peHtml').value;
    errEl.hidden = true;
    submitBtn.disabled = true; submitBtn.textContent = 'Saving...';
    try { await window.serverPages.publish(serverId, slug, newTitle, newHtml); modal.remove(); }
    catch (e) { errEl.textContent = e.message || 'Failed'; errEl.hidden = false; submitBtn.disabled = false; submitBtn.textContent = 'Save'; }
  });
  modal.querySelector('#peCancel').addEventListener('click', function() { modal.remove(); });
  modal.addEventListener('click', function(e) { if (e.target === modal) modal.remove(); });
};
