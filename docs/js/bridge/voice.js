import { applyStoredTurn } from '../features/turn-settings.js';
import { trait } from '../modules/registry.js';
import { LEVEL_METER_CEILING, SPEAKING_MIN_MS, AUDIO_GESTURE_EVENTS } from '../voice-constants.js';
import { playCue } from '../features/voice-cues.js';
import { installDeviceWatch } from '../features/device-watch.js';
import { reportFailure } from '../failure.js';
import { duckedVolume } from '../features/soundboard-listen.js';
import { setElementGain, outputInfo, configureOutput } from '../features/output-bus.js';
import { createVoiceSettings } from '../features/voice-settings.js';
import { createCamera } from '../features/camera.js';
import { rnnoiseFactory } from '../features/rnnoise-factory.js';
import { carryWanted } from '../features/carry-setting.js';
import { noPathText } from '../features/no-path-text.js';

const LISTEN_ONLY_PREFIX = 'joined listen-only';

const LINK_POLL_MS = 3000;
const rounded = (l) => (l ? { level: l.level, rttMs: l.rttMs == null ? null : Math.round(l.rttMs / 5) * 5, lossPct: Math.round(l.lossPct || 0), viaHub: !!l.viaHub } : null);

export function installVoice(ww) {
  applyStoredTurn(ww);
  const a = ww.auth;
  const chat = ww.chat;
  let voice = null;
  let refreshParticipants = () => {};
  const silenced = (pubkey) => (voice ? voice.peerSilenced(pubkey) : !!state.voiceDeafened);
  const applyOutputSettings = () => {
    configureOutput({ sinkId: state.outputDeviceId || null });
    const vol = typeof state.masterVolume === 'number' ? state.masterVolume : 1.0;
    document.querySelectorAll('audio[data-voice-peer]').forEach((el) => {
      el.muted = silenced(el.dataset.voicePeer);
      setElementGain(el, el.muted ? 0 : duckedVolume(el.dataset.voicePeer, vol));
      if (state.outputDeviceId && el.setSinkId) el.setSinkId(state.outputDeviceId).catch((e) => reportFailure('Could not switch the speaker', e));
    });
  };
  const setVoiceVideo = (key, stream) => {
    const next = { ...(state.voiceVideos || {}) };
    if (stream) next[key] = stream; else delete next[key];
    state.voiceVideos = next;
    setTimeout(() => document.querySelectorAll('[data-video-peer]').forEach((el) => { const s = next[el.dataset.videoPeer]; if (s && el.srcObject !== s) el.srcObject = s; }), 0);
  };
  const incomingVideo = new Map();
  const pictureOf = (stream) => (stream ? new MediaStream(stream.getVideoTracks()) : null);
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
  const followCarry = () => { if (voice.carry && voice.carry.on !== carryWanted()) voice.setCarry(carryWanted()); };
  const ensureVoice = () => {
    if (voice) { voice.serverId = state.currentServerId || ''; followCarry(); return voice; }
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
          el.muted = silenced(peerPubkey);
          el.dataset.voicePeer = peerPubkey;
          setElementGain(el, el.muted ? 0 : duckedVolume(peerPubkey, typeof state.masterVolume === 'number' ? state.masterVolume : 1.0));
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
      onVideoTrack: ({ peerPubkey, stream }) => { const key = 'nostr-' + peerPubkey.slice(0, 12); incomingVideo.set(key, stream); setVoiceVideo(key, stream); },
    });
    voice.roles = ww.roles;
    if (ww.roles) ww.roles.addEventListener('updated', () => { if (voice._qualityPending) voice._onQualityEvent(voice._qualityPending); });
    voice.addEventListener('local-video', (e) => setVoiceVideo('local', pictureOf(e.detail.stream)));
    voice.addEventListener('room-quality', () => { state.voiceSettingsVersion = (state.voiceSettingsVersion || 0) + 1; });
    voice.setDenoiserFactory(rnnoiseFactory);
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
    const structureOf = (list) => JSON.stringify(list.map((p) => [p.key, p.identity, !!p.isMuted, !!p.isLocal, !!p.hasVideo, !!p.screen, p.connectionQuality, p.pubkey]));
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
      if (prevIds.size > 0) {
        if (nowIds.some((id) => !prevIds.has(id))) playCue('join');
        else if ([...prevIds].some((id) => !nowIds.includes(id))) playCue('leave');
      }
      pruneVoiceMedia(new Set([...voice.remoteKeys(), ...list.flatMap((p) => [p.identity, p.key])]));
      const sharing = new Set(list.filter((p) => p.hasVideo).map((p) => p.key));
      for (const key of sharing) if (incomingVideo.has(key) && !(state.voiceVideos || {})[key]) setVoiceVideo(key, incomingVideo.get(key));
      for (const key of Object.keys(state.voiceVideos || {})) if (key !== 'local' && key !== 'preview' && !sharing.has(key)) setVoiceVideo(key, null);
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
    voice.addEventListener('paths', (e) => { state.voiceNotice = noPathText(e.detail.list, hubName); });
    voice.addEventListener('hub-changed', () => pruneVoiceMedia(new Set([...voice.remoteKeys(), ...voice.getParticipants().flatMap((p) => [p.identity, p.key])])));
    voice.addEventListener('media-warning', (e) => { const message = e.detail.message; if (message.startsWith(LISTEN_ONLY_PREFIX)) state.voiceListenOnly = true; window.ui?.showToast?.(message, 4500, 'error'); });
    voice.addEventListener('disconnected', () => { incomingVideo.clear(); state.voiceHubLine = ''; state.voiceNotice = ''; lastStructure = ''; speakingPending = ''; if (speakingTimer) { clearTimeout(speakingTimer); speakingTimer = null; } state.voiceListenOnly = false; state.voiceChannelName = ''; state.voiceParticipants = []; state.voiceSpeaking = ''; state.voiceDeafened = false; state.micMuted = false; pruneVoiceMedia(null); });
    voice.addEventListener('mic', (e) => { state.micMuted = !!e.detail.muted; });
    voice.addEventListener('playback', applyOutputSettings);
    const said = (text) => window.ui?.showToast?.(text, 5000, 'error');
    voice.addEventListener('server-voice', (e) => { const { mute, deaf, permission } = e.detail; said(permission ? 'You do not have permission to speak in this channel, so your microphone stays off' : mute && deaf ? 'A moderator muted and deafened you' : mute ? 'A moderator muted you' : deaf ? 'A moderator deafened you' : 'A moderator lifted your server mute and deafen. Unmute when you are ready.'); });
    voice.addEventListener('server-mute-block', () => said(voice.bans?.voiceMod?.(voice.serverId, ww.auth.pubkey)?.mute ? 'A moderator muted you, so your microphone stays off' : 'You do not have permission to speak in this channel'));
    voice.addEventListener('removed', (e) => { if (e.detail.reason === 'no-webrtc') state.voiceNotice = e.detail.message; });
    import('wireweave').then(({ webrtcMissing, NO_WEBRTC }) => { if (webrtcMissing()) state.voiceNotice = NO_WEBRTC; }).catch((e) => reportFailure('Could not check for WebRTC', e));
    voice.addEventListener('removed', (e) => said(e.detail.message ? e.detail.message : e.detail.reason === 'permission' ? 'You do not have permission to join this voice channel' : e.detail.reason === 'kick' ? 'A moderator disconnected you from voice. You can join again.' : e.detail.reason === 'ban' ? 'You are banned from this server, so voice is closed' : 'You are timed out in this server, so voice is closed'));
    voice.addEventListener('moved', (e) => { const name = e.detail.channel; const ch = (state.channels || []).find((c) => c.name === name && trait(c.type, 'voice')); if (!ch) return; window.ui?.showToast?.('A moderator moved you to ' + name, 4000, 'info'); window.ui.actions.switchChannel(ch); });
    let linkTimer = null;
    const stopLinks = () => { clearInterval(linkTimer); linkTimer = null; state.voiceLinks = null; };
    const readLinks = () => voice.linkStats().then((r) => {
      if (!linkTimer) return;
      const next = { own: rounded(r.own), links: Object.fromEntries(Object.entries(r.links).map(([pk, l]) => [pk, rounded(l)])) };
      if (JSON.stringify(next) !== JSON.stringify(state.voiceLinks)) state.voiceLinks = next;
    }).catch((e) => reportFailure('Could not read the voice connection quality', e));
    voice.addEventListener('connected', () => { stopLinks(); linkTimer = setInterval(readLinks, LINK_POLL_MS); devices.refresh(); });
    voice.addEventListener('disconnected', stopLinks);
    followCarry();
    return voice;
  };

  const activeInput = () => { const t = voice && voice.localStream && voice.localStream.getAudioTracks()[0]; return t ? t.getSettings().deviceId || null : null; };
  const switchInput = (id) => ensureVoice().switchInput(id).catch((e) => { reportFailure('Could not switch the microphone', e); window.ui?.showToast?.('Could not switch the microphone: ' + (e && e.message || 'unknown error'), 5000, 'error'); });
  const devices = installDeviceWatch({
    activeInput,
    onList: (all) => {
      const named = (kind, fallback) => { const found = all.filter((d) => d.kind === kind).map((d) => ({ value: d.deviceId, label: d.label || fallback })); return found.length ? found : [{ value: '', label: 'System default' }]; };
      state.inputDevices = named('audioinput', 'Microphone');
      state.outputDevices = named('audiooutput', 'Speaker');
      state.videoDevices = all.filter((d) => d.kind === 'videoinput').map((d, i) => ({ value: d.deviceId, label: d.label || 'Camera ' + (i + 1) }));
    },
    onLost: ({ kind, noun, label }) => {
      window.ui?.showToast?.(label + ' was disconnected. Switched to the default ' + noun + '.', 6000, 'info');
      if (kind === 'audioinput') { state.inputDeviceId = null; if (voice) switchInput(null); }
      else { state.outputDeviceId = null; configureOutput({ sinkId: null }); document.querySelectorAll('audio[data-voice-peer]').forEach((el) => { if (el.setSinkId) el.setSinkId('').catch((e) => reportFailure('Could not switch the speaker', e)); }); }
    },
  });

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
      v.videoDeviceId = voiceAPI.camera.deviceId();
      v.setAudioConstraints({ deviceId: state.inputDeviceId || null });
      v.setForceRelay(!!state.forceTurnEnabled);
      if (typeof state.vadThreshold === 'number' && state.vadThreshold > 0) v.setMicSensitivity(Math.min(1, state.vadThreshold) * LEVEL_METER_CEILING);
      await v.connect(ch, { displayName: (a.pubkey && chat.resolveProfile(a.pubkey)) || 'Guest' });
      state.micMuted = !!v.muted;
    },
    setAudioConstraints(patch) { ensureVoice().setAudioConstraints(patch); },
    setForceRelay(on) { ensureVoice().setForceRelay(on); },
    setCarry(on) { ensureVoice().setCarry(on); },
    setMicSensitivity(rms) { ensureVoice().setMicSensitivity(rms); },
    setAudioBitrate(kbps) { voiceAPI.settings.set({ bitrateKbps: kbps }); },
    outputInfo,
    roomQuality() { return voice ? voice.roomQuality() : null; },
    canChangeRoomQuality() { return !!voice && !!voice.roomId && ww.voiceQuality.mayChangeQuality(ww.roles, voice.serverId, a.pubkey); },
    publishRoomQuality(policy) { return ensureVoice().publishRoomQuality(policy); },
    async disconnect() { if (voice) await voice.disconnect(); },
    toggleMic() { const v = ensureVoice(); v.toggleMic(); state.micMuted = !!v.muted; if (v.roomId) playCue(v.muted ? 'mute' : 'unmute'); },
    switchInput,
    setMuted(want) { const v = ensureVoice(); v.setMuted(!!want); state.micMuted = !!v.muted; },
    setScreen(on) { const v = ensureVoice(); return v.setScreen(!!on).then(() => setVoiceVideo('local', pictureOf(v.cameraStream))); },
    setCamera(on) { const v = ensureVoice(); return v.setCamera(!!on).then(() => setVoiceVideo('local', pictureOf(v.cameraStream))); },
    requestTransmit() { const v = ensureVoice(); const live = v.requestTransmit(); state.micMuted = !!v.muted; return live; },
    releaseTransmit() { const v = ensureVoice(); v.releaseTransmit(); state.micMuted = !!v.muted; },
    anyRemoteSpeaking() { return voice ? voice.anyRemoteSpeaking() : false; },
    toggleDeafen() { ensureVoice().toggleDeafen(); state.voiceDeafened = voice.deafened; applyOutputSettings(); if (voice.roomId) playCue(voice.deafened ? 'deafen' : 'undeafen'); },
    updateParticipants() { if (voice) refreshParticipants(); },
    isDataChannelReady: () => { if (!voice) return false; for (const [, p] of voice.peers) if (p.dc?.readyState === 'open') return true; return false; },
    updateVoiceGrid() { voiceAPI.updateParticipants(); },
    applyOutputSettings,
    on(evt, fn) { ensureVoice().addEventListener(evt, fn); return () => voice?.removeEventListener(evt, fn); },
    get __debug() { return voice?.debug() || null; }
  };
  voiceAPI.settings = createVoiceSettings({ ww, state, getVoice: () => voice, applyOutput: applyOutputSettings });
  voiceAPI.settings.init();
  voiceAPI.camera = createCamera({ ww, state, getVoice: () => voice, setVideo: setVoiceVideo, settings: () => voiceAPI.settings.get() });
  voiceAPI.settings.onChange(() => voiceAPI.camera.apply());
  voiceAPI.screenSharing = () => !!(voice && voice.screenSharing);
  window.nostrVoice = voiceAPI;
}

