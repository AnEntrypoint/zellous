import { signal } from '@preact/signals';

const getRoomFromURL = () => new URLSearchParams(window.location.search).get('room') || 'lobby';
const LEGACY_VOICE_KEYS = { rnnoise: 'rnnoiseEnabled', autoGain: 'autoGainEnabled', forceRelay: 'forceTurnEnabled' };
const migrateLegacyVoiceKeys = () => {
  try {
    for (const [legacy, current] of Object.entries(LEGACY_VOICE_KEYS)) {
      const value = localStorage.getItem(legacy);
      if (value === null) continue;
      if (localStorage.getItem(current) === null) localStorage.setItem(current, value);
      localStorage.removeItem(legacy);
    }
  } catch (e) { console.warn('Could not migrate stored voice settings: ' + e.message); }
};
if (typeof localStorage !== 'undefined') migrateLegacyVoiceKeys();
const config = { chunkSize: 4096, sampleRate: 48000 };

const state = {
  isSpeaking: signal(false),
  audioContext: signal(null),
  mediaStream: signal(null),
  scriptProcessor: signal(null),
  audioBuffers: signal(new Map()),
  audioSources: signal(new Map()),
  playbackState: signal(new Map()),
  pausedAudioBuffer: signal(null),
  pausedBuffers: signal(null),
  masterVolume: signal(typeof localStorage !== 'undefined' ? Number(localStorage.getItem('masterVolume') || 0.7) : 0.7),
  voiceSpeaking: signal(''),
  renderTick: signal(0),
  messages: signal([]),
  audioHistory: signal(new Map()),
  recordingAudio: signal(new Map()),
  audioEncoder: signal(null),
  audioDecoders: signal(new Map()),
  scheduledPlaybackTime: signal(new Map()),
  ws: signal(null),
  userId: signal(null),
  authVersion: signal(0),
  roomId: signal(getRoomFromURL()),
  activeSegments: signal(new Map()),
  currentSegmentId: signal(null),
  replayingSegmentId: signal(null),
  replayGainNode: signal(null),
  replayTimeout: signal(null),
  skipLiveAudio: signal(false),
  currentLiveSpeaker: signal(null),
  isDeafened: signal(false),
  nextSegmentId: signal(1),
  ownAudioChunks: signal([]),
  recentlyEndedSpeakers: signal(new Set()),

  vadEnabled: signal(false),
  vadThreshold: signal(typeof localStorage !== 'undefined' ? Number(localStorage.getItem('vadThreshold') || 0.15) : 0.15),
  vadSilenceDelay: signal(1500),
  vadSilenceTimer: signal(null),
  vadAnalyser: signal(null),

  webcamEnabled: signal(false),
  webcamStream: signal(null),
  webcamRecorder: signal(null),
  webcamResolution: signal('320x240'),
  webcamFps: signal(15),
  ownVideoChunks: signal([]),
  incomingVideoChunks: signal(null),
  liveVideoChunks: signal(null),
  liveVideoInterval: signal(null),

  inputDeviceId: signal(null),
  outputDeviceId: signal(null),
  inputDevices: signal([]),
  outputDevices: signal([]),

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

  themePref: signal(typeof localStorage === 'undefined' ? 'ink' : localStorage.getItem('zellous-theme') === 'light' ? 'light' : (localStorage.getItem('zellous-g3-theme') || 'ink')),
  notificationsEnabled: signal(typeof localStorage !== 'undefined' ? localStorage.getItem('zellous-notifications') !== '0' : true),
  roleColorsEnabled: signal(typeof localStorage !== 'undefined' ? localStorage.getItem('zellous-role-colors') !== '0' : true),
  messagePreviewEnabled: signal(typeof localStorage !== 'undefined' ? localStorage.getItem('zellous-message-preview') !== '0' : true),
  soundEnabled: signal(typeof localStorage !== 'undefined' ? localStorage.getItem('zellous-sound') !== '0' : true),
  pref_compact: signal(typeof localStorage !== 'undefined' ? localStorage.getItem('zellous-pref-compact') === '1' : false),
  pref_h24: signal(typeof localStorage !== 'undefined' ? localStorage.getItem('zellous-pref-h24') === '1' : false),
  pref_motion: signal(typeof localStorage !== 'undefined' ? localStorage.getItem('zellous-pref-motion') === '1' : false),
  pref_ulinks: signal(typeof localStorage !== 'undefined' ? localStorage.getItem('zellous-pref-ulinks') === '1' : false),
  pref_embeds: signal(typeof localStorage !== 'undefined' ? localStorage.getItem('zellous-pref-embeds') !== '0' : true),
  pref_jumbo: signal(typeof localStorage !== 'undefined' ? localStorage.getItem('zellous-pref-jumbo') !== '0' : true),
  pref_spoilers: signal(typeof localStorage !== 'undefined' ? localStorage.getItem('zellous-pref-spoilers') === '1' : false),
  pref_vcsounds: signal(typeof localStorage !== 'undefined' ? localStorage.getItem('zellous-pref-vcsounds') !== '0' : true),
  pref_sbsounds: signal(typeof localStorage !== 'undefined' ? localStorage.getItem('zellous-pref-sbsounds') !== '0' : true),
  pref_mentionsonly: signal(typeof localStorage !== 'undefined' ? localStorage.getItem('zellous-pref-mentionsonly') === '1' : false),
  pref_devtraffic: signal(typeof localStorage !== 'undefined' ? localStorage.getItem('zellous-pref-devtraffic') === '1' : false),
  devTick: signal(0),
  pref_devevents: signal(typeof localStorage !== 'undefined' ? localStorage.getItem('zellous-pref-devevents') === '1' : false),
  pref_devinspect: signal(typeof localStorage !== 'undefined' ? localStorage.getItem('zellous-pref-devinspect') === '1' : false),
  devEventFilter: signal(''),
  pref_devmode: signal(typeof localStorage !== 'undefined' ? localStorage.getItem('zellous-pref-devmode') === '1' : false),

  rnnoiseEnabled: signal(typeof localStorage !== 'undefined' ? localStorage.getItem('rnnoiseEnabled') !== '0' : true),
  autoGainEnabled: signal(typeof localStorage !== 'undefined' ? localStorage.getItem('autoGainEnabled') !== '0' : true),
  forceTurnEnabled: signal(typeof localStorage !== 'undefined' ? localStorage.getItem('forceTurnEnabled') === '1' : false),
  dataChannelEnabled: signal(typeof localStorage !== 'undefined' ? localStorage.getItem('dataChannel') === '1' : false),
  micProcessedLevel: signal(0),
  pttHeld: signal(false),
  pttUiMode: signal('idle'),

  servers: signal([]),
  deletedServers: signal([]),
  currentServerId: signal(null),
  cameraEnabled: signal(false),

  toastQueue: signal([]),

  voiceSettingsOpen: signal(false),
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
  unreadCount: signal(0),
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
