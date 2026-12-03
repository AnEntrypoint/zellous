import { registerModule } from '../registry.js';
import { mintInvite } from '../../features/invites.js';

registerModule({
  id: 'servers', kind: 'service',
  setup(ctx) {
    const { S, v, call, state, ww } = ctx;
    const deleteOpen = ctx.signal('deleteOpen', false);
    const settingsOpen = ctx.signal('serverSettingsOpen', false);

    const ownerOf = (sv) => (String(sv.id).includes(':') && !String(sv.id).startsWith('0'.repeat(64)) ? String(sv.id).split(':')[0] : null);
    const ownerName = (pubkey) => (pubkey ? ((ctx.chat && ctx.chat.resolveProfile && ctx.chat.resolveProfile(pubkey)) || pubkey.slice(0, 12)) : 'nobody (public room)');
    const discover = (sv) => {
      const current = sv.id === v('currentServerId', null);
      const members = v('roomMembers', []);
      return {
        id: sv.id, name: sv.name || 'server', color: sv.iconColor || sv.color || null, current,
        owner: ownerName(ownerOf(sv)),
        members: current ? members.length : null,
        online: current ? members.filter((m) => m.online).length : null,
        channels: current ? v('channels', []).filter((c) => !ctx.trait(c.type, 'voice') && !c.parentChannelId && !c.restricted && c.type !== 'category').map((c) => c.name) : null,
      };
    };

    const serverSettings = () => {
      const sid = v('currentServerId', null);
      const sv = (v('servers', []) || []).find((x) => x && x.id === sid);
      if (!sv || !ww.auth.pubkey || !String(sid).startsWith(ww.auth.pubkey + ':')) return null;
      const channels = (v('channels', []) || []).filter((c) => c && c.id);
      const pick = (voice) => channels.filter((c) => !!ctx.trait(c.type, 'voice') === voice).map((c) => ({ id: c.id, name: c.name, topic: c.topic || '', extra: c.type !== 'text' && !voice })).sort((a, b) => Number(a.extra) - Number(b.extra));
      return {
        id: sid, name: sv.name || '', color: sv.iconColor || '', colors: ctx.serverColors,
        textChannels: pick(false), voiceChannels: pick(true),
        members: (v('roomMembers', []) || []).map((m) => m.username || String(m.id || '').slice(0, 8)),
      };
    };

    return {
      snapshot: () => ({
        serverSettings: serverSettings(),
        serverSettingsOpen: settingsOpen.value && !!serverSettings(),
        serverDelete: deleteOpen.value ? { name: (serverSettings() || {}).name || '' } : null,
        gameServerCreateOpen: v('gameServerCreateOpen', false),
        serverColors: ctx.serverColors,
        discoverServers: v('servers', []).map(discover),
      }),
      actions: {
        openServerCreate: () => call(() => { if (S.gameServerCreateOpen) S.gameServerCreateOpen.value = true; }),
        closeServerCreate: () => call(() => { if (S.gameServerCreateOpen) S.gameServerCreateOpen.value = false; }),
        explore: () => call(() => { if (S.gameSurface) S.gameSurface.value = 'discover'; ctx.hooks.emit('surface:open:discover'); }),
        createServer: (name, color) => call(async () => {
          if (!ctx.servers || !ctx.servers.create) return;
          try {
            await ctx.servers.create(name, color);
            if (S.gameServerCreateOpen) S.gameServerCreateOpen.value = false;
          } catch (e) {
            ctx.toast('Create server failed: ' + ((e && e.message) || 'unknown'));
          }
        }),
        wave: (pubkey) => call(() => ctx.membership && ctx.membership.wave(pubkey)),
        inviteToServer: () => call(async () => {
          const sv = (state.servers || []).find((x) => x && x.id === state.currentServerId);
          if (!sv) return;
          if (S.mobileMenuOpen) S.mobileMenuOpen.value = false;
          const link = await mintInvite(sv.id);
          const copied = await navigator.clipboard.writeText(link).then(() => true, () => false);
          const post = ctx.membership ? { label: 'Post invite card here', onClick: () => call(() => ctx.membership.invite(sv.id, sv.name, sv.iconColor), 'Post invite') } : undefined;
          window.ui.showToast(copied ? 'Invite link copied' : 'Copy this invite link', 12000, copied ? null : 'error', copied ? 'Send it to anyone you want in ' + sv.name + '.' : link, post);
        }, 'Invite'),
        joinInvite: (serverId, name, color) => ctx.guard(async () => {
          await ctx.servers.join(serverId, { name, iconColor: color });
        }),
        saveServerSettings: (patch) => call(() => {
          const cur = serverSettings();
          if (!cur) return;
          const name = String((patch && patch.name) != null ? patch.name : cur.name).trim().slice(0, 32) || cur.name;
          return ww.servers.rename(cur.id, name, (patch && patch.color) || cur.color || undefined);
        }, 'Server settings'),
        renameServerChannel: (id, name) => call(() => ww.channels.rename(id, String(name || '').trim()), 'Rename channel'),
        deleteServerChannel: (id) => call(() => ww.channels.remove(id), 'Delete channel'),
        openServerSettings: () => call(() => { if (serverSettings()) settingsOpen.value = true; }),
        closeServerSettings: () => call(() => { settingsOpen.value = false; }),
        openDiscoverySettings: () => call(() => { settingsOpen.value = false; if (S.gamePrefTab) S.gamePrefTab.value = 'discovery'; if (S.gamePrefOpen) S.gamePrefOpen.value = true; }),
        addServerChannel: (kind, name) => call(() => {
          const voice = kind === 'v';
          const peer = (v('channels', []) || []).find((c) => c && !!ctx.trait(c.type, 'voice') === voice);
          return ww.channels.create(String(name || '').trim(), voice ? 'voice' : 'text', (peer && peer.categoryId) || undefined);
        }, 'Add channel'),
        topicServerChannel: (id, topic) => call(() => ww.channels.update(id, { topic: String(topic || '').slice(0, 60) }), 'Channel topic'),
        openServerDelete: () => call(() => { if (serverSettings()) deleteOpen.value = true; }),
        closeServerDelete: () => call(() => { deleteOpen.value = false; }),
        deleteServerForEveryone: (typedName) => ctx.guard(async () => {
          const cur = serverSettings();
          if (!cur || String(typedName || '').trim() !== cur.name) return;
          const channelIds = (v('channels', []) || []).filter((c) => c && c.id).map((c) => c.id);
          await ww.servers.deleteForEveryone(cur.id, { channelIds });
          deleteOpen.value = false;
          if (S.gamePrefOpen) S.gamePrefOpen.value = false;
        }),
        leaveServer: () => call(async () => {
          const sv = (state.servers || []).find((x) => x && x.id === state.currentServerId);
          if (!sv) return;
          if (S.mobileMenuOpen) S.mobileMenuOpen.value = false;
          const yes = await window.ui.confirm({ title: 'Leave ' + sv.name + '?', message: 'You can rejoin with an invite link.', confirmLabel: 'Leave', danger: true });
          if (yes) await ctx.servers.leave(sv.id);
        }, 'Leave server'),
      },
    };
  },
});
