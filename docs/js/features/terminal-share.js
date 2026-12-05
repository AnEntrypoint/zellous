import { reportFailure } from '../failure.js';
import { commandNotes } from './sharesies-command.js';

const WORDS_URL = new URL('../../vendor/bip39-english-2.4.0.mjs', import.meta.url).href;
const HOURS = [1, 8, 24];
const MARGIN_S = 30;

const el = (tag, props = {}, ...children) => {
  const node = Object.assign(document.createElement(tag), props);
  node.append(...children.filter(Boolean));
  return node;
};
const hint = (text, id = '') => el('div', { className: 'modal-hint', textContent: text, ...(id ? { id } : {}) });
const button = (text, secondary = false, id = '') => el('button', { type: 'button', className: 'modal-btn' + (secondary ? ' secondary' : ''), textContent: text, ...(id ? { id } : {}) });
const wireweave = () => window.__zellous.wireweave;
const shortKey = (pubkey) => window.NostrTools.nip19.npubEncode(pubkey).slice(0, 16);
const nameOf = (pubkey) => (window.chat && window.chat.resolveProfile ? window.chat.resolveProfile(pubkey) + ' (' + shortKey(pubkey) + ')' : shortKey(pubkey));

const mayHost = (cap, serverId, channelId) => {
  const ww = wireweave();
  return !!ww && !!ww.auth.pubkey && ww.roles.policy.decide(serverId, ww.auth.pubkey, 'cap-host:' + cap, { channel: channelId }).allow;
};
export const canShareTerminal = (serverId, channelId) => mayHost('terminal', serverId, channelId);

const adminsOf = (serverId) => [...wireweave().roles.policy.state(serverId).members].filter(([pubkey, roles]) => roles.includes('admin') && pubkey !== wireweave().auth.pubkey).map(([pubkey]) => pubkey);

const plain = (text) => String(text || '').replace(/[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u2028-\u202e\u2066-\u2069]/g, '').slice(0, 80);

const forwardRule = (offer) => (offer.scopes.includes('full')
  ? { offered: true, danger: true, note: 'The app sees every request as coming from that computer. With full use, the people you name can change whatever the app lets a local user change.' }
  : { offered: false, note: 'The program offered reading only. The app still sees every request as coming from that computer.' });

export const uncontained = (sandbox) => {
  if (!sandbox) return 'The program did not report how it is contained.';
  if (sandbox.active && sandbox.kind === 'firejail') return 'The program uses firejail, which let a guest out of it in sharesies 2.0.0 to 2.0.12.';
  if (sandbox.active) return 'The program reports a sandbox (' + plain(sandbox.kind || 'unnamed') + ') that is not shown to hold: only bubblewrap and docker on Linux, from sharesies 2.0.13, are.';
  return 'The program is not in a sandbox, and nobody at that computer confirmed that typing may run there without one.';
};
export const TYPE_HOW = 'To let people type, share again from the release named in the command (2.0.13 or later): with --input --sandbox on Linux, which uses bubblewrap or docker, or on any computer with --input --danger-shell and no sandbox, accepting that they act as you there.';

const inputRule = (offer, sandbox) => {
  const caps = window.__zellous.capabilities;
  if (!offer.scopes.includes('input')) return { offered: false, note: 'The program offered viewing only.' };
  if (caps.isContained(sandbox)) return { offered: true, note: 'The program runs in a sandbox (' + sandbox.kind + ').' };
  if (caps.isDangerConfirmed(sandbox)) return { offered: true, danger: true, note: 'Danger: this program is not sandboxed. Whoever you let type acts as you: that computer runs what they type. You confirmed this at the terminal.' };
  return { offered: false, danger: true, note: uncontained(sandbox) + ' People can only watch. ' + TYPE_HOW };
};

