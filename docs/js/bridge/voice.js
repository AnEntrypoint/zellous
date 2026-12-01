import { LEVEL_METER_CEILING, SPEAKING_MIN_MS, BLOOP_UP_HZ, BLOOP_RAMP_S, BLOOP_ATTACK_S, BLOOP_LENGTH_S, BLOOP_PEAK_GAIN, BLOOP_FLOOR_GAIN, AUDIO_GESTURE_EVENTS } from '../voice-constants.js';
import { reportFailure } from '../failure.js';
import { duckedVolume } from '../features/soundboard-listen.js';
import { setElementGain, outputInfo, configureOutput } from '../features/output-bus.js';
import { createVoiceSettings } from '../features/voice-settings.js';

const RNNOISE_URL = new URL('../../vendor/rnnoise/dist/generated/rnnoise-sync.js', import.meta.url).href;
const LISTEN_ONLY_PREFIX = 'joined listen-only';

let bloopCtx = null;
const playBloop = (up) => {
  if (typeof AudioContext === 'undefined') return;
  bloopCtx = bloopCtx || new AudioContext();
  if (bloopCtx.state === 'suspended') bloopCtx.resume().catch((e) => reportFailure('Voice join sound could not start', e));
  const t = bloopCtx.currentTime;
  const [from, to] = up ? BLOOP_UP_HZ : [...BLOOP_UP_HZ].reverse();
  const osc = bloopCtx.createOscillator();
  const gain = bloopCtx.createGain();
  osc.type = 'sine';
  osc.frequency.setValueAtTime(from, t);
  osc.frequency.exponentialRampToValueAtTime(to, t + BLOOP_RAMP_S);
  gain.gain.setValueAtTime(BLOOP_FLOOR_GAIN, t);
  gain.gain.exponentialRampToValueAtTime(BLOOP_PEAK_GAIN, t + BLOOP_ATTACK_S);
  gain.gain.exponentialRampToValueAtTime(BLOOP_FLOOR_GAIN, t + BLOOP_LENGTH_S);
  osc.connect(gain).connect(bloopCtx.destination);
  osc.start(t);
  osc.stop(t + BLOOP_LENGTH_S + 0.01);
};

