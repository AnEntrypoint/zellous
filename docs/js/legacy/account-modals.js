channelManager.modeOptionHtml = function(value, current, isOwner, title, description) {
  return '<label class="mode-option' + (value === current ? ' selected' : '') + (isOwner ? '' : ' locked') + '">' +
    '<input type="radio" name="csMode" value="' + value + '"' + (value === current ? ' checked' : '') + (isOwner ? '' : ' disabled') + '>' +
    '<span><strong>' + title + '</strong><br><span class="modal-hint">' + description + '</span></span>' +
  '</label>';
};

channelManager.showSettingsModal = function(channelId) {
  var ch = (state.channels || []).find(function(c) { return c.id === channelId; });
  if (!ch) return;
  document.getElementById('channelSettingsModal')?.remove();

  var isOwner = window.serverRoles && state.currentServerId &&
    (serverRoles.isOwner(state.currentServerId) || serverRoles.isAdmin(state.currentServerId));
  var typeLabel = escHtml(window.zModules.typeLabel(ch.type));
  var modeNow = ch.voiceMode || 'ptt';
  var topicNow = ch.topic || '';

  var voiceSection = '';
  if (window.zModules.trait(ch.type, 'voice')) {
    voiceSection =
      '<div class="modal-field"><label class="modal-label">Channel Mode</label>' +
        '<div class="mode-options">' +
          channelManager.modeOptionHtml('ptt', modeNow, isOwner, 'Push-to-talk', 'Hold to speak. Anti-overtalk queues you if someone else is talking.') +
          channelManager.modeOptionHtml('realtime', modeNow, isOwner, 'Realtime', 'Mic always open. Toggle with the mic button.') +
        '</div>' +
        '<div class="modal-hint modal-hint-top-6">Applies to every participant in this channel.' + (isOwner ? '' : ' Only the server owner can change this.') + '</div>' +
      '</div>';
  }

  var ownsServer = window.serverRoles.isOwner(state.currentServerId);
  var bans = window.__zellous.wireweave.bans;
  var slowNow = ownsServer ? bans.slowmodeSet(state.currentServerId, channelId) : 0;
  var slowSection = ownsServer && !window.zModules.trait(ch.type, 'voice')
    ? '<div class="modal-field"><label class="modal-label" for="csSlowmode">Slowmode</label><select class="modal-input" id="csSlowmode">' +
        [[0, 'Off'], [5, '5 seconds'], [10, '10 seconds'], [30, '30 seconds'], [60, '1 minute'], [300, '5 minutes'], [900, '15 minutes'], [3600, '1 hour'], [21600, '6 hours']].map(function(o) { return '<option value="' + o[0] + '"' + (o[0] === slowNow ? ' selected' : '') + '>' + o[1] + '</option>'; }).join('') +
      '</select><div class="modal-hint">One message per person in this time. People who can delete others\u2019 messages are not slowed. Messages sent too soon by other apps are hidden here, not removed from the relays.</div></div>'
    : '';

  var modal = document.createElement('div');
  modal.id = 'channelSettingsModal';
  modal.className = 'modal-overlay open';
  modal.innerHTML =
    '<div class="modal-box modal-box-460">' +
      '<div class="modal-title">' + typeLabel + ' Channel Settings</div>' +
      '<div class="modal-subtitle">#' + escHtml(ch.name || '') + '</div>' +
      '<div class="modal-field"><label class="modal-label">Name</label>' +
        '<input type="text" class="modal-input" id="csName" value="' + escHtml(ch.name || '') + '" maxlength="40"' + (isOwner ? '' : ' disabled') + '></div>' +
      '<div class="modal-field"><label class="modal-label">Topic</label>' +
        '<input type="text" class="modal-input" id="csTopic" value="' + escHtml(topicNow) + '" maxlength="200" placeholder="What is this channel about?"' + (isOwner ? '' : ' disabled') + '></div>' +
      voiceSection +
      slowSection +
      (window.serverRoles.isOwner(state.currentServerId) && !ch.bridged
        ? '<div class="modal-field"><label class="modal-label"><input type="checkbox" id="csRestricted"' + (ch.restricted ? ' checked' : '') + '> Restricted channel</label>' +
          '<div class="modal-hint">Zellous lists it only for you and admins, and the bridge does not carry it. <b>Restricted is not secrecy.</b> Anyone who reads your relays can still see this channel’s name, topic and messages. Private channels with encrypted messages are not built yet.</div></div>'
        : '') +
      (isOwner
        ? '<div class="modal-actions"><button type="button" class="modal-btn secondary" id="csCancel">Cancel</button><button type="button" class="modal-btn" id="csSave">Save</button></div>'
        : '<button type="button" class="modal-btn secondary" id="csCancel">Close</button>') +
    '</div>';
  document.body.appendChild(modal);
  ui.dialog.attach(modal);

  if (isOwner) {
    modal.querySelector('#csSave').addEventListener('click', async function() {
      var patch = {};
      var newName = (modal.querySelector('#csName').value || '').trim();
      var newTopic = (modal.querySelector('#csTopic').value || '').trim();
      if (newName && newName !== ch.name) patch.name = newName;
      if (newTopic !== topicNow) patch.topic = newTopic;
      var restrictedEl = modal.querySelector('#csRestricted');
      if (restrictedEl && restrictedEl.checked !== !!ch.restricted) patch.restricted = restrictedEl.checked;
      if (window.zModules.trait(ch.type, 'voice')) {
        var modeEl = modal.querySelector('input[name="csMode"]:checked');
        if (modeEl && modeEl.value !== modeNow) patch.voiceMode = modeEl.value;
      }
      var slowEl = modal.querySelector('#csSlowmode');
      var slow = slowEl && Number(slowEl.value) !== slowNow ? Number(slowEl.value) : null;
      if (!Object.keys(patch).length && slow === null) { modal.remove(); return; }
      try {
        if (slow !== null) await window.__zellous.wireweave.invites.setSlowmode(state.currentServerId, channelId, slow);
        if (Object.keys(patch).length) await channelManager.update(channelId, patch);
        if (window.ui?.showToast) ui.showToast('Channel settings saved');
        modal.remove();
      } catch (e) {
        if (window.ui?.showToast) ui.showToast('Failed to save channel settings: ' + (e && e.message || 'unknown error'), 'error');
        console.warn('[Channel] update failed:', e && e.message);
      }
    });
  }
  modal.querySelector('#csCancel').addEventListener('click', function() { modal.remove(); });
  modal.addEventListener('click', function(e) { if (e.target === modal) modal.remove(); });
};

