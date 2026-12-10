// Saving a server to a file and making one from a file; the formats and their checks are wireweave's server-export.
import { reportFailure } from '../failure.js';

const ww = () => window.__zellous.wireweave;
const toast = (text, kind = 'info') => window.ui?.showToast?.(text, 5000, kind);
const failed = (what, e) => { reportFailure(what, e); toast(what + ': ' + (e?.message || 'unknown error'), 'error'); };

const el = (tag, props = {}, ...children) => {
  const node = Object.assign(document.createElement(tag), props);
  node.append(...children.filter(Boolean));
  return node;
};
const dialog = (id, title, ...body) => {
  document.getElementById(id)?.remove();
  const modal = el('div', { id, className: 'modal-overlay open' }, el('div', { className: 'modal-box modal-box-460' }, el('div', { className: 'modal-title', textContent: title }), ...body));
  document.body.appendChild(modal);
  window.ui.dialog.attach(modal);
  modal.addEventListener('click', (e) => { if (e.target === modal) modal.remove(); });
  return modal;
};
const hint = (text) => el('div', { className: 'modal-hint', textContent: text });
const button = (text, onclick, secondary) => el('button', { type: 'button', className: 'modal-btn' + (secondary ? ' secondary' : ''), textContent: text, onclick });
const download = (name, text) => {
  const a = el('a', { href: URL.createObjectURL(new Blob([text], { type: 'application/json' })), download: name });
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 4000);
};
const slug = (name) => String(name || 'server').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'server';
const nameOf = (serverId) => (window.state.servers || []).find((s) => s.id === serverId)?.name || 'server';
const day = (seconds) => new Date(seconds * 1000).toISOString().slice(0, 10);
const picker = (onText) => el('input', { type: 'file', accept: '.json,application/json', className: 'modal-input', onchange: async (e) => {
  const file = e.target.files[0];
  if (file) onText(await file.text());
} });

export const saveBackup = async (serverId) => {
  try {
    toast('Reading what the relays hold…');
    download(slug(nameOf(serverId)) + '-backup-' + day(Date.now() / 1000) + '.json', await ww().serverExport.backup(serverId));
    toast('Backup saved. It lists who is banned and who holds which role, so keep it as you would a member list. It holds no messages, files, keys or invite codes.');
  } catch (e) { failed('Could not save a backup', e); }
};

export const saveTemplate = (serverId) => {
  try {
    download(slug(nameOf(serverId)) + '-template.json', ww().serverExport.template(serverId, { name: nameOf(serverId) }));
    toast('Template saved. It holds the channels, roles and rules, and no person or message.');
  } catch (e) { failed('Could not save a template', e); }
};

const SHOWN = { server: 'server name and icon', channels: 'channel list', 'channels-bridge': 'bridged channel list', settings: 'server settings', roles: 'role lists', role: 'roles', member: 'members\' roles', override: 'channel permissions', rules: 'rules', page: 'pages', thread: 'threads', 'thread-mod': 'thread changes', ban: 'bans', unban: 'lifted bans', timeout: 'timeouts', srvkick: 'removals', modnick: 'nicknames set by moderators', vmod: 'voice moderation', mute: 'mutes', bot: 'bots', store: 'file stores', admit: 'admissions' };