export function showShareTerminal(serverId, channelId, channelName) {
  document.getElementById('shareTerminalModal')?.remove();
  const ww = wireweave();
  const caps = window.__zellous.capabilities;
  const body = el('div', { className: 'modal-field' });
  const status = hint('Preparing a pairing code...', 'pairStatus');
  status.setAttribute('role', 'status');
  const actions = el('div', { className: 'modal-actions' });
  const title = el('div', { className: 'modal-title', id: 'pairTitle', textContent: 'Share a terminal in #' + channelName });
  const modal = el('div', { id: 'shareTerminalModal', className: 'modal-overlay open' },
    el('div', { className: 'modal-box modal-box-520' }, title, body, status, actions));
  document.body.appendChild(modal);
  window.ui.dialog.attach(modal);

  let listening = '';
  let timer = null;
  const stop = () => {
    if (listening) ww.pool.unsubscribe(listening);
    listening = '';
    clearInterval(timer);
  };
  const close = () => { stop(); modal.remove(); };
  const closer = (text = 'Cancel') => { const b = button(text, true, 'pairClose'); b.addEventListener('click', close); return b; };
  modal.addEventListener('click', (e) => { if (e.target === modal) close(); });
  const fail = (what, e) => { reportFailure(what, e); status.textContent = what + ': ' + (e && e.message || 'unknown error'); };

  const publish = async (template) => {
    const signed = await ww.auth.sign(template);
    ww.pool.publish(signed);
    return signed;
  };

  const shared = (template, forward) => {
    body.replaceChildren(hint('The share is signed. Your terminal says it was accepted. Nobody can ' + (forward ? 'use it' : 'watch') + ' until you give them access: close this and press Access on the share bar in the channel.', 'pairNext'));
    status.textContent = 'Shared.';
    const end = button('End share', false, 'pairEnd');
    end.addEventListener('click', async () => {
      end.disabled = true;
      try {
        await publish({ ...template, created_at: Math.max(Math.floor(Date.now() / 1000), template.created_at + 1), content: JSON.stringify({ ...JSON.parse(template.content), revoked: true }) });
        status.textContent = 'The share has ended.';
        body.replaceChildren();
        actions.replaceChildren(closer('Close'));
      } catch (e) { end.disabled = false; fail('Could not end the share', e); }
    });
    actions.replaceChildren(closer('Close'), end);
  };

  const confirm = (pairing, answer) => {
    const { offer, sandbox, fingerprint } = answer;
    const forward = offer.cap === 'forward';
    const rule = forward ? forwardRule(offer) : inputRule(offer, sandbox);
    const named = plain(offer.label);
    if (forward) title.textContent = 'Share a local web app in #' + channelName;
    const admins = adminsOf(serverId);
    const typing = el('input', { type: 'checkbox', id: 'pairTyping', disabled: !rule.offered });
    const hours = el('select', { className: 'modal-input', id: 'pairHours', ariaLabel: 'How long the share may last' }, ...HOURS.map((h) => el('option', { value: String(h), textContent: h === 1 ? '1 hour' : h + ' hours' })));
    body.replaceChildren(...[
      hint('A program answered your code. Continue only if your terminal shows the same six words.'),
      el('div', { className: 'modal-title', id: 'pairWords', textContent: fingerprint.join(' ') }),
      hint(forward ? 'Web app: ' + (named && named !== 'port ' + offer.port ? named + ', ' : '') + 'port ' + offer.port + ' on your computer' : 'Program: ' + (named || 'unnamed'), 'pairProgram'),
      el('div', { className: rule.danger ? 'modal-error' : 'modal-hint', id: 'pairSandbox', textContent: rule.note }),
      forward && !rule.offered ? null : el('label', { className: 'modal-hint' }, typing, forward ? ' Allow full use (each person also needs your yes at the computer)' : ' Allow typing (each person also needs your yes at the terminal)'),
      el('div', { className: 'modal-field' }, el('label', { className: 'modal-label', textContent: 'Lasts at most' }), hours),
      hint(admins.length ? 'Server admins who may give people viewing access: ' + admins.map(nameOf).join(', ') : 'Only you can give people access: the server has no other admin.', 'pairAdmins'),
      hint('Anyone reading the relays can see that this share exists, ' + (forward ? 'the app’s name and port' : 'the program’s name') + ' and who was given access. ' + (forward ? 'They cannot reach the app. The page that lets someone you allow open it is not available yet.' : 'They cannot see the screen. Someone who joins sees what is already on it.'), 'pairPublic')].filter(Boolean));
    status.textContent = 'Check the words, then share.';
    const share = button('The words match: share', false, 'pairConfirm');
    share.addEventListener('click', async () => {
      share.disabled = true;
      try {
        const now = Date.now();
        const scopes = offer.scopes.filter((s) => s === caps.CAPS[offer.cap].weak || (typing.checked && rule.offered));
        const template = caps.delegationFor({ answer, pairing, server: serverId, channel: channelId, scopes, admins, relays: ww.pool.urls, exp: Math.floor(now / 1000) + Number(hours.value) * 3600 - MARGIN_S, now });
        if (!mayHost(offer.cap, serverId, channelId)) throw new Error('You may not share ' + (forward ? 'a web app' : 'a terminal') + ' here');
        await publish(template);
        stop();
        shared(template, forward);
      } catch (e) { share.disabled = false; fail('Could not share', e); }
    });
    actions.replaceChildren(closer(), share);
  };

  // The program may seal its name and sandbox report to us once we have said, under this pairing, that we can open them.
  const opener = () => {
    const nip44 = window.NostrTools.nip44;
    if (ww.auth.privkey) return async (from, box) => nip44.v2.decrypt(box, nip44.v2.utils.getConversationKey(ww.auth.privkey, from));
    const ext = ww.auth.getExtension && ww.auth.getExtension();
    return typeof ext?.nip44?.decrypt === 'function' ? (from, box) => ext.nip44.decrypt(from, box) : null;
  };

  const begin = async () => {
    const { wordlist } = await import(WORDS_URL);
    const pairing = await caps.createPairing({ user: ww.auth.pubkey, relays: ww.pool.urls, now: Date.now(), encodeBytes: window.NostrTools.nip19.encodeBytes });
    const open = opener();
    if (open) await publish(caps.pairOpensFor({ pairing, now: Date.now() })).catch((e) => reportFailure('Could not say that the program may seal its answer', e));
    if (!modal.isConnected) return;
    const command = el('input', { className: 'modal-input modal-input-code', id: 'pairCommand', readOnly: true, ariaLabel: 'Command to run on the machine you share', value: caps.SHARESIES_RUN_COMMAND + ' --pair ' + pairing.code + ' bash' });
    const copy = button('Copy command', false, 'pairCopy');
    copy.addEventListener('click', () => navigator.clipboard.writeText(command.value).then(() => { copy.textContent = 'Copied'; }, (e) => fail('Could not copy', e)));
    body.replaceChildren(hint('Run this yourself on the machine you want to share. Replace bash with the program to share, or with --forward and a port number to share a web app that runs there. As printed, people can only watch; to let people type, add --input --sandbox before bash on Linux, which uses bubblewrap or docker, or --input --danger-shell to let them type without a sandbox, acting as you. Never run a pairing command that someone sent you.'), command, copy, commandNotes(command.value));
    status.textContent = 'Waiting for your terminal. The code works for 5 minutes.';
    actions.replaceChildren(closer());
    const answers = new Map();
    let settling = null;
    let settled = false;
    const burn = (text) => { stop(); clearTimeout(settling); body.replaceChildren(); status.textContent = text; actions.replaceChildren(closer('Close')); };
    listening = 'zpair-' + pairing.id.slice(0, 24);
    ww.pool.subscribe(listening, caps.pairFilters(pairing), async (event) => {
      try {
        const { answer } = await caps.readPairAnswer(event, pairing, { now: Date.now(), verify: window.NostrTools.verifyEvent, words: wordlist, open });
        if (!answer || !listening) return;
        answers.set(answer.offer.host, answer);
        if (answers.size > 1) { burn('Someone else has your pairing code: two different programs answered. Close this and start again.'); return; }
        if (settling) return;
        status.textContent = 'A program answered. Checking that it is the only one...';
        settling = setTimeout(() => { if (!listening || !modal.isConnected) return; settled = true; confirm(pairing, [...answers.values()][0]); }, caps.PAIR_SETTLE_MS);
      } catch (e) { fail('Could not read an answer', e); }
    });
    timer = setInterval(() => {
      if (!modal.isConnected) { stop(); return; }
      if (Math.floor(Date.now() / 1000) >= pairing.expiry) burn(settled ? 'The pairing code has expired before you confirmed. Close this and start again.' : 'No terminal answered in 5 minutes. Close this and start again.');
    }, 500);
  };
  actions.replaceChildren(closer());
  begin().catch((e) => fail('Could not start pairing', e));
}
