import { reportFailure } from '../failure.js';
import { commandNotes } from './sharesies-command.js';

const WORDS_URL = new URL('../../vendor/bip39-english-2.4.0.mjs', import.meta.url).href;
const DAY = 86400;
const LASTS = [[7, '7 days'], [30, '30 days'], [90, '90 days'], [180, '180 days']];
const MARGIN_S = 60;

const el = (tag, props = {}, ...children) => {
  const node = Object.assign(document.createElement(tag), props);
  node.append(...children.filter(Boolean));
  return node;
};
const hint = (text, id = '') => el('div', { className: 'modal-hint', textContent: text, ...(id ? { id } : {}) });
const button = (text, secondary = false, id = '') => el('button', { type: 'button', className: 'modal-btn' + (secondary ? ' secondary' : ''), textContent: text, ...(id ? { id } : {}) });
const field = (label, control) => el('div', { className: 'modal-field' }, el('label', { className: 'modal-label', textContent: label, htmlFor: control.id }), control);
const check = (id, text, props = {}) => { const box = el('input', { type: 'checkbox', id, ...props }); return { box, node: el('label', { className: 'modal-hint' }, box, ' ' + text) }; };
const wire = () => window.__zellous.wireweave;
const policy = () => window.__zellous.policy;
const short = (pubkey) => { const npub = window.NostrTools.nip19.npubEncode(pubkey); return npub.slice(0, 12) + '…' + npub.slice(-6); };
const personName = (pubkey) => String(window.chat.resolveProfile(pubkey) || short(pubkey)).slice(0, 40);
const me = () => wire().auth.pubkey;
const stateOf = (serverId) => wire().roles.policy.state(serverId);

const channelName = (id) => (window.state.channels || []).find((c) => c.id === id)?.name || id;
const textChannels = () => (window.state.channels || []).filter((c) => c.type === 'text' || c.type === 'announcement');
const mayIn = (serverId, channel) => ['cap-host:bot', 'send'].every((permission) => wire().roles.policy.decide(serverId, me(), permission, { channel }).allow);

export const mayAddBots = (serverId) => !!wire() && !!me() && wire().roles.policy.decide(serverId, me(), 'cap-host:bot').allow;

export const botCards = (serverId) => {
  const ww = window.__zellous && wire();
  if (!serverId || !ww || !ww.roles) return {};
  return Object.fromEntries([...stateOf(serverId).bots].map(([key, bot]) => [key, { name: bot.name, by: bot.issuer ? personName(bot.issuer) : '' }]));
};

const ownRecord = (serverId, bot) => {
  const d = 'zellous-bot:' + serverId + ':' + bot;
  const event = wire().roles.policy.events(serverId).find((e) => e.pubkey === me() && e.tags.some((t) => t[0] === 'd' && t[1] === d));
  try { return event ? { event, body: JSON.parse(event.content) } : null; } catch { return null; }
};

const publish = async (serverId, template, previous) => {
  const ww = wire();
  const signed = await ww.auth.sign(previous ? { ...template, created_at: Math.max(template.created_at, previous.event.created_at + 1) } : template);
  ww.pool.publish(signed);
  ww.roles.policy.ingest(serverId, signed);
  return signed;
};

const takenNames = (serverId) => {
  const keys = new Set([stateOf(serverId).owner, ...stateOf(serverId).members.keys(), ...(window.state.roomMembers || []).map((m) => m.id)]);
  for (const bot of stateOf(serverId).bots.keys()) keys.delete(bot);
  const account = wire().account;
  return [...keys].flatMap((k) => [window.chat.resolveProfile(k), account.nickFor(k, serverId), account.accountNameOf(k)]).filter(Boolean);
};

const standing = (bot, now) => {
  if (bot.windows.some((w) => w.from <= now && now < w.to)) return 'Can post until ' + new Date(Math.max(...bot.windows.map((w) => w.to)) * 1000).toLocaleString() + '.';
  if (bot.revoked) return 'Removed. Nothing new from it is shown.';
  if (bot.exp && bot.exp <= now) return 'Its time ran out. Nothing new from it is shown.';
  return 'It may not post. Nothing new from it is shown.';
};

