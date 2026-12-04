import { trait } from '../modules/registry.js';
import { canShareTerminal, showShareTerminal } from './terminal-share.js';

const PUBLIC_SERVER_ID = '0'.repeat(64) + ':public';
const no = (why, todo, create = false) => ({ ok: false, why, todo, create, channelName: '' });

// The one rule behind every place that offers a terminal share, so each can say why not and what to do.
export function terminalEntry(serverId, channel) {
  if (!window.state.nostrPubkey) return no('You are not signed in.', 'Sign in first.');
  if (!serverId) return no('A terminal is shared into a channel of a server.', 'Open one of your servers, or create one.', true);
  if (serverId === PUBLIC_SERVER_ID) return no('Terminals cannot be shared on the public server.', 'Create your own server and share from one of its channels.', true);
  if (!channel) return no('No channel is open.', 'Open a text channel first.');
  if (channel.bridged) return no('This channel is mirrored from Discord.', 'Open one of this server\u2019s own channels, or create a server of your own.', true);
  if (!trait(channel.type, 'history')) return no('A terminal is shared into a text channel.', 'Open a text channel first.');
  if (!canShareTerminal(serverId, channel.id)) return no('You do not have the \u201cShare a terminal\u201d permission here.', 'Ask an admin for a role that has it, or create your own server.', true);
  return { ok: true, why: '', todo: '', create: false, channelName: channel.name };
}

export const currentTerminalEntry = () => {
  const st = window.state;
  return terminalEntry(st.homeMode ? '' : st.currentServerId, st.currentChannel);
};

export const createOwnServer = () => { window.state.gameServerCreateOpen = true; };

export function openTerminalShare(serverId = window.state.currentServerId, channel = window.state.currentChannel) {
  const entry = terminalEntry(window.state.homeMode ? '' : serverId, channel);
  if (entry.ok) showShareTerminal(serverId, channel.id, channel.name);
  else window.ui.showToast(entry.why + ' ' + entry.todo, 6000, 'info');
}

export const terminalMenuItems = (serverId, channel) => {
  const entry = terminalEntry(serverId, channel);
  if (entry.ok) return [{ label: 'Share a terminal', onSelect: () => openTerminalShare(serverId, channel) }];
  return [{ label: 'Share a terminal', disabled: true }, { note: entry.why + ' ' + entry.todo }, entry.create && { label: 'Create a server of your own', onSelect: createOwnServer }];
};
