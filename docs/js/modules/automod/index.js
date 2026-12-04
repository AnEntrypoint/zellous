import { registerModule } from '../registry.js';
import { reportFailure } from '../../failure.js';

const PUBLIC_SERVER_ID = '0'.repeat(64) + ':public';
const TICK_MS = 2000;
const SAID = { word: 'a listed word', link: 'a link', burst: 'posting too fast' };
const DID = { flag: 'flagged', delete: 'deleted', timeout: 'deleted and its writer timed out' };

registerModule({
  id: 'automod',
  kind: 'service',
  setup(ctx) {
    const running = ctx.signal('running', false);
    const follow = () => {
      if (!ctx.ww.automod || !ctx.ww.auth.pubkey) return;
      const id = ctx.state.currentServerId;
      const server = id && id !== PUBLIC_SERVER_ID && !ctx.state.homeMode ? id : '';
      const channels = server ? (ctx.state.channels || []).filter((c) => c.type !== 'category' && !c.bridged).map((c) => c.id) : [];
      ctx.ww.automod.watch(server, channels).catch((e) => reportFailure('Auto moderation could not start', e));
      running.value = !!server && ctx.ww.automod.runs(server);
    };
    const acted = (e) => window.ui.showToast('Auto moderation: a message with ' + (SAID[e.detail.rule] || e.detail.rule) + ' was ' + (DID[e.detail.action] || e.detail.action), 5000, 'info');
    const raid = (e) => window.ui.showToast(e.detail.count + ' people joined very quickly. ' + (e.detail.raised ? 'Proof of work is now asked before posting.' : 'Only the owner can tighten who may post.'), 10000, 'info');
    const failed = (e) => reportFailure('Auto moderation could not act on ' + e.detail.rule, e.detail.error);
    let heard = null;
    const timer = setInterval(() => {
      if (!heard && ctx.ww.automod) { heard = ctx.ww.automod; heard.addEventListener('acted', acted); heard.addEventListener('raid', raid); heard.addEventListener('failed', failed); }
      follow();
    }, TICK_MS);
    ctx.onDispose(() => { clearInterval(timer); if (heard) { heard.removeEventListener('acted', acted); heard.removeEventListener('raid', raid); heard.removeEventListener('failed', failed); heard.stop(); } });
    return { snapshot: () => ({ automodRunning: running.value }) };
  },
});