channelManager.showProfileModal = function() {
  document.getElementById('profileModal')?.remove();
  var resolved = (window.chat && window.chat.resolveProfile(window.state.nostrPubkey)) || '';
  var cur = /^npub1/.test(resolved) ? '' : resolved;
  var modal = document.createElement('div');
  modal.id = 'profileModal'; modal.className = 'modal-overlay open';
  modal.innerHTML = '<div class="modal-box"><div class="modal-title">Display name</div>' +
    '<div class="modal-subtitle">Shown to everyone instead of your key. Published to relays.</div>' +
    '<form id="profileForm">' +
    '<div class="modal-field"><label class="modal-label" for="profileName">Name</label>' +
    '<input type="text" class="modal-input" id="profileName" maxlength="40" autocomplete="off" value="' + escHtml(cur) + '" autofocus></div>' +
    '<div class="modal-actions"><button type="button" class="modal-btn secondary" id="profileCancel">Cancel</button><button type="submit" class="modal-btn" id="profileSave">Save</button></div>' +
    '</form></div>';
  document.body.appendChild(modal);
  ui.dialog.attach(modal);
  var input = modal.querySelector('#profileName');
  modal.querySelector('#profileCancel').addEventListener('click', function() { modal.remove(); });
  modal.addEventListener('click', function(e) { if (e.target === modal) modal.remove(); });
  modal.querySelector('#profileForm').addEventListener('submit', async function() {
    var name = input.value.trim();
    if (!name) { _invalidInput(input); return; }
    try { await window.auth.setDisplayName(name.slice(0, 40)); modal.remove(); window.ui && window.ui.showToast && window.ui.showToast('Display name saved', 2500); }
    catch (e) { window.ui && window.ui.showToast && window.ui.showToast('Could not save name: ' + (e && e.message || 'unknown'), 4000, 'error'); }
  });
};

