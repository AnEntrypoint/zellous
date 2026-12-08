import { reportFailure } from '../failure.js';
import { copyInvite, inviteUrl, showInvites } from './invites.js';
import { showBridgeKeys } from './bridge-keys.js';
import { mayReadQueue, reportStore, showReportQueue } from './report-queue.js';
import { mayAnswerAppeals, showAppealQueue } from './appeals.js';
import { mayAdmit, showAdmissions, showScreening, waitingFor } from './screening.js';
import { mayEditRoles, showRoles } from './role-editor.js';
import { mayReadAudit, showAudit } from './audit-view.js';
import { mayAddBots, showBots } from './bots.js';
import { mayAddStores, showStores } from './file-stores.js';
import { isSealed, mayMakePrivate, mayRenamePrivate, showNewPrivate, showPrivateInfo, showRenamePrivate } from './private-channels.js';
import { showAutomod } from './automod-rules.js';
import { holdsFiles, showFiles } from './files-panel.js';
import { terminalMenuItems } from './terminal-entry.js';
import { MUTE_SPANS, mutedUntil, mutedLabel, setChannelMutes, channelMuteLabel } from './server-mute.js';
import { channelLink } from './message-link.js';
import { NOTIFY_LEVELS, scopeLevel, setScopeLevels, serverScope, categoryScope, channelScope } from './notify-levels.js';

const PUBLIC_SERVER_ID = '0'.repeat(64) + ':public';
const toast = (text, kind = 'info') => window.ui.showToast(text, 3000, kind);
const run = (what, fn) => async () => { try { await fn(); } catch (e) { reportFailure(what, e); window.ui.showToast(what + ': ' + (e && e.message || 'unknown error'), 5000, 'error'); } };
const copy = (text, said) => run('Could not copy', async () => { await navigator.clipboard.writeText(text); toast(said); });
const confirmThen = (what, options, fn) => run(what, async () => { if (await window.ui.confirm({ danger: true, ...options })) await fn(); });
const tidy = (items) => items.filter(Boolean).filter((it, i, all) => !it.separator || (i > 0 && i < all.length - 1 && !all[i - 1].separator));
const returning = (items, opener) => items.map((it) => (it.items ? { ...it, items: returning(it.items, opener) } : it.onSelect && !it.keepOpen ? { ...it, onSelect: () => { if (opener && opener.isConnected) opener.focus({ preventScroll: true }); it.onSelect(); } } : it));
const show = (items, x, y, title, anchor = '') => window.__zellous.overlays.contextMenu.show(returning(tidy(items), (anchor && document.querySelector(anchor)) || document.activeElement), x, y, title);
const inviteLink = (serverId) => inviteUrl(serverId);
const openSettings = (tab) => () => { window.state.gamePrefTab = tab; window.state.gamePrefOpen = true; };
const notificationSettings = (scopes) => ({ label: 'Notification settings', items: [
  ...(scopes.length ? NOTIFY_LEVELS.map(([level, label]) => ({ label, checked: () => scopes.every((s) => scopeLevel(s) === level), keepOpen: true, onSelect: run('Could not save it', async () => { setScopeLevels(scopes, level); window.nostrUnread.muteChanged(); }) })) : []),
  { separator: true },
  { label: 'All notification settings', onSelect: openSettings('notifications') },
] });

const muteItems = (label, muted, hint, apply) => (muted
  ? { label: 'Unmute ' + label, onSelect: run('Could not unmute', async () => { apply(null); toast(label[0].toUpperCase() + label.slice(1) + ' unmuted'); }) }
  : { label: 'Mute ' + label, items: MUTE_SPANS.map(([span, words]) => ({ label: words, onSelect: run('Could not mute', async () => { apply(span); toast('Muted ' + words.toLowerCase()); }) })) });

const noteOf = (words) => (words ? { note: 'Muted ' + words } : null);
const isMutedChannel = (id) => (window.state.mutedChannels || []).includes(id);
const manages = (serverId) => !!serverId && !!window.serverRoles && (window.serverRoles.isOwner(serverId) || window.serverRoles.isAdmin(serverId));