export const restoreDialog = (serverId) => {
  const summary = el('div', { className: 'modal-hint', role: 'status' });
  const actions = el('div', { className: 'modal-actions' });
  let records = null;
  let savedAt = 0;
  const stop = new AbortController();
  const grants = el('input', { type: 'checkbox', id: 'restoreGrants', onchange: () => preview() });
  const preview = async () => {
    if (!records) return;
    actions.replaceChildren(button('Cancel', () => modal.remove(), true));
    try {
      summary.textContent = 'Asking the relays what they hold…';
      const plan = await ww().serverExport.plan(serverId, records, { grants: grants.checked });
      const counts = {};
      for (const event of plan.publish) {
        const ns = event.kind === 34550 ? 'server' : (event.tags.find((t) => t[0] === 'd')?.[1] || '').slice(8).split(':')[0];
        counts[ns] = (counts[ns] || 0) + 1;
      }
      summary.textContent = 'Saved ' + day(savedAt) + '. '
        + (plan.publish.length ? 'Will publish ' + Object.entries(counts).map(([ns, n]) => n + ' × ' + (SHOWN[ns] || ns)).join(', ') + '.' : 'Nothing to publish.')
        + (plan.older.length ? ' Held back: ' + plan.older.length + ' older than what a relay holds.' : '')
        + (plan.present.length ? ' Already there: ' + plan.present.length + '.' : '')
        + (plan.skippedGrants ? ' Left out: ' + plan.skippedGrants + ' role grants.' : '');
      if (!plan.publish.length) return;
      actions.append(button('Publish', async (e) => {
        e.target.disabled = true;
        grants.disabled = true;
        try {
          const done = await ww().serverExport.restore(plan.publish, { signal: stop.signal, onProgress: (n, all) => { summary.textContent = 'Publishing ' + n + ' of ' + all + '…'; } });
          summary.textContent = (done.stopped ? 'Stopped. ' : '') + 'Published ' + done.published + (done.refused ? ', ' + done.refused + ' refused by every relay' : '') + '.';
          actions.replaceChildren(button('Close', () => modal.remove(), true));
        } catch (err) { failed('The restore stopped', err); }
      }));
    } catch (e) { summary.textContent = e.message; }
  };
  const modal = dialog('serverRestoreModal', 'Restore from a backup',
    hint('The saved records are published again as they were signed. Anything a relay holds a newer version of is left alone. A record every relay has lost cannot be compared, so a ban or a role withdrawn after the file was saved can come back.'),
    el('div', { className: 'modal-field' }, picker((text) => {
      try { ({ events: records, savedAt } = ww().serverExport.parseBackup(text, serverId)); } catch (e) { records = null; actions.replaceChildren(button('Cancel', () => modal.remove(), true)); summary.textContent = e.message; return; }
      preview();
    })),
    el('div', { className: 'modal-field' }, el('label', { className: 'modal-label' }, grants, ' Also restore who holds which role')),
    summary, actions);
  actions.append(button('Cancel', () => modal.remove(), true));
  new MutationObserver((_, watch) => { if (!modal.isConnected) { stop.abort(); watch.disconnect(); } }).observe(document.body, { childList: true });
};

export const templateDialog = async () => {
  const { parseTemplate, extraForEveryone } = await import('wireweave');
  const shown = el('div', { className: 'modal-field' });
  const actions = el('div', { className: 'modal-actions' });
  const cancel = () => button('Cancel', () => modal.remove(), true);
  const preview = (t) => {
    const name = el('input', { type: 'text', className: 'modal-input', id: 'templateName', maxLength: 40, value: t.name });
    const extra = extraForEveryone(t);
    const tick = extra.length ? el('input', { type: 'checkbox', id: 'templateExtra' }) : null;
    const status = el('div', { className: 'modal-hint', role: 'status' });
    shown.replaceChildren(
      el('label', { className: 'modal-label', htmlFor: 'templateName', textContent: 'Server name' }), name,
      hint('Channels: ' + t.channels.map((c) => '#' + c.name).join(', ')),
      ...t.roles.map((r) => hint('Role ' + r.name + ': ' + (r.allow.join(', ') || 'no permissions'))),
      t.automod ? hint('Auto moderation: ' + t.automod.action) : '',
      t.pages.length ? hint('Pages: ' + t.pages.map((p) => p.title).join(', ')) : '',
      tick ? el('label', { className: 'modal-label' }, tick, ' Let everyone also: ' + extra.join(', ')) : '',
      status);
    const create = button('Create', async () => {
      create.disabled = true;
      try {
        await ww().serverExport.applyTemplate(t, { name: name.value.trim(), allowExtra: !!tick?.checked, onProgress: (step) => { status.textContent = step === 'done' ? 'Done.' : 'Setting up ' + step + '…'; } });
        modal.remove();
        toast('Server created from the template');
      } catch (e) { create.disabled = false; status.textContent = e.message; reportFailure('Could not set the server up from the template', e); }
    });
    actions.replaceChildren(cancel(), create);
  };
  const modal = dialog('serverTemplateModal', 'Create from a template',
    hint('A template sets up channels, roles and rules. It names no person. You sign everything as the owner.'),
    el('div', { className: 'modal-field' }, picker((text) => {
      try { preview(parseTemplate(text)); } catch (e) { shown.replaceChildren(hint(e.message)); actions.replaceChildren(cancel()); }
    })),
    shown, actions);
  actions.append(cancel());
};

export const addBackupSection = (modal, serverId) => {
  const row = el('div', { className: 'modal-field' },
    el('label', { className: 'modal-label', textContent: 'Backup and template' }),
    el('div', { className: 'modal-actions' },
      button('Save a backup', () => saveBackup(serverId), true),
      button('Restore…', () => { modal.remove(); restoreDialog(serverId); }, true),
      button('Save as template', () => saveTemplate(serverId), true)));
  modal.querySelector('#editServerForm').after(row);
};
