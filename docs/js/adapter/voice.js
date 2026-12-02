import { trait } from '../modules/registry.js';
import { LEVEL_METER_CEILING } from '../voice-constants.js';
import { reportFailure } from '../failure.js';
import { startMicTest, stopMicTest, setMicLoopback, setMicTestGain } from '../features/mic-test.js';
import { playTestSound } from '../features/test-sound.js';

const LEVEL_WORDS = { good: 'Good connection', fair: 'Fair connection', poor: 'Poor connection', unknown: 'Measuring connection' };
const linkView = (l) => (l ? { level: l.level, text: l.rttMs == null ? LEVEL_WORDS.unknown : LEVEL_WORDS[l.level] + ' · ' + l.rttMs + ' ms · ' + l.lossPct + '% loss' + (l.viaHub ? ' (through the hub)' : '') } : null);

const PATCH_SIGNALS = { inputId: 'inputDeviceId', outputId: 'outputDeviceId', vadThreshold: 'vadThreshold', rnnoise: 'rnnoiseEnabled', autoGain: 'autoGainEnabled', forceTurn: 'forceTurnEnabled', bitrate: 'voiceBitrate', volume: 'masterVolume' };
const PERSISTED_PATCH_KEYS = ['forceTurn'];
const STORE_PATCH_KEYS = ['vadThreshold', 'rnnoise', 'autoGain', 'bitrate', 'volume'];
const persistSetting = (name, value) => {
  try { localStorage.setItem(name, typeof value === 'boolean' ? (value ? '1' : '0') : String(value)); } catch (e) { reportFailure('Could not save voice setting ' + name, e); }
};