export function showServerMenu(serverId, x, y) {
  const state = window.state;
  const server = (state.servers || []).find((s) => s.id === serverId);
  if (!server) return;
  const manager = window.serverManager;
  const owner = !!server.ownerId && server.ownerId === state.nostrPubkey;
  const muted = mutedUntil(serverId) > 0;
  const isPublic = serverId === PUBLIC_SERVER_ID;
  show([
    { label: 'Mark as read', onSelect: run('Could not mark it read', async () => { window.nostrUnread.markServerRead(serverId); toast('Marked as read'); }) },
    muteItems('server', muted, '', (span) => window.nostrUnread.muteServer(serverId, span || 0)),
    muted && noteOf(mutedLabel(serverId)),
    notificationSettings([serverScope(serverId)]),
    { separator: true },
    { label: 'Copy invite link', onSelect: () => copyInvite(serverId) },
    !isPublic && { label: 'Invites', onSelect: () => showInvites(serverId) },
    !isPublic && state.currentServerId === serverId && { label: 'Edit my server profile', onSelect: openSettings('profiles') },
    ...(state.currentServerId === serverId ? terminalMenuItems(serverId, state.currentChannel) : []),
    manages(serverId) && state.currentServerId === serverId && { label: 'Create channel', onSelect: () => window.channelManager.showCreateModal(null, null) },
    !isPublic && state.currentServerId === serverId && mayMakePrivate(serverId) && { label: 'Create private channel', onSelect: () => showNewPrivate(serverId) },
    manages(serverId) && state.currentServerId === serverId && { label: 'Create category', onSelect: () => window.channelManager.showCreateCategoryModal() },
    !isPublic && state.currentServerId === serverId && mayReadQueue(serverId) && { label: 'Report queue (' + reportStore(serverId).items().length + ')', onSelect: () => showReportQueue(serverId) },
    !isPublic && state.currentServerId === serverId && mayAnswerAppeals(serverId) && { label: 'Appeals (' + window.__zellous.wireweave.appeals.queue(serverId).length + ')', onSelect: () => showAppealQueue(serverId) },
    !isPublic && state.currentServerId === serverId && mayAdmit(serverId) && { label: 'Join requests (' + waitingFor(serverId).length + ')', onSelect: () => showAdmissions(serverId) },
    owner && !isPublic && state.currentServerId === serverId && { label: 'Who may take part', onSelect: () => showScreening(serverId) },
    !isPublic && state.currentServerId === serverId && mayEditRoles(serverId) && { label: 'Roles and permissions', onSelect: () => showRoles(serverId) },
    !isPublic && state.currentServerId === serverId && mayReadAudit(serverId) && { label: 'Audit log', onSelect: () => showAudit(serverId) },
    !isPublic && state.currentServerId === serverId && mayAddBots(serverId) && { label: 'Bots', onSelect: () => showBots(serverId) },
    !isPublic && state.currentServerId === serverId && mayAddStores(serverId) && { label: 'File stores', onSelect: () => showStores(serverId) },
    owner && !isPublic && state.currentServerId === serverId && { label: 'Auto moderation', onSelect: () => showAutomod(serverId) },
    owner && { label: 'Edit server', onSelect: () => manager.showEditModal(serverId) },
    owner && !isPublic && state.currentServerId === serverId && { label: 'Bridge keys', onSelect: () => showBridgeKeys(serverId) },
    owner && { label: 'Create page', onSelect: () => manager.showCreatePageModal(serverId) },
    !isPublic && { separator: true },
    !isPublic && !owner && { label: 'Leave server', danger: true, onSelect: confirmThen('Could not leave', { title: 'Leave ' + server.name + '?', message: 'You can rejoin with an invite link.', confirmLabel: 'Leave' }, () => manager.leave(serverId)) },
    !isPublic && owner && { label: 'Leave server', danger: true, onSelect: confirmThen('Could not leave', { title: 'Leave ' + server.name + '?', message: 'You own it. You can rejoin with an invite link.', confirmLabel: 'Leave' }, () => manager.leave(serverId)) },
    owner && !isPublic && { label: 'Delete server', danger: true, onSelect: confirmThen('Could not delete it', { title: 'Delete ' + server.name + '?', message: 'This cannot be undone.', confirmLabel: 'Delete' }, () => manager.delete(serverId)) },
  ], x, y, server.name, '.ca-rail-servers a[aria-label="' + CSS.escape(server.name) + '"]');
}

