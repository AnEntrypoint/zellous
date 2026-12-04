import { mkdirSync } from 'node:fs';
import { NT as nt, check, createRig, eventually, failed, redRun, wait } from './term-rig.mjs';

if (process.argv.includes('--red')) {
  const cases = [
    ['entry-public', 'with the public server not told apart, the share is offered where nobody can use it', [['/features/terminal-entry.js', "if (serverId === PUBLIC_SERVER_ID) return no(", "if (false) return no("], ['/features/terminal-entry.js', "if (!canShareTerminal(serverId, channel.id)) return no(", "if (false) return no("]]],
    ['entry-permission', 'with the permission never asked, a member is offered the share', [['/features/terminal-entry.js', "if (!canShareTerminal(serverId, channel.id)) return no(", "if (false) return no("]]],
    ['entry-bridged', 'with bridged channels not told apart, the share is offered in a mirrored channel', [['/features/terminal-entry.js', "if (channel.bridged) return no(", "if (false) return no("]]],
    ['entry-live', 'with live shares never listed, the channel carries no mark', [['/modules/terminal-shares/index.js', 'if (channels.join() !== sharing.value.join()) sharing.value = channels;', '']]],
  ];
  let all = true;
  for (const [expect, name, page] of cases) all = redRun(process.argv[1], { name, env: { TERM_PAGE_MUTATIONS: JSON.stringify(page) }, expect }) && all;
  console.log(all ? 'TERMINAL_ENTRY_RED_OK' : 'TERMINAL_ENTRY_RED_FAIL');
  process.exit(all ? 0 : 1);
}

