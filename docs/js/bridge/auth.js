const EXTENSION_ARRIVAL_MS = 3000;
const SIGNER_ANSWER_MS = 20000;

export function installAuth(ww) {
  const net = ww.pool;
  const chat = ww.chat;
  const a = ww.auth;
  a.loadFromStorage();
  a.addEventListener('storage-error', (e) => { if (window.ui) ui.showToast(e.detail.message || 'Storage error', 4000, 'error'); });
  a.addEventListener('persist-failed', () => { if (window.ui) ui.showToast('Could not save your login key — storage is full. Free up space or your session won\'t persist after reload.', 6000, 'error'); });
  const generateKeyWithConfirm = async () => {
    const yes = await window.ui.confirm({
      title: 'Replace your current identity?',
      message: 'Your current key is discarded and cannot be recovered. Anything already posted under it stays on relays, but you will never be able to sign in as it again.',
      confirmLabel: 'Replace key', danger: true,
    });
    if (!yes) return false;
    window.auth.generateKey();
    window.auth._afterLogin();
    if (window.channelManager && window.channelManager.showKeyBackupModal) window.channelManager.showKeyBackupModal();
    return true;
  };

  let afterChoice = null;
  const firstVisit = {
    open(next = null) {
      const s = window.stateSignals;
      afterChoice = next;
      s.authMode.value = 'import'; s.authError.value = ''; s.authFirstVisit.value = true; s.showAuthModal.value = true;
      if (!next) return;
      let stop = null;
      stop = s.showAuthModal.subscribe((shown) => {
        if (shown || !afterChoice) return;
        const run = afterChoice;
        afterChoice = null;
        if (stop) stop();
        setTimeout(run, 0);
      });
    },
    make() {
      window.auth.generateKey();
      window.auth._afterLogin();
      window.serverManager.init();
      firstVisit.made = true;
      if (window.ui && !afterChoice) ui.showFirstRun(true);
      return true;
    },
    async importKey(input) {
      if (!window.auth.importKey(input)) throw new Error('Invalid key — expected nsec1… or a 64-character hex secret key');
      window.auth._afterLogin();
      const pulled = await ww.account.pullSync({ timeoutMs: 8000 });
      if (pulled.found) await ww.account.pushSync().catch(() => {});
      window.serverManager.init();
      return pulled;
    },
  };

  const openUnlock = () => { if (window.channelManager && window.channelManager.showUnlockModal) window.channelManager.showUnlockModal(); };
  a.addEventListener('locked', () => { if (window.appReady) openUnlock(); });
  document.addEventListener('zellous:app-ready', () => { if (a.isLocked()) openUnlock(); }, { once: true });

  window.auth = {
    get user() {
      const pk = a.pubkey; if (!pk) return null;
      const short = a.npubShort(pk);
      return { id: pk, username: short, displayName: (ww.account && ww.account.publicProfile().name) || state.nostrProfile?.name || short };
    },
    init() {
      if (!a.pubkey) return false;
      state.nostrPrivkey = a.privkey; state.nostrPubkey = a.pubkey;
      const short = a.npubShort(a.pubkey);
      const nameEl = document.getElementById('userPanelName'); if (nameEl) nameEl.textContent = short;
      const tagEl = document.getElementById('userPanelTag'); if (tagEl) tagEl.textContent = short;
      const avatarEl = document.getElementById('userPanelAvatar');
      if (avatarEl) { const n = avatarEl.childNodes[0]; if (n?.nodeType === 3) n.textContent = short[0].toUpperCase(); }
      document.getElementById('userStatusDot')?.classList.add('online');
      return true;
    },
    chosenSigner() { return a.pubkey ? '' : a.signerChoice() || (ww.remote?.describe() ? 'remote' : ''); },
    // Asks the chosen signer again. Where it does not answer, the sign-in screen says so and no key is made.
    async resumeSigner(kind) {
      const resume = kind === 'remote'
        ? async () => { if (!(await ww.remote.restore())) throw new Error('the saved session could not be restored'); state.nostrPubkey = a.pubkey; state.authVersion = (state.authVersion || 0) + 1; }
        : async () => {
          for (let waited = 0; !window.nostr && waited < EXTENSION_ARRIVAL_MS; waited += 100) await new Promise((r) => setTimeout(r, 100));
          if (!window.nostr) throw new Error('no extension is here');
          await window.auth.loginWithExtension();
        };
      let late = false;
      let timer = null;
      const asked = resume().then(() => { window.auth.init(); if (late) window.auth._afterLogin(); });
      try { await Promise.race([asked, new Promise((_, reject) => { timer = setTimeout(() => { late = true; reject(new Error('it did not answer')); }, SIGNER_ANSWER_MS); })]); return true; }
      catch (e) {
        window.auth.showModal();
        window.auth._err('You chose to sign in with ' + (kind === 'remote' ? 'a remote signer' : 'a browser extension') + ', and ' + (e && e.message || 'it refused') + '. No new key was made: try it again, or choose another way to sign in.');
        return false;
      } finally { clearTimeout(timer); }
    },
    generateKey() { const r = a.generateKey(); state.nostrPrivkey = r.privkey; state.nostrPubkey = r.pubkey; state.authVersion = (state.authVersion || 0) + 1; return r; },
    importKey(input) { try { const r = a.importKey(input); state.nostrPrivkey = r.privkey; state.nostrPubkey = r.pubkey; state.authVersion = (state.authVersion || 0) + 1; return true; } catch { return false; } },
    async loginWithExtension() { const pk = await a.loginWithExtension(); state.nostrPubkey = pk; state.nostrPrivkey = null; state.authVersion = (state.authVersion || 0) + 1; return pk; },
    async sign(t) {
      try { return await a.sign(t); } catch (e) {
        if (e && e.code === 'KEY_LOCKED' && window.channelManager && window.channelManager.showUnlockModal) window.channelManager.showUnlockModal();
        throw e;
      }
    },
    isLocked: () => a.isLocked(),
    hasPassphrase: () => a.hasPassphrase(),
    async protect(passphrase) { await a.protect(passphrase); state.authVersion = (state.authVersion || 0) + 1; },
    async unprotect(passphrase) { await a.unprotect(passphrase); state.nostrPrivkey = a.privkey; state.authVersion = (state.authVersion || 0) + 1; },
    lock() { a.lock(); state.nostrPrivkey = null; state.authVersion = (state.authVersion || 0) + 1; },
    async unlock(passphrase) { await a.unlock(passphrase); state.nostrPrivkey = a.privkey; state.authVersion = (state.authVersion || 0) + 1; },
    async setDisplayName(name) {
      if (!a.pubkey) throw new Error('Not logged in');
      if (!name?.trim()) throw new Error('Invalid display name');
      const next = await ww.account.setPublic({ name: name.trim() });
      state.nostrProfile = { ...next };
      const nameEl = document.getElementById('userPanelName'); if (nameEl) nameEl.textContent = state.nostrProfile.name;
      const avatarEl = document.getElementById('userPanelAvatar');
      if (avatarEl) { const n = avatarEl.childNodes[0]; if (n?.nodeType === 3) n.textContent = state.nostrProfile.name[0].toUpperCase(); }
      if (window.chat) chat.updateProfile(a.pubkey, state.nostrProfile);
    },
    logout() { a.logout(); state.nostrPubkey = ''; state.nostrPrivkey = null; state.nostrProfile = null; state.authVersion = (state.authVersion || 0) + 1; net.disconnect(); window.dm.reset(); },
    getToken: () => a.pubkey || null,
    isLoggedIn: () => a.isLoggedIn(),
    npubShort: (pk) => a.npubShort(pk),
    nsecEncode: () => a.nsecEncode(),
    showModal() {
      const modal = document.getElementById('authModal'); if (!modal) return;
      modal.classList.add('open');
      const cv = document.getElementById('nostrConnectView'); const lv = document.getElementById('nostrLoggedInView');
      const loggedIn = a.isLoggedIn();
      if (cv) cv.hidden = loggedIn;
      if (lv) lv.hidden = !loggedIn;
      if (loggedIn) {
        const d = document.getElementById('nostrNpubDisplay'); if (d) d.textContent = a.npubShort();
        const inp = document.getElementById('displayNameInput'); if (inp) inp.value = ww.account.publicProfile().name || state.nostrProfile?.name || '';
      }
      ui.dialog.attach(modal, { onClose: () => window.auth.hideModal() });
    },
    hideModal() {
      const modal = document.getElementById('authModal'); if (!modal) return;
      modal.classList.remove('open');
      ui.dialog.release(modal);
    },
    _afterLogin() {
      const d = document.getElementById('nostrNpubDisplay'); if (d) d.textContent = a.npubShort();
      const cv = document.getElementById('nostrConnectView'); const lv = document.getElementById('nostrLoggedInView');
      if (cv) cv.hidden = true; if (lv) lv.hidden = false;
      const err = document.getElementById('nostrAuthError'); if (err) err.textContent = '';
      const short = a.npubShort();
      const nameEl = document.getElementById('userPanelName');
      const tagEl = document.getElementById('userPanelTag');
      const avatarEl = document.getElementById('userPanelAvatar');
      if (nameEl) nameEl.textContent = ww.account.publicProfile().name || state.nostrProfile?.name || short;
      if (tagEl) tagEl.textContent = short;
      if (avatarEl) { const n = avatarEl.childNodes[0]; if (n?.nodeType === 3) n.textContent = (ww.account.publicProfile().name || state.nostrProfile?.name || short)[0].toUpperCase(); }
      document.getElementById('userStatusDot')?.classList.add('online');
      document.dispatchEvent(new CustomEvent('nostr:login'));
      setTimeout(() => window.auth.hideModal(), 1000);
    },
    _err(msg) { const el = document.getElementById('nostrAuthError'); if (el) el.textContent = msg; },
    bindUI() {
      const $ = id => document.getElementById(id);
      const on = (id, fn) => { const el = $(id); if (el) el.addEventListener('click', fn); };
      on('connectExtensionBtn', async () => { try { if (!window.nostr) throw new Error('No Nostr extension found'); await window.auth.loginWithExtension(); window.auth._afterLogin(); } catch (e) { window.auth._err(e.message); } });
      on('generateKeyBtn', () => { generateKeyWithConfirm().catch((e) => window.auth._err(e.message)); });
      on('importKeyBtn', () => { const inp = $('importKeyInput'); const val = inp ? inp.value.trim() : ''; if (!val) { window.auth._err('Enter a key'); return; } window.auth.importKey(val) ? window.auth._afterLogin() : window.auth._err('Invalid key'); });
      on('copyNpubBtn', () => { const pk = a.pubkey; if (pk) navigator.clipboard.writeText(a.npubEncode(pk)).catch(() => {}); });
      on('saveDisplayNameBtn', async () => { const inp = $('displayNameInput'); const val = inp ? inp.value.trim() : ''; if (!val) { window.auth._err('Enter a display name'); return; } try { await window.auth.setDisplayName(val); } catch (e) { window.auth._err(e.message); } });
      on('nostrLogoutBtn', () => { window.auth.logout(); window.auth.showModal(); });
      const modal = document.getElementById('authModal');
      if (modal) modal.addEventListener('click', (e) => { if (e.target === modal) window.auth.hideModal(); });
      const av = document.querySelector('.user-avatar, .username-area, [data-action="show-auth"]');
      if (av) av.addEventListener('click', () => window.auth.showModal());
    }
  };

  return { generateKeyWithConfirm, firstVisit };
}
