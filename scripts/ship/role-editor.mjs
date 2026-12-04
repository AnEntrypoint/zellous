import { check, createRig, eventually, failed, redRun, wait } from './term-rig.mjs';

if (process.argv.includes('--red')) {
  const cases = [
    ['role-people', 'with a person\u2019s roles never published, the new moderator can delete nothing', [['/src/roles.js', 'await this._put(serverId, signed, (state) => same(state.members.get(pubkey) || []));', '']]],
    ['role-scope', 'with the channel ignored, the moderator of one channel can delete in another', [['/src/policy/decide.js', 'return parent ? [parent, channel] : [channel];', "return ['general'];"]]],
    ['role-menu', 'with member actions offered by bit ignored, a time-out role is offered ban', [['/features/user-menu.js', 'const may = (bit) => verdicts[bit].allow;', 'const may = () => true;']]],
    ['role-everyone', 'with the everyone setting never published, a member keeps posting', [['/src/invites.js', 'return this._setRules(serverId, (rules, now) => ({ ...rules, everyone: cleanBits(bits)', 'return Promise.resolve(bits); this._setRules(serverId, (rules, now) => ({ ...rules, everyone: cleanBits(bits)']]],
  ];
  let all = true;
  for (const [expect, name, page] of cases) all = redRun(process.argv[1], { name, env: { TERM_PAGE_MUTATIONS: JSON.stringify(page) }, expect }) && all;
  console.log(all ? 'ROLE_EDITOR_RED_OK' : 'ROLE_EDITOR_RED_FAIL');
  process.exit(all ? 0 : 1);
}

