import { rmSync } from 'node:fs';
import { check, createRig, eventually, failed, mutated, redRun, wait, wireweaveDir } from './term-rig.mjs';

if (process.argv.includes('--red')) {
  const dir = mutated(wireweaveDir, [['src/policy/listing.js', 'if (!hidden.length || (!!subject && subject === owner)) return true;', 'return true;']]);
  const seen = redRun(process.argv[1], { name: 'with the listing rule removed, a restricted name shows to a member', env: { WIREWEAVE_DIR: dir }, expect: 'restricted-listing' });
  rmSync(dir, { recursive: true, force: true });
  console.log(seen ? 'RESTRICTED_RED_OK' : 'RESTRICTED_RED_FAIL');
  process.exit(seen ? 0 : 1);
}

const { isPublic } = await import(wireweaveDir + '/src/policy/listing.js');
const { mergeBridgeChannels, parseBridgeChannels } = await import(wireweaveDir + '/src/bridge-channels.js');
const SECRET = 'vaultplans';
let rig;
let at = 'start';
try {
  const merged = mergeBridgeChannels({ channels: [{ id: 'own', name: 'own', type: 'text', restricted: true }, { id: 'under', name: 'under', type: 'threaded', parentChannelId: 'own' }], categories: [] }, [parseBridgeChannels(JSON.stringify({ channels: [{ id: 'dc', name: 'dc', type: 'text', restricted: true }] }))]).channels;
  check('listed bridged channels are public, restricted ones, their threads and unknown ones are not', isPublic(merged, 'dc') && !isPublic(merged, 'own') && !isPublic(merged, 'under') && !isPublic(merged, 'nowhere'));
  rig = await createRig();
  at = 'owner';
  const owner = await rig.createServer('Vault');
  const ids = await rig.channelOf(owner);
  const row = (page, name) => page.locator('.ca-rail-channels a[data-channel]', { hasText: name });
  await owner.locator('.ca-rail-servers a[aria-label="Vault"]').first().click({ button: 'right' });
  await owner.locator('.ds-ep-ctxmenu .ds-ep-ctxmenu-item', { has: owner.locator('.ds-ep-ctxmenu-label', { hasText: /^Create channel$/ }) }).click();
  const field = owner.locator('.modal-overlay.open input[type=text], .modal-overlay.open input:not([type])').first();
  await field.fill(SECRET);
  await field.press('Enter');
  await row(owner, SECRET).waitFor({ timeout: 10000 });
  await wait(1100);
  const settings = async () => {
    await row(owner, SECRET).first().click({ button: 'right' });
    await owner.locator('.ds-ep-ctxmenu .ds-ep-ctxmenu-item', { has: owner.locator('.ds-ep-ctxmenu-label', { hasText: /^Channel settings$/ }) }).click();
    await owner.locator('#csRestricted').waitFor({ timeout: 8000 });
  };
  await settings();
  const warned = await owner.locator('#channelSettingsModal').innerText();
  check('the setting says it is not secrecy', /Restricted is not secrecy/.test(warned) && /reads your relays can still see/.test(warned) && /not built yet/.test(warned), warned.replace(/\n/g, ' ').slice(0, 400));
  await owner.locator('#csRestricted').check();
  await owner.locator('#csSave').click();
  await owner.locator('#channelSettingsModal').waitFor({ state: 'detached', timeout: 8000 });
  await wait(1500);

  at = 'member';
  const member = await rig.joinServer(ids.server);
  await wait(2500);
  const everything = (page) => page.evaluate(() => document.body.innerText + ' ' + [...document.querySelectorAll('[aria-label],[title],[placeholder]')].map((e) => [e.getAttribute('aria-label'), e.getAttribute('title'), e.getAttribute('placeholder')].join(' ')).join(' '));
  const listings = [
    ['channel list', async () => {}],
    ['quick switcher', async () => { await member.keyboard.press('Control+p'); await member.locator('.ds-g3-sw').waitFor({ timeout: 5000 }); await member.keyboard.type('vault'); await wait(500); }],
    ['Discover', async () => { await member.locator('.ca-rail-server-explore:visible').first().click(); await member.locator('.ds-g3-discover-ch').first().waitFor({ timeout: 8000 }); await wait(500); }],
    ['channel mention', async () => { await member.locator('.ds-g3-comp textarea').click(); await member.keyboard.type('#vau'); await wait(600); }],
  ];
  const control = await everything(owner);
  check('control: the owner still sees it listed', control.includes(SECRET) && (await row(owner, SECRET).count()) === 1);
  for (const [name, open] of listings) {
    await open();
    const said = (await everything(member)).split('#vau').join('').split('vault ').join(' ');
    check('restricted-listing ' + name + ' does not name the channel to a member', !said.includes(SECRET), said.includes(SECRET) ? said.slice(Math.max(0, said.indexOf(SECRET) - 80), said.indexOf(SECRET) + 40).replace(/\n/g, ' | ') : '');
    await member.keyboard.press('Escape');
    await member.keyboard.press('Control+a');
    await member.keyboard.press('Backspace');
    await wait(300);
  }

  at = 'joining later';
  const later = await rig.open('&room=' + encodeURIComponent(ids.server));
  await later.locator('#serverJoinPreviewModal').waitFor({ timeout: 15000 });
  await wait(1500);
  check('restricted-listing the join preview does not name it', !(await everything(later)).includes(SECRET));
  const listingsOnRelay = await rig.stored(rig.urls[0], { kinds: [30078], '#t': ['zellous-discover'] });
  check('no Discover listing event names it', !JSON.stringify(listingsOnRelay).includes(SECRET));

  at = 'lifted';
  await settings();
  await owner.locator('#csRestricted').uncheck();
  await wait(1100);
  await owner.locator('#csSave').click();
  check('control: lifting the restriction lists it for the member', await eventually(async () => (await row(member, SECRET).count()) === 1));
  await wait(1100);
  await settings();
  await owner.locator('#csRestricted').check();
  await owner.locator('#csSave').click();
  check('restricted-listing restricting it again removes it from an open member', await eventually(async () => (await row(member, SECRET).count()) === 0));
  check('no page errors', rig.errors.length === 0, rig.errors.slice(0, 3).join(' | '));
} catch (e) {
  check('harness', false, at + ': ' + String(e && e.message).split('\n').slice(0, 5).join(' / '));
}
console.log(failed.length ? 'RESTRICTED_FAIL ' + failed.length : 'RESTRICTED_OK');
await rig?.close();
process.exit(failed.length ? 1 : 0);
