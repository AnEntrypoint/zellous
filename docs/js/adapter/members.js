import { trait } from '../modules/registry.js';
import { levelFor, statsFor } from '../features/xp.js';
import { noteFor, saveNote } from '../features/profile-notes.js';
import { reportFailure } from '../failure.js';
import { userMenuItems, reportItems } from '../features/user-menu.js';

const PUBKEY = /^[0-9a-f]{64}$/;
const npubOf = (id) => (PUBKEY.test(id || '') ? window.__zellous.wireweave.auth.npubEncode(id) : '');

export function buildMembers({ v, S, call }) {
  const deps = {
    npubOf,
    nameOf: (id) => window.chat.resolveProfile(id),
    toggleMic: () => window.nostrVoice.toggleMic(),
    toggleDeafen: () => window.nostrVoice.toggleDeafen(),
  };
  return {
    snapshot: () => ({
      memberCategories: (window.__zellous.uiMembers && window.__zellous.uiMembers.categories && window.__zellous.uiMembers.categories()) || [],
      memberApps: [{ identity: 'mustardbot', name: 'MustardBot', color: 'var(--g3-accent-text)', activity: '/help · @MustardBot' }],
      memberListOpen: v('memberListOpen', false) && !v('homeMode', false) && trait((v('currentChannel', {}) || {}).type, 'members') !== false,
      memberStats: statsFor(v('chatMessages', [])),
      noteVersion: v('noteVersion', 0),
      profileNoteOf: noteFor,
      npubOf,
      ...levelFor(v('chatMessages', []), window.state && window.state.nostrPubkey),
    }),
    actions: {
      toggleMembers: () => call(() => window.ui.actions.toggleMembers()),
      saveProfileNote: (id, text) => call(() => { saveNote(id, text); window.state.noteVersion = (window.state.noteVersion || 0) + 1; }),
      copyNpub: (id) => call(() => navigator.clipboard.writeText(npubOf(id)).then(() => window.ui.showToast('Public key copied', 2500, 'info'), (e) => reportFailure('Could not copy the public key', e))),
      reportMessage: (author, eventId, name, x, y) => call(() => window.__zellous.overlays.contextMenu.show(reportItems(author, name, { eventId, serverId: window.state.currentServerId || '' }), x, y, 'Report this message')),
      userMenu: (ref, x, y, extra) => call(() => window.__zellous.overlays.contextMenu.show(userMenuItems(ref, extra || {}, deps), x, y, ref.name)),
    },
  };
}
