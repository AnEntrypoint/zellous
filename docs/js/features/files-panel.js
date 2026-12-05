import { reportFailure } from '../failure.js';
import { isSealed, sealedRefusal } from './private-channels.js';
import { trait } from '../modules/registry.js';
import { nameOf } from './audit-view.js';
import { connectStore, storeName, storesFor, warnedOf } from './file-stores.js';

const el = (tag, props = {}, ...children) => {
  const node = Object.assign(document.createElement(tag), props);
  node.append(...children.filter(Boolean));
  return node;
};
const hint = (text, id = '') => el('div', { className: 'modal-hint', textContent: text, ...(id ? { id } : {}) });
const button = (text, onClick, name = '') => {
  const node = el('button', { type: 'button', className: 'modal-btn secondary files-btn', textContent: text });
  if (name) node.setAttribute('aria-label', text + ' ' + name);
  node.addEventListener('click', onClick);
  return node;
};
const wire = () => window.__zellous.wireweave;

const PUBLIC = 'Anyone who reads relays can see these. The files sit on public file servers that nobody promises to keep. Removing takes a file out of this list; copies on file servers and on people\u2019s devices stay.';
const PRIVATE = 'Encrypted in this browser before upload: file servers get bytes they cannot read, and names, folders and keys travel only inside this channel\u2019s encrypted messages. Anyone who can read the channel can save a file and pass it on. Removing takes a file out of this list; the encrypted bytes and copies on people\u2019s devices stay. File stores are not used here.';
const REFUSED = {
  'not-signed-in': 'Sign in to add files.',
  'policy-unreadable': 'Most relays are not answering, so nothing is added and nothing new from others is listed.',
  'no-upload': 'You do not have permission to add files here.',
  'timed-out': 'You are timed out, so you cannot add files.',
  banned: 'You are banned here.',
  'banned-or-timed-out': 'You cannot add files here.',
  muted: 'You are muted here, so you cannot add files.',
  'not-admitted': 'You can add files once you have been let in.',
};
export const SWITCHED_OFF = 'Files are switched off for you in this channel: its permissions do not give you Upload files.';
const NOT_YET = /post the file in the channel first/;
// Deposits a store holds back until its admin lets them through, as far as this page was told.
const heldBack = new Set();
const RISK = 'is a program, script or page that can do harm when opened. Zellous never opens it. Save it only if you trust whoever shared it.';

export const sizeText = (bytes) => (bytes < 1024 ? bytes + ' bytes' : bytes < 1048576 ? (bytes / 1024).toFixed(1) + ' KB' : (bytes / 1048576).toFixed(1) + ' MB');

export const holdsFiles = (channel) => !!channel && !!trait(channel.type, 'history');

export const filesRefusal = (serverId, channel) => (wire().files.switchedOff(serverId, channel.id) ? 'off' : wire().files.refusal(serverId, channel.id));

const refusedText = (why) => (why.startsWith('private-') ? sealedRefusal(why.slice(8)) + '.' : REFUSED[why] || 'You cannot add files here.');

const save = (bytes, name) => {
  const url = URL.createObjectURL(new Blob([bytes], { type: 'application/octet-stream' }));
  el('a', { href: url, download: name }).click();
  setTimeout(() => URL.revokeObjectURL(url), 60000);
};

