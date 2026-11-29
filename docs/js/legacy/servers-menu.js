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
