import { reportFailure } from '../failure.js';
import { notify } from '../features/desktop-notify.js';

export function installDm(ww) {
  const a = ww.auth;
  const DM_MESSAGES_CAP = 500;
  let dmMessages = [];
  let dmSubId = null;
  const publish = () => { state.dmMessages = dmMessages.slice(); if (window.ui) ui.render.all(); };
  ww.pool.addEventListener('publish-status', (e) => {
    const { id, ...send } = e.detail;
    const i = dmMessages.findIndex((m) => m.wrapId === id);
    if (i < 0) return;
    dmMessages[i] = { ...dmMessages[i], send };
    publish();
  });
  const patchFile = (id, patch) => {
    const i = dmMessages.findIndex((m) => m.id === id);
    if (i < 0 || !dmMessages[i].file) return;
    dmMessages[i] = { ...dmMessages[i], file: { ...dmMessages[i].file, ...patch } };
    publish();
  };
  const openFile = async (id, f) => {
    if (f.error) { patchFile(id, { state: 'failed', reason: f.error }); return; }
    try {
      const got = await ww.media.download(f.url, { maxBytes: ww.dmFile.MAX_DM_FILE_BYTES + 1024 });
      const plain = await ww.dmFile.decryptFile(got.bytes, f);
      const type = ww.dmFile.safeFileMime(f.type);
      patchFile(id, { state: 'ready', objectUrl: URL.createObjectURL(new Blob([plain], { type })), type, size: plain.length });
    } catch (e) {
      const reason = e && e.code ? e.message : 'could not download it (' + (e && e.message || 'network error') + ')';
      patchFile(id, { state: 'failed', reason });
      reportFailure('Could not open the file "' + f.name + '"', new Error(reason));
      if (window.ui && window.ui.showToast) window.ui.showToast('Could not open "' + f.name + '": ' + reason, 5000, 'error');
    }
  };
  const seenByPeer = {};
  const sentUpTo = {};
  const maybeSendReceipt = () => {
    const peer = state.activeDmPeer;
    if (!peer || !state.homeMode || document.visibilityState === 'hidden' || !window.nostrAccount || !window.nostrAccount.receiptsOn()) return;
    const latest = dmMessages.filter((m) => !m.mine && m.peer === peer).reduce((t, m) => Math.max(t, m.timestamp), 0);
    if (!latest || latest <= (sentUpTo[peer] || 0)) return;
    sentUpTo[peer] = latest;
    ww.ensureDM().sendReceipt(peer, latest / 1000).catch(() => { sentUpTo[peer] = 0; });
  };
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') maybeSendReceipt(); });
  window.dm = {
    seenUpTo: (peer) => seenByPeer[peer] || 0,
    maybeSendReceipt,
    get messages() { return dmMessages.slice(); },
    async send(peerPubkey, text) {
      if (!peerPubkey || !text?.trim()) return null;
      const ev = await ww.ensureDM().send(peerPubkey, text.trim());
      const send = ww.pool.publishStatus(ev.id);
      dmMessages.push({ id: ev.id, wrapId: ev.id, peer: peerPubkey, from: a.pubkey, text: text.trim(), timestamp: Date.now(), mine: true, pending: true, send: send ? (({ id, ...rest }) => rest)(send) : { state: 'pending', ok: 0, failed: 0, total: 0, failures: [] } });
      if (dmMessages.length > DM_MESSAGES_CAP) dmMessages = dmMessages.slice(dmMessages.length - DM_MESSAGES_CAP);
      publish();
      return ev;
    },
    async sendFile(peerPubkey, file, { onStage, onProgress, signal } = {}) {
      const stage = (s) => { if (onStage) onStage(s); };
      if (!peerPubkey) throw new Error('Pick a conversation first');
      if (!file || !file.size) throw new Error('that file is empty');
      file = await ww.media.prepare(file);
      if (file.size > ww.dmFile.MAX_DM_FILE_BYTES) throw new Error('"' + file.name + '" is ' + (file.size / 1048576).toFixed(1) + ' MB, the limit for a direct message file is 20 MB');
      stage('encrypting');
      const enc = await ww.dmFile.encryptFile(new Uint8Array(await file.arrayBuffer()));
      stage('uploading');
      const blob = new File([enc.cipher], 'encrypted.bin', { type: 'application/octet-stream' });
      const up = await ww.media.upload(blob, { onProgress, signal });
      if (signal && signal.aborted) throw Object.assign(new Error('upload cancelled'), { name: 'AbortError' });
      stage('sending');
      const type = file.type || 'application/octet-stream';
      const name = file.name || 'file';
      const ev = await ww.ensureDM().sendRumor(peerPubkey, { kind: ww.dmFile.DM_FILE_KIND, content: up.url, tags: ww.dmFile.buildFileRumorTags({ type, name, size: file.size, key: enc.key, nonce: enc.nonce, x: enc.x }) });
      const send = ww.pool.publishStatus(ev.id);
      const meta = { url: up.url, type: ww.dmFile.safeFileMime(type), name, size: file.size, key: enc.key, nonce: enc.nonce, x: enc.x, state: 'ready', objectUrl: URL.createObjectURL(new Blob([file], { type: ww.dmFile.safeFileMime(type) })) };
      dmMessages.push({ id: ev.id, wrapId: ev.id, peer: peerPubkey, from: a.pubkey, text: '', file: meta, timestamp: Date.now(), mine: true, pending: true, send: send ? (({ id, ...rest }) => rest)(send) : { state: 'pending', ok: 0, failed: 0, total: 0, failures: [] } });
      publish();
      return ev;
    },
    async sendFiles(peer, files, opts = {}) {
      const toast = (msg, ms, kind) => { if (window.ui && window.ui.showToast) window.ui.showToast(msg, ms, kind); };
      if (!peer) { toast('Pick a conversation before attaching a file', 3500, 'error'); throw new Error('no conversation'); }
      const labels = { encrypting: 'Encrypting', uploading: 'Uploading', sending: 'Sending' };
      for (const file of Array.from(files)) {
        try {
          await this.sendFile(peer, file, { onStage: (s) => toast(labels[s] + ' "' + file.name + '"\u2026', 2500, 'info'), onProgress: opts.onProgress, signal: opts.signal });
        } catch (e) {
          if (e && e.name === 'AbortError') throw e;
          reportFailure('Could not send "' + (file && file.name) + '"', e);
          toast('Could not send "' + (file && file.name) + '": ' + (e && e.message || 'unknown error'), 6000, 'error');
          throw e;
        }
      }
    },
    retry(id) {
      const m = dmMessages.find((x) => x.id === id);
      return !!(m && m.wrapId && ww.pool.retryPublish(m.wrapId));
    },
    reset() {
      try { ww.ensureDM().unsubscribe(); } catch {}
      dmSubId = null;
      dmMessages = [];
      state.dmMessages = [];
      if (window.ui) ui.render.all();
    },
    subscribeAll() {
      if (dmSubId || !a.pubkey) return dmSubId;
      let lastDecryptToast = 0;
      ww.ensureDM().addEventListener('error', (e) => {
        const d = e.detail || {};
        reportFailure('A direct message could not be read', new Error(d.error || d.code || 'unknown'));
        if (Date.now() - lastDecryptToast < 10000 || !window.ui || !window.ui.showToast) return;
        lastDecryptToast = Date.now();
        window.ui.showToast('A direct message to you could not be decrypted (' + (d.code === 'decrypt-failed' ? 'it was not encrypted for your key or is damaged' : d.error || d.code) + ')', 6000, 'error');
      });
      dmSubId = ww.ensureDM().subscribe(({ event, rumor, plaintext, peer }) => {
        if (rumor.kind === 7 && (rumor.tags || []).some((t) => t[0] === 't' && t[1] === 'zellous-read')) {
          const seen = Number(((rumor.tags || []).find((t) => t[0] === 'seen') || [])[1]) || 0;
          if (rumor.pubkey !== a.pubkey && seen * 1000 > (seenByPeer[rumor.pubkey] || 0)) { seenByPeer[rumor.pubkey] = seen * 1000; if (state.dmReadVersion !== undefined) state.dmReadVersion = (state.dmReadVersion || 0) + 1; }
          return;
        }
        const id = rumor.id || event.id;
        if (dmMessages.find(m => m.id === id)) return;
        const mine = rumor.pubkey === a.pubkey;
        if (!mine && window.nostrAccount && !window.nostrAccount.allowsDm(peer, new Set(dmMessages.filter((m) => m.mine).map((m) => m.peer)))) return;
        const parsedFile = ww.dmFile.parseFileRumor(rumor);
        const pending = mine ? dmMessages.find((m) => m.pending && m.peer === peer && (parsedFile ? m.file && m.file.url === parsedFile.url : m.text === plaintext)) : null;
        if (mine) dmMessages = dmMessages.filter((m) => m !== pending);
        if (parsedFile) {
          const fileMeta = pending && pending.file ? pending.file : { ...parsedFile, state: parsedFile.error ? 'failed' : 'loading', reason: parsedFile.error || '' };
          dmMessages.push({ id, peer, from: rumor.pubkey, text: '', file: fileMeta, timestamp: rumor.created_at * 1000, mine, ...(pending ? { wrapId: pending.wrapId, send: pending.send } : {}) });
          if (!pending) openFile(id, parsedFile);
        } else dmMessages.push({ id, peer, from: rumor.pubkey, text: plaintext, timestamp: rumor.created_at * 1000, mine, ...(pending ? { wrapId: pending.wrapId, send: pending.send } : {}) });
        dmMessages.sort((x, y) => x.timestamp - y.timestamp);
        if (!mine) notify({
          id,
          createdAt: rumor.created_at,
          title: 'Message from ' + ((window.chat && window.chat.resolveProfile(peer)) || peer.slice(0, 8)),
          body: parsedFile ? 'sent a file' : plaintext,
          onClick: () => { state.homeMode = true; state.currentServerId = null; state.activeDmPeer = peer; },
        });
        setTimeout(maybeSendReceipt, 400);
        if (dmMessages.length > DM_MESSAGES_CAP) dmMessages = dmMessages.slice(dmMessages.length - DM_MESSAGES_CAP);
        publish();
      });
      return dmSubId;
    }
  };
}