export function showFiles(serverId, channel) {
  const ww = wire();
  const files = ww.files;
  document.getElementById('filesPanel')?.remove();
  const status = hint('', 'filesStatus');
  status.setAttribute('role', 'status');
  const note = hint('', 'filesNote');
  const total = hint('', 'filesTotal');
  const list = el('div', { id: 'filesList', className: 'files-list' });
  const picker = el('input', { type: 'file', id: 'filesPick', className: 'modal-input' });
  picker.setAttribute('aria-label', 'File to add');
  const folder = el('input', { type: 'text', id: 'filesFolder', className: 'modal-input', maxLength: 200, placeholder: 'Folder (optional), such as notes/2026', autocomplete: 'off' });
  folder.setAttribute('aria-label', 'Folder');
  const replacing = hint('', 'filesReplacing');
  const addButton = el('button', { type: 'button', id: 'filesAdd', className: 'modal-btn', textContent: 'Add file' });
  const where = el('select', { id: 'filesWhere', className: 'modal-input', hidden: true });
  where.setAttribute('aria-label', 'Where to put it');
  const adding = el('div', { className: 'modal-field' }, replacing, picker, folder, where, addButton);
  const closing = el('button', { type: 'button', id: 'filesClose', className: 'modal-btn secondary', textContent: 'Close' });
  const overlay = el('div', { id: 'filesPanel', className: 'modal-overlay open' }, el('div', { className: 'modal-box files-box' },
    el('div', { className: 'modal-title', textContent: 'Files in #' + channel.name }), note, total, list, adding, status, el('div', { className: 'modal-actions' }, closing)));
  document.body.append(overlay);

  let shown = [];
  let said = '';
  let replaces = null;
  let drawing = false;
  let again = false;
  let closed = false;
  const say = (text) => { status.textContent = text; };
  const failed = (what, e) => { reportFailure(what, e); say(what + ': ' + (e.message || e)); };

  const withStore = async (key, task) => {
    const guest = await connectStore(serverId, key);
    try { return await task(guest); } finally { guest.leave(); }
  };

  // Public addresses first; then a store that keeps it and may give it to this person.
  const bytesOf = async (file) => {
    let failure = null;
    if (file.urls.length) {
      try { return await files.bytes(file); } catch (e) { failure = e; }
    }
    for (const store of storesFor(serverId, channel.id).filter((s) => file.stores.includes(s.key))) {
      if (!await warnedOf(store.key, store.name)) continue;
      say('Asking the store ' + store.name + ' for ' + file.name + '\u2026');
      try { return await withStore(store.key, (guest) => guest.fetch({ channel: channel.id, sha256: file.sha256, size: file.size })); } catch (e) { failure = new Error('The store ' + store.name + ' did not give it: ' + e.message); }
    }
    throw failure || Object.assign(new Error('It is kept in a store you cannot reach from here'), { code: 'gone' });
  };

  const deposit = async (key, file, bytes) => {
    const name = storeName(serverId, key);
    say('Sending ' + file.name + ' to the store ' + name + '\u2026');
    const done = await withStore(key, async (guest) => {
      if (!guest.welcome.deposit.includes(channel.id)) throw new Error('the store takes no deposits from you here');
      // The record may still be on its way to the relays the store reads.
      for (let attempt = 1; ; attempt++) {
        try { return await guest.deposit({ channel: channel.id, file: file.id, sha256: file.sha256, bytes }); } catch (e) {
          if (attempt >= 4 || !NOT_YET.test(e.message)) throw e;
          await new Promise((resolve) => setTimeout(resolve, 1500));
        }
      }
    });
    if (done.held) heldBack.add(key + ' ' + file.sha256);
    else heldBack.delete(key + ' ' + file.sha256);
    say(done.held ? 'The store ' + name + ' has it, waiting for its admin before anyone can fetch it.' : 'The store ' + name + ' keeps a copy.');
    return done;
  };

  // A store that still has a file in its index takes the bytes again and does not write them, also when its copy is gone.
  const givenBack = async (key, file) => {
    const name = storeName(serverId, key);
    say('Checking that the store ' + name + ' gives it back\u2026');
    try { await withStore(key, (guest) => guest.fetch({ channel: channel.id, sha256: file.sha256, size: file.size })); } catch (e) {
      if (!/not available/.test(e.message)) throw new Error('The store ' + name + ' took it but could not be asked for it again: ' + e.message);
      const caps = window.__zellous.capabilities;
      throw new Error('The store ' + name + ' says it has it but does not give it back: its copy there is damaged or gone. Its admin can put it back at that computer, with the path of the file in place of FILE: ' + caps.SHARESIES_RUN_COMMAND + ' store add FILE');
    }
  };

  const keepIn = async (store, file, row) => {
    row.querySelector('.files-resend')?.parentElement.remove();
    if (!await warnedOf(store.key, store.name)) return say('Nothing was sent.');
    const send = async (bytes) => {
      const listed = file.stores.includes(store.key);
      const done = await deposit(store.key, file, bytes);
      if (!listed) await files.keep(serverId, channel.id, file, store.key);
      else if (!done.held) { await givenBack(store.key, file); say('The store ' + store.name + ' keeps a copy.'); }
    };
    const refused = (e) => { failed('The store did not take ' + file.name, e); row.querySelectorAll('button').forEach((b) => { b.disabled = false; }); };
    let bytes;
    try { bytes = new Uint8Array(await bytesOf(file)); } catch (e) { say(e.message); return askForCopy(store, file, row, send, refused); }
    try { await send(bytes); } catch (e) { refused(e); }
  };

  // Nothing still holds it: the person who added it may have it. It goes to the store they asked for and nowhere else.
  const askForCopy = (store, file, row, send, refused) => {
    const copy = el('input', { type: 'file', className: 'modal-input files-resend' });
    copy.setAttribute('aria-label', 'Your copy of ' + file.name + ' for ' + store.name);
    const asking = el('div', { className: 'modal-field' }, hint('If you still have this file, choose it to send it to ' + store.name + '.'), copy);
    copy.addEventListener('change', async () => {
      if (!copy.files[0]) return;
      try { await send(new Uint8Array(await (await files.listedCopy(file, copy.files[0])).arrayBuffer())); asking.remove(); } catch (e) { refused(e); copy.value = ''; }
    });
    row.append(asking);
  };

  const fetched = async (file, row) => {
    say('Fetching ' + file.name + '\u2026');
    try {
      const bytes = await bytesOf(file);
      say('');
      return bytes;
    } catch (e) {
      say(e.message);
      if (e.code === 'gone' && file.urls.length && !row.querySelector('.files-restore')) {
        const copy = el('input', { type: 'file', className: 'modal-input files-restore' });
        copy.setAttribute('aria-label', 'Your copy of ' + file.name);
        copy.addEventListener('change', async () => {
          if (!copy.files[0]) return;
          say('Uploading your copy\u2026');
          try { await files.restore(file, copy.files[0]); say('Your copy is back on a file server.'); copy.remove(); } catch (err) { failed('Could not put it back', err); }
        });
        row.append(hint('If you still have this file, choose it to upload it again.'), copy);
      }
      return null;
    }
  };

  const actionsFor = (file, row, old = false) => {
    const bar = el('div', { className: 'files-actions' });
    bar.append(button('Save', async () => {
      if (files.isRisky(file.name, file.type) && !await window.ui.confirm({ danger: true, title: 'Save ' + file.name + '?', message: file.name + ' ' + RISK, confirmLabel: 'Save anyway' })) return say('Not saved.');
      const bytes = await fetched(file, row);
      if (bytes) { save(bytes, file.name); say('Saved ' + file.name + '.'); }
    }, file.name));
    const picture = files.renderType(file.name, file.type);
    if (picture) bar.append(button('Show', async () => {
      const bytes = await fetched(file, row);
      if (!bytes) return;
      row.querySelector('img')?.remove();
      row.append(el('img', { className: 'files-preview', alt: file.name, src: URL.createObjectURL(new Blob([bytes], { type: picture })) }));
    }, file.name));
    if (old) return bar;
    if (!filesRefusal(serverId, channel)) bar.append(button('New version', () => {
      replaces = file;
      replacing.textContent = 'Adding a new version of ' + file.name + '.';
      const kept = [...where.options].map((o) => o.value).find((value) => value === (file.urls.length ? '' : 'only:') + file.stores[0]);
      if (kept) where.value = kept;
      picker.click();
    }, file.name));
    if (file.author === ww.auth.pubkey && !filesRefusal(serverId, channel)) {
      for (const store of isSealed(channel) ? [] : storesFor(serverId, channel.id).filter((s) => s.mayTake)) {
        const send = button((file.stores.includes(store.key) ? 'Send again to ' : 'Keep a copy in ') + store.name, async () => { send.disabled = true; await keepIn(store, file, row); send.disabled = false; }, file.name);
        send.classList.add('files-keep');
        bar.append(send);
      }
    }
    if (file.author === ww.auth.pubkey && !filesRefusal(serverId, channel)) bar.append(button('Rename', () => {
      if (row.querySelector('.files-rename')) return;
      const input = el('input', { type: 'text', className: 'modal-input', value: file.name, maxLength: 200 });
      input.setAttribute('aria-label', 'New name');
      const keep = button('Save name', async () => { try { await files.rename(serverId, channel.id, file, input.value); say('Renamed.'); } catch (e) { failed('Could not rename it', e); } });
      row.append(el('div', { className: 'files-rename' }, input, keep));
      input.focus();
    }, file.name));
    if (files.mayRemove(serverId, channel.id, file)) bar.append(button('Remove', async () => {
      if (!await window.ui.confirm({ danger: true, title: 'Remove ' + file.name + '?', message: 'It leaves this list. Copies on file servers and on people\u2019s devices stay.', confirmLabel: 'Remove' })) return;
      try { await files.remove(serverId, channel.id, file); say('Removed from the list.'); } catch (e) { failed('Could not remove it', e); }
    }, file.name));
    return bar;
  };

  const rowFor = (file, old = false) => {
    const row = el('div', { className: 'files-row' });
    row.dataset.name = file.name;
    row.append(el('bdi', { className: 'files-name', textContent: file.name }),
      hint(sizeText(file.size) + ' \u00b7 added by ' + nameOf(file.author) + ' \u00b7 ' + new Date(file.at * 1000).toLocaleDateString()));
    if (files.isRisky(file.name, file.type)) row.append(hint('Can do harm when opened'));
    if (file.stores.length) {
      const kept = file.stores.map((key) => storeName(serverId, key) + (heldBack.has(key + ' ' + file.sha256) ? ' (waiting for its admin)' : ''));
      const note = hint('Kept by ' + kept.join(', ') + (file.urls.length ? '' : '. Not on any public file server.'));
      note.classList.add('files-kept');
      row.append(note);
    }
    row.append(actionsFor(file, row, old));
    if (!old && file.versions.length) {
      const earlier = el('details', {}, el('summary', { textContent: 'Earlier versions (' + file.versions.length + ')' }), ...file.versions.map((v) => rowFor(v, true)));
      row.append(earlier);
    }
    return row;
  };

  // Rows are rebuilt only when what they show changes, so an open rename box or picture is not thrown away.
  let drawn = '';
  const draw = async () => {
    if (closed) return;
    if (!overlay.isConnected) return stop();
    if (drawing) { again = true; return; }
    drawing = true;
    try {
      const why = filesRefusal(serverId, channel);
      const off = why === 'off' && !ww.roles.policy.decide(serverId, ww.auth.pubkey, 'manage-messages').allow;
      note.textContent = why === 'off' ? SWITCHED_OFF : isSealed(channel) ? PRIVATE : PUBLIC;
      adding.hidden = !!why;
      list.hidden = off;
      const refused = why && why !== 'off' ? refusedText(why) : '';
      if (refused) { say(refused); said = refused; } else if (said && status.textContent === said) say('');
      if (off) return;
      const takers = isSealed(channel) ? [] : storesFor(serverId, channel.id).filter((s) => s.mayTake);
      const places = [['', 'Put it on public file servers'], ...takers.flatMap((s) => [[s.key, 'Public file servers, and a copy in the store ' + s.name], ['only:' + s.key, 'Only the store ' + s.name]])];
      if (places.map((p) => p[0]).join() !== [...where.options].map((o) => o.value).join()) {
        const chosen = where.value;
        where.replaceChildren(...places.map(([value, textContent]) => el('option', { value, textContent })));
        if (places.some((p) => p[0] === chosen)) where.value = chosen;
      }
      where.hidden = !takers.length;
      const open = await files.open(serverId, channel.id);
      shown = await files.read(serverId, channel.id, [...open.events.values()]);
      const key = JSON.stringify([why, open.loaded, places.map((p) => p[1]), [...heldBack], shown.map((f) => [f.event.id, f.stores.map((s) => storeName(serverId, s)), f.versions.map((v) => v.event.id), nameOf(f.author), files.mayRemove(serverId, channel.id, f)])]);
      if (key === drawn) return;
      drawn = key;
      const folders = [...new Set(shown.map((f) => f.folder))].sort();
      list.replaceChildren(...folders.flatMap((name) => [name ? el('div', { className: 'modal-label files-folder', textContent: name + '/' }) : null, ...shown.filter((f) => f.folder === name).map((f) => rowFor(f))]).filter(Boolean));
      if (!shown.length) list.replaceChildren(hint(open.loaded ? 'No files yet.' : 'Reading the list\u2026', 'filesEmpty'));
    } catch (e) {
      failed('Could not read the files', e);
    } finally {
      drawing = false;
      if (again) { again = false; draw(); }
    }
  };

  const size = async () => {
    if (!['manage-server', 'manage-messages'].some((bit) => ww.roles.policy.decide(serverId, ww.auth.pubkey, bit).allow)) return;
    const channels = (window.state.channels || []).filter((c) => !isSealed(c)).map((c) => c.id);
    try {
      const sum = await files.serverTotal(serverId, channels);
      const apart = (window.state.channels || []).some(isSealed) ? ' Private channels are not counted.' : '';
      total.textContent = 'Added on this server: ' + sum.files + (sum.files === 1 ? ' file, ' : ' files, ') + sizeText(sum.bytes) + '.' + apart;
    } catch (e) { reportFailure('Could not add up the files', e); }
  };

  let timer = null;
  const changed = () => { clearTimeout(timer); timer = setTimeout(() => { draw(); if (!closed) size(); }, 300); };
  const policyChanged = (e) => { if (e.detail.serverId === serverId) changed(); };
  function stop() {
    closed = true;
    clearTimeout(timer);
    ww.roles.policy.removeEventListener('updated', policyChanged);
    files.removeEventListener('changed', changed);
    files.close(serverId, channel.id);
  }
  files.addEventListener('changed', changed);
  ww.roles.policy.addEventListener('updated', policyChanged);

  addButton.addEventListener('click', async () => {
    const file = picker.files[0];
    if (!file) return say('Choose a file first.');
    const only = where.value.startsWith('only:');
    const store = (!isSealed(channel) && storesFor(serverId, channel.id).find((s) => s.mayTake && s.key === where.value.replace('only:', ''))) || null;
    if (store && !await warnedOf(store.key, store.name)) return say('Nothing was added.');
    addButton.disabled = true;
    say((only ? 'Listing ' : 'Uploading ') + file.name + '\u2026');
    try {
      if (store && file.size > store.grant.perFile) throw new Error('that file is over what the store takes in one file');
      const sending = await files.media.prepare(file);
      const record = await files.add({ serverId, channelId: channel.id, file: sending, folder: replaces ? folder.value || replaces.folder : folder.value, replaces: replaces?.id || null, stores: store ? [store.key] : [], publicCopy: !only });
      say('Added ' + file.name + '.');
      if (store) {
        const listed = { ...JSON.parse(record.content), id: record.tags.find((t) => t[0] === 'd')[1].split(':').pop(), author: record.pubkey, versions: [] };
        try { await deposit(store.key, listed, new Uint8Array(await sending.arrayBuffer())); } catch (e) {
          // A file listed only on a store that never got it would be a name with nothing behind it.
          if (only) await files.remove(serverId, channel.id, listed);
          throw new Error((only ? 'it is not listed, because the store did not take it: ' : 'it is added, but the store did not take it: ') + e.message);
        }
      }
      picker.value = '';
      replaces = null;
      replacing.textContent = '';
    } catch (e) { failed('Could not add the file', e); }
    addButton.disabled = false;
  });

  const dismiss = () => { stop(); overlay.remove(); };
  closing.addEventListener('click', dismiss);
  window.ui.dialog.attach(overlay, { onClose: dismiss });
  draw();
  size();
}
