import { effect } from '@preact/signals';
import { registerModule } from '../registry.js';

const DEFAULT_HOLD_KEY = 'Space';
const holdKey = () => { const s = window.nostrVoice && window.nostrVoice.settings; return (s && s.get().pttKey) || DEFAULT_HOLD_KEY; };
const MODE_EVENT = 'zellous:voice-mode';

const typing = (el) => !!el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.isContentEditable);

registerModule({
  id: 'voice-room',
  kind: 'service',
  setup(ctx) {
    let held = false;
    let releaseTimer = null;
    let vadActive = false;
    let connected = false;
    const offs = [];

    const modeFor = (channel) => {
      if (!channel) return 'ptt';
      const fromType = ctx.trait && ctx.trait(channel.type, 'micMode');
      if (fromType) return fromType;
      if (ctx.state.vadEnabled) return 'vad';
      if (channel.voiceMode) return channel.voiceMode;
      try { return localStorage.getItem('zn_voice_mode_' + channel.id) || 'ptt'; } catch { return 'ptt'; }
    };
    const currentMode = () => modeFor(ctx.state.currentChannel);
    const setLabel = (label, disabled) => { ctx.state.pttLabel = label; ctx.state.pttDisabled = disabled; };
    const setPill = (value) => { ctx.state.pttState = value; };

    const holdStart = () => {
      if (releaseTimer) { clearTimeout(releaseTimer); releaseTimer = null; }
      if (held || !connected || currentMode() === 'realtime' || ctx.state.voiceDeafened || !ctx.voice) return;
      held = true;
      ctx.voice.setMuted(false);
      setPill('live');
    };
    const releaseDelay = () => { const s = window.nostrVoice && window.nostrVoice.settings; return s ? s.get().pttReleaseMs : 0; };
    const finishHold = () => {
      releaseTimer = null;
      if (ctx.voice && currentMode() !== 'realtime') ctx.voice.setMuted(true);
      setPill('idle');
    };
    const holdEnd = (immediate) => {
      if (!held) return;
      held = false;
      const delay = immediate === true ? 0 : releaseDelay();
      if (delay > 0) { releaseTimer = setTimeout(finishHold, delay); return; }
      finishHold();
    };

    const apply = () => {
      const mode = currentMode();
      if (!ctx.voice) return;
      if (mode === 'realtime') { ctx.voice.setMuted(false); setLabel('Live', true); setPill('realtime'); return; }
      ctx.voice.setMuted(true);
      setLabel(mode === 'vad' ? 'Voice-activated' : 'Hold to talk', mode === 'vad');
      setPill('idle');
    };

    const onLocalSpeaker = (e) => {
      if (currentMode() !== 'vad' || !e.detail || e.detail.isLocal !== true) return;
      if (e.detail.speaking && !vadActive) { vadActive = true; holdStart(); }
      else if (!e.detail.speaking && vadActive) { vadActive = false; holdEnd(); }
    };

    const onConnected = () => {
      connected = true;
      apply();
      if (ctx.voice && ctx.voice.on) offs.push(ctx.voice.on('speaker', onLocalSpeaker));
    };
    const onDisconnected = () => {
      connected = false; vadActive = false; held = false;
      while (offs.length) { try { offs.pop()(); } catch {} }
    };

    let last = false;
    ctx.onDispose(effect(() => {
      const now = !!ctx.state.voiceConnected;
      if (now === last) return;
      last = now;
      if (now) onConnected(); else onDisconnected();
    }));

    const listen = (target, type, fn, capture = false) => { target.addEventListener(type, fn, capture); ctx.onDispose(() => target.removeEventListener(type, fn, capture)); };
    listen(document, MODE_EVENT, () => { if (connected) apply(); });
    listen(window, 'keydown', (e) => { if (!connected || e.code !== holdKey() || e.repeat || typing(e.target)) return; e.preventDefault(); holdStart(); }, true);
    listen(window, 'keyup', (e) => { if (e.code !== holdKey()) return; holdEnd(); });
    listen(window, 'blur', () => holdEnd(true));
    listen(document, 'visibilitychange', () => { if (document.hidden) holdEnd(true); });
    ctx.onDispose(() => { if (releaseTimer) clearTimeout(releaseTimer); });
    ctx.onDispose(() => { while (offs.length) { try { offs.pop()(); } catch { } } });

    return { actions: { pttStart: () => holdStart(), pttStop: () => holdEnd() } };
  },
});