channelManager.showNewDmModal = function() {
  document.getElementById('newDmModal')?.remove();
  var modal = document.createElement('div');
  modal.id = 'newDmModal'; modal.className = 'modal-overlay open';
  modal.innerHTML = '<div class="modal-box"><div class="modal-title">New message</div>' +
    '<div class="modal-subtitle">Messages are end-to-end encrypted between you and them.</div>' +
    '<form id="newDmForm">' +
    '<div class="modal-field"><label class="modal-label" for="newDmPeer">Their public key (npub)</label>' +
    '<input type="text" class="modal-input" id="newDmPeer" placeholder="npub1..." autocomplete="off" spellcheck="false" autofocus>' +
    '<div id="newDmOwnNpub" class="dm-own-npub"></div></div>' +
    '<div class="modal-actions"><button type="button" class="modal-btn secondary" id="newDmCancel">Cancel</button><button type="submit" class="modal-btn">Start</button></div>' +
    '</form></div>';
  document.body.appendChild(modal);
  ui.dialog.attach(modal);
  var input = modal.querySelector('#newDmPeer');
  var ownNpub = '';
  try { ownNpub = (window.state && window.state.nostrPubkey && window.NostrTools) ? window.NostrTools.nip19.npubEncode(window.state.nostrPubkey) : ''; } catch (e) { ownNpub = ''; }
  var hint = modal.querySelector('#newDmOwnNpub');
  if (hint && ownNpub) {
    var hintText = document.createElement('span');
    hintText.textContent = 'Ask them for theirs — yours is ' + ownNpub.slice(0, 12) + '…';
    var copyBtn = document.createElement('button');
    copyBtn.type = 'button';
    copyBtn.className = 'modal-btn secondary compact';
    copyBtn.textContent = 'click to copy';
    copyBtn.addEventListener('click', function() {
      navigator.clipboard?.writeText(ownNpub).then(function() {
        copyBtn.textContent = 'copied!';
        setTimeout(function() { copyBtn.textContent = 'click to copy'; }, 1600);
      }).catch(function(e) {
        window.ui && window.ui.showToast && window.ui.showToast('Clipboard copy failed: ' + (e && e.message || 'select the key and copy manually'), 4000, 'error');
      });
    });
    hint.append(hintText, copyBtn);
  }
  modal.querySelector('#newDmCancel').addEventListener('click', function() { modal.remove(); });
  modal.addEventListener('click', function(e) { if (e.target === modal) modal.remove(); });
  modal.querySelector('#newDmForm').addEventListener('submit', function() {
    var raw = input.value.trim(), hex = null;
    try {
      if (/^[0-9a-f]{64}$/i.test(raw)) hex = raw.toLowerCase();
      else { var d = window.NostrTools.nip19.decode(raw); if (d.type === 'npub') hex = d.data; else if (d.type === 'nprofile') hex = d.data.pubkey; }
    } catch (e) { hex = null; }
    if (!hex) { _invalidInput(input); window.ui && window.ui.showToast && window.ui.showToast('That is not a valid npub or public key', 3000, 'error'); return; }
    window.stateSignals.activeDmPeer.value = hex;
    modal.remove();
  });
};

