import { check, createRig, eventually, failed, mutated, redRun, sharesiesDir, wait, wireweaveDir } from './term-rig.mjs';
import { startBlossom } from './blossom-local.mjs';
import { rmSync } from 'node:fs';

// Pictures sent by clicks lose where and with what they were taken before they leave the browser; the switch in
// settings sends them as they are. A relay and a file server on this host.
if (process.argv.includes('--red')) {
  const page = [
    ['with direct messages sending the file as chosen', ['/bridge/dm.js', 'file = await ww.media.prepare(file);', ''], 'picture-dm'],
    ['with the switch ignored', ['/bridge/media.js', 'state.pref_strippics === false', 'false'], 'picture-switch'],
  ];
  const library = [
    ['with a channel picture sent as chosen', ['src/media.js', 'this.upload(await this.prepare(file), { onProgress, signal })', 'this.upload(file, { onProgress, signal })'], 'picture-channel'],
    ['with a picture added to Files as chosen', ['src/files.js', 'if (!url) file = await this.media.prepare(file);', ''], 'picture-files'],
  ];
  let ok = true;
  for (const [name, change, expect] of page) ok = redRun(process.argv[1], { name, env: { TERM_PAGE_MUTATIONS: JSON.stringify([change]) }, expect }) && ok;
  for (const [name, change, expect] of library) {
    const broken = mutated(wireweaveDir, [change]);
    // The panel prepares the picture too, so that one only shows with both removed.
    const env = { WIREWEAVE_DIR: broken, ...(expect === 'picture-files' ? { TERM_PAGE_MUTATIONS: JSON.stringify([['/features/files-panel.js', 'const sending = await files.media.prepare(file);', 'const sending = file;']]) } : {}) };
    ok = redRun(process.argv[1], { name, env, expect }) && ok;
    rmSync(broken, { recursive: true, force: true });
  }
  console.log(ok ? 'PICTURES_RED_OK ' + (page.length + library.length) : 'PICTURES_RED_FAIL');
  process.exit(ok ? 0 : 1);
}

const PLACE = 'GPS-SECRET-PLACE';
const rig = await createRig();
const blossom = startBlossom(Number(process.env.BLOSSOM_PORT || 7794), { publicBase: 'https://blossom.witness.test' });
let at = 'start';
const person = async (page) => {
  await blossom.attach(page);
  await page.evaluate(() => { const ww = window.__zellous.wireweave; ww.files.addressOk = (url) => url.startsWith('https://blossom.witness.test/'); });
};
// A real photograph made by this browser, 40 by 20, with a place and "turned a quarter" written into it.
const photo = async (page) => Buffer.from(await page.evaluate(async (place) => {
  const canvas = Object.assign(document.createElement('canvas'), { width: 40, height: 20 });
  const draw = canvas.getContext('2d');
  draw.fillStyle = 'rgb(' + Math.floor(Math.random() * 256) + ',90,40)';
  draw.fillRect(0, 0, 40, 20);
  const plain = new Uint8Array(await (await new Promise((r) => canvas.toBlob(r, 'image/jpeg'))).arrayBuffer());
  const body = [...'Exif\0\0MM\0*\0\0\0\x08\0\x01\x01\x12\0\x03\0\0\0\x01\0\x06\0\0\0\0\0\0' + place].map((c) => c.charCodeAt(0));
  return [0xff, 0xd8, 0xff, 0xe1, 0, body.length + 2, ...body, ...plain.subarray(2)];
}, PLACE));
const choose = (input, buffer, name) => input.setInputFiles({ name, mimeType: 'image/jpeg', buffer });
const stored = () => [...blossom.blobs.values()].map((b) => b.body);
const newest = async (before) => (await eventually(() => blossom.blobs.size > before, 30000)) ? stored().at(-1) : null;
const drawn = (page, selector) => eventually(() => page.locator(selector).evaluateAll((all) => all.some((i) => i.naturalWidth === 20 && i.naturalHeight === 40)), 30000);
const send = async (page, picture, name) => {
  await choose(page.locator('.ds-g3-plus input[type=file]:visible, .ds-g3-plus input[type=file]').first(), picture, name);
  await page.locator('.ds-g3-pstage-s').click({ timeout: 8000 });
};

