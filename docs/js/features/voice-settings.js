import { reportFailure } from '../failure.js';
import { LEVEL_METER_CEILING } from '../voice-constants.js';
import { configureOutput, setPeerVolumes, setMutedPeers } from './output-bus.js';
import { storeListenVolume } from './soundboard-listen.js';

const KEY = 'zellous-voice-settings';
const PEERS_KEY = 'zellous-voice-peers';
const PROFILES_KEY = 'zellous-voice-profiles';
const MUTED_KEY = 'zellous-voice-muted';
const PUBKEY = /^[0-9a-f]{64}$/;

const readJson = (key, fallback) => { try { const raw = localStorage.getItem(key); return raw ? JSON.parse(raw) : fallback; } catch (e) { reportFailure('Could not read stored voice settings (' + key + ')', e); return fallback; } };
const writeJson = (key, value) => { try { localStorage.setItem(key, JSON.stringify(value)); } catch (e) { reportFailure('Could not save voice settings', e); } };
const legacyNumber = (key) => { try { const raw = localStorage.getItem(key); if (raw === null) return undefined; const n = Number(raw); return Number.isFinite(n) ? n : undefined; } catch { return undefined; } };
const legacyBool = (key) => { try { const raw = localStorage.getItem(key); return raw === null ? undefined : raw === '1' || raw === 'true'; } catch { return undefined; } };

export const createVoiceSettings = ({ ww, state, getVoice, applyOutput }) => {
  const vs = ww.voiceSettings;
  let settings = vs.voiceDefaults();
  let peers = {};
  let profiles = {};
  let muted = [];
  const listeners = new Set();

  const seedFromLegacy = () => {
    const seed = {};
    const vad = legacyNumber('vadThreshold'); if (vad !== undefined) seed.vadThreshold = vad;
    const master = legacyNumber('masterVolume'); if (master !== undefined) seed.masterVolume = master;
    const kbps = legacyNumber('voiceBitrate'); if (kbps !== undefined) seed.bitrateKbps = kbps;
    const ag = legacyBool('autoGainEnabled'); if (ag !== undefined) seed.autoGain = ag;
    const ns = legacyBool('rnnoiseEnabled'); if (ns !== undefined) seed.noiseSuppression = ns ? 'browser' : 'off';
    const sb = legacyNumber('zellous-pref-sbvolume'); if (sb !== undefined) seed.soundboardVolume = sb;
    return seed;
  };

  const mirror = () => {
    state.masterVolume = settings.masterVolume;
    state.vadThreshold = settings.vadThreshold;
    state.voiceBitrate = settings.bitrateKbps;
    state.autoGainEnabled = settings.autoGain;
    state.rnnoiseEnabled = settings.noiseSuppression !== 'off';
    state.voiceSettingsVersion = (state.voiceSettingsVersion || 0) + 1;
  };

  const applyAll = () => {
    mirror();
    setPeerVolumes(peers);
    setMutedPeers(muted);
    configureOutput({ limiter: settings.limiter, thresholdDb: settings.limiterThresholdDb, sinkId: state.outputDeviceId || null });
    storeListenVolume(settings.soundboardVolume);
    const voice = getVoice();
    if (voice) {
      voice.setAudioSettings(settings);
      voice.setMicSensitivity(Math.max(0.0001, Math.min(1, settings.vadThreshold)) * LEVEL_METER_CEILING);
    }
    applyOutput();
    for (const fn of listeners) fn();
  };

  const persist = () => { writeJson(KEY, settings); writeJson(PEERS_KEY, peers); };

  const api = {
    schema: vs.VOICE_SETTINGS,
    presets: vs.VOICE_PRESETS,
    usePreset(id) { const preset = vs.VOICE_PRESETS.find((p) => p.id === id); return preset ? api.set(preset.patch) : null; },
    defaults: () => vs.voiceDefaults(),
    get: () => ({ ...settings }),
    peers: () => ({ ...peers }),
    profiles: () => ({ ...profiles }),
    onChange: (fn) => { listeners.add(fn); return () => listeners.delete(fn); },
    set(patch) {
      const next = { ...settings };
      for (const k of Object.keys(patch || {})) if (k in next) next[k] = vs.clampSetting(k, patch[k]);
      settings = next;
      persist();
      applyAll();
      return { ...settings };
    },
    reset(key) { return api.set(key ? { [key]: vs.voiceDefaults()[key] } : vs.voiceDefaults()); },
    peerVolume: (pk) => (peers[pk] == null ? 1 : peers[pk]),
    peerMuted: (pk) => muted.includes(pk),
    setPeerMuted(pk, on) {
      if (!PUBKEY.test(pk)) return;
      muted = on ? [...new Set([...muted, pk])] : muted.filter((x) => x !== pk);
      writeJson(MUTED_KEY, muted);
      applyAll();
    },
    setPeerVolume(pk, value) {
      if (!PUBKEY.test(pk)) return;
      const n = Math.min(3, Math.max(0, Number(value)));
      if (!Number.isFinite(n)) return;
      if (n === 1) delete peers[pk]; else peers[pk] = n;
      persist();
      applyAll();
    },
    deviceKey: () => state.inputDeviceId || 'default',
    saveProfile() { profiles = { ...profiles, [api.deviceKey()]: { ...settings } }; writeJson(PROFILES_KEY, profiles); for (const fn of listeners) fn(); },
    deleteProfile() { const next = { ...profiles }; delete next[api.deviceKey()]; profiles = next; writeJson(PROFILES_KEY, profiles); for (const fn of listeners) fn(); },
    loadProfileFor(deviceKey) { const p = profiles[deviceKey]; if (p) api.set(p); return !!p; },
    exportFile: () => vs.buildSettingsFile({ settings, peerVolumes: peers, profiles }),
    importFile(text) {
      const r = vs.parseSettingsFile(text);
      if (!r.ok) return r;
      settings = r.settings; peers = r.peerVolumes; profiles = { ...profiles, ...r.profiles };
      persist(); writeJson(PROFILES_KEY, profiles);
      applyAll();
      return { ok: true };
    },
    init() {
      const stored = readJson(KEY, null);
      settings = vs.normalizeSettings(stored || seedFromLegacy());
      peers = vs.normalizePeerVolumes(readJson(PEERS_KEY, {}));
      profiles = readJson(PROFILES_KEY, {}) || {};
      muted = (readJson(MUTED_KEY, []) || []).filter((pk) => PUBKEY.test(pk));
      if (!stored) persist();
      applyAll();
    },
    applyAll,
  };
  return api;
};
