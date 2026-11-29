import { trait } from '../modules/registry.js';
import { LEVEL_METER_CEILING } from '../voice-constants.js';
import { reportFailure } from '../failure.js';

const PATCH_SIGNALS = { inputId: 'inputDeviceId', outputId: 'outputDeviceId', vadThreshold: 'vadThreshold', rnnoise: 'rnnoiseEnabled', autoGain: 'autoGainEnabled', forceTurn: 'forceTurnEnabled', bitrate: 'voiceBitrate', volume: 'masterVolume' };
const PERSISTED_PATCH_KEYS = ['vadThreshold', 'rnnoise', 'autoGain', 'forceTurn', 'bitrate', 'volume'];
const CONSTRAINT_PATCH_KEYS = ['inputId', 'rnnoise', 'autoGain'];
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
    bitrate: v('voiceBitrate', 64),
    volume: v('masterVolume', 0.7),
  });
  const applyVoicePatch = (patch) => {
    if ('mode' in patch && S.vadEnabled) S.vadEnabled.value = patch.mode === 'vad';
    for (const [key, signalName] of Object.entries(PATCH_SIGNALS)) {
      if (!(key in patch) || !S[signalName]) continue;
      S[signalName].value = patch[key];
      if (PERSISTED_PATCH_KEYS.includes(key)) persistSetting(signalName, patch[key]);
    }
    const lk = window.nostrVoice;
    if (!lk) return;
    if ('vadThreshold' in patch && lk.setMicSensitivity) lk.setMicSensitivity(Math.max(0, Math.min(1, patch.vadThreshold)) * LEVEL_METER_CEILING);
    if ('forceTurn' in patch && lk.setForceRelay) lk.setForceRelay(!!patch.forceTurn);
    if ('bitrate' in patch && lk.setAudioBitrate) lk.setAudioBitrate(patch.bitrate);
    if (('outputId' in patch || 'volume' in patch) && lk.applyOutputSettings) lk.applyOutputSettings();
    if (CONSTRAINT_PATCH_KEYS.some((key) => key in patch) && lk.setAudioConstraints) lk.setAudioConstraints({ deviceId: v('inputDeviceId', null), noiseSuppression: v('rnnoiseEnabled', true), autoGainControl: v('autoGainEnabled', true) });
  };

  return {
    snapshot: () => { const speakingKeys = String(v('voiceSpeaking', '')).split('|'); return ({
      voiceConnected: v('voiceConnected', false),
      voiceChannelName: v('voiceChannelName', ''),
      voiceConnectionState: v('voiceConnectionState', 'connected'),
      cameraOn: v('voiceParticipants', []).some(p => p.isLocal && p.hasVideo),
      voiceParticipants: v('voiceParticipants', []).map(p => ({ ...p, videoKey: p.hasVideo && (v('voiceVideos', {}) || {})[p.key] ? p.key : null, speaking: speakingKeys.includes(p.key), muted: !!p.isMuted, color: (window.__zellous.helpers.getAvatarColor && window.__zellous.helpers.getAvatarColor(p.isLocal ? (window.state.userId || window.state.nostrPubkey) : p.identity)) || 'var(--accent)' })),
      voiceListenOnly: v('voiceListenOnly', false),
      voiceHubLine: v('voiceHubLine', ''),
      micMuted: v('micMuted', false),
      voiceDeafened: v('voiceDeafened', false),
      voiceSettingsOpen: v('voiceSettingsOpen', false),
      voiceMode: v('vadEnabled', false) ? 'vad' : 'ptt',
      pttUiMode: v('vadEnabled', false) ? 'vad' : 'ptt',
      isSpeaking: v('pttState', 'idle') === 'live',
      inputDeviceId: v('inputDeviceId', null),
      outputDeviceId: v('outputDeviceId', null),
      inputDevices: v('inputDevices', []),
      outputDevices: v('outputDevices', []),
      vadThreshold: v('vadThreshold', 0.15),
      rnnoiseEnabled: v('rnnoiseEnabled', true),
      autoGainEnabled: v('autoGainEnabled', true),
      forceTurnEnabled: v('forceTurnEnabled', false),
      voiceBitrate: v('voiceBitrate', 64),
      masterVolume: v('masterVolume', 0.7),
    }); },
    actions: {
      toggleCamera: () => call(() => { const api = window.nostrVoice; if (!api) return; api.setCamera(!(v('voiceParticipants', []) || []).some(p => p.isLocal && p.hasVideo)); }),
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
            if (S.outputDevices) S.outputDevices.value = withDefault(devices.filter(d => d.kind === 'audiooutput').map(d => ({ value: d.deviceId, label: d.label || 'Speaker' })));
          }).catch((e) => { if (window.ui?.showToast) window.ui.showToast('Could not list audio devices: ' + (e?.message || 'unknown error'), 'error'); });
        }
      }),
      voiceSettingsChange: (patch) => call(() => applyVoicePatch(patch || {})),
      voiceSettingsSave: () => call(() => {
        voiceSettingsSnapshot = null;
        if (S.voiceSettingsOpen) S.voiceSettingsOpen.value = false;
      }),
      voiceSettingsClose: () => call(() => {
        const snapshot = voiceSettingsSnapshot;
        voiceSettingsSnapshot = null;
        if (snapshot) applyVoicePatch(snapshot);
        if (S.voiceSettingsOpen) S.voiceSettingsOpen.value = false;
      }),
    },
  };
}
