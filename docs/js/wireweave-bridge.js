window.__wireweaveReady = (async () => {
  const [bootStatus, network, auth, chat, unread, dm, channels, servers, governance, forum, media, voice, pinsBridge, eventsBridge, pollsBridge, selfRolesBridge, presenceBridge, membershipBridge, accountBridge, modulesBridge, shellBridge, embedBridge, failure] = await Promise.all([
    import('./bridge/boot-status.js'),
    import('./bridge/network.js'),
    import('./bridge/auth.js'),
    import('./bridge/chat.js'),
    import('./bridge/unread.js'),
    import('./bridge/dm.js'),
    import('./bridge/channels.js'),
    import('./bridge/servers.js'),
    import('./bridge/governance.js'),
    import('./bridge/forum.js'),
    import('./bridge/media.js'),
    import('./bridge/voice.js'),
    import('./bridge/pins.js'),
    import('./bridge/events.js'),
    import('./bridge/polls.js'),
    import('./bridge/selfroles.js'),
    import('./bridge/presence.js'),
    import('./bridge/membership.js'),
    import('./bridge/account.js'),
    import('./bridge/modules.js'),
    import('./bridge/shell.js'),
    import('./bridge/embed.js'),
    import('./failure.js')
  ]);
  const mod = await bootStatus.loadProtocol();
  const NT = window.NostrTools;
  const XS = { createMachine: window.XState.createMachine, createActor: window.XState.createActor };

  const ww = mod.createWireweave({
    nostrTools: NT,
    xstate: XS,
    storage: localStorage,
    extension: window.nostr,
    prefsIO: accountBridge.makePrefsIO(),
    nip46: window.NostrNip46,
    nip49: window.NostrNip49,
    ...(state.nostrRelays ? { relays: state.nostrRelays } : {})
  });

  const fsm = { voiceMachine: ww.fsm.voiceMachine, peerMachine: ww.fsm.peerMachine, cameraMachine: ww.fsm.cameraMachine };

  if (ww.remote) await ww.remote.restore().catch((e) => failure.reportFailure('Saved remote signer session could not be restored', e));
  modulesBridge.installModules(ww);
  network.installNetwork(ww);
  const { generateKeyWithConfirm, firstVisit } = auth.installAuth(ww);
  chat.installChat(ww);
  unread.installUnread(ww);
  dm.installDm(ww);
  channels.installChannels(ww);
  servers.installServers(ww);
  governance.installGovernance(ww);
  forum.installForum(ww);
  media.installMedia(ww);
  voice.installVoice(ww);
  if (ww.pins) pinsBridge.installPins(ww);
  if (ww.events) eventsBridge.installEvents(ww);
  if (ww.polls) pollsBridge.installPolls(ww);
  if (ww.selfRoles) selfRolesBridge.installSelfRoles(ww);
  if (ww.presence) presenceBridge.installPresence(ww);
  if (ww.membership) membershipBridge.installMembership(ww);
  if (ww.account) accountBridge.installAccount(ww);

  const inspect = () => ({
    relays: Object.fromEntries(state.nostrRelayStatus || []),
    relayTraffic: ww.pool && ww.pool.relayTraffic ? ww.pool.relayTraffic() : [],
    voiceParticipants: (state.voiceParticipants || []).map((p) => ({
      identity: p.identity,
      isLocal: !!p.isLocal,
      isSpeaking: String(state.voiceSpeaking || '').split('|').includes(p.key),
      isMuted: !!p.isMuted,
      hasVideo: !!p.hasVideo,
      connectionQuality: p.connectionQuality ?? null
    })),
    voiceState: state.voiceConnectionState,
    voiceListenOnly: !!state.voiceListenOnly,
    unread: window.nostrUnread ? window.nostrUnread.countsFor() : {}
  });
  window.__zellous = window.__zellous || {};
  window.__zellous.generateKeyWithConfirm = generateKeyWithConfirm;
  window.__zellous.firstVisit = firstVisit;
  Object.assign(window.__zellous, { net: window.nostrNet, auth: window.auth, chat: window.chat, dm: window.dm, channels: window.channelManager, servers: window.serverManager, voice: window.nostrVoice, message: window.message, roles: window.serverRoles, bans: window.nostrBans, mutes: window.nostrMutes, settings: window.serverSettings, pages: window.serverPages, forum: window.nostrForum, media: window.nostrMedia, fsm, reactions: window.nostrReactions, unread: window.nostrUnread, wireweave: ww, inspect, capabilities: mod.capabilities, policy: mod.policy, botPairing: mod.botPairing, reports: mod.reports, terminalGuest: mod.createTerminalGuest, storeGuest: mod.createStoreGuest, storePairing: mod.storePairing });

  document.addEventListener('nostr:login', () => { window.nostrNet.connect(); window.dm.subscribeAll(); });
  if (ww.auth.pubkey) window.dm.subscribeAll();

  embedBridge.installEmbed();
  shellBridge.installShell();
  bootStatus.announceReady();
  return true;
})();
