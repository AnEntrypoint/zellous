import { effect } from '@preact/signals';
import { registerModule } from '../registry.js';
import { reportFailure } from '../../failure.js';

const TOAST_MS = 3500;
const CLIP_REFUSALS = { 'not-connected': 'Join a voice channel to play a sound', muted: 'Unmute to play a sound', 'no-audio': 'This browser has no audio output for clips', 'audio-suspended': 'Click the page once so audio can start, then try again', busy: 'Too many sounds are playing at once' };
const EXPIRY_TICK_MS = 1500;

registerModule({
  id: 'voice-rooms', kind: 'service',
  setup(ctx) {
    const { v, call, state } = ctx;
    const rooms = ctx.ww.modules.protocolFor('voice-rooms').createVoiceRooms({ relayPool: ctx.ww.pool, auth: ctx.ww.auth, roles: ctx.ww.roles });
    const occupants = ctx.signal('occupants', {});
    const radioOn = ctx.signal('radioOn', false);
    const radioManage = ctx.signal('radioManage', null);
    let radioKey = '';
    const soundPlay = ctx.signal('soundPlay', null);
    let watched = null;
    let toastTimer = null;
    let playing = false;
    let occupantsKey = '{}';
    let expiryTimer = null;
    const startExpiryTick = () => { if (!expiryTimer) expiryTimer = setInterval(refresh, EXPIRY_TICK_MS); };
    const stopExpiryTick = () => { clearInterval(expiryTimer); expiryTimer = null; };

    const voiceChannels = () => (state.channels || []).filter((c) => ctx.trait(c.type, 'voice'));
    const connectedName = () => (state.voiceConnected && state.voiceChannelName) || null;

    const NPUB_PLACEHOLDER = /^npub1\w+\.\.\.\w+$/;
    const occupantName = (o) => {
      const resolved = ctx.nameOf(o.pubkey, o.name);
      return NPUB_PLACEHOLDER.test(resolved) && o.name && !NPUB_PLACEHOLDER.test(o.name) ? o.name : resolved;
    };

    const refresh = () => {
      const serverId = state.currentServerId;
      const next = {};
      for (const c of voiceChannels()) {
        const list = rooms.occupants(serverId, c.name);
        if (list.length) next[c.id] = list.map((o) => ({ id: o.pubkey, name: occupantName(o), muted: o.muted, speaking: o.speaking }));
      }
      const nextKey = JSON.stringify(next);
      if (nextKey !== occupantsKey) { occupantsKey = nextKey; occupants.value = next; }
      if (Object.keys(next).length) startExpiryTick(); else stopExpiryTick();
      const name = connectedName();
      const on = !!(name && rooms.radioOn(serverId, name));
      if (on !== radioOn.value) radioOn.value = on;
      const manage = serverId ? { serverId, canAdmin: ctx.ww.roles.isAdmin(serverId), channels: voiceChannels().map((c) => ({ id: c.id, channel: c.name, ...rooms.radioConfig(serverId, c.name) })) } : null;
      const manageKey = JSON.stringify(manage);
      if (manageKey !== radioKey) { radioKey = manageKey; radioManage.value = manage; }
    };

    const watchServer = () => {
      const serverId = state.currentServerId;
      const names = serverId ? voiceChannels().map((c) => c.name) : [];
      const key = serverId ? serverId + '|' + names.join(',') : null;
      if (key === watched) return;
      const previous = watched && watched.split('|')[0];
      watched = key;
      if (previous && previous !== serverId) rooms.unwatch(previous);
      if (serverId) rooms.watch(serverId, names).then(refresh).catch((e) => reportFailure('Could not watch voice rooms', e));
    };

    const showToast = (entry) => {
      soundPlay.value = entry;
      clearTimeout(toastTimer);
      toastTimer = setTimeout(() => { soundPlay.value = null; }, TOAST_MS);
    };

    rooms.onChange((type, detail) => {
      if (type === 'sound') {
        if (detail.self || detail.channelName !== connectedName() || detail.serverId !== state.currentServerId) return;
        const entry = ctx.ww.soundboard.verifyPlay(detail.serverId, detail.play);
        if (!entry || v('pref_sbsounds', true) === false) return;
        showToast({ e: entry.e, name: entry.name, who: ctx.nameOf(detail.by) });
        return;
      }
      refresh();
    });

    ctx.onDispose(effect(() => { void state.currentServerId; void state.channels; watchServer(); refresh(); }));
    ctx.onDispose(stopExpiryTick);
    ctx.ww.roles.addEventListener('updated', refresh);
    ctx.onDispose(() => ctx.ww.roles.removeEventListener('updated', refresh));

    return {
      snapshot: () => {
        const name = connectedName();
        const cfg = radioManage.value && name ? radioManage.value.channels.find((c) => c.channel === name) : null;
        return { voiceOccupants: occupants.value, voiceRadioOn: radioOn.value, voiceRadioName: (cfg && cfg.name) || '', soundPlay: soundPlay.value, radioManage: radioManage.value };
      },
      actions: {
        playSound: (key) => call(async () => {
          const name = connectedName();
          const serverId = state.currentServerId;
          if (!name || !serverId) throw new Error('Join a voice channel to play a sound');
          if (playing || rooms.cooldownLeftMs() > 0) return;
          playing = true;
          try {
            const session = ctx.voice.session();
            const { entry, buffer } = await ctx.ww.soundboard.prepare(serverId, key, session);
            const played = session.playClip(buffer);
            if (!played.ok) throw new Error(CLIP_REFUSALS[played.reason] || 'The sound could not be played');
            await rooms.playSound(serverId, name, { id: entry.id, author: entry.author, sha: entry.sha256 });
          } finally { playing = false; }
        }, 'Play sound'),
        radioSet: (channelName, config) => call(() => {
          if (!state.currentServerId) throw new Error('Open a server first');
          return rooms.setRadio(state.currentServerId, channelName, config);
        }, 'Radio'),
        toggleRadio: () => call(() => {
          const name = connectedName();
          if (name && state.currentServerId) return rooms.setRadio(state.currentServerId, name, !radioOn.value);
        }, 'Radio'),
      },
    };
  },
});
