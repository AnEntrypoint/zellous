import { registerModule } from '../registry.js';
import { noteRequest, showAdmissions, waitingFor } from '../../features/screening.js';
import { reportFailure } from '../../failure.js';

const PUBLIC_SERVER_ID = '0'.repeat(64) + ':public';
const TICK_MS = 2000;
const RETRY_MS = 30000;

registerModule({
  id: 'admission',
  kind: 'service',
  setup(ctx) {
    const waiting = ctx.signal('waiting', 0);
    const held = ctx.signal('held', '');
    let heard = null;
    let watching = '';
    const asked = new Map();
    // This client is the inviter: it answers requests made with its own invites, for any server it has joined.
    const redeem = async (serverId, request) => {
      const key = serverId + ' ' + request.joiner + ' ' + request.param;
      if (asked.get(key) > Date.now()) return;
      asked.set(key, Infinity);
      try {
        const verdict = await ctx.ww.invites.redeem(serverId, request.param, request.joiner);
        if (verdict.reason === 'ok') window.ui.showToast(window.chat.resolveProfile(request.joiner) + ' was let in with your invite', 5000, 'info');
      } catch (e) {
        asked.set(key, Date.now() + RETRY_MS);
        reportFailure('Could not let a person in with your invite', e);
      }
    };
    const pending = new Map();
    // The composer lock reads the policy directly, so a change in it has to move a signal for the app to draw again.
    const own = () => {
      const current = ctx.state.currentServerId;
      const server = current && !ctx.state.homeMode && current !== PUBLIC_SERVER_ID && ctx.ww.roles ? current : '';
      held.value = server ? ctx.ww.roles.policy.decide(server, ctx.ww.auth.pubkey, 'send', { channel: ctx.state.currentChannelId }).reason : '';
      waiting.value = server ? waitingFor(server).length : 0;
    };
    const follow = () => {
      if (!ctx.ww.invites || !ctx.ww.auth.pubkey) return;
      if (!heard && ctx.ww.roles) { heard = ctx.ww.roles.policy; heard.addEventListener('updated', own); }
      const joined = (ctx.state.servers || []).map((s) => s.id).filter((id) => /^[0-9a-f]{64}:/.test(id) && id !== PUBLIC_SERVER_ID).sort();
      const wanted = ctx.ww.auth.pubkey + ' ' + joined.join(' ');
      if (wanted !== watching) {
        watching = wanted;
        ctx.ww.pool.unsubscribe('admit-watch');
        if (joined.length) ctx.ww.pool.subscribe('admit-watch', ctx.ww.invites.requestFilters(joined), (event) => {
          for (const serverId of joined) {
            const request = ctx.ww.invites.readRequest(serverId, event);
            if (!request) continue;
            noteRequest(serverId, request);
            if (request.param.startsWith(ctx.ww.auth.pubkey + '.')) pending.set(serverId + ' ' + request.joiner + ' ' + request.param, [serverId, request]);
          }
        });
      }
      for (const [serverId, request] of pending.values()) redeem(serverId, request);
      own();
    };
    const timer = setInterval(follow, TICK_MS);
    ctx.onDispose(() => { clearInterval(timer); if (heard) heard.removeEventListener('updated', own); ctx.ww.pool.unsubscribe('admit-watch'); });
    return {
      snapshot: () => ({ admissionsWaiting: waiting.value, admissionHeld: held.value }),
      actions: { openAdmissions: () => ctx.guard(() => showAdmissions(ctx.state.currentServerId)) },
    };
  },
});
