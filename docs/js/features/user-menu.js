import { reportFailure } from '../failure.js';
import { mintInvite } from './invites.js';
import { changeRole } from './keep-actions.js';
import { trait } from '../modules/registry.js';
import { isSealed } from './private-channels.js';
import { showNicknameDialog } from './nickname-dialog.js';
import { GUEST_MODERATION_NOTE } from './bridge-limits.js';

const PUBKEY = /^[0-9a-f]{64}$/;
const MINUTE = 1;
const TIMEOUTS = [['10 minutes', 10 * MINUTE], ['1 hour', 60], ['1 day', 1440], ['1 week', 10080]];
const ROLES = [['admin', 'Admin'], ['moderator', 'Moderator'], ['member', 'Member']];
const PURGES = [['10 minutes', 600], ['1 hour', 3600], ['24 hours', 86400]];
const GUEST_NOTE = 'Discord people reach this room mixed into one bridge connection, so they cannot be muted or turned down one by one.';
const ENFORCED = 'Zellous apps enforce this. Relays do not block anyone.';
const MODERATION_NOTE = 'Relays block nobody. Each action below works only because apps obey it.';
const VOICE_NOTE = 'Server mute: everyone else’s app silences them, even a changed one. Deafen, move and disconnect: only their own app obeys.';
const RANK = { owner: 3, admin: 2, moderator: 1 };
const REASONS = [['spam', 'Spam'], ['impersonation', 'Impersonation'], ['illegal', 'Illegal content'], ['nudity', 'Nudity'], ['profanity', 'Abuse or hate'], ['malware', 'Malware or scam'], ['other', 'Something else']];

const toast = (text, kind = 'info') => window.ui.showToast(text, 3000, kind);
const run = (what, fn) => async () => { try { await fn(); } catch (e) { reportFailure(what, e); window.ui.showToast(what + ': ' + (e && e.message || 'unknown error'), 5000, 'error'); } };
const copy = (text, said) => run('Could not copy', async () => { await navigator.clipboard.writeText(text); toast(said); });
const confirmThen = (what, options, fn) => run(what, async () => { if (await window.ui.confirm({ danger: true, ...options })) await fn(); });
const tidy = (items) => items.filter(Boolean).filter((it, i, all) => !it.separator || (i > 0 && i < all.length - 1 && !all[i - 1].separator));

const voiceControls = (key, label, volumeLabel) => {
  const st = window.nostrVoice.settings;
  return [
    { label: 'Mute ' + label, checked: () => st.peerMuted(key), onSelect: run('Could not change the mute', () => st.setPeerMuted(key, !st.peerMuted(key))), keepOpen: true },
    { slider: true, label: volumeLabel, min: 0, max: 200, step: 5, value: () => Math.round(st.peerVolume(key) * 100), format: (n) => n + '%', onInput: (n) => st.setPeerVolume(key, n / 100) },
  ];
};

const bridgeItems = (bridges) => {
  const state = window.state;
  const keys = (bridges || []).filter((k) => (state.voiceParticipants || []).some((p) => p.pubkey === k));
  if (!state.voiceConnected || !keys.length || !window.nostrVoice) return [];
  return [{ separator: true }, ...keys.flatMap((k) => voiceControls(k, 'the whole Discord bridge', 'Volume of the whole Discord bridge'))];
};

const guestItems = (ref, extra) => tidy([
  extra.mention && { label: 'Mention', onSelect: extra.mention },
  { label: 'Copy name', onSelect: copy(ref.name, 'Name copied') },
  { separator: true },
  { note: GUEST_NOTE },
  { note: GUEST_MODERATION_NOTE },
  ...bridgeItems(ref.bridges),
]);

const inviteItems = (id, deps) => {
  const state = window.state;
  const servers = (state.servers || []).filter((s) => s && s.id && !s._home);
  if (!servers.length) return [{ note: 'You have no server to invite them to yet.' }];
  return servers.map((s) => ({
    label: s.name || s.id.slice(0, 8),
    onSelect: run('Could not send the invite', async () => {
      if (!await window.ui.confirm({ title: 'Send an invite to ' + deps.nameOf(id) + '?', message: 'They get a direct message with a link to ' + (s.name || 'this server') + '.', confirmLabel: 'Send invite' })) return;
      await window.dm.send(id, 'Join me on ' + (s.name || 'Zellous') + ': ' + await mintInvite(s.id));
      toast('Invite sent');
    }),
  }));
};

const privateNote = () => ((window.state.channels || []).some(isSealed) ? 'Whatever they could read in a private channel stays theirs to read, for good; a new key protects what is posted afterwards. ' : '');

