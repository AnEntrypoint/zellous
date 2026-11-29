serverManager.showContextMenu = function(serverId, x, y) {
  var srv = (state.servers || []).find(function(s) { return s.id === serverId; });
  if (!srv) return;
  var isOwner = srv.ownerId && state.nostrPubkey && srv.ownerId === state.nostrPubkey;
  var items = '<div class="context-menu-item" data-action="invite">Copy Invite Link</div>';
  if (isOwner) items += '<div class="context-menu-item" data-action="edit">Edit Server</div>';
  if (isOwner) items += '<div class="context-menu-item" data-action="create-page">Create Page</div>';
  items += '<div class="context-menu-item danger" data-action="leave">Leave Server</div>';
  if (isOwner) items += '<div class="context-menu-item danger" data-action="delete">Delete Server</div>';
  _mkMenu('serverContextMenu', x, y, items, function(action) {
    if (action === 'invite') {
      var url = location.origin + location.pathname + '?room=' + encodeURIComponent(serverId);
      navigator.clipboard.writeText(url).then(function() {
        if (window.ui && ui.showToast) ui.showToast('Invite link copied!');
      }).catch(function() {
        try {
          var el = document.createElement('textarea');
          el.value = url; document.body.appendChild(el); el.select(); document.execCommand('copy'); el.remove();
          if (window.ui && ui.showToast) ui.showToast('Invite link copied!');
        } catch (err) {
          if (window.ui && ui.showToast) ui.showToast('Copy failed: ' + err.message, 4000, 'error');
        }
      });
    } else if (action === 'edit') {
      serverManager.showEditModal(serverId);
    } else if (action === 'create-page') {
      serverManager.showCreatePageModal(serverId);
    } else if (action === 'leave') {
      ui.confirm({ title: 'Leave this server?', message: 'You can rejoin later with its server ID.', confirmLabel: 'Leave', danger: true }).then(function(yes) { if (yes) serverManager.leave(serverId); });
    } else if (action === 'delete') {
      ui.confirm({ title: 'Delete this server?', message: 'This cannot be undone.', confirmLabel: 'Delete', danger: true }).then(function(yes) { if (yes) serverManager.delete(serverId); });
    }
  });
};

serverManager.renderList = function() {
  var host = document.getElementById('serverIcons');
  if (!host) return;
  var list = state.servers || [];
  var current = state.currentServerId;
  var html = '';
  list.forEach(function(s) {
    var initial = (s.name || '?').trim().charAt(0).toUpperCase();
    var fallbackBg = window.__zellous.helpers.AVATAR_COLORS[0];
    var bg = /^#[0-9a-fA-F]{6}$/.test(s.iconColor || '') ? s.iconColor : fallbackBg;
    var active = current === s.id ? ' active' : '';
    html += '<div class="server-icon' + active + '" data-server-id="' + escHtml(s.id) + '" style="background:' + escHtml(bg) + '" title="' + escHtml(s.name || '') + '" tabindex="0" role="button" aria-label="' + escHtml(s.name || 'Server') + '">' +
              '<div class="server-pill"></div>' + escHtml(initial) +
            '</div>';
  });
  html += '<div class="server-icon add-server" id="addServerBtn" title="Create server" tabindex="0" role="button" aria-label="Create server">+</div>';
  host.innerHTML = html;
  var activateOnKey = function(el, fn) {
    el.addEventListener('keydown', function(e) {
      if (e.key !== 'Enter' && e.key !== ' ') return;
      e.preventDefault();
      fn(e);
    });
  };
  host.querySelectorAll('.server-icon[data-server-id]').forEach(function(el) {
    var sid = el.dataset.serverId;
    var go = function() { serverManager.switchTo(sid); };
    el.addEventListener('click', go);
    activateOnKey(el, go);
    el.addEventListener('contextmenu', function(e) { e.preventDefault(); serverManager.showContextMenu(sid, e.clientX, e.clientY); });
  });
  var addBtn = host.querySelector('#addServerBtn');
  if (addBtn) {
    var create = function() { serverManager.showCreateModal(); };
    addBtn.addEventListener('click', create);
    activateOnKey(addBtn, create);
  }
};
