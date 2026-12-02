import { reportFailure } from '../failure.js';
import { trait } from '../modules/registry.js';

const PUBKEY = /^[0-9a-f]{64}$/;
const MINUTE = 1;
const TIMEOUTS = [['10 minutes', 10 * MINUTE], ['1 hour', 60], ['1 day', 1440], ['1 week', 10080]];
const ROLES = [['admin', 'Admin'], ['moderator', 'Moderator'], ['member', 'Member']];
const GUEST_NOTE = 'Discord people reach this room mixed into one bridge connection, so they cannot be muted or turned down one by one.';
const ENFORCED = 'Zellous apps enforce this. Relays do not block anyone.';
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
  ...bridgeItems(ref.bridges),
]);

const inviteItems = (id, deps) => {
  const state = window.state;
  const servers = (state.servers || []).filter((s) => s && s.id && !s._home);
  if (!servers.length) return [{ note: 'You have no server to invite them to yet.' }];
  return servers.map((s) => ({
    label: s.name || s.id.slice(0, 8),
    onSelect: run('Could not send the invite', async () => {
      const link = location.origin + location.pathname + '?room=' + encodeURIComponent(s.id);
      if (!await window.ui.confirm({ title: 'Send an invite to ' + deps.nameOf(id) + '?', message: 'They get a direct message with a link to ' + (s.name || 'this server') + '.', confirmLabel: 'Send invite' })) return;
      await window.dm.send(id, 'Join me on ' + (s.name || 'Zellous') + ': ' + link);
      toast('Invite sent');
    }),
  }));
};

export const reportItems = (id, name, about) => [
  { note: 'A report is public and signed with your key. Nothing is removed by it.' },
  ...REASONS.map(([reason, label]) => ({ label, onSelect: confirmThen('Could not send the report', { title: 'Report ' + name + ' for ' + label.toLowerCase() + '?', message: 'It is published to your relays under your key, where anyone can read it. It hides and removes nothing; use Block for that.', confirmLabel: 'Report' }, async () => { await window.nostrMutes.report(id, reason, about); toast('Report sent'); }) })),
];

const voiceModItems = (serverId, id, name, inVoice) => {
  const bans = window.nostrBans;
  const flag = (key) => ({ checked: () => !!bans.voiceMod(serverId, id)?.[key], keepOpen: true, onSelect: run('Could not change it', () => bans.setVoiceMod(serverId, id, { [key]: !bans.voiceMod(serverId, id)?.[key] })) });
  const rooms = (window.state.channels || []).filter((c) => trait(c.type, 'voice') && c.name !== window.state.voiceChannelName);
  return [
    { label: 'Server mute', ...flag('mute') },
    { label: 'Server deafen', ...flag('deaf') },
    inVoice && rooms.length && { label: 'Move to channel', items: rooms.map((c) => ({ label: c.name, onSelect: run('Could not move them', async () => { await bans.setVoiceMod(serverId, id, { moveTo: c.name }); toast('Moving ' + name + ' to ' + c.name); }) })) },
    inVoice && { label: 'Disconnect from voice', danger: true, onSelect: confirmThen('Could not disconnect them', { title: 'Disconnect ' + name + ' from voice?', message: 'They can join again.', confirmLabel: 'Disconnect' }, () => bans.kickFromVoice(serverId, id)) },
  ];
};

const moderationItems = (id, name, inVoice) => {
  const state = window.state;
  const serverId = state.currentServerId;
  const roles = window.serverRoles;
  const bans = window.nostrBans;
  if (!serverId || state.homeMode || !roles || !bans || !roles.isAdmin(serverId)) return [];
  const theirs = roles.getRole(serverId, id);
  const owner = roles.isOwner(serverId);
  if (theirs === 'owner' || (theirs === 'admin' && !owner)) return [{ separator: true }, { note: name + ' is ' + (theirs === 'owner' ? 'the owner' : 'an admin') + ' of this server, so you cannot moderate them.' }];
  const banned = bans.isBanned(serverId, id);
  const timedOut = bans.isTimedOut(serverId, id);
  return [
    { separator: true },
    { label: 'Roles', items: [
      ...ROLES.filter(([role]) => role !== 'admin' || owner).map(([role, label]) => ({ label, checked: theirs === role, onSelect: run('Could not change the role', async () => { await roles.setRole(serverId, id, role); toast(name + ' is now ' + label.toLowerCase()); }) })),
    ] },
    ...voiceModItems(serverId, id, name, inVoice).filter(Boolean),
    { label: 'Timeout', items: [
      ...TIMEOUTS.map(([label, minutes]) => ({ label, danger: true, onSelect: confirmThen('Could not time them out', { title: 'Timeout ' + name + ' for ' + label + '?', message: 'Their messages and voice are blocked until it ends. ' + ENFORCED, confirmLabel: 'Timeout' }, async () => { await bans.timeout(serverId, id, minutes); toast(name + ' is timed out for ' + label); }) })),
      timedOut && { label: 'Remove timeout', onSelect: run('Could not remove the timeout', async () => { await bans.clearTimeout(serverId, id); toast('Timeout removed'); }) },
      { note: ENFORCED },
    ].filter(Boolean) },
    banned
      ? { label: 'Unban', onSelect: run('Could not unban them', async () => { await bans.unban(serverId, id); toast(name + ' is unbanned'); }) }
      : { label: 'Ban', danger: true, onSelect: confirmThen('Could not ban them', { title: 'Ban ' + name + '?', message: 'They cannot post or join voice in this server until you unban them. ' + ENFORCED, confirmLabel: 'Ban' }, async () => { await bans.ban(serverId, id); toast(name + ' is banned'); }) },
  ];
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
    : peer && window.nostrVoice.settings ? [{ separator: true }, ...voiceControls(id, 'for me', 'Volume for me')] : [];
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
