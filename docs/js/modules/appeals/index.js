import { registerModule } from '../registry.js';
import { mayAnswerAppeals, showAppeal } from '../../features/appeals.js';
import { reportFailure } from '../../failure.js';

const PUBLIC_SERVER_ID = '0'.repeat(64) + ':public';
const TICK_MS = 2000;
const SEEN_KEY = 'zellous-appeal-seen';
const readStored = () => { try { return localStorage.getItem(SEEN_KEY) || ''; } catch (e) { reportFailure('Could not read which appeal answer was seen', e); return ''; } };
const writeStored = (id) => { try { localStorage.setItem(SEEN_KEY, id); } catch (e) { reportFailure('Could not keep which appeal answer was seen', e); } };

registerModule({
  id: 'appeals',
  kind: 'service',
  setup(ctx) {
    const label = ctx.signal('label', '');
    const held = ctx.signal('held', '');
    const follow = () => {
      const ww = ctx.ww;
      const id = ctx.state.currentServerId;
      // A timeout runs out with no event to say so: the composer is drawn again when the answer changes.
      held.value = id && ww.auth.pubkey && !ctx.state.homeMode ? ww.roles.policy.decide(id, ww.auth.pubkey, 'send').reason : '';
      if (!ww.appeals || !ww.auth.pubkey || !id || id === PUBLIC_SERVER_ID || ctx.state.homeMode) { label.value = ''; return; }
      const state = ww.roles.policy.state(id);
      const acted = state.actions.some((a) => a.target === ww.auth.pubkey && (a.type === 'ban' || a.type === 'timeout'));
      if (acted || mayAnswerAppeals(id)) ww.appeals.subscribe(id);
      const mine = acted ? ww.appeals.mine(id) : null;
      if (!mine || (!mine.inForce && (!mine.answer || readStored() === mine.action.id))) { label.value = ''; return; }
      label.value = mine.answer ? 'Appeal ' + mine.answer.answer : mine.appeal ? 'Appeal sent' : 'Appeal';
    };
    const timer = setInterval(follow, TICK_MS);
    ctx.onDispose(() => clearInterval(timer));
    return {
      snapshot: () => ({ composerLockedAction: label.value, composerHeld: held.value }),
      actions: {
        composerLockedAction: () => ctx.guard(async () => {
          const id = ctx.state.currentServerId;
          const mine = ctx.ww.appeals.mine(id);
          await showAppeal(id);
          if (mine && mine.answer && !mine.inForce) { writeStored(mine.action.id); follow(); }
        }),
      },
    };
  },
});
