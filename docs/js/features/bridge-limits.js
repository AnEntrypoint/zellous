const DEAFEN = {
  'no-audio-from-the-bridge': 'They get no audio from the bridge.',
  'not-enforced-while-another-peer-is-hub': 'The bridge cannot enforce it now: another participant is the room’s hub, so only their own app obeys.',
};
const MUTE = { 'not-forwarded-to-discord': 'Their voice is not sent to Discord.' };
const REMOVE = { 'not-forwarded-until-they-rejoin': 'The bridge stops sending their voice to Discord until they rejoin.' };
const UNSTATED = 'The bridge does not say.';
export const GUEST_MODERATION_NOTE = 'Zellous cannot server mute, deafen, move or disconnect anyone who is in Discord. Use Discord’s own moderation for them.';
const MISSED = 'An action the bridge never receives from the relays is not enforced towards Discord.';

export function bridgeRows({ channelName, limits }) {
  const quality = limits.sentKbps ? limits.sentKbps + ' kbps ' + (limits.stereo ? 'stereo' : 'mono') + (limits.packetMs ? ' in ' + limits.packetMs + ' ms packets' : '') + '. ' : '';
  return [
    { key: 'guests', label: 'People in Discord', description: GUEST_MODERATION_NOTE },
    { key: 'mute', label: 'Server mute on a Zellous user', description: MUTE[limits.serverMute] || UNSTATED },
    { key: 'deaf', label: 'Server deafen on a Zellous user', description: DEAFEN[limits.serverDeafen] || UNSTATED },
    { key: 'remove', label: 'Disconnect or move', description: REMOVE[limits.disconnect] || UNSTATED },
    { key: 'missed', label: 'If the bridge misses an action', description: MISSED },
    { key: 'sent', label: 'What Discord receives', description: quality + 'Audio only: no camera or screen picture.' },
    { key: 'source', label: 'Room', description: '#' + channelName + ' is bridged to Discord. The bridge publishes these limits, signed with the owner’s key or a key the owner gave the Bridge role.' },
  ];
}

const SHORT_DEAF = { 'no-audio-from-the-bridge': 'deafen stops the bridge’s audio to them', 'not-enforced-while-another-peer-is-hub': 'deafen is not enforced there while another participant is the hub' };

export function bridgeModerationNote({ channelName, limits }) {
  const stops = [limits.serverMute === 'not-forwarded-to-discord' && 'mute', limits.disconnect === 'not-forwarded-until-they-rejoin' && 'disconnect', limits.move === 'not-forwarded-until-they-rejoin' && 'move'].filter(Boolean);
  return 'Discord (#' + channelName + '): ' + (stops.length ? stops.join(', ') + ' also keep their voice out of Discord; ' : '') + (SHORT_DEAF[limits.serverDeafen] || 'the bridge does not say what deafen does') + '. An action the bridge misses does nothing there. Details: Voice & Audio settings.';
}
