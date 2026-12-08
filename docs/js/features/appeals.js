import { reportFailure } from '../failure.js';
import { el, nameOf } from './report-queue.js';

const wire = () => (window.__zellous && window.__zellous.wireweave) || null;
const when = (seconds) => new Date(seconds * 1000).toLocaleString();
const KIND = { ban: 'ban', timeout: 'timeout' };

export const mayAnswerAppeals = (serverId) => {
  const ww = wire();
  if (!ww || !ww.appeals || !ww.auth.pubkey || !serverId) return false;
  const state = ww.roles.policy.state(serverId);
  const me = ww.auth.pubkey;
  return me === state.owner || ['ban', 'timeout'].some((bit) => ww.roles.policy.decide(serverId, me, bit).allow);
};

const dialog = (id, title, ...body) => {
  document.getElementById(id)?.remove();
  const close = el('button', { type: 'button', className: 'modal-btn secondary', textContent: 'Close' });
  const actions = el('div', { className: 'modal-actions' }, close);
  const modal = el('div', { id, className: 'modal-overlay open' }, el('div', { className: 'modal-box modal-box-520' }, el('div', { className: 'modal-title', textContent: title }), ...body, actions));
  document.body.appendChild(modal);
  window.ui.dialog.attach(modal);
  const shut = () => modal.remove();
  close.addEventListener('click', shut);
  modal.addEventListener('click', (e) => { if (e.target === modal) shut(); });
  return { modal, actions, shut };
};

const button = (label, fn, quiet) => {
  const node = el('button', { type: 'button', className: quiet ? 'modal-btn secondary' : 'modal-btn', textContent: label });
  node.addEventListener('click', async () => {
    node.disabled = true;
    try { await fn(); } catch (e) { reportFailure('Appeal: ' + label, e); window.ui.showToast(label + ' failed: ' + (e && e.message || 'unknown error'), 5000, 'error'); }
    node.disabled = false;
  });
  return node;
};
const hint = (textContent) => el('div', { className: 'modal-hint', textContent });

export async function showAppeal(serverId) {
  const ww = wire();
  const mine = ww.appeals.mine(serverId);
  if (!mine) return;
  const what = 'Your ' + KIND[mine.action.type] + ' of ' + when(mine.action.at) + ', by ' + nameOf(mine.action.by) + '.';
  if (mine.answer) {
    const note = mine.answer.box ? await ww.appeals.open(mine.answer.by, mine.answer.box).catch((e) => { reportFailure('The note could not be opened', e); return ''; }) : '';
    dialog('appealModal', 'Appeal ' + mine.answer.answer, hint(what), hint('Answered by ' + nameOf(mine.answer.by) + ' on ' + when(mine.answer.at) + '.'), el('div', { id: 'appealNote', className: 'modal-field', textContent: note }));
    return;
  }
  const text = el('textarea', { id: 'appealText', className: 'modal-input', maxLength: 600, rows: 5, ariaLabel: 'Your appeal' });
  const readers = mine.readers;
  if (mine.appeal) {
    const reader = readers.find((p) => mine.appeal.boxes[p]);
    if (reader) text.value = await ww.appeals.open(reader, mine.appeal.boxes[reader]).catch((e) => { reportFailure('Your earlier text could not be opened', e); return ''; });
  }
  const open = dialog('appealModal', 'Appeal',
    hint(what),
    ...(mine.appeal ? [hint('Sent. You can appeal this once. Until it is answered you may correct the text.')] : []),
    text,
    hint('Only these people can read it: ' + readers.map(nameOf).join(', ') + '. Anyone can see that you appealed.' + (ww.auth.privkey ? '' : ' Your signer may ask ' + readers.length + ' times to encrypt.')));
  open.actions.append(button(mine.appeal ? 'Send again' : 'Send appeal', async () => {
    await ww.appeals.send(serverId, text.value);
    window.ui.showToast('Sent. You can appeal this once.', 4000, 'info');
    open.shut();
  }));
}

export function showAppealQueue(serverId) {
  const ww = wire();
  ww.appeals.subscribe(serverId);
  const list = el('div', { id: 'appealQueueList', className: 'modal-field' });
  const { modal } = dialog('appealQueueModal', 'Appeals', hint('From people banned or timed out here. Accepting lifts the action. The note is readable only by the person.'), list);
  const texts = new Map();
  const row = (item) => {
    const { action, appeal } = item;
    const box = appeal.boxes[ww.auth.pubkey];
    const said = el('details', { className: 'modal-field' });
    const key = action.id + ':' + appeal.at;
    const fill = (words) => said.replaceChildren(el('summary', { textContent: words.split('\n')[0].slice(0, 80) }), el('div', { textContent: words }));
    if (!box) fill('Sent before you could read it.');
    else if (texts.has(key)) fill(texts.get(key));
    else ww.appeals.open(appeal.by, box).then((words) => { texts.set(key, String(words).slice(0, 600)); fill(texts.get(key)); }, (e) => { reportFailure('An appeal could not be opened', e); fill('The text could not be opened.'); });
    const history = ww.roles.policy.state(serverId).actions.filter((a) => a.target === action.target).slice(0, 6).map((a) => a.action + ' by ' + nameOf(a.by) + ', ' + when(a.at));
    const note = el('input', { className: 'modal-input', maxLength: 300, placeholder: 'Note to them (optional)', ariaLabel: 'Note to the person' });
    const decide = (accept) => async () => { await ww.appeals.answer(serverId, item, accept, note.value); draw(); };
    const node = el('div', { className: 'modal-field' },
      el('div', { className: 'modal-label', textContent: nameOf(action.target) + ': ' + KIND[action.type] + ' by ' + nameOf(action.by) + ', ' + when(action.at) }),
      said,
      hint('History here: ' + history.join(' · ')),
      note,
      el('div', { className: 'modal-actions' }, button('Accept and lift', decide(true)), button('Decline', decide(false), true)));
    node.dataset.target = action.target;
    return node;
  };
  let drawn = '';
  function draw() {
    const items = ww.appeals.queue(serverId);
    const key = JSON.stringify(items.map((i) => [i.action.id, i.appeal.at]));
    if (key === drawn) return;
    drawn = key;
    list.replaceChildren(...items.map(row));
    if (!items.length) list.textContent = 'Nothing is waiting.';
  }
  const changed = () => { if (!modal.isConnected) ww.appeals.removeEventListener('updated', changed); else draw(); };
  ww.appeals.addEventListener('updated', changed);
  draw();
}
