import { registerModule } from '../registry.js';
import { pinsFor } from '../../features/pins.js';
import { announcementsFor } from '../../features/announcements.js';
import { isSealed } from '../../features/private-channels.js';

registerModule({
  id: 'pins', kind: 'service',
  setup(ctx) {
    const { v, call, state, hooks } = ctx;

    const startPins = () => { const ch = ctx.currentChannel(); if (ch && ctx.pins) ctx.pins.subscribe(v('currentServerId', null), ch.id); };
    hooks.on('surface:open:pins', startPins);

    const withName = (p) => ({ ...p, name: ctx.nameOf(p.author) });

    return {
      snapshot: () => ({
        announcements: announcementsFor(v('chatMessages', []), state.nostrPubkey).map(withName),
        pins: pinsFor(v('chatMessages', []), state.nostrPubkey, v('channelPins', [])).map(withName),
      }),
      actions: {
        pinMessage: (id) => call(() => {
          const ch = ctx.currentChannel();
          if (!ch || !ctx.pins) return;
          if (isSealed(ch)) return ctx.toast('Pins are not built for private channels yet');
          return ctx.pins.pin(v('currentServerId', null), ch.id, id).catch((e) => ctx.toast('Pin failed: ' + ((e && e.message) || 'unknown')));
        }),
      },
    };
  },
});
