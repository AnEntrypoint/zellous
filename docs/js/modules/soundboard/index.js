import { effect } from '@preact/signals';
import { listenVolume, storeListenVolume } from '../../features/soundboard-listen.js';
import { registerModule } from '../registry.js';

const serialise = (e, nameOf) => ({ volume: e.volume, authorName: e.builtin ? '' : nameOf(e.author), key: e.key, id: e.key, e: e.e, name: e.name, author: e.author, builtin: e.builtin, mine: e.mine, hidden: e.hidden, allow: e.allow, durMs: e.durMs, bytes: e.bytes, canPlay: e.canPlay, canHide: e.canHide });

registerModule({
  id: 'soundboard', kind: 'service',
  setup(ctx) {
    const { state, call } = ctx;
    const sb = ctx.ww.soundboard;
    const board = ctx.signal('board', []);
    const progress = ctx.signal('progress', null);
    const report = ctx.signal('report', null);
    const listen = ctx.signal('listen', listenVolume());
    const loadTick = ctx.signal('loadTick', 0);
    const preview = { src: null };
    let subscribed = null;

    const refresh = () => {
      const sid = state.currentServerId;
      loadTick.value = loadTick.value + 1;
      board.value = sid ? sb.list(sid, { includeHidden: true }).map((e) => serialise(e, ctx.nameOf)) : [];
    };
    const onUpdated = (e) => { if (e.detail.serverId === state.currentServerId) refresh(); };
    sb.addEventListener('updated', onUpdated);
    ctx.onDispose(() => sb.removeEventListener('updated', onUpdated));
    ctx.onDispose(effect(() => {
      const sid = state.currentServerId;
      if (sid === subscribed) return;
      if (subscribed) sb.unsubscribe(subscribed);
      subscribed = sid || null;
      if (sid) sb.subscribe(sid);
      refresh();
    }));
    ctx.onDispose(() => { if (subscribed) sb.unsubscribe(subscribed); });

    const memberList = () => {
      const cats = (window.__zellous.uiMembers && window.__zellous.uiMembers.categories && window.__zellous.uiMembers.categories()) || [];
      const me = state.nostrPubkey;
      const seen = new Map();
      for (const cat of cats) for (const m of (cat.members || [])) if (m.identity && m.identity !== me && /^[0-9a-f]{64}$/.test(m.identity)) seen.set(m.identity, { id: m.identity, name: m.name || ctx.nameOf(m.identity) });
      return [...seen.values()];
    };

    const sid = () => { if (!state.currentServerId) throw new Error('Open a server first'); return state.currentServerId; };
    const voiceSession = () => (ctx.voice && ctx.voice.session ? ctx.voice.session() : null);
    const stopPreview = () => { if (preview.src) { try { preview.src.stop(); } catch {} preview.src = null; } };
    ctx.onDispose(stopPreview);

    return {
      snapshot: () => ({
        soundboard: board.value.filter((c) => !c.hidden && c.canPlay).map((c) => ({ id: c.key, e: c.e, name: c.name })),
        soundboardManage: { status: state.currentServerId ? sb.status(state.currentServerId) : 'ready', report: report.value, listenVolume: listen.value, hearOthers: ctx.v('pref_sbsounds', true) !== false, serverId: state.currentServerId || null, clips: board.value, progress: progress.value, admin: board.value.some((c) => c.canHide), members: memberList() },
      }),
      actions: {
        soundboardAdd: (file, opts = {}) => call(async () => {
          try {
            await sb.addClip(sid(), file, { ...opts, voice: voiceSession(), onStage: (stage) => { progress.value = { name: opts.name || file.name, stage }; } });
          } finally { progress.value = null; }
        }, 'Upload clip'),
        soundboardVolume: (key, vol) => call(() => sb.setVolume(sid(), key.split(':').slice(1).join(':'), vol), 'Clip volume'),
        soundboardListenVolume: (vol) => { listen.value = storeListenVolume(vol); },
        soundboardExport: () => call(() => {
          const text = sb.exportBoard(sid());
          const url = URL.createObjectURL(new Blob([text], { type: 'application/json' }));
          const a = document.createElement('a');
          a.href = url; a.download = 'zellous-soundboard.json';
          document.body.appendChild(a); a.click(); a.remove();
          setTimeout(() => URL.revokeObjectURL(url), 2000);
        }, 'Export soundboard'),
        soundboardImport: (file) => call(async () => {
          report.value = null;
          try {
            const result = await sb.importBoard(sid(), await file.text(), { voice: voiceSession(), onStage: (stage) => { progress.value = { name: file.name, stage }; } });
            report.value = { at: Date.now(), ...result };
          } catch (e) {
            report.value = { at: Date.now(), added: 0, skipped: [], error: e.message };
            throw e;
          } finally { progress.value = null; }
        }, 'Import soundboard'),
        soundboardRename: (key, name) => call(() => sb.rename(sid(), key.split(':').slice(1).join(':'), name), 'Rename clip'),
        soundboardMove: (key, delta) => call(() => sb.move(sid(), key.split(':').slice(1).join(':'), delta), 'Reorder clips'),
        soundboardReorder: (keys) => call(() => sb.reorder(sid(), keys.map((k) => k.split(':').slice(1).join(':'))), 'Reorder clips'),
        soundboardRemove: (key) => call(async () => {
          const result = await sb.remove(sid(), key.split(':').slice(1).join(':'));
          if (result.blob === 'failed') ctx.toast('Clip removed. The file stays on its storage host: ' + result.reason, 6000);
        }, 'Remove clip'),
        soundboardAllow: (key, allow) => call(() => sb.setAllow(sid(), key.split(':').slice(1).join(':'), allow), 'Change who may play'),
        soundboardHide: (key, hide) => call(() => sb.setHidden(sid(), key, hide), 'Hide clip'),
        soundboardPreview: (key) => call(async () => {
          const entry = sb.find(sid(), key);
          if (!entry) throw new Error('that clip is gone');
          const buffer = await sb.buffer(entry, voiceSession());
          stopPreview();
          const actx = sb.audioCtx(voiceSession());
          if (actx.state === 'suspended') await actx.resume();
          const src = actx.createBufferSource();
          src.buffer = buffer;
          src.connect(actx.destination);
          src.onended = () => { if (preview.src === src) preview.src = null; };
          src.start();
          preview.src = src;
        }, 'Preview clip'),
      },
    };
  },
});
