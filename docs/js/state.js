import { signal } from '@preact/signals';
import './state/legacy-keys.js';
import { mediaSignals } from './state/media.js';
import { prefSignals } from './state/prefs.js';

const config = { chunkSize: 4096, sampleRate: 48000 };

const state = {
  ...mediaSignals,

  chatMessages: signal([]),
  channelPins: signal([]),
  chatInputValue: signal(''),
  dmMessages: signal([]),
  activeDmPeer: signal(null),
  dmPeer: signal(''),

  isAuthenticated: signal(false),
  currentUser: signal(null),

  currentFilePath: signal(''),
  fileList: signal([]),

  activePanel: signal('main'),
  showAuthModal: signal(false),
  authFirstVisit: signal(false),
  authMode: signal('extension'),
  authError: signal(''),
  authBusy: signal(false),
  showSettingsModal: signal(false),

  isConnected: signal(false),
  relayGrace: signal(true),
  connectionStatus: signal('Connecting...'),

  users: signal(new Map()),

  currentChannel: signal({ id: 'general', type: 'text', name: 'general' }),
  channels: signal([]),
  categories: signal([]),
  collapsedCategories: signal(new Set()),

  voiceConnected: signal(false),
  voiceChannelName: signal(''),
  voiceParticipants: signal([]),
  livekitRoom: signal(null),
  micMuted: signal(false),

  voiceConnectionQuality: signal('unknown'),
  voiceConnectionState: signal('disconnected'),
  voiceReconnectAttempts: signal(0),

  dataChannelAvailable: signal(false),
  useDataChannel: signal(false),

  voiceDeafened: signal(false),

  pttState: signal('idle'),
  pttLabel: signal('Hold to talk'),
  pttDisabled: signal(false),
  pttQueueCount: signal(0),
  pttQueuePlaying: signal(false),

  roomMembers: signal([]),

  membersVisible: signal(true),
  queueVisible: signal(true),
  mobileMenuOpen: signal(false),
  memberListOpen: signal(false),
  settingsOpen: signal(false),
  gamePrefOpen: signal(false),
  gameServerCreateOpen: signal(false),
  gameSurface: signal(null),
  channelEvents: signal([]),
  splitChannel: signal(null),
  splitMessages: signal([]),
  settingsAnchor: signal({ x: 0, y: 0 }),

  ...prefSignals,
  micProcessedLevel: signal(0),
  pttHeld: signal(false),
  pttUiMode: signal('idle'),

  servers: signal([]),
  deletedServers: signal([]),
  currentServerId: signal(null),
  cameraEnabled: signal(false),

  toastQueue: signal([]),

  outboxVersion: signal(0),
  editTarget: signal(null),
  heldDeletes: signal(0),
  historyVersion: signal(0),
  privateVersion: signal(0),
  netOnline: signal(true),
  voiceSettingsVersion: signal(0),
  voiceBitrate: signal(typeof localStorage !== 'undefined' ? Number(localStorage.getItem('voiceBitrate') || 64) : 64),

  replyTarget: signal(null),

  threadPanelOpen: signal(false),
  activeThreadId: signal(null),
  threads: signal([]),
  pagesVersion: signal(0),
  mutesVersion: signal(0),
  rolesVersion: signal(0),
  pollVotesVersion: signal(0),
  selfRolesVersion: signal(0),
  gamePrefTab: signal('account'),
  serverEvents: signal({ count: 0, live: false }),
  presenceVersion: signal(0),
  accountVersion: signal(0),
  setupOpen: signal(false),
  setupFocus: signal(''),
  setupVersion: signal(0),
  profileLink: signal(''),
  accountNote: signal(null),
  chatSearch: signal(''),
  inboxTab: signal('mentions'),
  voiceVideos: signal({}),
  mutedChannels: signal(typeof localStorage !== 'undefined' ? JSON.parse(localStorage.getItem('zellous-muted-channels') || '[]') : []),
  pref_kw: signal(typeof localStorage !== 'undefined' ? localStorage.getItem('zellous-pref-kw') || '' : ''),
  pref_banner: signal(typeof localStorage !== 'undefined' ? localStorage.getItem('zellous-pref-banner') || '' : ''),
  forumVersion: signal(0),
  reactionsVersion: signal(0),
  typingVersion: signal(0),
  savedVersion: signal(0),
  dmReadVersion: signal(0),
  unreadVersion: signal(0),
  profilesVersion: signal(0),
  voiceListenOnly: signal(false),
  voiceHubLine: signal(''),
  voiceNotice: signal(''),
  voiceLinks: signal(null),
  noteVersion: signal(0),
  firstRunStep: signal(0),
  micTest: signal(null),
};

const _isSignal = (v) => v !== null && typeof v === 'object' && 'value' in v && typeof v.subscribe === 'function';

const stateProxy = new Proxy(state, {
  get: (target, prop) => {
    const entry = target[prop];
    if (_isSignal(entry)) return entry.value;
    return entry;
  },
  set: (target, prop, val) => {
    const entry = target[prop];
    if (_isSignal(entry)) {
      entry.value = val;
    } else {
      target[prop] = val;
    }
    return true;
  }
});

window.__zellous.state = stateProxy;
window.__zellous.stateSignals = state;
window.__zellous.config = config;

window.state = window.__zellous.state;
window.stateSignals = window.__zellous.stateSignals;

export { state, config };
