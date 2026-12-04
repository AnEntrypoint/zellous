import { registerModule } from '../registry.js';
import { askForNotifications } from '../../features/desktop-notify.js';
import { prefersReducedMotion, prefersMoreContrast, browserSavesData, applyTextScale, TEXT_SCALES, TEXT_SCALE_KEY } from '../../features/os-prefs.js';

const PREFS = [
  { key: 'compact', signal: 'pref_compact', store: 'zellous-pref-compact', def: false, radio: true },
  { key: 'h24', signal: 'pref_h24', store: 'zellous-pref-h24', def: false, label: '24-hour time', hint: '13:37 instead of 1:37 PM' },
  { key: 'desktop', signal: 'pref_desktop', store: 'zellous-pref-desktop', def: false, label: 'Desktop notifications', hint: 'mentions, direct messages and alert words while this tab is in the background' },
  { key: 'sound', signal: 'soundEnabled', store: 'zellous-sound', def: true, label: 'Message sounds', hint: 'a soft ping when someone posts where you can hear it' },
  { key: 'motion', signal: 'pref_motion', store: 'zellous-pref-motion', def: prefersReducedMotion(), label: 'Reduced motion', hint: 'stops animations: typing dots, the radio bars, flashes' },
  { key: 'contrast', signal: 'pref_contrast', store: 'zellous-pref-contrast', def: prefersMoreContrast(), label: 'Higher contrast', hint: 'brighter text and clearer edges' },
  { key: 'ulinks', signal: 'pref_ulinks', store: 'zellous-pref-ulinks', def: false, label: 'Always underline links', hint: 'easier to tell links from text' },
  { key: 'rolecolors', signal: 'roleColorsEnabled', store: 'zellous-role-colors', def: true, label: 'Show role colours on names', hint: 'off: every name in the chat is plain' },
  { key: 'datasaver', signal: 'pref_datasaver', store: 'zellous-pref-datasaver', def: browserSavesData(), label: 'Data saver', hint: 'history, names and counts are read from three relays; pictures and media wait for a click and links are not previewed. Everything you send still goes to every relay' },
  { key: 'previews', signal: 'messagePreviewEnabled', store: 'zellous-message-preview', def: true, label: 'Link previews', hint: 'a card under links, with YouTube thumbnails; off, a link you send is not fetched either' },
  { key: 'embeds', signal: 'pref_embeds', store: 'zellous-pref-embeds', def: true, label: 'Show pictures and media from links', hint: 'direct picture, video and audio links show inline' },
  { key: 'strippics', signal: 'pref_strippics', store: 'zellous-pref-strippics', def: true, label: 'Remove location and camera details from pictures', hint: 'from JPEG, PNG and WebP pictures you send or add, before they leave this browser; videos and other files go as they are' },
  { key: 'jumbo', signal: 'pref_jumbo', store: 'zellous-pref-jumbo', def: true, label: 'Big emoji', hint: 'a message of only emoji shows them large' },
  { key: 'spoilers', signal: 'pref_spoilers', store: 'zellous-pref-spoilers', def: false, label: 'Always reveal spoilers', hint: 'no click needed on ||hidden|| text' },
  { key: 'vcsounds', signal: 'pref_vcsounds', store: 'zellous-pref-vcsounds', def: true, label: 'Voice sounds', hint: 'a short cue when someone joins or leaves your voice room, and when you mute or deafen' },
  { key: 'sbsounds', signal: 'pref_sbsounds', store: 'zellous-pref-sbsounds', def: true, label: 'Hear the soundboard', hint: 'off: airhorns and rimshots skip you' },
  { key: 'mentionsonly', signal: 'pref_mentionsonly', store: 'zellous-pref-mentionsonly', def: false, label: 'Only ping for mentions', hint: 'stay quiet unless someone @s you or says an alert word' },
  { key: 'devmode', signal: 'pref_devmode', store: 'zellous-pref-devmode', def: false, label: 'Developer Mode', hint: 'adds Copy Message ID and Copy User ID' },
  { key: 'devevents', signal: 'pref_devevents', store: 'zellous-pref-devevents', def: false, label: 'Event log', hint: 'the events in this channel, with a title filter' },
  { key: 'devtraffic', signal: 'pref_devtraffic', store: 'zellous-pref-devtraffic', def: false, label: 'Relay message counters', hint: 'messages received and sent per relay' },
  { key: 'devinspect', signal: 'pref_devinspect', store: 'zellous-pref-devinspect', def: false, label: 'Channel and member inspector', hint: 'channel and member ids with their status' },
];

const PREF_GROUP = { desktop: 'notif', rolecolors: 'access', motion: 'access', contrast: 'access', ulinks: 'access', sound: 'notif', mentionsonly: 'notif', vcsounds: 'voice', sbsounds: 'voice', datasaver: 'media', previews: 'media', strippics: 'media', embeds: 'media', jumbo: 'media', spoilers: 'media', h24: 'lang', devmode: 'adv', devevents: 'adv', devinspect: 'adv', devtraffic: 'adv' };