export const reportItems = (id, name, about) => [
  { note: 'A report is public and signed with your key. Nothing is removed by it.' },
  ...REASONS.map(([reason, label]) => ({ label, onSelect: confirmThen('Could not send the report', { title: 'Report ' + name + ' for ' + label.toLowerCase() + '?', message: 'It is published to your relays under your key, where anyone can read it. It hides and removes nothing; use Block for that.', confirmLabel: 'Report' }, async () => { await window.nostrMutes.report(id, reason, about); toast('Report sent'); }) })),
];

const voiceModItems = (serverId, id, name, inVoice, may) => {
  const bans = window.nostrBans;
  const flag = (key) => ({ checked: () => !!bans.voiceMod(serverId, id)?.[key], keepOpen: true, onSelect: run('Could not change it', () => bans.setVoiceMod(serverId, id, { [key]: !bans.voiceMod(serverId, id)?.[key] })) });
  const rooms = (window.state.channels || []).filter((c) => trait(c.type, 'voice') && c.name !== window.state.voiceChannelName);
  return [
    may('voice-moderate') && { label: 'Server mute', ...flag('mute') },
    may('voice-moderate') && { label: 'Server deafen', ...flag('deaf') },
    may('voice-moderate') && inVoice && rooms.length && { label: 'Move to channel', items: rooms.map((c) => ({ label: c.name, onSelect: run('Could not move them', async () => { await bans.setVoiceMod(serverId, id, { moveTo: c.name }); toast('Moving ' + name + ' to ' + c.name); }) })) },
    may('kick') && inVoice && { label: 'Disconnect from voice', danger: true, onSelect: confirmThen('Could not disconnect them', { title: 'Disconnect ' + name + ' from voice?', message: 'They can join again.', confirmLabel: 'Disconnect' }, () => bans.kickFromVoice(serverId, id)) },
  ];
};

const moderationItems = (id, name, inVoice) => {
  const state = window.state;
  const serverId = state.currentServerId;
  const roles = window.serverRoles;
  const bans = window.nostrBans;
  if (!serverId || state.homeMode || !roles || !bans) return [];
  const ww = window.__zellous.wireweave;
  const verdicts = Object.fromEntries(['timeout', 'voice-moderate', 'nicknames', 'kick', 'ban'].map((bit) => [bit, ww.roles.policy.decide(serverId, ww.auth.pubkey, bit, { target: id })]));
  const may = (bit) => verdicts[bit].allow;
  const owner = roles.isOwner(serverId);
  const admin = roles.isAdmin(serverId);
  const theirs = roles.getRole(serverId, id);
  const outranked = Object.values(verdicts).some((v) => v.reason === 'outranked') || (admin && !owner && (RANK[theirs] || 0) >= RANK.admin);
  const purge = !!state.currentChannelId && ww.roles.policy.decide(serverId, ww.auth.pubkey, 'manage-messages', { channel: state.currentChannelId, target: id }).allow;
  if (outranked) return [{ separator: true }, { note: name + ' ranks as high as you or higher here (' + theirs + '), so you cannot moderate them.' }];
  if (!admin && !purge && !Object.values(verdicts).some((v) => v.allow)) return [];
  const bridged = window.__zellous.helpers.bridgeModerationNote?.() || '';
  const banned = bans.isBanned(serverId, id);
  const timedOut = bans.isTimedOut(serverId, id);
  return [
    { separator: true },
    { note: MODERATION_NOTE },
    admin && { label: 'Roles', items: [
      ...ROLES.filter(([role]) => role !== 'admin' || owner).map(([role, label]) => ({ label, checked: theirs === role, onSelect: run('Could not change the role', async () => { if (await changeRole(serverId, id, role, name)) toast(name + ' is now ' + label.toLowerCase()); }) })),
      { note: 'Moderators can time out, mute, move, disconnect and rename members. Only admins ban or kick.' },
    ] },
    may('nicknames') && { label: 'Change nickname', onSelect: () => showNicknameDialog(serverId, id, name) },
    ...voiceModItems(serverId, id, name, inVoice, may).filter(Boolean),
    (may('voice-moderate') || may('kick')) && { note: VOICE_NOTE },
    bridged && { note: bridged },
    purge && { label: 'Delete recent messages', items: [
      ...PURGES.map(([label, seconds]) => ({ label, danger: true, onSelect: confirmThen('Could not delete them', { title: 'Delete what ' + name + ' posted here in the last ' + label.toLowerCase() + '?', message: 'Their messages in this channel are marked deleted and apps hide them. Relays may keep copies.', confirmLabel: 'Delete messages' }, async () => { const n = await ww.chat.deleteRecent(id, Math.floor(Date.now() / 1000) - seconds); toast(n ? 'Deleted ' + n + (n === 1 ? ' message' : ' messages') : 'Nothing of theirs to delete in that time'); }) })),
    ] },
    may('timeout') && { label: 'Timeout', items: [
      ...TIMEOUTS.map(([label, minutes]) => ({ label, danger: true, onSelect: confirmThen('Could not time them out', { title: 'Timeout ' + name + ' for ' + label + '?', message: 'Apps hide their messages and refuse them in voice until it ends. ' + ENFORCED, confirmLabel: 'Timeout' }, async () => { await bans.timeout(serverId, id, minutes); toast(name + ' is timed out for ' + label); }) })),
      timedOut && { label: 'Remove timeout', onSelect: run('Could not remove the timeout', async () => { await bans.clearTimeout(serverId, id); toast('Timeout removed'); }) },
      { note: ENFORCED },
    ].filter(Boolean) },
    may('ban') && { label: 'Kick from server', danger: true, onSelect: confirmThen('Could not kick them', { title: 'Kick ' + name + ' from this server?', message: privateNote() + 'Their app removes the server and member lists drop them. They can rejoin with an invite link; a changed app can ignore it. ' + ENFORCED, confirmLabel: 'Kick' }, async () => { await bans.kickFromServer(serverId, id); toast(name + ' is kicked'); }) },
    may('ban') && (banned
      ? { label: 'Unban', onSelect: run('Could not unban them', async () => { await bans.unban(serverId, id); toast(name + ' is unbanned'); }) }
      : { label: 'Ban', danger: true, onSelect: confirmThen('Could not ban them', { title: 'Ban ' + name + '?', message: privateNote() + 'Apps hide their posts and refuse them in voice until you unban them. They can still read public messages and relays still accept theirs. ' + ENFORCED, confirmLabel: 'Ban' }, async () => { await bans.ban(serverId, id); toast(name + ' is banned'); }) }),
  ].filter(Boolean);
};

