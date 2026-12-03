window.__boot?.progress(4, 'loading core libs');
import { effect } from '@preact/signals';

window.__effect = effect;

const { state, config } = await import('../state.js');
window.config = config;

import * as NostrTools from 'nostr-tools';
window.NostrTools = NostrTools;
window.NostrNip46 = await import('nostr-tools/nip46');
window.NostrNip49 = await import('nostr-tools/nip49');
window.QrCode = (await import('qrcode-generator')).default;

import { createMachine, createActor } from 'xstate';
window.XState = { createMachine, createActor };

try {
  const sdk = await import('anentrypoint-design');
  sdk.configureMarkdownCdn({ markedUrl: new URL('../../vendor/marked-15.0.12.esm.js', import.meta.url).href, purifyUrl: new URL('../../vendor/dompurify-3.2.6.es.mjs', import.meta.url).href });
  window.__sdk = { h: sdk.h, applyDiff: sdk.applyDiff, C: sdk.components, applyTheme: sdk.applyTheme };
  try {
    const resolved = import.meta.resolve ? import.meta.resolve('anentrypoint-design') : null;
    console.info('[anentrypoint-design] resolved module URL:', resolved || '(import.meta.resolve unsupported in this browser)');
  } catch (e) { console.info('[anentrypoint-design] could not resolve module URL:', e.message); }
} catch (e) {
  console.error('SDK load failed', e);
  window.__sdk = null;
  window.__boot?.fail('Could not load the app UI (design SDK unreachable). Check your connection and reload.');
  throw e;
}
window.__boot?.progress(7, 'core libs ready');

const base = new URL('../../', import.meta.url).href;

const scripts = [
  'js/wireweave-bridge.js',
  'js/ui/colors.js',
  'js/ui/ui.js',
  'js/ui/dialog.js',
  'js/ui/ui-actions.js',
  'js/ui/ui-voice.js',
  'js/ui/files.js',
  'js/legacy/nostr-channels-ui.js',
  'js/legacy/channel-modals.js',
  'js/legacy/account-modals.js',
  'js/legacy/threads.js',
  'js/legacy/servers-pages.js',
  'js/legacy/servers-edit.js',
  'js/legacy/servers-join.js',
  'js/legacy/moderation.js',
  'js/ui/ui-shell.js',
  'js/nostr-adapter.js',
  'js/sdk-command-palette.js'
];

function loadOne(src, onDone) {
  return new Promise((resolve, reject) => {
    const s = document.createElement('script');
    s.src = base + src;
    s.async = false;
    const stallTimer = setTimeout(() => console.warn('[zellous boot] still waiting on', src, '(>8s)'), 8000);
    s.onload = () => { clearTimeout(stallTimer); onDone && onDone(src); resolve(); };
    s.onerror = () => { clearTimeout(stallTimer); reject(new Error('Failed to load ' + src)); };
    document.head.appendChild(s);
  });
}

const [bridgeSrc, ...rest] = scripts;
window.__boot?.progress(8, 'loading bridge');
await loadOne(bridgeSrc);
if (window.__wireweaveReady) await window.__wireweaveReady;
window.__boot?.progress(14, 'fetching modules');

const total = rest.length;
let done = 0;
await Promise.all(rest.map((src) => loadOne(src, () => {
  done += 1;
  const pct = 14 + Math.round((done / total) * 76);
  window.__boot?.progress(pct, `loaded ${done}/${total}`);
})));
window.__boot?.progress(92, 'wiring signals');

Object.defineProperty(window, '__debug', {get: function(){ return {
  get voice(){return window.nostrVoice&&window.nostrVoice.__debug;},
  get net(){return window.__debugNet;},
  get roles(){return window.serverRoles&&{store:Object.fromEntries(window.serverRoles._store),sub:window.serverRoles._sub};},
  get settings(){return window.serverSettings&&{store:Object.fromEntries(window.serverSettings._store)};},
  get media(){return window.nostrMedia&&{servers:window.nostrMedia._NIP96_SERVERS};},
  get pages(){if(!window.serverPages)return null;var o={};window.serverPages._store.forEach(function(pages,srv){o[srv]=Array.from(pages.keys());});return o;}
};}, configurable: true});

effect(() => {
  window.stateSignals.isSpeaking.value;
  window.stateSignals.messages.value;
  window.stateSignals.chatMessages.value;
  window.stateSignals.fileList.value;
  window.stateSignals.isAuthenticated.value;
  window.stateSignals.currentUser.value;
  window.stateSignals.isConnected.value;
  window.stateSignals.isDeafened.value;
  window.stateSignals.vadEnabled.value;
  window.stateSignals.webcamEnabled.value;
  window.stateSignals.masterVolume.value;
  window.stateSignals.currentChannel.value;
  window.stateSignals.voiceConnected.value;
  window.stateSignals.voiceParticipants.value;
  window.stateSignals.voiceConnectionState.value;
  window.stateSignals.voiceConnectionQuality.value;
  window.stateSignals.dataChannelAvailable.value;
  window.stateSignals.channels.value;
  window.stateSignals.categories.value;
  window.stateSignals.collapsedCategories.value;
  window.stateSignals.servers.value;
  window.stateSignals.currentServerId.value;
  window.stateSignals.roomMembers.value;
  window.stateSignals.micMuted.value;
  window.stateSignals.voiceDeafened.value;

  if (window.ui?.render) {
    try { window.ui.render.all?.(); } catch (e) {}
  }
});
effect(() => {
  const s = window.stateSignals;
  void [s.unreadVersion.value, s.dmMessages.value, s.dmReadVersion.value, s.mutedChannels.value, s.activeDmPeer.value, s.homeMode && s.homeMode.value];
  window.nostrUnread?.paint();
});
document.addEventListener('visibilitychange', () => {
  if (!document.hidden && !window.stateSignals.isConnected.value) window.nostrNet?.reconnectAll?.();
});
window.addEventListener('online', () => { window.nostrNet?.reconnectAll?.(); });
window.appReady = true;
document.dispatchEvent(new CustomEvent('zellous:app-ready'));
window.__boot?.progress(100, 'ready');
requestAnimationFrame(() => {try{sessionStorage.removeItem('zellous-boot-retry');}catch(x){}window.__boot?.done();});
if (window.__boot?._watchdog) clearTimeout(window.__boot._watchdog);
