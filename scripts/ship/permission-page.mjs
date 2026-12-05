import { check, createRig, eventually, failed, redRun } from './term-rig.mjs';

// The role overview by clicks from the server menu: quiet on a new server, warning once everyone is given power in a
// channel and once a role may edit roles; read only.
if (process.argv.includes('--red')) {
  const ok = redRun(process.argv[1], { name: 'with channel settings left out of the overview', env: { TERM_PAGE_MUTATIONS: JSON.stringify([['/features/role-editor.js', 'permissionMatrix(state(), channels().filter((c) => !c.parentChannelId)', 'permissionMatrix(state(), []']]) }, expect: 'matrix-channel' });
  console.log(ok ? 'PERMISSION_PAGE_RED_OK 1' : 'PERMISSION_PAGE_RED_FAIL');
  process.exit(ok ? 0 : 1);
}

let rig;
let at = 'start';
try {
  rig = await createRig();
  const owner = await rig.createServer('Alder house');
  const ids = await rig.channelOf(owner);
  const open = async () => {
    await owner.locator('.ds-g3-srvstrip [aria-label="Alder house"], .ca-rail-servers [aria-label="Alder house"], [title="Alder house"]').first().click({ button: 'right', timeout: 10000 });
    await owner.locator('.ds-ep-ctxmenu-label', { hasText: /^Roles and permissions$/ }).first().click({ timeout: 8000 });
    await owner.locator('#rolesTab-matrix').click({ timeout: 8000 });
    await owner.locator('#permMatrix').waitFor({ timeout: 8000 });
  };
  const read = async () => ({ warnings: (await owner.locator('#matrixWarnings').innerText()).replace(/\s+/g, ' '), places: (await owner.locator('#matrixChannels').innerText()).replace(/\s+/g, ' ') });
  const has = (bit, role) => owner.locator('#permMatrix tr[data-bit="' + bit + '"] td[data-role="' + role + '"]').getAttribute('data-has');
  const close = async () => { await owner.locator('#rolesModal button', { hasText: /^Close$/ }).click(); };
  at = 'new';
  await open();
  const first = await read();
  const cells = [await has('ban', 'admin'), await has('ban', 'everyone'), await has('send', 'everyone')].join();
  check('matrix-quiet a new server shows who may do what and warns of nothing', /Nothing looks dangerous/.test(first.warnings) && cells === '1,0,1', cells + '; ' + first.warnings);
  await close();
  at = 'channel';
  await owner.evaluate(async ({ server, channel }) => { const w = window.__zellous.wireweave; await w.roles.setOverride(server, channel, 'everyone', { allow: ['manage-messages'] }); await w.roles.saveRole(server, { id: 'keeper', name: 'Keeper', position: 50, allow: ['manage-roles', 'ban'] }); }, { server: ids.server, channel: ids.channel });
  await open();
  const then = await read();
  check('matrix-channel power given to everyone in one channel is warned of, with the channel named', /Everyone who joins, in #general, may: delete others/.test(then.warnings) && /^In #general, Everyone may also: delete[^.]*\.$/.test(then.places.trim()), then.warnings + ' | ' + then.places);
  check('matrix-grants a role that can edit roles is warned of', /The role Keeper can edit roles/.test(then.warnings) && await has('ban', 'keeper') === '1', then.warnings);
  if (process.env.SHOT) { await owner.screenshot({ path: process.env.SHOT }); await owner.setViewportSize({ width: 390, height: 780 }); await owner.screenshot({ path: process.env.SHOT.replace('.png', '-phone.png') }); }
  check('matrix-errors no page error', !rig.errors.length, rig.errors.slice(0, 3).join(' | '));
} catch (e) {
  check('matrix-run reached the end', false, 'at ' + at + ': ' + String(e && e.message || e).split('\n')[0].slice(0, 400));
} finally {
  await rig?.close();
}
console.log(failed.length ? 'PERMISSION_PAGE_FAIL ' + failed.length : 'PERMISSION_PAGE_OK');
process.exit(failed.length ? 1 : 0);
