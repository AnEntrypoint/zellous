import { inviteParam, inviteRefusal, noteInviteUse } from '../features/invites.js';

export function installMembership(ww) {
  window.__zellous = window.__zellous || {};
  window.__zellous.helpers = Object.assign(window.__zellous.helpers || {}, { invites: { param: inviteParam, refusal: inviteRefusal, noteUse: noteInviteUse } });
  const m = ww.membership;
  const chat = ww.chat;
  const announceWhenReady = async (serverId) => {
    for (let i = 0; i < 40; i++) {
      const st = window.state;
      if (st.currentServerId === serverId && st.currentChannel && st.currentChannel.id) { await chat.announceJoin(serverId, st.currentChannel.id); return; }
      await new Promise((r) => setTimeout(r, 150));
    }
  };
  window.nostrMembership = {
    parseJoin: m.parseJoin,
    parseWave: m.parseWave,
    parseInvite: m.parseInvite,
    wave: (pubkey) => chat.send(m.waveContent(pubkey)),
    inviteContent: (serverId, name, color) => m.inviteContent({ serverId, name, color }),
    invite: (serverId, name, color) => chat.send(m.inviteContent({ serverId, name, color })),
    announceWhenReady,
  };
}
