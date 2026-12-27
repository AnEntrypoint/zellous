async function initNostr() {
  const roomParam = new URLSearchParams(location.search).get('room');

  if (!window.__wireweaveReady) {
    await new Promise(r => { const iv = setInterval(() => { if (window.__wireweaveReady) { clearInterval(iv); r(); } }, 50); });
  }

  nostrNet.connect();

  const embed = window.__zellous.helpers?.embed;
  const signedIn = auth.init();
  const chosen = signedIn ? '' : auth.chosenSigner();
  if (chosen) await auth.resumeSigner(chosen);
  const newKey = !signedIn && !chosen;
  // A member who opens or reloads an invite link is taken to the server, not asked to join it again. With no key yet,
  // the key choice comes first and the invite after it, so a key imported there can already hold the membership.
  const openInvite = () => {
    if (!roomParam) return;
    if ((state.servers || []).some((s) => s.id === roomParam)) serverManager.switchTo(roomParam);
    else serverManager.showJoinPreview(roomParam, () => serverManager.join(roomParam), window.__zellous.firstVisit.made ? () => window.ui?.showFirstRun?.(true) : null, window.__zellous.helpers.invites.param(location.href));
  };
  if (newKey && !embed) window.__zellous.firstVisit.open(roomParam ? openInvite : null);

  auth.bindUI();

  serverManager.init();
  if (embed) embed.open();
  else if (!newKey) openInvite();
  if (!embed && new URLSearchParams(location.search).get('create') === 'server' && window.serverManager?.showCreateModal) {
    serverManager.showCreateModal();
  }

  window.zellousDebug = { state, auth, nostrNet, chat, channelManager, serverManager, queue, nostrVoice };

  document.addEventListener('paste', function(e) {
    if (!state.nostrPubkey || !state.currentChannelId) return;
    var items = e.clipboardData && e.clipboardData.items;
    if (!items) return;
    for (var i = 0; i < items.length; i++) {
      if (items[i].kind === 'file' && items[i].type.startsWith('image/')) {
        e.preventDefault();
        var file = items[i].getAsFile();
        if (file && window.nostrMedia) nostrMedia.sendMedia(file).catch(function(err) { message.add('Upload failed: ' + err.message); });
        break;
      }
    }
  });
}

function _runWhenReady(fn) {
  if (window.appReady) { fn(); return; }
  const t = setInterval(() => { if (window.appReady) { clearInterval(t); fn(); } }, 50);
}
_runWhenReady(() => initNostr().catch(console.error));

window.__zellous.embed = {
  _listeners: new Map(),
  isReady: false,
  on(eventType, callback) {
    if (!this._listeners.has(eventType)) this._listeners.set(eventType, []);
    this._listeners.get(eventType).push(callback);
  },
  send(eventType, data = {}) {
    if (window.parent !== window) {
      window.parent.postMessage({ type: eventType, version: 1, data: data }, '*');
    }
  },
  _emit(eventType, data) {
    const callbacks = this._listeners.get(eventType) || [];
    callbacks.forEach(cb => { try { cb(data); } catch(e) { console.error('Listener error:', e); } });
  },
  methods: {
    joinRoom(roomId) { if (!window.__zellous.channels) return { error: 'Not ready' }; return { ok: true }; },
    leaveRoom() { if (!window.__zellous.channels) return { error: 'Not ready' }; return { ok: true }; },
    sendMessage(text, channelId) { if (!window.__zellous.chat) return { error: 'Not ready' }; return { ok: true }; },
    setTheme(data) { return window.__zellous.helpers?.embed?.setTheme(data?.theme) || { error: 'Not embedded' }; },
    openChannel(data) { return window.__zellous.helpers?.embed?.openChannel(data?.channelId) || { error: 'Not embedded' }; },
    getState() { return { isReady: window.appReady, user: window.__zellous.state?.currentUser, channel: window.__zellous.state?.currentChannel, voiceConnected: window.__zellous.state?.voiceConnected }; }
  }
};

window.addEventListener('message', (e) => {
  if (window.parent === window) return;
  const { type, data, id } = e.data || {};
  if (!type) return;
  const srvId = state?.currentServerId;
  const originAllowed = !srvId || !window.serverSettings || window.serverSettings.isOriginAllowed(srvId, e.origin);
  if (!originAllowed) {
    if (id) window.parent.postMessage({ type: 'error', id: id, error: 'Origin not allowed to embed this server' }, '*');
    return;
  }
  if (window.__zellous.embed.methods[type]) {
    try {
      const result = window.__zellous.embed.methods[type](data);
      if (id) window.parent.postMessage({ type: 'response', id: id, result: result }, '*');
    } catch (err) {
      if (id) window.parent.postMessage({ type: 'error', id: id, error: err.message }, '*');
    }
  }
});

_runWhenReady(() => {
  if (window.__zellous.embed) {
    window.__zellous.embed.isReady = true;
    window.__zellous.embed.send('ready', { version: 1, features: window.__zellous.helpers?.embed ? ['theme', 'open-channel'] : [] });
  }
});
