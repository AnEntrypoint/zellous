const sig = (name) => window.stateSignals && window.stateSignals[name];

ui.actions = {
  switchChannel(channel, options) {
    state.currentChannel = channel;
    state.currentChannelId = channel.id;
    state.messages = [];
    window.zModules.openChannel(channel, options);
    const menu = sig('mobileMenuOpen');
    if (menu) menu.value = false;
    ui._replyTarget = null;
    document.getElementById('replyComposeBar')?.remove();
  },
  hideAuthModal() { ui.authModal?.classList.remove('open'); },
  async logout() { await auth.logout(); this.hideAuthModal(); ui.render.authStatus(); },
  uploadFile() { ui.fileInput?.click(); },
  sendFiles(files) {
    const MAX_UPLOAD_BYTES = 20 * 1024 * 1024;
    const ch = state.currentChannel;
    if (ch && window.zModules.composerAdminOnly(ch.type) && !(window.serverRoles && window.serverRoles.isAdmin(state.currentServerId))) {
      ui.showToast('Only admins can post in announcement channels', 3000, 'error');
      return;
    }
    if (state.homeMode) { window.dm.sendFiles(state.activeDmPeer, files).catch(() => {}); return; }
    for (const file of files || []) {
      if (file.size > MAX_UPLOAD_BYTES) {
        ui.showToast('That file is ' + (Math.round((file.size / 1048576) * 10) / 10) + ' MB — the limit is 20 MB.', 4500, 'error');
        continue;
      }
      chat.sendImage(file);
    }
  },
  handleFileSelect(e) {
    const files = e.target.files;
    if (!files?.length) return;
    this.sendFiles(files);
    e.target.value = '';
  },
  toggleMembers() {
    const members = sig('memberListOpen');
    if (members) members.value = !members.value;
  },
  toggleQueue() {},
  toggleSettings() {
    const settings = sig('settingsOpen');
    if (settings) { settings.value = !settings.value; return; }
  },
  closeSettings() {
    const settings = sig('settingsOpen');
    if (settings) { settings.value = false; return; }
  },
  openMobileMenu() {
    const menu = sig('mobileMenuOpen');
    if (menu) menu.value = true;
  },
  closeMobileMenu() {
    const menu = sig('mobileMenuOpen');
    if (menu) menu.value = false;
  }
};

document.addEventListener('keydown', (e) => {
  if (e.key !== 'Escape' || e.defaultPrevented) return;
  if (sig('settingsOpen')?.value) { ui.actions.closeSettings(); return; }
  if (sig('mobileMenuOpen')?.value) { ui.actions.closeMobileMenu(); return; }
});

ui.fileInput?.addEventListener('change', (e) => ui.actions.handleFileSelect(e));

document.addEventListener('dragover', (e) => {
  if (Array.from(e.dataTransfer?.types || []).includes('Files')) e.preventDefault();
});
document.addEventListener('drop', (e) => {
  if (e.defaultPrevented || !e.dataTransfer?.files?.length) return;
  window.__zellous.files.handleDrop(e);
});
document.addEventListener('paste', (e) => {
  if (e.defaultPrevented) return;
  const items = e.clipboardData?.items;
  if (!items || !Array.from(items).some((item) => item.kind === 'file')) return;
  window.__zellous.files.uploadFromClipboard(e);
});
