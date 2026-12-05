import { reportFailure } from '../failure.js';

const wire = () => window.__zellous.wireweave;
const el = (tag, props = {}, ...children) => { const node = Object.assign(document.createElement(tag), props); node.append(...children.filter(Boolean)); return node; };
const rolesOfServer = (serverId) => [...wire().roles.policy.state(serverId).roles.values()].filter((r) => r.id !== 'everyone');
const roleNames = (serverId, ids) => ids.map((id) => rolesOfServer(serverId).find((r) => r.id === id)?.name || id).join(', ');
const WHY = { 'cannot-post': 'you cannot post here, so you cannot vote', role: 'your roles are not among those who vote here' };

// What the poll card shows beyond its counts, from this reader's point of view.
export const pollCard = (poll, tally, serverId, nameOf) => ({
  id: poll.id, question: poll.question, options: poll.options, counts: tally.counts, total: tally.total, mine: tally.mine,
  closed: tally.closed ? 'Closed by ' + nameOf(tally.closed.by) + '. This result is final.' : '',
  limit: tally.limit && serverId ? 'Only these roles vote: ' + roleNames(serverId, tally.limit) : '',
  refusal: tally.closed ? '' : WHY[tally.refusal] || '',
  mayClose: tally.mayClose, mayLimit: tally.mayLimit && !!serverId && rolesOfServer(serverId).length > 0,
});

export const pollPlace = (message, serverId, channelId, question) => (serverId && channelId ? { serverId, channelId, author: message.userId, question } : null);

export const closePoll = async (poll) => {
  const yes = await window.ui.confirm({ title: 'Close this poll?', message: '"' + poll.question + '": the result becomes final, and votes made after this are not counted.', confirmLabel: 'Close poll' });
  if (yes) await wire().polls.close(poll.id, poll.options.length);
};

export const limitPoll = (poll, serverId) => {
  const modal = el('div', { id: 'pollLimitModal', className: 'modal-overlay open' });
  const close = () => { window.ui.dialog.release(modal); modal.remove(); };
  const boxes = rolesOfServer(serverId).map((role) => {
    const box = el('input', { type: 'checkbox', value: role.id });
    return { box, node: el('label', { className: 'modal-hint' }, box, ' ' + role.name) };
  });
  const said = el('div', { className: 'modal-hint', id: 'pollLimitSaid' });
  said.setAttribute('role', 'alert');
  const keep = el('button', { type: 'button', className: 'modal-btn', textContent: 'Limit the poll' });
  const cancel = el('button', { type: 'button', className: 'modal-btn secondary', textContent: 'Cancel', onclick: close });
  keep.addEventListener('click', async () => {
    try {
      await wire().polls.limit(poll.id, boxes.filter((b) => b.box.checked).map((b) => b.box.value));
      close();
    } catch (e) { said.textContent = e.message.replace(/^Polls: /, ''); reportFailure('The poll could not be limited', e); }
  });
  modal.append(el('div', { className: 'modal-box modal-box-380' },
    el('div', { className: 'modal-title', textContent: 'Who may vote?' }),
    el('div', { className: 'modal-hint', textContent: 'Only people holding one of the ticked roles are counted. This cannot be changed afterwards.' }),
    ...boxes.map((b) => b.node), said,
    el('div', { className: 'modal-actions' }, cancel, keep)));
  document.body.appendChild(modal);
  window.ui.dialog.attach(modal, { onClose: close });
};
