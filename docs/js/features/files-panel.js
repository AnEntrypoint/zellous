import { reportFailure } from '../failure.js';
import { isSealed } from './private-channels.js';
import { trait } from '../modules/registry.js';
import { nameOf } from './audit-view.js';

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
const RISK = 'is a program, script or page that can do harm when opened. Zellous never opens it. Save it only if you trust whoever shared it.';

export const sizeText = (bytes) => (bytes < 1024 ? bytes + ' bytes' : bytes < 1048576 ? (bytes / 1024).toFixed(1) + ' KB' : (bytes / 1048576).toFixed(1) + ' MB');

export const holdsFiles = (channel) => !!channel && !!trait(channel.type, 'history');

export const filesRefusal = (serverId, channel) => (isSealed(channel) ? 'private' : wire().files.switchedOff(serverId, channel.id) ? 'off' : wire().files.refusal(serverId, channel.id));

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
  const adding = el('div', { className: 'modal-field' }, replacing, picker, folder, addButton);
  const closing = el('button', { type: 'button', id: 'filesClose', className: 'modal-btn secondary', textContent: 'Close' });
  const overlay = el('div', { id: 'filesPanel', className: 'modal-overlay open' }, el('div', { className: 'modal-box files-box' },
    el('div', { className: 'modal-title', textContent: 'Files in #' + channel.name }), note, total, list, adding, status, el('div', { className: 'modal-actions' }, closing)));
  document.body.append(overlay);

  let shown = [];
  let replaces = null;
  let drawing = false;
  let again = false;
  let closed = false;
  const say = (text) => { status.textContent = text; };
  const failed = (what, e) => { reportFailure(what, e); say(what + ': ' + (e.message || e)); };

  const fetched = async (file, row) => {
    say('Fetching ' + file.name + '\u2026');
    try {
      const bytes = await files.bytes(file);
      say('');
      return bytes;
    } catch (e) {
      say(e.message);
      if (e.code === 'gone' && !row.querySelector('.files-restore')) {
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
    if (!filesRefusal(serverId, channel)) bar.append(button('New version', () => { replaces = file; replacing.textContent = 'Adding a new version of ' + file.name + '.'; picker.click(); }, file.name));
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
      const off = why === 'private' || (why === 'off' && !ww.roles.policy.decide(serverId, ww.auth.pubkey, 'manage-messages').allow);
      note.textContent = why === 'private' ? 'Files are not built for private channels yet.' : why === 'off' ? SWITCHED_OFF : PUBLIC;
      adding.hidden = !!why;
      list.hidden = off;
      const refused = why && !['private', 'off'].includes(why) ? REFUSED[why] || 'You cannot add files here.' : '';
      if (refused) say(refused);
      else if (Object.values(REFUSED).includes(status.textContent)) say('');
      if (off) return;
      const open = await files.open(serverId, channel.id);
      shown = await files.read(serverId, channel.id, [...open.events.values()]);
      const key = JSON.stringify([why, open.loaded, shown.map((f) => [f.event.id, f.versions.map((v) => v.event.id), nameOf(f.author), files.mayRemove(serverId, channel.id, f)])]);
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
      total.textContent = 'Added on this server: ' + sum.files + (sum.files === 1 ? ' file, ' : ' files, ') + sizeText(sum.bytes) + '.';
    } catch (e) { reportFailure('Could not add up the files', e); }
  };

  let timer = null;
  const changed = () => { clearTimeout(timer); timer = setTimeout(() => { draw(); if (!closed) size(); }, 300); };
  function stop() {
    closed = true;
    clearTimeout(timer);
    files.removeEventListener('changed', changed);
    files.close(serverId, channel.id);
  }
  files.addEventListener('changed', changed);

  addButton.addEventListener('click', async () => {
    const file = picker.files[0];
    if (!file) return say('Choose a file first.');
    addButton.disabled = true;
    say('Uploading ' + file.name + '\u2026');
    try {
      await files.add({ serverId, channelId: channel.id, file, folder: replaces ? folder.value || replaces.folder : folder.value, replaces: replaces?.id || null });
      say('Added ' + file.name + '.');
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
