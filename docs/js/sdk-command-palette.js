(function () {
  function init() {
    if (!(window.__zellous.overlays && window.__zellous.overlays.commandPalette) || !window.stateSignals) { setTimeout(init, 30); return; }
    const commands = () => {
      const out = [];
      const S = window.stateSignals;
      const servers = (S.servers && S.servers.value) || [];
      for (const s of servers) {
        out.push({ id: 'server:' + s.id, label: s.name || s.id || 'server', kind: 'server', onSelect: () => window.serverManager && window.serverManager.switchTo && window.serverManager.switchTo(s.id) });
      }
      const channels = (S.channels && S.channels.value) || [];
      for (const c of channels) {
        out.push({ id: 'channel:' + c.id, label: (window.zModules.searchGlyph(c.type) === 'voice' ? 'voice ' : '# ') + (c.name || c.id), kind: 'channel', onSelect: () => window.ui && window.ui.actions && window.ui.actions.switchChannel && window.ui.actions.switchChannel(c) });
      }
      out.push({
        id: 'mute', label: '/mute — toggle microphone mute', kind: 'action',
        onSelect: () => { if (window.nostrVoice && window.nostrVoice.toggleMic) window.nostrVoice.toggleMic(); else if (window.state) window.state.micMuted = !window.state.micMuted; },
      });
      out.push({
        id: 'settings', label: '/settings — open settings', kind: 'action',
        onSelect: () => { if (window.ui && window.ui.actions && window.ui.actions.toggleSettings) window.ui.actions.toggleSettings(); },
      });
      out.push({
        id: 'help', label: '/help — keyboard shortcuts & commands', kind: 'action',
        onSelect: () => {
          if (window.ui && window.ui.showToast) {
            window.ui.showToast('Shortcuts: Ctrl/Cmd+K command palette · /mute /settings /help /invite', 5000);
          }
        },
      });
      out.push({
        id: 'invite', label: '/invite — copy invite link', kind: 'action',
        onSelect: () => {
          const serverId = (S.currentServerId && S.currentServerId.value) || (window.state && window.state.currentServerId);
          if (!serverId) { if (window.ui && window.ui.showToast) window.ui.showToast('No server selected to invite to', 3000, 'error'); return; }
          const url = location.origin + location.pathname + '?room=' + encodeURIComponent(serverId);
          const done = () => { if (window.ui && window.ui.showToast) window.ui.showToast('Invite link copied!'); };
          const fallbackCopy = () => {
            try {
              const el = document.createElement('textarea');
              el.value = url; document.body.appendChild(el); el.select();
              document.execCommand('copy'); el.remove(); done();
            } catch (err) {
              if (window.ui && window.ui.showToast) window.ui.showToast('Copy failed: ' + (err && err.message || 'unknown'), 'error');
            }
          };
          if (navigator.clipboard && navigator.clipboard.writeText) {
            navigator.clipboard.writeText(url).then(done).catch(fallbackCopy);
          } else {
            fallbackCopy();
          }
        },
      });
      return out;
    };

    const open = () => { window.__zellous.overlays.commandPalette.show(commands(), (item) => { try { item && item.onSelect && item.onSelect(); } catch (e) { console.error('command palette run', e); } }); };

    document.addEventListener('keydown', (e) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        open();
      }
    });
  }
  init();
})();