try {
  at = 'server';
  const owner = await rig.createServer('Photo house');
  await person(owner);
  const sid = (await rig.channelOf(owner)).server;
  const member = await rig.joinServer(sid);
  await person(member);
  const picture = await photo(owner);

  at = 'channel';
  let before = blossom.blobs.size;
  await send(owner, picture, 'holiday.jpg');
  const posted = await newest(before);
  const shown = await drawn(member, 'img.ds-g3-pic');
  check('picture-channel a picture sent to a channel is stored without its place, and still shows the right way up', !!posted && !posted.includes(PLACE) && shown, 'stored ' + posted?.length + ' of ' + picture.length + ' bytes, drawn turned ' + shown);

  at = 'files';
  await owner.locator('.ds-g3-filesbtn:visible').first().click({ timeout: 15000 });
  await owner.locator('#filesPanel').waitFor();
  before = blossom.blobs.size;
  await choose(owner.locator('#filesPick'), await photo(owner), 'plan.jpg');
  await owner.locator('#filesAdd').click();
  const added = await newest(before);
  check('picture-files a picture added to Files is stored without its place', !!added && !added.includes(PLACE), 'stored ' + added?.length);
  await owner.locator('#filesClose').click();

  at = 'direct message';
  const other = await member.evaluate(() => window.state.nostrPubkey);
  await owner.evaluate((pk) => { window.state.homeMode = true; window.state.currentServerId = null; window.state.activeDmPeer = pk; }, other);
  const mine = await owner.evaluate(() => window.state.nostrPubkey);
  await member.evaluate((pk) => { window.state.homeMode = true; window.state.currentServerId = null; window.state.activeDmPeer = pk; }, mine);
  await wait(1500);
  await send(owner, await photo(owner), 'us.jpg');
  const held = () => member.evaluate(async (place) => {
    const file = window.dm.messages.find((m) => !m.mine && m.file?.name === 'us.jpg')?.file;
    if (!file?.objectUrl) return null;
    const text = await (await fetch(file.objectUrl)).text();
    return { place: text.includes(place), size: file.size };
  }, PLACE);
  await eventually(async () => !!(await held()), 45000);
  const got = await held();
  check('picture-dm a picture sent in a direct message arrives without its place', !!got && !got.place, JSON.stringify(got));

  at = 'switch';
  await owner.evaluate((s) => { window.state.homeMode = false; window.state.activeDmPeer = null; window.state.currentServerId = s; }, sid);
  await owner.locator('.ca-rail-channels a', { hasText: 'general' }).first().dispatchEvent('click');
  await owner.click('.ds-g3-ibtn[aria-label="user settings"]');
  await owner.getByText('Chat & Media', { exact: true }).first().click({ timeout: 10000 });
  if (process.env.DUMP) console.log(await owner.evaluate(() => { const el = [...document.querySelectorAll('*')].find((x) => !x.children.length && /location and camera/i.test(x.textContent)); return el ? el.parentElement.parentElement.outerHTML.slice(0, 1500) : 'absent: ' + [...document.querySelectorAll('[role=tab], .ds-g3-nav button, .ds-g3-snav *')].map((x) => x.textContent).join('|').slice(0, 600); }));
  const toggle = owner.getByLabel(/Remove location and camera details/i).first();
  const wasOn = await toggle.isChecked().catch(() => null);
  await toggle.click({ timeout: 8000 });
  await owner.keyboard.press('Escape');
  before = blossom.blobs.size;
  await send(owner, await photo(owner), 'asis.jpg');
  const asIs = await newest(before);
  check('picture-switch with removal turned off in settings the picture is sent as it is', wasOn === true && !!asIs && asIs.includes(PLACE), 'on before ' + wasOn + ', stored ' + asIs?.length);
  check('picture-errors no page error', !rig.errors.length, rig.errors.slice(0, 3).join(' | '));
} catch (error) {
  check('picture-run reached the end', false, at + ': ' + error.message.split('\n')[0]);
} finally {
  await rig.close();
  blossom.close();
}
console.log(failed.length ? 'PICTURES_FAIL ' + failed.length : 'PICTURES_OK');
process.exit(failed.length ? 1 : 0);