let rig;
let at = 'start';
try {
  rig = await createRig();
  const owner = await rig.createServer('Guild');
  const ids = await rig.channelOf(owner);
  const menu = (page, label) => page.locator('.ds-ep-ctxmenu .ds-ep-ctxmenu-item', { has: page.locator('.ds-ep-ctxmenu-label', { hasText: new RegExp('^' + label + '$') }) });
  const serverMenu = async (page) => { await page.keyboard.press('Escape'); await page.locator('.ca-rail-servers a[aria-label="Guild"]').first().click({ button: 'right' }); await page.locator('.ds-ep-ctxmenu').first().waitFor({ timeout: 8000 }); };
  const channel = async (page, name) => { await page.locator('.ca-rail-channels a', { hasText: name }).first().click({ timeout: 15000 }); await page.waitForFunction((n) => window.state.currentChannel && window.state.currentChannel.name === n, name, { timeout: 15000 }); };
  const row = (page, text) => page.locator('.ds-g3-msg', { hasText: text }).first();
  const composer = (page) => page.locator('.ds-g3-comp textarea');
  const say = async (page, text) => { await wait(1100); await composer(page).fill(text, { timeout: 8000 }); await page.keyboard.press('Enter'); };
  const shown = (page, text) => eventually(async () => (await row(page, text).count()) === 1);
  const gone = (page, text) => eventually(async () => (await row(page, text).count()) === 0);

  at = 'channels';
  await serverMenu(owner);
  await menu(owner, 'Create channel').click();
  await owner.locator('#ccName').fill('side');
  await owner.locator('#ccSubmit').click();
  await owner.locator('.ca-rail-channels a', { hasText: 'side' }).first().waitFor({ timeout: 20000 });
  await channel(owner, 'general');
  const warden = await rig.joinServer(ids.server);
  const author = await rig.joinServer(ids.server);
  const wardenKey = (await rig.channelOf(warden)).pubkey;
  await say(author, 'first in general');
  await say(author, 'second in general');
  await channel(author, 'side');
  await say(author, 'only in side');
  await channel(author, 'general');

  const offersDelete = async (page, text) => {
    await page.keyboard.press('Escape');
    await row(page, text).waitFor({ timeout: 20000 });
    await row(page, text).hover();
    await row(page, text).locator('.ds-g3-bar [title="More"]').click();
    await page.locator('.ds-g3-mmenu [role=menuitem]').first().waitFor({ timeout: 8000 });
    const offered = (await page.locator('.ds-g3-mmenu [role=menuitem]', { hasText: 'Delete Message' }).count()) === 1;
    await page.keyboard.press('Escape');
    return offered;
  };
  const memberMenu = async (page, text) => {
    await page.keyboard.press('Escape');
    await row(page, text).locator('.ds-g3-who').first().click({ button: 'right' });
    await page.locator('.ds-ep-ctxmenu').first().waitFor({ timeout: 8000 });
    const labels = await page.locator('.ds-ep-ctxmenu .ds-ep-ctxmenu-label').allInnerTexts();
    await page.keyboard.press('Escape');
    return labels.map((l) => l.trim());
  };

  at = 'before';
  check('control: a member is offered no deletion of another\u2019s message', !(await offersDelete(warden, 'first in general')));
  await serverMenu(warden);
  check('and no role editor', (await menu(warden, 'Roles and permissions').count()) === 0);
  await warden.keyboard.press('Escape');

  const openRoles = async () => { await serverMenu(owner); await menu(owner, 'Roles and permissions').click(); await owner.locator('#rolesModal').waitFor({ timeout: 8000 }); };
  const saved = async (id) => { await owner.locator(id).click(); await eventually(async () => await owner.locator(id).isEnabled().catch(() => true)); };
  const closeRoles = () => owner.locator('#rolesModal button', { hasText: /^Close$/ }).click();

  at = 'new role';
  await openRoles();
  await owner.locator('#roleNew').click();
  await owner.locator('#roleName').fill('Warden');
  await owner.locator('#rolePosition').fill('200');
  await owner.locator('#rolesBody input[data-bit="timeout"]').check();
  await owner.locator('#roleSave').click();
  await owner.locator('#rolesBody [data-role^="warden-"]').waitFor({ timeout: 20000 });
  const roleId = await owner.locator('#rolesBody [data-role^="warden-"]').getAttribute('data-role');
  check('the owner makes a role by clicks', !!roleId, roleId);

  at = 'channel permission';
  await owner.locator('#rolesTab-channels').click();
  await owner.locator('#ovChannel').selectOption('general');
  await owner.locator('#ovWho').selectOption(roleId);
  await owner.locator('#ov-manage-messages').selectOption('allow');
  await saved('#ovSave');

  at = 'people';
  await owner.locator('#rolesTab-people').click();
  await owner.locator('#rolePerson').selectOption(wardenKey);
  await owner.locator('#rolePersonRoles input[data-bit="' + roleId + '"]').check();
  await saved('#personSave');
  await wait(2000);
  await closeRoles();

  at = 'scoped';
  const may = await eventually(async () => await offersDelete(warden, 'first in general'), 30000);
  check('role-people the new moderator is offered deletion in their channel', may);
  await row(warden, 'first in general').hover();
  await row(warden, 'first in general').locator('.ds-g3-bar [title="More"]').click({ timeout: 8000 });
  await warden.locator('.ds-g3-mmenu [role=menuitem]', { hasText: 'Delete Message' }).click({ timeout: 8000 });
  await warden.locator('[role=alertdialog] button', { hasText: /^Delete$/ }).click({ timeout: 4000 }).catch(() => {});
  check('and what they delete is gone for the owner and the writer', (await gone(owner, 'first in general')) && (await gone(author, 'first in general')));
  await channel(warden, 'side');
  await shown(warden, 'only in side');
  await wait(1500);
  check('role-scope in another channel they are offered no deletion', !(await offersDelete(warden, 'only in side')));
  await channel(warden, 'general');

  at = 'member menu';
  const offered = await memberMenu(warden, 'second in general');
  check('role-menu a time-out role is offered time out and nothing it does not hold', offered.includes('Timeout') && !offered.includes('Ban') && !offered.includes('Kick from server') && !offered.includes('Server mute') && !offered.includes('Change nickname') && !offered.includes('Roles'), offered.join(', ').slice(0, 300));

  at = 'everyone';
  await openRoles();
  await owner.locator('#roleEveryone').click();
  await owner.locator('#rolesBody input[data-bit="send"]').uncheck();
  await owner.locator('#roleSave').click();
  await owner.locator('#roleNew').waitFor({ timeout: 20000 });
  await closeRoles();
  const locked = () => author.evaluate(() => { const t = document.querySelector('.ds-g3-comp textarea'); return !t || t.disabled || t.readOnly; });
  check('role-everyone taking send from everyone closes the composer for a member', await eventually(locked, 30000));
  check('and what they had said stays', (await row(author, 'second in general').count()) === 1 && (await row(owner, 'second in general').count()) === 1);
  await openRoles();
  await owner.locator('#roleEveryone').click();
  await owner.locator('#rolesBody input[data-bit="send"]').check();
  await owner.locator('#roleSave').click();
  await owner.locator('#roleNew').waitFor({ timeout: 20000 });
  await closeRoles();
  const back = await eventually(async () => !(await locked()), 30000);
  await say(author, 'allowed again').catch(() => {});
  check('giving it back opens it', back && (await shown(owner, 'allowed again')));

  at = 'delete role';
  await openRoles();
  await owner.locator('#rolesBody [data-role="' + roleId + '"] button').click();
  await owner.locator('#roleDelete').click();
  await owner.locator('[role=alertdialog] button', { hasText: /^Delete$/ }).click();
  await owner.locator('#roleNew').waitFor({ timeout: 20000 });
  await closeRoles();
  check('deleting the role takes the permission away', await eventually(async () => !(await offersDelete(warden, 'second in general')), 30000));
  check('no page errors', rig.errors.length === 0, rig.errors.slice(0, 3).join(' | '));
} catch (e) {
  check('harness', false, at + ': ' + String(e && e.message).split('\n').slice(0, 5).join(' / '));
}
console.log(failed.length ? 'ROLE_EDITOR_FAIL ' + failed.length : 'ROLE_EDITOR_OK');
await rig?.close();
process.exit(failed.length ? 1 : 0);