export function showChannelMenu(channelId, x, y) {
  const state = window.state;
  const channel = (state.channels || []).find((c) => c.id === channelId);
  if (!channel) return;
  const serverId = state.currentServerId;
  const manager = window.channelManager;
  const canChange = !channel.bridged && (manages(serverId) || (!!channel.createdBy && manager.canModerateThread(channelId)));
  const kind = channel.parentChannelId ? 'thread' : 'channel';
  const muted = isMutedChannel(channelId);
  show([
    { label: 'Mark as read', onSelect: run('Could not mark it read', async () => { window.nostrUnread.markRead(channelId); toast('Marked as read'); }) },
    muteItems(kind, muted, '', (span) => { setChannelMutes([channelId], span); window.nostrUnread.muteChanged(); }),
    muted && noteOf(channelMuteLabel(channelId)),
    serverId && notificationSettings([channelScope(serverId, channelId)]),
    state.voiceConnected && state.voiceChannelName === channel.name && { label: 'Leave voice channel', onSelect: run('Could not leave', async () => { await window.nostrVoice.disconnect(); }) },
    { separator: true },
    serverId && { label: 'Copy link', onSelect: copy(channelLink({ serverId, channelId }), 'Link copied') },
    serverId && { label: 'Create invite', onSelect: () => copyInvite(serverId) },
    ...(serverId ? terminalMenuItems(serverId, channel) : []),
    serverId && holdsFiles(channel) && { label: 'Files', onSelect: () => showFiles(serverId, channel) },
    serverId && channel.restricted && !isSealed(channel) && !channel.bridged && mayMakePrivate(serverId) && { label: 'Continue as a private channel', onSelect: () => showNewPrivate(serverId, channel) },
    serverId && isSealed(channel) && { label: 'About this private channel', onSelect: () => showPrivateInfo(serverId, channel) },
    channel.bridged ? { note: 'Published by the bridge. Change it where the bridge mirrors it from.' } : { label: 'Channel settings', onSelect: () => manager.showSettingsModal(channelId) },
    canChange && !isSealed(channel) && { label: 'Rename', onSelect: () => manager.showRenameModal(channelId, channel.name) },
    serverId && mayRenamePrivate(serverId, channel) && { label: 'Rename', onSelect: () => showRenamePrivate(serverId, channel) },
    canChange && { separator: true },
    canChange && { label: 'Delete ' + kind, danger: true, onSelect: () => manager.showDeleteConfirm(channelId) },
  ], x, y, '#' + channel.name, '.ca-rail-channels a[data-channel="' + CSS.escape(channel.id) + '"]');
}

export function showCategoryMenu(categoryId, x, y, group) {
  const state = window.state;
  const bare = (id) => String(id).split(':').pop();
  const category = group ? { name: group.name } : (state.categories || []).find((c) => c.id === categoryId);
  if (!category) return;
  const ids = group ? group.channelIds : (state.channels || []).filter((c) => c.categoryId != null && bare(c.categoryId) === bare(categoryId)).map((c) => c.id);
  const manager = window.channelManager;
  const canChange = manages(state.currentServerId);
  const bridged = !group && !!category.bridged;
  const muted = ids.length > 0 && ids.every(isMutedChannel);
  show([
    ids.length && { label: 'Mark as read', onSelect: run('Could not mark it read', async () => { ids.forEach((id) => window.nostrUnread.markRead(id)); toast('Marked as read'); }) },
    ids.length && muteItems('category', muted, '', (span) => { setChannelMutes(ids, span); window.nostrUnread.muteChanged(); }),
    state.currentServerId && notificationSettings(group ? ids.map((id) => channelScope(state.currentServerId, id)) : [categoryScope(state.currentServerId, categoryId)]),
    state.currentServerId && { label: 'Copy link', onSelect: copy(ids.length ? channelLink({ serverId: state.currentServerId, channelId: ids[0] }) : inviteLink(state.currentServerId), 'Link copied') },
    state.currentServerId && { label: 'Create invite', onSelect: () => copyInvite(state.currentServerId) },
    canChange && { separator: true },
    canChange && !bridged && { label: 'Create channel', onSelect: () => manager.showCreateModal(group ? group.createType : null, group ? undefined : categoryId) },
    bridged && { note: 'Published by the bridge.' },
    canChange && !group && !bridged && { label: 'Rename category', onSelect: () => manager.showRenameCategoryModal(categoryId, category.name) },
    canChange && !group && !bridged && { label: 'Delete category', danger: true, onSelect: () => manager.showDeleteCategoryConfirm(categoryId) },
  ], x, y, category.name || 'Category');
}