const ROOT_CLASS = { motion: 'zellous-motion-reduced', contrast: 'zellous-contrast', ulinks: 'zellous-ulinks', spoilers: 'zellous-spoilers' };
const rootClassPrefs = PREFS.filter((p) => ROOT_CLASS[p.key]);

const MUTED_KEY = 'zellous-muted-channels';

registerModule({
  id: 'prefs', kind: 'service',
  setup(ctx) {
    const { S, v, call, persistBool, state } = ctx;
    const storeText = (signal, key, text) => { if (S[signal]) S[signal].value = text; localStorage.setItem(key, text); };
    const applyRootClass = (key, on) => document.documentElement.classList.toggle(ROOT_CLASS[key], !!on);
    for (const p of rootClassPrefs) applyRootClass(p.key, v(p.signal, false));
    applyTextScale(v('pref_textscale', '100'));
    const setScale = (value) => { storeText('pref_textscale', TEXT_SCALE_KEY, value); applyTextScale(value); };
    const setMuted = (next) => { S.mutedChannels.value = next; localStorage.setItem(MUTED_KEY, JSON.stringify(next)); };
    const toggleIn = (list, id) => (list.includes(id) ? list.filter((x) => x !== id) : [...list, id]);

    return {
      snapshot: () => ({
        gamePrefOpen: v('gamePrefOpen', false),
        gamePrefCompact: !!v('pref_compact', false),
        devMode: !!v('pref_devmode', false),
        h24: !!v('pref_h24', false),
        jumbo: !!v('pref_jumbo', true),
        dataSaver: !!v('pref_datasaver', false),
        previews: !v('pref_datasaver', false) && !!v('messagePreviewEnabled', true),
        embeds: !v('pref_datasaver', false) && !!v('pref_embeds', true),
        vcsounds: !!v('pref_vcsounds', true),
        gamePrefToggles: PREFS.filter((p) => !p.radio && PREF_GROUP[p.key]).map((p) => ({ key: p.key, label: p.label, hint: p.hint, checked: !!v(p.signal, p.def), group: PREF_GROUP[p.key] })),
        gamePrefKeywords: v('pref_kw', ''),
        gamePrefBanner: v('pref_banner', ''),
        gamePrefTab: v('gamePrefTab', 'account'),
        textScale: v('pref_textscale', '100'),
        gamePrefName: (v('profilesVersion', 0), (state.nostrPubkey && ctx.chat) ? ctx.chat.resolveProfile(state.nostrPubkey) : 'You'),
        gamePrefServers: (v('servers', []) || []).length,
        gamePrefMuted: (v('mutedChannels', []) || []).map((id) => ({ id, name: ((v('channels', []) || []).find((c) => c && c.id === id) || { name: id }).name })),
        themePref: v('themePref', 'ink'),
        mutedChannel: (v('mutedChannels', []) || []).includes((v('currentChannel', null) || {}).id),
      }),
      actions: {
        openGamePrefs: () => call(() => { if (S.gamePrefOpen) S.gamePrefOpen.value = true; }),
        closeGamePrefs: () => call(() => { if (S.gamePrefOpen) S.gamePrefOpen.value = false; }),
        setGamePrefTab: (t) => call(() => { if (S.gamePrefTab) S.gamePrefTab.value = t; }),
        toggleMuteId: (id) => call(() => setMuted(toggleIn(S.mutedChannels.value || [], id))),
        toggleMuteChannel: () => call(() => { const cur = v('currentChannel', null); if (!cur || !S.mutedChannels) return; setMuted(toggleIn(S.mutedChannels.value || [], cur.id)); }),
        setGamePref: (key, val) => call(() => {
          if (key === 'textscale') return TEXT_SCALES.includes(String(val)) ? setScale(String(val)) : undefined;
          if (key === 'kw') return storeText('pref_kw', 'zellous-pref-kw', String(val || '').slice(0, 200));
          if (key === 'banner') return storeText('pref_banner', 'zellous-pref-banner', String(val || ''));
          if (key === 'reset') {
            PREFS.forEach((p) => persistBool(p.signal, p.store, p.def));
            storeText('pref_kw', 'zellous-pref-kw', '');
            storeText('pref_banner', 'zellous-pref-banner', '');
            setScale('100');
            for (const p of rootClassPrefs) applyRootClass(p.key, false);
            return;
          }
          const p = PREFS.find((x) => x.key === key);
          if (key === 'desktop' && val) return askForNotifications(ctx.toast).then((ok) => persistBool(p.signal, p.store, ok));
          if (p) persistBool(p.signal, p.store, val);
          if (ROOT_CLASS[key]) applyRootClass(key, val);
        }),
      },
    };
  },
});