const shots = (process.env.SHOT_DIR || process.env.OUT_DIR || '.') + '/terminal-entry';
mkdirSync(shots, { recursive: true });
let rig;
let at = 'start';
try {
  rig = await createRig();
  const entry = (page) => page.locator('.ca-rail-channels [data-terminal-entry]').first();
  const railButton = (page) => entry(page).locator('.ds-g3-termentry-btn:not([data-terminal-create])');
  const reason = (page) => entry(page).innerText().then((t) => t.replace(/\n/g, ' ')).catch(() => '');
  const unavailable = async (page, re) => eventually(async () => (await entry(page).getAttribute('data-terminal-entry')) === 'unavailable' && (await railButton(page).isDisabled()) && re.test(await reason(page)), 20000);
  const ctx = (page, label) => page.locator('.ds-ep-ctxmenu .ds-ep-ctxmenu-item', { has: page.locator('.ds-ep-ctxmenu-label', { hasText: new RegExp('^' + label + '$') }) });
  const menuText = (page) => page.locator('.ds-ep-ctxmenu').first().innerText().then((t) => t.replace(/\n/g, ' ')).catch(() => '');
  const channel = (page, name) => page.locator('.ca-rail-channels a[data-channel]', { hasText: name }).first();
  const shot = (page, name) => page.screenshot({ path: shots + '/' + name + '.png' });

  at = 'public';
  const first = await rig.open();
  await channel(first, 'general').click({ timeout: 20000 });
  check('entry-public on the first screen the sidebar shows the entry, disabled, saying why and what to do', await unavailable(first, /cannot be shared on the public server\. Create your own server/), await reason(first));
  await shot(first, '1-sidebar-public');
  await channel(first, 'general').click({ button: 'right' });
  check('entry-public the channel menu shows it disabled with the reason', (await ctx(first, 'Share a terminal').isDisabled().catch(() => false)) && /public server/.test(await menuText(first)), await menuText(first));
  await shot(first, '2-channel-menu-public');
  await first.keyboard.press('Escape');
  await first.locator('.ca-rail-channels .shead[aria-haspopup]').first().click();
  const headItem = first.locator('.ds-g3-smenu [role=menuitem], .ds-g3-smenu-z [role=menuitem]').filter({ hasText: 'Share a terminal' }).first();
  check('entry-public the server dropdown shows it disabled with the reason', (await headItem.getAttribute('aria-disabled').catch(() => null)) === 'true' && /public server/.test(await headItem.innerText().catch(() => '')), await headItem.innerText().catch(() => 'missing'));
  await headItem.scrollIntoViewIfNeeded().catch(() => {});
  const fits = await headItem.evaluate((el) => { const r = el.getBoundingClientRect(); const rail = el.closest('.ca-rail-channels').getBoundingClientRect(); return { ok: r.left >= rail.left && r.right <= rail.right + 1 && r.top >= 0 && r.bottom <= innerHeight, box: [r.left, r.top, r.right, r.bottom].map(Math.round).join() }; });
  check('and it lies inside the channel list, on screen', fits.ok, fits.box);
  await shot(first, '3-server-dropdown-public');
  await first.locator('.ca-rail-channels .shead[aria-haspopup]').first().click();
  await first.locator('.ds-g3-ibtn[aria-label="user settings"]').click({ timeout: 8000 });
  await first.locator('.ds-g3-set-nav p', { hasText: /^Terminal sharing$/ }).first().click({ timeout: 8000 });
  check('entry-public settings has a page for it, disabled with the reason', (await first.locator('#g3-term-share').isDisabled()) && /public server/.test(await first.locator('#g3-term-why').innerText()), await first.locator('#g3-term-why').innerText());
  await shot(first, '4-settings-public');
  await first.locator('.ds-g3-set [data-terminal-create]').click();
  const create = first.getByRole('dialog', { name: /Create a server/i });
  check('the offered next step opens server creation', await eventually(async () => (await create.count()) === 1, 8000));

  at = 'own server';
  const owner = await rig.createServer('Workshop');
  const ids = await rig.channelOf(owner);
  check('in your own server the sidebar entry is ready', await eventually(async () => (await entry(owner).getAttribute('data-terminal-entry')) === 'ready' && (await railButton(owner).isEnabled()), 20000), await reason(owner));
  await shot(owner, '5-sidebar-ready');
  await owner.locator('.ds-g3-ibtn[aria-label="user settings"]').click({ timeout: 8000 });
  await owner.locator('.ds-g3-set-nav p', { hasText: /^Terminal sharing$/ }).first().click({ timeout: 8000 });
  check('settings offers it for the open channel', await eventually(async () => /Share a terminal in #general/.test(await owner.locator('#g3-term-share').innerText().catch(() => '')), 8000));
  await shot(owner, '6-settings-ready');
  await owner.locator('#g3-term-share').click();
  check('from settings the pairing dialog opens', await owner.locator('#shareTerminalModal #pairCommand').waitFor({ timeout: 15000 }).then(() => true, () => false));
  await owner.locator('#shareTerminalModal button', { hasText: /^(Close|Cancel)$/ }).first().click();

  at = 'member';
  const member = await rig.joinServer(ids.server);
  check('entry-permission a member without the permission is told so, and how to get it', await unavailable(member, /do not have the .Share a terminal. permission here\. Ask an admin/), await reason(member));
  await shot(member, '7-sidebar-no-permission');
  check('nothing marks the channel while nothing is shared', (await owner.locator('.ds-g3-chshare').count()) === 0);

  at = 'share';
  await railButton(owner).click();
  await owner.locator('#pairCommand').waitFor({ timeout: 15000 });
  const code = ((await owner.locator('#pairCommand').inputValue()).match(/--pair (zpair1[0-9a-z]+)/) || [])[1];
  const host = rig.runHost(code);
  await eventually(() => host.text.includes('Type yes to continue'), 30000);
  host.type('yes\r');
  await owner.locator('#pairWords').waitFor({ timeout: 30000 });
  await owner.locator('#pairConfirm').click();
  await owner.locator('#pairEnd').waitFor({ timeout: 20000 });
  await owner.locator('#pairClose').click();
  const marked = (page) => eventually(async () => (await channel(page, 'general').locator('.ds-g3-chshare').count()) === 1, 30000);
  check('entry-live a channel with a live share is marked for the sharer and for a member', (await marked(owner)) && (await marked(member)));
  await shot(member, '8-live-share-mark');
  await owner.locator('.ds-g3-termbar button', { hasText: 'End share' }).first().click();
  await owner.locator('[role=alertdialog] button', { hasText: /End/ }).click({ timeout: 4000 }).catch(() => {});
  check('entry-live the mark goes when the share ends', await eventually(async () => (await member.locator('.ds-g3-chshare').count()) === 0, 30000));

  at = 'bridged';
  const secret = nt.generateSecretKey();
  const key = nt.getPublicKey(secret);
  await owner.locator('.ca-rail-servers a[aria-label="Workshop"]').first().click({ button: 'right' });
  await ctx(owner, 'Bridge keys').click({ timeout: 8000 });
  const dialog = owner.locator('#bridgeKeysModal');
  await dialog.getByLabel('Bridge public key').fill(nt.nip19.npubEncode(key));
  await dialog.getByRole('button', { name: 'Give the Bridge role' }).click();
  await dialog.locator('[data-pubkey="' + key + '"]').waitFor({ timeout: 8000 });
  await dialog.getByRole('button', { name: 'Close' }).click();
  await wait(2000);
  const list = { categories: [{ id: 'dc-cat', name: 'FROM DISCORD', position: 0 }], channels: [{ id: 'dc-lobby', name: 'discord-lobby', type: 'text', categoryId: 'dc-cat', position: 0 }] };
  const event = nt.finalizeEvent({ kind: 30078, created_at: Math.floor(Date.now() / 1000), tags: [['d', 'zellous-channels-bridge:' + ids.server], ['s', ids.server]], content: JSON.stringify(list) }, secret);
  for (const url of rig.urls) await rig.publish(url, event);
  await channel(owner, 'discord-lobby').click({ timeout: 20000 });
  check('entry-bridged in a channel mirrored from Discord the entry says so', await unavailable(owner, /mirrored from Discord/), await reason(owner));
  await shot(owner, '9-sidebar-bridged');
  await channel(owner, 'discord-lobby').click({ button: 'right' });
  check('entry-bridged and so does its menu', (await ctx(owner, 'Share a terminal').isDisabled().catch(() => false)) && /mirrored from Discord/.test(await menuText(owner)), await menuText(owner));
  await shot(owner, '10-channel-menu-bridged');
  check('no page errors', rig.errors.length === 0, rig.errors.slice(0, 3).join(' | '));
} catch (e) {
  check('harness', false, at + ': ' + String(e && e.message).split('\n').slice(0, 5).join(' / '));
}
console.log(failed.length ? 'TERMINAL_ENTRY_FAIL ' + failed.length : 'TERMINAL_ENTRY_OK');
await rig?.close();
process.exit(failed.length ? 1 : 0);