export function buildVoice({ v, S, call }) {
  let voiceSettingsSnapshot = null;
  const snapshotVoiceSettings = () => ({
    mode: v('vadEnabled', false) ? 'vad' : 'ptt',
    inputId: v('inputDeviceId', null),
    outputId: v('outputDeviceId', null),
    vadThreshold: v('vadThreshold', 0.15),
    rnnoise: v('rnnoiseEnabled', true),
    autoGain: v('autoGainEnabled', true),
    forceTurn: v('forceTurnEnabled', false),
    bitrate: v('voiceBitrate', 96),
    volume: v('masterVolume', 1),
  });
  const applyVoicePatch = (patch) => {
    if ('mode' in patch && S.vadEnabled) S.vadEnabled.value = patch.mode === 'vad';
    for (const [key, signalName] of Object.entries(PATCH_SIGNALS)) {
      if (!(key in patch) || !S[signalName] || STORE_PATCH_KEYS.includes(key)) continue;
      S[signalName].value = patch[key];
      if (PERSISTED_PATCH_KEYS.includes(key)) persistSetting(signalName, patch[key]);
    }
    const lk = window.nostrVoice;
    if (!lk) return;
    const st = lk.settings;
    const mapped = {};
    if ('vadThreshold' in patch) mapped.vadThreshold = patch.vadThreshold;
    if ('bitrate' in patch) mapped.bitrateKbps = patch.bitrate;
    if ('volume' in patch) mapped.masterVolume = patch.volume;
    if ('autoGain' in patch) mapped.autoGain = patch.autoGain;
    if ('rnnoise' in patch) mapped.noiseSuppression = patch.rnnoise ? (st.get().noiseSuppression === 'rnnoise' ? 'rnnoise' : 'browser') : 'off';
    if (Object.keys(mapped).length) st.set(mapped);
    if ('forceTurn' in patch && lk.setForceRelay) lk.setForceRelay(!!patch.forceTurn);
    if ('outputId' in patch && lk.applyOutputSettings) lk.applyOutputSettings();
    if ('inputId' in patch) { lk.switchInput(v('inputDeviceId', null)); st.loadProfileFor(st.deviceKey()); if (v('micTest', null)) beginMicTest(v('micTest', null).loopback); }
  };
  const endMicTest = () => { stopMicTest(); if (S.micTest) S.micTest.value = null; };
  const beginMicTest = (loopback) => {
    const st = window.nostrVoice.settings.get();
    const id = v('inputDeviceId', null);
    if (S.micTest) S.micTest.value = { loopback };
    return startMicTest({
      loopback, sinkId: v('outputDeviceId', null), gain: st.inputGain,
      constraints: { echoCancellation: st.echoCancellation, noiseSuppression: st.noiseSuppression === 'browser', autoGainControl: st.autoGain, ...(id ? { deviceId: { exact: id } } : {}) },
    }).catch((e) => { endMicTest(); window.ui.showToast('Could not open the microphone: ' + (e && e.message || 'unknown error'), 5000, 'error'); });
  };
  window.addEventListener('pagehide', stopMicTest);
  const peerView = (p) => {
    const lk = window.nostrVoice;
    const links = v('voiceLinks', null);
    if (p.isLocal || !p.pubkey || !lk || !lk.settings) return {};
    return { volume: lk.settings.peerVolume(p.pubkey), localMuted: lk.settings.peerMuted(p.pubkey), link: linkView(links && links.links[p.pubkey]) };
  };
  const advancedSnapshot = () => {
    const lk = window.nostrVoice;
    if (!lk || !lk.settings) return null;
    const st = lk.settings;
    void v('voiceSettingsVersion', 0);
    const key = st.deviceKey();
    const peers = v('voiceParticipants', []).filter((p) => !p.isLocal && p.pubkey).map((p) => ({ key: p.pubkey, name: p.identity, volume: st.peerVolume(p.pubkey) }));
    const camera = lk.camera;
    const sendable = typeof RTCRtpSender !== 'undefined' && RTCRtpSender.getCapabilities ? new Set(RTCRtpSender.getCapabilities('video').codecs.map((c) => c.mimeType.toLowerCase())) : null;
    const live = camera.track();
    const blurs = !!(live && live.getCapabilities && (live.getCapabilities().backgroundBlur || []).includes(true));
    const schema = st.schema.filter((d) => d.key !== 'backgroundBlur' || blurs).map((d) => (d.key === 'videoCodec' && sendable ? { ...d, options: d.options.filter(([value]) => value === 'auto' || sendable.has('video/' + value.toLowerCase())) } : d));
    setMicTestGain(st.get().inputGain);
    return { presets: st.presets, videoDevices: v('videoDevices', []), videoId: camera.deviceId(), preview: camera.previewing(), open: v('voiceAdvancedOpen', false), schema, defaults: st.defaults(), values: st.get(), peers, deviceKey: key, hasProfile: !!st.profiles()[key], profileCount: Object.keys(st.profiles()).length, inputDevices: v('inputDevices', []), outputDevices: v('outputDevices', []), inputId: v('inputDeviceId', null), outputId: v('outputDeviceId', null), connected: v('voiceConnected', false), room: lk.roomQuality ? lk.roomQuality() : null, canAdminRoom: !!(lk.canChangeRoomQuality && lk.canChangeRoomQuality()) };
  };

  return {
    snapshot: () => { const speakingKeys = String(v('voiceSpeaking', '')).split('|'); return ({
      voiceConnected: v('voiceConnected', false),
      voiceChannelName: v('voiceChannelName', ''),
      voiceActivated: v('vadEnabled', false),
      voiceConnectionState: v('voiceConnectionState', 'connected'),
      cameraOn: v('voiceParticipants', []).some(p => p.isLocal && p.hasVideo && !p.screen),
      screenShareOn: v('voiceParticipants', []).some(p => p.isLocal && p.screen),
      screenShareSupported: !!(navigator.mediaDevices && typeof navigator.mediaDevices.getDisplayMedia === 'function'),
      voiceParticipants: (v('voiceSettingsVersion', 0), v('voiceParticipants', [])).map(p => ({ ...p, ...peerView(p), videoKey: p.hasVideo && (v('voiceVideos', {}) || {})[p.key] ? p.key : null, speaking: speakingKeys.includes(p.key), muted: !!p.isMuted, color: (window.__zellous.helpers.getAvatarColor && window.__zellous.helpers.getAvatarColor(p.isLocal ? (window.state.userId || window.state.nostrPubkey) : p.identity)) || 'var(--accent)' })),
      voiceListenOnly: v('voiceListenOnly', false),
      voiceHubLine: v('voiceHubLine', ''),
      voiceLink: linkView(v('voiceLinks', null) && v('voiceLinks', null).own),
      micTest: v('micTest', null),
      micMuted: v('micMuted', false),
      voiceDeafened: v('voiceDeafened', false),
      voiceSettingsOpen: v('voiceSettingsOpen', false),
      mirrorLocalVideo: (v('voiceSettingsVersion', 0), !!(window.nostrVoice && window.nostrVoice.settings && window.nostrVoice.settings.get().mirrorPreview && !window.nostrVoice.screenSharing())),
      voiceMode: v('vadEnabled', false) ? 'vad' : 'ptt',
      pttUiMode: v('vadEnabled', false) ? 'vad' : 'ptt',
      isSpeaking: v('pttState', 'idle') === 'live',
      voicePttHold: v('voiceConnected', false) && !v('pttDisabled', false) && v('pttLabel', '') === 'Hold to talk',
      inputDeviceId: v('inputDeviceId', null),
      outputDeviceId: v('outputDeviceId', null),
      inputDevices: v('inputDevices', []),
      outputDevices: v('outputDevices', []),
      vadThreshold: v('vadThreshold', 0.15),
      rnnoiseEnabled: v('rnnoiseEnabled', true),
      autoGainEnabled: v('autoGainEnabled', true),
      forceTurnEnabled: v('forceTurnEnabled', false),
      voiceBitrate: v('voiceBitrate', 96),
      masterVolume: v('masterVolume', 1),
      voiceAdvanced: advancedSnapshot(),
    }); },
    actions: {
      toggleCamera: () => call(() => { const api = window.nostrVoice; if (!api) return; api.setCamera(!(v('voiceParticipants', []) || []).some(p => p.isLocal && p.hasVideo && !p.screen)); }),
      toggleMic: () => call(() => (window.nostrVoice && window.nostrVoice.toggleMic) ? window.nostrVoice.toggleMic() : (window.state.micMuted = !window.state.micMuted)),
      toggleDeafen: () => call(() => (window.nostrVoice && window.nostrVoice.toggleDeafen) ? window.nostrVoice.toggleDeafen() : (window.state.voiceDeafened = !window.state.voiceDeafened)),
      leaveVoice: () => call(() => (window.nostrVoice && window.nostrVoice.disconnect) ? window.nostrVoice.disconnect() : (window.voice && window.voice.leave && window.voice.leave())),
      returnToVoice: () => call(() => {
        const name = v('voiceChannelName', '');
        const ch = (window.state.channels || []).find(c => trait(c.type, 'voice') && c.name === name);
        if (ch) window.ui.actions.switchChannel(ch);
      }),
      openVoiceSettings: () => call(() => {
        voiceSettingsSnapshot = snapshotVoiceSettings();
        if (S.voiceSettingsOpen) S.voiceSettingsOpen.value = true;
        if (navigator.mediaDevices && navigator.mediaDevices.enumerateDevices) {
          navigator.mediaDevices.enumerateDevices().then((devices) => {
            const withDefault = (list) => list.length ? list : [{ value: '', label: 'System default' }];
            if (S.inputDevices) S.inputDevices.value = withDefault(devices.filter(d => d.kind === 'audioinput').map(d => ({ value: d.deviceId, label: d.label || 'Microphone' })));
            if (S.videoDevices) S.videoDevices.value = devices.filter(d => d.kind === 'videoinput').map((d, i) => ({ value: d.deviceId, label: d.label || 'Camera ' + (i + 1) }));
            if (S.outputDevices) S.outputDevices.value = withDefault(devices.filter(d => d.kind === 'audiooutput').map(d => ({ value: d.deviceId, label: d.label || 'Speaker' })));
          }).catch((e) => { if (window.ui?.showToast) window.ui.showToast('Could not list audio devices: ' + (e?.message || 'unknown error'), 'error'); });
        }
      }),
      voiceAdvancedOpen: () => call(() => { if (S.voiceAdvancedOpen) S.voiceAdvancedOpen.value = true; }),
      voicePeerVolume: (pubkey, value) => call(() => window.nostrVoice.settings.setPeerVolume(pubkey, value)),
      voicePeerMute: (pubkey, on) => call(() => window.nostrVoice.settings.setPeerMuted(pubkey, on)),
      micTestStart: (on) => call(() => (on ? beginMicTest(false) : endMicTest())),
      micTestLoopback: (on) => call(() => { setMicLoopback(on); if (S.micTest && v('micTest', null)) S.micTest.value = { loopback: on }; }),
      voiceAdvancedClose: () => call(() => { window.nostrVoice.camera.preview(false); if (S.voiceAdvancedOpen) S.voiceAdvancedOpen.value = false; }),
      voicePreset: (id) => call(() => window.nostrVoice.settings.usePreset(id)),
      voiceTestSound: () => call(() => playTestSound(v('outputDeviceId', null)).catch((e) => { reportFailure('Could not play the test sound', e); window.ui.showToast('Could not play the test sound: ' + e.message, 5000, 'error'); })),
      voicePreview: (on) => call(() => window.nostrVoice.camera.preview(on)),
      videoFullscreen: (el) => call(() => el.requestFullscreen().catch((e) => { reportFailure('Could not go full screen', e); window.ui.showToast('Could not go full screen: ' + e.message, 4000, 'error'); })),
      voiceAdvancedSet: (key, value) => call(() => window.nostrVoice.settings.set({ [key]: value })),
      voiceAdvancedReset: (key) => call(() => window.nostrVoice.settings.reset(key || null)),
      voiceAdvancedPeer: (key, value) => call(() => window.nostrVoice.settings.setPeerVolume(key, value)),
      voiceAdvancedDevice: (kind, id) => call(() => kind === 'video' ? window.nostrVoice.camera.select(id) : applyVoicePatch(kind === 'input' ? { inputId: id } : { outputId: id })),
      voiceAdvancedProfile: (action) => call(() => { const st = window.nostrVoice.settings; if (action === 'save') st.saveProfile(); else st.deleteProfile(); }),
      voiceAdvancedExport: () => call(() => {
        const blob = new Blob([window.nostrVoice.settings.exportFile()], { type: 'application/json' });
        const a = document.createElement('a');
        a.href = URL.createObjectURL(blob);
        a.download = 'zellous-voice-settings.json';
        document.body.appendChild(a);
        a.click();
        a.remove();
        setTimeout(() => URL.revokeObjectURL(a.href), 4000);
      }),
      voiceAdvancedImport: (file) => call(async () => {
        const text = await file.text();
        const r = window.nostrVoice.settings.importFile(text);
        if (!r.ok) throw new Error('Could not import: ' + r.error);
        window.ui.showToast('Voice settings imported', 3000, 'info');
      }),
      voiceAdvancedRoom: (policy) => call(() => window.nostrVoice.publishRoomQuality(policy).then(() => window.ui.showToast(policy ? 'Room quality updated' : 'Room quality back to the hub default', 3000, 'info'))),
      voiceAdvancedRejoin: () => call(async () => {
        const name = v('voiceChannelName', '');
        const ch = (window.state.channels || []).find((c) => c.name === name && trait(c.type, 'voice'));
        if (!ch) return;
        await window.nostrVoice.disconnect();
        await window.nostrVoice.connect(ch.name);
      }),
      voiceSettingsChange: (patch) => call(() => applyVoicePatch(patch || {})),
      voiceSettingsSave: () => call(() => {
        endMicTest();
        voiceSettingsSnapshot = null;
        if (S.voiceSettingsOpen) S.voiceSettingsOpen.value = false;
      }),
      voiceSettingsClose: () => call(() => {
        endMicTest();
        const snapshot = voiceSettingsSnapshot;
        voiceSettingsSnapshot = null;
        if (snapshot) applyVoicePatch(snapshot);
        if (S.voiceSettingsOpen) S.voiceSettingsOpen.value = false;
      }),
    },
  };
}
