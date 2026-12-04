import { registerModule } from '../registry.js';
import { showFiles, filesRefusal, holdsFiles } from '../../features/files-panel.js';
import { reportFailure } from '../../failure.js';

registerModule({
  id: 'files', kind: 'service',
  setup(ctx) {
    const { v, call } = ctx;
    const here = () => { const channel = ctx.currentChannel(); const serverId = v('currentServerId', null); return channel && serverId && ctx.ww ? { serverId, channel } : null; };
    return {
      snapshot: () => { const at = here(); const has = !!at && holdsFiles(at.channel); return { hasFiles: has, canAddFiles: has && !filesRefusal(at.serverId, at.channel) }; },
      actions: {
        openFiles: () => call(() => { const at = here(); if (at) showFiles(at.serverId, at.channel); }),
        addToFiles: (id) => call(async () => {
          const at = here();
          const message = (v('chatMessages', []) || []).find((m) => m.id === id);
          if (!at || !message?.media?.url) return;
          const url = message.media.url;
          const name = message.media.name || decodeURIComponent(url.split('?')[0].split('/').pop() || 'file');
          try {
            await ctx.ww.files.addFromUrl({ serverId: at.serverId, channelId: at.channel.id, url, name, type: message.media.mime || '' });
            ctx.toast('Added to Files');
          } catch (e) { reportFailure('Could not add it to Files', e); ctx.toast('Could not add it to Files: ' + (e.message || e)); }
        }),
      },
    };
  },
});
