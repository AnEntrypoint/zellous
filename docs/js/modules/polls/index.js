import { registerModule } from '../registry.js';
import { pollsFor } from '../../features/polls.js';
import { closePoll, limitPoll } from '../../features/poll-controls.js';

registerModule({
  id: 'polls', kind: 'service',
  setup(ctx) {
    const { v, call } = ctx;
    const found = (id) => pollsFor(v('chatMessages', [])).find((x) => x.id === id);
    const failed = (label) => (e) => ctx.toast(label + ' failed: ' + ((e && e.message) || 'unknown').replace(/^Polls: /, ''));
    return {
      snapshot: () => ({
        polls: pollsFor(v('chatMessages', [])).map((p) => {
          const tally = ctx.polls ? ctx.polls.tally(p.id, p.options.length) : { counts: p.options.map(() => 0), total: 0, mine: -1 };
          v('pollVotesVersion', 0);
          return { ...p, ...tally, name: ctx.nameOf(p.author, '') };
        }),
      }),
      actions: {
        votePoll: (id, i) => call(() => {
          const p = found(id);
          if (!p || !ctx.polls) return;
          return ctx.polls.vote(id, i, p.options.length).catch(failed('Vote'));
        }),
        closePoll: (id) => call(() => { const p = found(id); if (p) return closePoll(p).catch(failed('Closing the poll')); }),
        limitPoll: (id) => call(() => { const p = found(id); if (p) limitPoll(p, window.state.currentServerId); }),
      },
    };
  },
});
