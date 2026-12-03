import { registerModule } from '../registry.js';
import { mayReadQueue, reportStore, showReportQueue } from '../../features/report-queue.js';

const PUBLIC_SERVER_ID = '0'.repeat(64) + ':public';
const TICK_MS = 2000;

registerModule({
  id: 'report-queue',
  kind: 'service',
  setup(ctx) {
    const waiting = ctx.signal('waiting', 0);
    let store = null;
    let unlisten = null;
    const count = () => { waiting.value = store ? store.items().length : 0; };
    const follow = () => {
      if (!window.__zellous || !window.__zellous.reports || !ctx.ww.roles) return;
      const id = ctx.state.currentServerId;
      const staffed = id && id !== PUBLIC_SERVER_ID && !ctx.state.homeMode && mayReadQueue(id) ? id : '';
      const next = reportStore(staffed);
      if (next !== store) {
        if (unlisten) unlisten();
        store = next;
        unlisten = store ? store.listen(count) : null;
      }
      count();
    };
    const timer = setInterval(follow, TICK_MS);
    ctx.onDispose(() => { clearInterval(timer); if (unlisten) unlisten(); reportStore(''); });
    return {
      snapshot: () => ({ reportsWaiting: waiting.value }),
      actions: { openReportQueue: () => ctx.guard(() => showReportQueue(ctx.state.currentServerId)) },
    };
  },
});