export function userMenuItems(ref, extra, deps) {
  if (ref.guest) return guestItems(ref, extra);
  const state = window.state;
  const id = String(ref.id || '');
  const known = PUBKEY.test(id);
  const self = id === state.nostrPubkey || id === state.userId;
  const peer = (state.voiceParticipants || []).find((p) => !p.isLocal && p.pubkey === id);
  const mutes = window.nostrMutes;
  const voice = !state.voiceConnected || !window.nostrVoice ? [] : self && ref.source === 'voice'
    ? [{ separator: true }, { label: 'Mute my microphone', checked: () => !!window.state.micMuted, keepOpen: true, onSelect: deps.toggleMic }, { label: 'Deafen', checked: () => !!window.state.voiceDeafened, keepOpen: true, onSelect: deps.toggleDeafen }]
    : peer && window.nostrVoice.settings ? [{ separator: true }, ...voiceControls(id, 'for me', 'Volume for me'), { label: 'Deafen myself', checked: () => !!window.state.voiceDeafened, keepOpen: true, onSelect: deps.toggleDeafen }] : [];
  const video = [
    extra.pin && { label: extra.pin.on ? 'Unpin video' : 'Pin video', onSelect: extra.pin.toggle },
    extra.fullscreen && { label: 'Full screen video', onSelect: extra.fullscreen },
  ];
  return tidy([
    extra.profile && { label: 'Profile', onSelect: extra.profile },
    extra.mention && { label: 'Mention', onSelect: extra.mention },
    extra.message && !self && known && { label: 'Message', onSelect: extra.message },
    { label: 'Copy name', onSelect: copy(ref.name, 'Name copied') },
    known && { label: 'Copy public key', onSelect: copy(deps.npubOf(id), 'Public key copied') },
    extra.note && { label: 'Add note', onSelect: extra.note },
    self && !state.homeMode && state.currentServerId && { label: 'Change my nickname here', onSelect: () => { window.state.gamePrefTab = 'profiles'; window.state.gamePrefOpen = true; } },
    !self && known && { label: 'Invite to server', items: inviteItems(id, deps) },
    ...voice,
    ...video,
    !self && known && { separator: true },
    !self && known && mutes && { label: mutes.isMuted(id) ? 'Unblock' : 'Block', danger: !mutes.isMuted(id), onSelect: mutes.isMuted(id)
      ? run('Could not unblock them', async () => { await mutes.unmute(id); toast(ref.name + ' is unblocked'); })
      : confirmThen('Could not block them', { title: 'Block ' + ref.name + '?', message: 'Their messages are hidden for you. The block list is saved to your account.', confirmLabel: 'Block' }, async () => { await mutes.mute(id); toast(ref.name + ' is blocked'); }) },
    !self && known && mutes && { label: 'Report', items: reportItems(id, ref.name, { serverId: state.homeMode ? '' : state.currentServerId || '' }) },
    ...(!self && known ? moderationItems(id, ref.name, !!peer) : []),
  ]);
}