channelManager.showUnlockModal = function() {
  if (document.getElementById('unlockKeyModal')) return;
  var modal = document.createElement('div');
  modal.id = 'unlockKeyModal'; modal.className = 'modal-overlay open';
  modal.innerHTML = '<div class="modal-box modal-box-440"><div class="modal-title">Unlock your key</div>' +
    '<p class="modal-note modal-note-dim">Your secret key is stored encrypted on this device. Enter your passphrase to post, join voice and sync as you. You can read without unlocking.</p>' +
    '<div class="modal-field"><input type="password" class="modal-input" id="ukPass" autocomplete="current-password" placeholder="Passphrase"></div>' +
    '<p class="modal-note" id="ukError" role="alert" hidden></p>' +
    '<div class="modal-actions"><button type="button" class="modal-btn secondary" id="ukClose">Not now</button><button type="button" class="modal-btn" id="ukGo">Unlock</button></div></div>';
  document.body.appendChild(modal);
  ui.dialog.attach(modal, { focus: '#ukPass' });
  var input = modal.querySelector('#ukPass'), err = modal.querySelector('#ukError'), go = modal.querySelector('#ukGo');
  var submit = function() {
    go.disabled = true; go.textContent = 'Unlocking…'; err.hidden = true;
    window.auth.unlock(input.value).then(function() {
      modal.remove();
      window.ui && window.ui.showToast && window.ui.showToast('Key unlocked', 2000);
    }, function(e) {
      go.disabled = false; go.textContent = 'Unlock'; err.textContent = (e && e.message) || 'Could not unlock'; err.hidden = false; input.select();
    });
  };
  go.addEventListener('click', submit);
  input.addEventListener('keydown', function(e) { if (e.key === 'Enter') { e.preventDefault(); submit(); } });
  modal.querySelector('#ukClose').addEventListener('click', function() { modal.remove(); });
};

channelManager.showKeyBackupModal = function() {
  document.getElementById('keyBackupModal')?.remove();
  var nsec = window.auth && window.auth.nsecEncode && window.auth.nsecEncode();
  if (!nsec) return;
  var modal = document.createElement('div');
  modal.id = 'keyBackupModal'; modal.className = 'modal-overlay open';
  modal.innerHTML = '<div class="modal-box modal-box-440"><div class="modal-title">Back Up Your Key</div>' +
    '<p class="modal-note modal-note-dim">This is your private key. Anyone with it can post as you, forever. Store it somewhere safe (a password manager) and never share it.</p>' +
    '<div class="modal-field"><button type="button" class="modal-btn" id="kbReveal">Click to reveal</button>' +
    '<textarea class="modal-input modal-input-key" id="kbNsec" readonly rows="3" hidden></textarea></div>' +
    '<div class="modal-actions"><button type="button" class="modal-btn secondary" id="kbClose">Done</button><button type="button" class="modal-btn" id="kbCopy" hidden>Copy to clipboard</button></div></div>';
  document.body.appendChild(modal);
  ui.dialog.attach(modal);
  var revealBtn = modal.querySelector('#kbReveal'), ta = modal.querySelector('#kbNsec'), copyBtn = modal.querySelector('#kbCopy');
  revealBtn.addEventListener('click', function() {
    ta.value = nsec; ta.hidden = false; copyBtn.hidden = false; revealBtn.hidden = true;
  });
  copyBtn.addEventListener('click', function() {
    navigator.clipboard?.writeText(nsec).then(function() {
      copyBtn.textContent = 'Copied!'; setTimeout(function() { copyBtn.textContent = 'Copy to clipboard'; }, 1600);
    }).catch(function(e) {
      window.ui && window.ui.showToast && window.ui.showToast('Clipboard copy failed: ' + (e && e.message || 'select the text and copy manually'), 4000, 'error');
    });
  });
  modal.querySelector('#kbClose').addEventListener('click', function() { modal.remove(); });
  modal.addEventListener('click', function(e) { if (e.target === modal) modal.remove(); });
};