export function showBots(serverId) {
  document.getElementById('botsModal')?.remove();
  const ww = wire();
  const list = el('div', { id: 'botsList', className: 'modal-field' });
  const body = el('div', { id: 'botsAdd', className: 'modal-field' });
  const status = hint('', 'botsStatus');
  status.setAttribute('role', 'status');
  const actions = el('div', { className: 'modal-actions' });
  const modal = el('div', { id: 'botsModal', className: 'modal-overlay open' },
    el('div', { className: 'modal-box modal-box-520' },
      el('div', { className: 'modal-title', textContent: 'Bots' }),
      hint('A bot is a program someone runs, with its own key. It can only post, only in the channels you name, only until the time you set, and its posts are marked BOT.'),
      list, body, status, actions));
  document.body.appendChild(modal);
  window.ui.dialog.attach(modal);

  let listening = '';
  let timer = null;
  let settling = null;
  const stop = () => {
    if (listening) ww.pool.unsubscribe(listening);
    listening = '';
    clearInterval(timer);
    clearTimeout(settling);
  };
  const redraw = (e) => { if (!modal.isConnected) ww.roles.policy.removeEventListener('updated', redraw); else if (e.detail.serverId === serverId) draw(); };
  const close = () => { stop(); ww.roles.policy.removeEventListener('updated', redraw); modal.remove(); };
  const closer = (text = 'Close') => { const b = button(text, true, 'botsClose'); b.addEventListener('click', close); return b; };
  modal.addEventListener('click', (e) => { if (e.target === modal) close(); });
  const fail = (what, e) => { reportFailure(what, e); status.textContent = what + ': ' + (e && e.message || 'unknown error'); };

  function draw() {
    const now = Math.floor(Date.now() / 1000);
    const rows = [...stateOf(serverId).bots].map(([key, bot]) => {
      const channels = [...new Set(bot.windows.filter((w) => w.to > now).flatMap((w) => w.channels))];
      const perMinute = bot.windows.filter((w) => w.to > now).sort((a, b) => b.made - a.made)[0]?.perMinute;
      const row = el('div', { className: 'modal-field bots-row' },
        el('div', { textContent: bot.name + ' (' + short(key) + ')' }),
        hint((bot.issuer ? 'Added by ' + personName(bot.issuer) + '. ' : '') + standing(bot, now) + (channels.length ? ' Posts in ' + channels.map((c) => '#' + channelName(c)).join(', ') + ', at most ' + perMinute + ' a minute' + (bot.windows.some((w) => w.to > now && w.bridge) ? ', also sent to Discord where the channel is bridged.' : '.') : '')));
      row.dataset.bot = key;
      if (channels.length && mayAddBots(serverId)) {
        const remove = button('Remove', true);
        remove.classList.add('bots-remove');
        remove.setAttribute('aria-label', 'Remove the bot ' + bot.name);
        remove.addEventListener('click', async () => {
          remove.disabled = true;
          try {
            if (!mayAddBots(serverId)) throw new Error('You may not remove bots here');
            const previous = ownRecord(serverId, key);
            await publish(serverId, policy().botRevokeTemplate({ server: serverId, bot: key, previous: previous?.body, now: Date.now() }), previous);
            ww.audit.record(serverId, 'bot-revoked', { subject: key, detail: bot.name });
            status.textContent = 'Removed ' + bot.name + '.';
            draw();
          } catch (e) { remove.disabled = false; fail('Could not remove the bot', e); }
        });
        row.append(remove);
      }
      return row;
    });
    list.replaceChildren(...rows);
    if (!rows.length) list.append(hint('No bots here yet.', 'botsNone'));
  }

  const confirm = (pairing, answer, wanted) => {
    const { offer, fingerprint } = answer;
    const name = el('input', { className: 'modal-input', id: 'botName', value: offer.name, maxLength: 32 });
    body.replaceChildren(
      hint('A program answered your code. Continue only if its terminal shows the same six words.'),
      el('div', { className: 'modal-title', id: 'botWords', textContent: fingerprint.join(' ') }),
      hint('Its key: ' + short(offer.host), 'botKey'),
      field('Name shown on its posts', name),
      hint(wanted.summary, 'botSummary'));
    status.textContent = 'Check the words, then add it.';
    const add = button('The words match: add the bot', false, 'botConfirm');
    add.addEventListener('click', async () => {
      add.disabled = true;
      try {
        const previous = ownRecord(serverId, offer.host);
        const template = policy().botGrantTemplate({ state: stateOf(serverId), issuer: me(), server: serverId, bot: offer.host, name: name.value.trim(), channels: wanted.channels, perMinute: wanted.perMinute, lasts: wanted.lasts, bridge: wanted.bridge, previous: previous?.body, taken: takenNames(serverId), nonce: pairing.id.slice(0, 32), now: Date.now() });
        await publish(serverId, template, previous);
        ww.audit.record(serverId, 'bot-granted', { subject: offer.host, detail: name.value.trim() });
        stop();
        body.replaceChildren();
        status.textContent = 'Added ' + name.value.trim() + '.';
        actions.replaceChildren(closer());
        draw();
      } catch (e) { add.disabled = false; fail('Could not add the bot', e); }
    });
    actions.replaceChildren(closer('Cancel'), add);
  };

  const pair = async (wanted) => {
    const { wordlist } = await import(WORDS_URL);
    const caps = window.__zellous.capabilities;
    const pairing = await caps.createPairing({ user: me(), relays: ww.pool.urls, now: Date.now(), encodeBytes: window.NostrTools.nip19.encodeBytes });
    if (!modal.isConnected) return;
    const code = el('textarea', { className: 'modal-input modal-input-code', id: 'botCommand', readOnly: true, rows: 5, value: caps.sharesiesBotCommand(pairing.code, wanted.name), ariaLabel: 'Command that starts the bot program' });
    const copy = button('Copy command', false, 'botCopy');
    copy.addEventListener('click', () => navigator.clipboard.writeText(code.value).then(() => { copy.textContent = 'Copied'; }, (e) => fail('Could not copy', e)));
    body.replaceChildren(hint('Run this on a computer you control that has Node.js. It starts sharesies bot, which asks you to type yes and then shows six words. The command holds a pairing code: never run a bot, or paste a command, because someone asked you to.', 'botHow'), code, copy, commandNotes(code.value));
    status.textContent = 'Waiting for the program. The code works for 5 minutes.';
    actions.replaceChildren(closer('Cancel'));
    const answers = new Map();
    const burn = (text) => { stop(); body.replaceChildren(); status.textContent = text; actions.replaceChildren(closer()); };
    listening = 'zbot-' + pairing.id.slice(0, 24);
    ww.pool.subscribe(listening, caps.pairFilters(pairing), async (event) => {
      try {
        const { answer } = await window.__zellous.botPairing.readBotAnswer(event, pairing, { now: Date.now(), verify: window.NostrTools.verifyEvent, words: wordlist });
        if (!answer || !listening) return;
        answers.set(answer.offer.host, answer);
        if (answers.size > 1) { burn('Someone else has your pairing code: two different programs answered. Close this and start again.'); return; }
        if (settling) return;
        status.textContent = 'A program answered. Checking that it is the only one...';
        settling = setTimeout(() => { if (listening && modal.isConnected) confirm(pairing, [...answers.values()][0], wanted); }, caps.PAIR_SETTLE_MS);
      } catch (e) { fail('Could not read an answer', e); }
    });
    timer = setInterval(() => {
      if (!modal.isConnected) { stop(); return; }
      if (Math.floor(Date.now() / 1000) >= pairing.expiry) burn('The code has expired. Close this and start again.');
    }, 500);
  };

  const begin = () => {
    stop();
    status.textContent = '';
    if (!mayAddBots(serverId)) { body.replaceChildren(); actions.replaceChildren(closer()); return; }
    const channels = textChannels().filter((c) => mayIn(serverId, c.id)).map((c, i) => ({ id: c.id, ...check('botChannel' + i, '#' + c.name) }));
    const perMinute = el('input', { type: 'number', className: 'modal-input', id: 'botRate', min: '1', max: '60', value: '10' });
    const lasts = el('select', { className: 'modal-input', id: 'botLasts' }, ...LASTS.map(([days, words]) => el('option', { value: String(days), textContent: words, selected: days === 30 })));
    const bridge = check('botBridge', 'Also send its posts to Discord, where a channel is bridged');
    const called = el('input', { type: 'text', className: 'modal-input', id: 'botWantedName', maxLength: 40, value: 'Build robot', autocomplete: 'off' });
    const next = button('Get the command', false, 'botPair');
    next.addEventListener('click', () => {
      const chosen = channels.filter((c) => c.box.checked).map((c) => c.id);
      const rate = Number(perMinute.value);
      if (!chosen.length) { status.textContent = 'Choose at least one channel.'; return; }
      if (!Number.isInteger(rate) || rate < 1 || rate > 60) { status.textContent = 'Choose 1 to 60 messages a minute.'; return; }
      const days = Number(lasts.value);
      const summary = 'It may post in ' + chosen.map((c) => '#' + channelName(c)).join(', ') + ', at most ' + rate + ' a minute, for ' + days + ' days' + (bridge.box.checked ? ', and its posts go to Discord where the channel is bridged.' : '.');
      next.disabled = true;
      pair({ name: called.value, channels: chosen, perMinute: rate, lasts: days * DAY - MARGIN_S, bridge: bridge.box.checked, summary }).catch((e) => fail('Could not start pairing', e));
    });
    body.replaceChildren(
      el('div', { className: 'modal-label', textContent: 'Add a bot' }),
      el('div', { className: 'modal-field', id: 'botChannels' }, el('div', { className: 'modal-label', textContent: 'Channels it may post in' }), ...channels.map((c) => c.node)),
      field('Name for the bot', called), field('Messages a minute, at most', perMinute), field('Lasts', lasts), bridge.node);
    actions.replaceChildren(closer(), next);
  };

  ww.roles.policy.addEventListener('updated', redraw);
  draw();
  begin();
}