export function installVoice(ww) {
  const a = ww.auth;
  const chat = ww.chat;
  let voice = null;
  let refreshParticipants = () => {};
  const applyOutputSettings = () => {
    configureOutput({ sinkId: state.outputDeviceId || null });
    const vol = typeof state.masterVolume === 'number' ? state.masterVolume : 1.0;
    document.querySelectorAll('audio[data-voice-peer]').forEach((el) => {
      el.muted = !!state.voiceDeafened;
      setElementGain(el, duckedVolume(el.dataset.voicePeer, vol));
      if (state.outputDeviceId && el.setSinkId) el.setSinkId(state.outputDeviceId).catch((e) => reportFailure('Could not switch the speaker', e));
    });
  };
  const setVoiceVideo = (key, stream) => {
    const next = { ...(state.voiceVideos || {}) };
    if (stream) next[key] = stream; else delete next[key];
    state.voiceVideos = next;
    setTimeout(() => document.querySelectorAll('[data-video-peer]').forEach((el) => { const s = next[el.dataset.videoPeer]; if (s && el.srcObject !== s) el.srcObject = s; }), 0);
  };
  const blockedAudio = new Set();
  const releaseBlockedAudio = () => {
    AUDIO_GESTURE_EVENTS.forEach((type) => document.removeEventListener(type, releaseBlockedAudio));
    const waiting = [...blockedAudio];
    blockedAudio.clear();
    waiting.forEach((el) => el.play().catch((e) => reportFailure('Voice audio could not start', e)));
  };
  const playOrWaitForGesture = (el) => el.play().catch(() => {
    if (!blockedAudio.size) AUDIO_GESTURE_EVENTS.forEach((type) => document.addEventListener(type, releaseBlockedAudio));
    blockedAudio.add(el);
  });
  const ensureVoice = () => {
    if (voice) { voice.serverId = state.currentServerId || ''; return voice; }
    voice = ww.ensureVoice({
      serverId: state.currentServerId || '',
      displayName: (a.pubkey ? chat.resolveProfile(a.pubkey) : 'Guest'),
      onAudioTrack: ({ peer, stream, peerPubkey }) => {
        const existing = [...document.querySelectorAll('audio[data-voice-peer]')].filter((el) => el.dataset.voicePeer === peerPubkey);
        existing.slice(1).forEach((el) => { blockedAudio.delete(el); el.srcObject = null; el.pause(); el.remove(); });
        if (existing.length) peer.audioEl = existing[0];
        if (!peer.audioEl || !peer.audioEl.isConnected) {
          const el = new Audio();
          el.autoplay = true;
          el.playsInline = true;
          el.muted = !!state.voiceDeafened;
          el.dataset.voicePeer = peerPubkey;
          setElementGain(el, duckedVolume(peerPubkey, typeof state.masterVolume === 'number' ? state.masterVolume : 1.0));
          el.dataset.underruns = '0';
          el.addEventListener('waiting', () => { el.dataset.underruns = String(Number(el.dataset.underruns) + 1); });
          document.body.appendChild(el);
          peer.audioEl = el;
          if (state.outputDeviceId && el.setSinkId) el.setSinkId(state.outputDeviceId).catch((e) => reportFailure('Could not switch the speaker', e));
        }
        peer.audioEl.srcObject = stream;
        playOrWaitForGesture(peer.audioEl);
        applyOutputSettings();
      },
      onVideoTrack: ({ peerPubkey, stream }) => { setVoiceVideo('nostr-' + peerPubkey.slice(0, 12), stream); },
    });
    voice.roles = ww.roles;
    if (ww.roles) ww.roles.addEventListener('updated', () => { if (voice._qualityPending) voice._onQualityEvent(voice._qualityPending); });
    voice.addEventListener('room-quality', () => { state.voiceSettingsVersion = (state.voiceSettingsVersion || 0) + 1; });
    if (ww.modules && ww.modules.vad) voice.setDenoiserLoader(ww.modules.vad.createRnnoiseLoader(() => import(RNNOISE_URL), RNNOISE_URL));
    const pruneVoiceMedia = (liveIds) => {
      document.querySelectorAll('[data-voice-peer]').forEach((el) => {
        if (!liveIds || !liveIds.has(el.dataset.voicePeer)) {
          blockedAudio.delete(el);
          el.srcObject = null;
          if (el.tagName === 'AUDIO') el.pause();
          el.remove();
        }
      });
    };
    refreshParticipants = () => { const list = voice.getParticipants(); applyParticipants(list); publishSpeaking(list); };
    voice.addEventListener('state', (e) => { state.voiceConnectionState = e.detail.value === 'connected' ? 'connected' : e.detail.value === 'idle' ? 'disconnected' : e.detail.value; state.voiceConnected = e.detail.value === 'connected'; });
    let lastStructure = '';
    const structureOf = (list) => JSON.stringify(list.map((p) => [p.key, p.identity, !!p.isMuted, !!p.isLocal, !!p.hasVideo, p.connectionQuality]));
    const applyParticipants = (list) => {
      const key = structureOf(list);
      if (key === lastStructure) return false;
      lastStructure = key;
      state.voiceParticipants = list;
      return true;
    };
    let speakingWrittenAt = 0;
    let speakingPending = '';
    let speakingTimer = null;
    const flushSpeaking = () => {
      speakingTimer = null;
      if (state.voiceSpeaking === speakingPending) return;
      state.voiceSpeaking = speakingPending;
      speakingWrittenAt = performance.now();
    };
    const publishSpeaking = (list) => {
      speakingPending = list.filter((p) => p.isSpeaking && !p.isMuted).map((p) => p.key).sort().join('|');
      if (state.voiceSpeaking === speakingPending) return;
      const wait = SPEAKING_MIN_MS - (performance.now() - speakingWrittenAt);
      if (wait <= 0) { if (speakingTimer) { clearTimeout(speakingTimer); speakingTimer = null; } flushSpeaking(); }
      else if (!speakingTimer) speakingTimer = setTimeout(flushSpeaking, wait);
    };
    voice.addEventListener('participants', (e) => {
      const list = e.detail.list || [];
      const prevIds = new Set((state.voiceParticipants || []).map((p) => p.identity));
      publishSpeaking(list);
      if (!applyParticipants(list)) return;
      const nowIds = list.map((p) => p.identity);
      if (state.pref_vcsounds && prevIds.size > 0) {
        if (nowIds.some((id) => !prevIds.has(id))) playBloop(true);
        else if ([...prevIds].some((id) => !nowIds.includes(id))) playBloop(false);
      }
      pruneVoiceMedia(new Set([...voice.remoteKeys(), ...list.flatMap((p) => [p.identity, p.key])]));
      const sharing = new Set(list.filter((p) => p.hasVideo).map((p) => p.key));
      for (const key of Object.keys(state.voiceVideos || {})) if (key !== 'local' && !sharing.has(key)) setVoiceVideo(key, null);
    });
    voice.addEventListener('connected', (e) => { state.voiceChannelName = e.detail.channelName; const list = voice.getParticipants(); applyParticipants(list); publishSpeaking(list); window.ui?.showToast?.('Voice connected', 2000); });
    const hubName = (pk) => pk === voice.auth.pubkey ? 'You' : (voice.participants.get('nostr-' + pk.slice(0, 12)) || {}).identity || pk.slice(0, 8);
    const publishHub = () => {
      const sfu = voice.sfu;
      const hub = sfu && sfu.hub;
      if (!hub) { state.voiceHubLine = state.voiceConnected ? 'No hub yet: you are alone or the room is still agreeing.' : ''; return; }
      const seen = sfu.seen.get(hub);
      const stable = hub === voice.auth.pubkey ? voice.stableRelay : !!(seen && seen.stable);
      const lost = [...sfu.seen].find(([pk, s]) => s.stable && pk !== hub);
      const line = hubName(hub) + (hub === voice.auth.pubkey ? ' are' : ' is') + ' the hub'
        + (stable ? ' (stable relay).' : ' (agreed by the room).')
        + (!stable && lost ? ' Fallback: the stable relay ' + hubName(lost[0]) + ' is unavailable and is retried after a cool-down.' : '');
      if (state.voiceHubLine !== line) state.voiceHubLine = line;
    };
    for (const ev of ['hub-changed', 'hub-lost', 'connected', 'participants']) voice.addEventListener(ev, publishHub);
    voice.addEventListener('hub-changed', () => pruneVoiceMedia(new Set([...voice.remoteKeys(), ...voice.getParticipants().flatMap((p) => [p.identity, p.key])])));
    voice.addEventListener('media-warning', (e) => { const message = e.detail.message; if (message.startsWith(LISTEN_ONLY_PREFIX)) state.voiceListenOnly = true; window.ui?.showToast?.(message, 4500, 'error'); });
    voice.addEventListener('disconnected', () => { state.voiceHubLine = ''; lastStructure = ''; speakingPending = ''; if (speakingTimer) { clearTimeout(speakingTimer); speakingTimer = null; } state.voiceListenOnly = false; state.voiceChannelName = ''; state.voiceParticipants = []; state.voiceSpeaking = ''; state.voiceDeafened = false; state.micMuted = false; pruneVoiceMedia(null); });
    voice.addEventListener('mic', (e) => { state.micMuted = !!e.detail.muted; });
    return voice;
  };

  const voiceAPI = {
    get _participants() { return ensureVoice().participants; },
    get _peers() { return ensureVoice().peers; },
    get _roomId() { return ensureVoice().roomId; },
    get _channelName() { return ensureVoice().channelName; },
    session: () => ensureVoice(),
    async connect(ch) {
      const v = ensureVoice();
      v.serverId = state.currentServerId || '';
      v.setAudioSettings(voiceAPI.settings.get());
      v.setAudioConstraints({ deviceId: state.inputDeviceId || null });
      v.setForceRelay(!!state.forceTurnEnabled);
      if (typeof state.vadThreshold === 'number' && state.vadThreshold > 0) v.setMicSensitivity(Math.min(1, state.vadThreshold) * LEVEL_METER_CEILING);
      await v.connect(ch, { displayName: (a.pubkey && chat.resolveProfile(a.pubkey)) || 'Guest' });
      state.micMuted = !!v.muted;
    },
    setAudioConstraints(patch) { ensureVoice().setAudioConstraints(patch); },
    setForceRelay(on) { ensureVoice().setForceRelay(on); },
    setMicSensitivity(rms) { ensureVoice().setMicSensitivity(rms); },
    setAudioBitrate(kbps) { voiceAPI.settings.set({ bitrateKbps: kbps }); },
    outputInfo,
    roomQuality() { return voice ? voice.roomQuality() : null; },
    canChangeRoomQuality() { return !!voice && !!voice.roomId && ww.voiceQuality.mayChangeQuality(ww.roles, voice.serverId, a.pubkey); },
    publishRoomQuality(policy) { return ensureVoice().publishRoomQuality(policy); },
    async disconnect() { if (voice) await voice.disconnect(); },
    toggleMic() { const v = ensureVoice(); v.toggleMic(); state.micMuted = !!v.muted; },
    setMuted(want) { const v = ensureVoice(); v.setMuted(!!want); state.micMuted = !!v.muted; },
    setScreen(on) { const v = ensureVoice(); return v.setScreen(!!on).then(() => setVoiceVideo('local', v.cameraStream || null)); },
    setCamera(on) { const v = ensureVoice(); return v.setCamera(!!on).then(() => setVoiceVideo('local', v.cameraStream || null)); },
    requestTransmit() { const v = ensureVoice(); const live = v.requestTransmit(); state.micMuted = !!v.muted; return live; },
    releaseTransmit() { const v = ensureVoice(); v.releaseTransmit(); state.micMuted = !!v.muted; },
    anyRemoteSpeaking() { return voice ? voice.anyRemoteSpeaking() : false; },
    toggleDeafen() { ensureVoice().toggleDeafen(); state.voiceDeafened = voice.deafened; applyOutputSettings(); },
    updateParticipants() { if (voice) refreshParticipants(); },
    isDataChannelReady: () => { if (!voice) return false; for (const [, p] of voice.peers) if (p.dc?.readyState === 'open') return true; return false; },
    updateVoiceGrid() { voiceAPI.updateParticipants(); },
    applyOutputSettings,
    on(evt, fn) { ensureVoice().addEventListener(evt, fn); return () => voice?.removeEventListener(evt, fn); },
    get __debug() { return voice?.debug() || null; }
  };
  voiceAPI.settings = createVoiceSettings({ ww, state, getVoice: () => voice, applyOutput: applyOutputSettings });
  voiceAPI.settings.init();
  window.nostrVoice = voiceAPI;
}
