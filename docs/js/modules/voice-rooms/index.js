import { effect } from '@preact/signals';
import { registerModule } from '../registry.js';
import { reportFailure } from '../../failure.js';
import { bridgeRows, bridgeModerationNote } from '../../features/bridge-limits.js';
import { listenVolume, duckPeer, releaseDucks } from '../../features/soundboard-listen.js';

const TOAST_MS = 3500;
const HISTORY_MAX = 20;
const PLAY_LEAD_MS = 350;
const UNKNOWN_CLIP_SILENCE_MS = 15000;
const SILENCE_MARGIN_MS = 1500;
const WAIT_TICK_MS = 250;
const GATE_REFUSALS = { cooldown: 'Wait for the sound cooldown', busy: 'The room is busy: too many sounds in the last 10 seconds' };
const DIGIT_KEY = /^[1-9]$/;
const CLIP_REFUSALS = { 'not-connected': 'Join a voice channel to play a sound', muted: 'Your mic is muted, unmute to play a sound', 'no-audio': 'This browser has no audio output for clips', 'audio-suspended': 'Click the page once so audio can start, then try again', busy: 'Too many sounds are playing at once', permission: 'You do not have permission to play sounds in this channel' };
const EXPIRY_TICK_MS = 1500;

registerModule({
  id: 'voice-rooms', kind: 'service',
  setup(ctx) {
    const { v, call, state } = ctx;
    const rooms = ctx.ww.modules.protocolFor('voice-rooms').createVoiceRooms({ relayPool: ctx.ww.pool, auth: ctx.ww.auth, roles: ctx.ww.roles });
    const occupants = ctx.signal('occupants', {});
    const guestsBy = ctx.signal('guestsBy', {});
    const bridgeBy = ctx.signal('bridgeBy', {});
    let guestsKey = '{}';
    const bridged = ctx.signal('bridged', null);
    let bridgedKey = 'null';
    const radioOn = ctx.signal('radioOn', false);
    const radioManage = ctx.signal('radioManage', null);
    let radioKey = '';
    const soundPlay = ctx.signal('soundPlay', null);
    let watched = null;
    let toastTimer = null;
    let playing = false;
    const soundWait = ctx.signal('soundWait', null);
    const history = ctx.signal('history', []);
    let waitTimer = null;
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
      const gNext = {};
      const bNext = {};
      for (const c of voiceChannels()) {
        const guestList = serverId ? rooms.guests(serverId, c.name) : [];
        const hidden = new Set(guestList.length ? rooms.bridgeKeys(serverId, c.name) : []);
        const guests = guestList.map((g) => ({ id: 'guest:' + g.id, name: g.name, avatar: g.avatar, muted: g.selfMute || g.selfDeaf, deafened: g.selfDeaf, speaking: g.speaking, via: 'discord' }));
        if (guests.length) { gNext[c.id] = guests; bNext[c.id] = [...hidden]; }
        const list = rooms.occupants(serverId, c.name).filter((o) => !hidden.has(o.pubkey)).map((o) => ({ id: o.pubkey, name: occupantName(o), muted: o.muted, speaking: o.speaking })).concat(guests);
        if (list.length) next[c.id] = list;
      }
      const nextKey = JSON.stringify(next);
      if (nextKey !== occupantsKey) { occupantsKey = nextKey; occupants.value = next; }
      const gKey = JSON.stringify([gNext, bNext]);
      if (gKey !== guestsKey) { guestsKey = gKey; guestsBy.value = gNext; bridgeBy.value = bNext; }
      const published = serverId ? voiceChannels().map((c) => ({ channelName: c.name, limits: rooms.bridgeLimits(serverId, c.name) })).filter((r) => r.limits) : [];
      const room = published.find((r) => r.channelName === connectedName()) || published[0] || null;
      const roomKey = JSON.stringify(room);
      if (roomKey !== bridgedKey) { bridgedKey = roomKey; bridged.value = room; }
      if (Object.keys(next).length || room) startExpiryTick(); else stopExpiryTick();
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

    const refreshWait = () => {
      const name = connectedName();
      const serverId = state.currentServerId;
      const gate = name && serverId ? rooms.playGate(serverId, name) : { ok: true };
      const next = gate.ok ? null : { sec: Math.ceil(gate.waitMs / 1000), reason: gate.reason };
      const key = next ? next.sec + next.reason : '';
      const cur = soundWait.value ? soundWait.value.sec + soundWait.value.reason : '';
      if (key !== cur) soundWait.value = next;
      if (next && !waitTimer) waitTimer = setInterval(refreshWait, WAIT_TICK_MS);
      if (!next && waitTimer) { clearInterval(waitTimer); waitTimer = null; }
    };
    ctx.onDispose(() => { clearInterval(waitTimer); waitTimer = null; releaseDucks(); });

    const record = (detail, entry, ok, reason) => {
      const sb = ctx.ww.soundboard;
      const row = { id: detail.eventId, at: detail.play.at, by: detail.by, byName: ctx.nameOf(detail.by), name: entry ? entry.name : (detail.play.id || 'a clip'), e: entry ? entry.e : '', ok, reason: reason || '', canMute: sb.canMutePlayer(detail.serverId, detail.by), muted: sb.isPlayerMuted(detail.serverId, detail.by) };
      history.value = [row, ...history.value.filter((h) => h.id !== row.id)].slice(0, HISTORY_MAX);
    };

    const showToast = (entry) => {
      soundPlay.value = entry;
      clearTimeout(toastTimer);
      toastTimer = setTimeout(() => { soundPlay.value = null; }, TOAST_MS);
    };

    rooms.onChange((type, detail) => {
      if (type === 'sound' || type === 'sound-dropped') {
        if (detail.channelName !== connectedName() || detail.serverId !== state.currentServerId) return;
        const entry = ctx.ww.soundboard.verifyPlay(detail.serverId, detail.play);
        if (type === 'sound-dropped') record(detail, entry, false, detail.reason === 'busy' ? 'room busy' : 'too fast');
        else if (!entry) record(detail, null, false, ctx.ww.soundboard.isPlayerMuted(detail.serverId, detail.by) ? 'muted by a moderator' : 'not allowed');
        else record(detail, entry, true, '');
        refreshWait();
        if (!detail.self && (type === 'sound-dropped' || !entry)) {
          const known = ctx.ww.soundboard.find(detail.serverId, String(detail.play.author) + ':' + detail.play.id);
          duckPeer(detail.by, 0, (known ? known.durMs : UNKNOWN_CLIP_SILENCE_MS) + SILENCE_MARGIN_MS);
        }
        if (type !== 'sound' || detail.self || !entry) return;
        const factor = v('pref_sbsounds', true) === false ? 0 : listenVolume();
        duckPeer(detail.by, factor, entry.durMs + SILENCE_MARGIN_MS);
        showToast({ e: entry.e, name: entry.name, who: ctx.nameOf(detail.by) });
        return;
      }
      refresh();
    });

    ctx.onDispose(effect(() => { void state.currentServerId; void state.channels; watchServer(); refresh(); }));
    ctx.onDispose(effect(() => { if (state.voiceConnected) return; const toast = document.getElementById('uiToast'); if (toast && /^(Play sound failed|Voice connected)/.test(toast.textContent)) toast.remove(); }));
    const onKey = (e) => {
      if (!DIGIT_KEY.test(e.key) || e.ctrlKey || e.metaKey || e.altKey || !connectedName()) return;
      const t = e.target;
      if (t && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName))) return;
      const row = document.querySelectorAll('.ds-g3-sboard [role="button"]')[Number(e.key) - 1];
      if (row) { e.preventDefault(); row.click(); }
    };
    document.addEventListener('keydown', onKey);
    ctx.onDispose(() => document.removeEventListener('keydown', onKey));
    ctx.onDispose(stopExpiryTick);
    window.__zellous.helpers = Object.assign(window.__zellous.helpers || {}, { bridgeModerationNote: () => (bridged.value ? bridgeModerationNote(bridged.value) : '') });
    ctx.ww.roles.addEventListener('updated', refresh);
    ctx.onDispose(() => ctx.ww.roles.removeEventListener('updated', refresh));

    return {
      snapshot: () => {
        const name = connectedName();
        const cfg = radioManage.value && name ? radioManage.value.channels.find((c) => c.channel === name) : null;
        return { voiceBridge: bridged.value ? bridgeRows(bridged.value) : null, voiceGuests: guestsBy.value, voiceBridgeKeys: bridgeBy.value, voiceOccupants: occupants.value, voiceRadioOn: radioOn.value, voiceRadioName: (cfg && cfg.name) || '', soundPlay: soundPlay.value, radioManage: radioManage.value, soundWait: soundWait.value, soundHistory: history.value };
      },
      actions: {
        playSound: (key) => call(async () => {
          const name = connectedName();
          const serverId = state.currentServerId;
          if (!name || !serverId) throw new Error('Join a voice channel to play a sound');
          if (playing) return;
          playing = true;
          try {
            const gate = rooms.playGate(serverId, name);
            if (!gate.ok) { refreshWait(); throw new Error(GATE_REFUSALS[gate.reason]); }
            const session = ctx.voice.session();
            const { entry, buffer } = await ctx.ww.soundboard.prepare(serverId, key, session);
            const ready = session.clipReadiness();
            if (!ready.ok) throw new Error(CLIP_REFUSALS[ready.reason] || 'The sound could not be played');
            await rooms.playSound(serverId, name, { id: entry.id, author: entry.author, sha: entry.sha256 });
            await new Promise((resolve) => setTimeout(resolve, PLAY_LEAD_MS));
            const played = session.playClip(buffer, entry.volume);
            if (!played.ok) throw new Error(CLIP_REFUSALS[played.reason] || 'The sound could not be played');
            showToast({ e: entry.e, name: entry.name, who: 'You' });
            refreshWait();
          } finally { playing = false; }
        }, 'Play sound'),
        muteSoundsOf: (pubkey, muted) => call(() => ctx.ww.soundboard.setPlayerMuted(state.currentServerId, pubkey, muted), 'Mute sounds'),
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
