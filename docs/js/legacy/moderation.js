const moderation = {
  async banUserNostr(serverId, pubkey) { return window.nostrBans.ban(serverId, pubkey); },
  async timeoutUserNostr(serverId, pubkey, minutes) { return window.nostrBans.timeout(serverId, pubkey, minutes); },
  async kickFromVoice(pubkey) {
    return window.nostrBans.kickFromVoice(state.currentServerId, pubkey);
  },

  async toggleMute(pubkey) {
    if (!window.nostrMutes) return;
    return window.nostrMutes.isMuted(pubkey) ? window.nostrMutes.unmute(pubkey) : window.nostrMutes.mute(pubkey);
  },


  roleLabel(role) { return { owner: 'Owner', admin: 'Admin', moderator: 'Mod', member: '' }[role] || ''; },
  roleBadgeColor(role) { return (window.__zellous.helpers.ROLE_COLOR || {})[role] || null; }
};

window.__zellous.moderation = moderation;
