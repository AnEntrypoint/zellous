import { check, createRig, eventually, failed, mutated, redRun, wait, wireweaveDir } from './term-rig.mjs';
import { startBlossom } from './blossom-local.mjs';
import { rmSync } from 'node:fs';

// The data saver by clicks: history asked of three relays and everything else of all, nothing sent to fewer, attached
// pictures fetched only when asked for, links not previewed, and off again it is as before. Local relays and file server.
if (process.argv.includes('--red')) {
  const page = [
    ['with the relays asked as before', ['/bridge/network.js', 'net.setReadLimit(on ? 3 : 0)', 'net.setReadLimit(0)'], 'saver-reads'],
    ['with links previewed anyway', ['/adapter/chat.js', '|| window.state.pref_datasaver === true ', ''], 'saver-links'],
  ];
  const library = [
    ['with authority read from fewer relays too', ['src/relay-pool.js', 'return !this.readLimit || !TRIMMABLE.test(subId) || this._isReader(url); }', 'return !this.readLimit || this._isReader(url); }'], 'saver-authority'],
  ];
  let ok = true;
  for (const [name, change, expect] of page) ok = redRun(process.argv[1], { name, env: { TERM_PAGE_MUTATIONS: JSON.stringify([change]) }, expect }) && ok;
  for (const [name, change, expect] of library) {
    const broken = mutated(wireweaveDir, [change]);
    ok = redRun(process.argv[1], { name, env: { WIREWEAVE_DIR: broken }, expect }) && ok;
    rmSync(broken, { recursive: true, force: true });
  }
  console.log(ok ? 'DATA_SAVER_RED_OK ' + (page.length + library.length) : 'DATA_SAVER_RED_FAIL');
  process.exit(ok ? 0 : 1);
}

const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAQAAAAECAIAAAAmkwkpAAAAEElEQVR4nGP8z8DwnwEOAA0RAgGfwTF1AAAAAElFTkSuQmCC', 'base64');
const rig = await createRig({ relayCount: 5 });
const blossom = startBlossom(Number(process.env.BLOSSOM_PORT || 7795), { publicBase: 'https://blossom.witness.test' });
const asked = [];
let at = 'start';
const person = async (page) => {
  await blossom.attach(page);
  await page.context().on('request', (r) => { if (/blossom\.witness\.test|preview\.example/.test(r.url())) asked.push({ page, url: r.url() }); });
  await page.context().route('https://preview.example/**', (route) => route.fulfill({ contentType: 'text/html', headers: { 'access-control-allow-origin': '*' }, body: '<html><head><meta property="og:title" content="Otter page"></head></html>' }));
};
// How many of this browser's relays hold each open request, by the start of its name.
const relaysAsked = (page) => page.evaluate(() => {
  const out = {};
  for (const r of window.__zellous.wireweave.pool.relays.values()) {
    if (r.ws?.readyState !== 1) continue;
    for (const id of r.subIds) { const family = /^(chat-(?!deleted|purge|live)|profiles-live|policy-|chat-live-)/.exec(id)?.[0]; if (family) (out[family] ||= new Set()).add(r.ws.url); }
  }
  return Object.fromEntries(Object.entries(out).map(([k, v]) => [k, v.size]));
});
const saver = async (page) => {
  await page.click('.ds-g3-ibtn[aria-label="user settings"]');
  await page.getByText('Chat & Media', { exact: true }).first().click({ timeout: 10000 });
  await page.getByLabel('Data saver', { exact: true }).first().click({ timeout: 8000 });
  await page.keyboard.press('Escape');
  await wait(1500);
};
const say = async (page, text) => { const box = page.locator('.ds-g3-comp textarea').first(); await box.fill(text); await box.press('Enter'); };

try {
  at = 'server';
  const owner = await rig.createServer('Thin house');
  await person(owner);
  const sid = (await rig.channelOf(owner)).server;
  const member = await rig.joinServer(sid);
  await person(member);
  await wait(2000);
  const before = await relaysAsked(member);

  at = 'switch on';
  await saver(member);
  await wait(1000);
  await member.reload();
  await member.waitForFunction((s) => window.appReady === true && window.__zellous.wireweave.pool.connectedCount() === 5, sid, { timeout: 45000 });
  await member.locator('#frSkip').click({ timeout: 3000 }).catch(() => {});
  // The invite link is still in the address, and asks again.
  await member.locator('#serverJoinPreviewModal button', { hasText: /join/i }).last().click({ timeout: 8000 }).catch(() => {});
  await wait(1500);
  await member.evaluate((s) => window.state.currentServerId === s || window.uiActions?.selectServer?.(s), sid);
  await member.locator('.ca-rail-channels a', { hasText: 'general' }).first().dispatchEvent('click', {}, { timeout: 20000 });
  await wait(4000);
  const on = await relaysAsked(member);
  const kept = await member.evaluate(() => window.__zellous.wireweave.pool.readLimit);
  check('saver-reads with the data saver on, kept across a reload, history and live names are asked of three relays at most', kept === 3 && on['chat-'] >= 1 && on['chat-'] <= 3 && on['profiles-live'] <= 3, JSON.stringify({ before, on, kept }));
  check('saver-authority permissions and live deletions and typing are still asked of every relay', on['policy-'] === 5 && on['chat-live-'] === 5, JSON.stringify(on));

  at = 'picture';
  asked.length = 0;
  await owner.locator('.ds-g3-plus input[type=file]').first().setInputFiles({ name: 'dot.png', mimeType: 'image/png', buffer: PNG });
  await owner.locator('.ds-g3-pstage-s').click({ timeout: 8000 });
  const offer = member.getByRole('button', { name: /^Show picture: / }).first();
  const offered = await offer.waitFor({ timeout: 30000 }).then(() => true, () => false);
  await wait(1500);
  const early = asked.filter((a) => a.page === member).length;
  check('saver-picture an attached picture is offered by name and size and not fetched before that', offered && early === 0, 'offered ' + offered + ', fetched ' + early);
  await offer.click({ timeout: 5000 }).catch(() => {});
  const drawn = await eventually(() => member.locator('img.ds-g3-pic').evaluateAll((all) => all.some((i) => i.naturalWidth > 0)), 15000);
  check('saver-picture-shown asked for, it is fetched and drawn', drawn && asked.some((a) => a.page === member), 'drawn ' + drawn);

  at = 'links';
  asked.length = 0;
  await say(member, 'see https://preview.example/saved and https://preview.example/photo.png');
  await eventually(() => owner.evaluate(() => window.chat.messages.some((m) => m.content.includes('preview.example/saved'))), 15000);
  await wait(3000);
  const fetched = asked.filter((a) => a.page === member).map((a) => a.url);
  check('saver-links a link sent is not fetched for a preview and a linked picture is not drawn', !fetched.length, fetched.join(' ') || 'nothing fetched');

  at = 'switch off';
  await saver(member);
  const off = await relaysAsked(member);
  const held = await member.getByRole('button', { name: /^Show picture: / }).count();
  check('saver-off turned off, every relay is asked again and nothing waits', off['policy-'] === 5 && off['chat-'] === 5 && held === 0 && (await member.evaluate(() => window.__zellous.wireweave.pool.readLimit)) === 0, JSON.stringify(off));
  check('saver-errors no page error', !rig.errors.length, rig.errors.slice(0, 3).join(' | '));
} catch (error) {
  check('saver-run reached the end', false, at + ': ' + error.message.split('\n')[0]);
} finally {
  await rig.close();
  blossom.close();
}
console.log(failed.length ? 'DATA_SAVER_FAIL ' + failed.length : 'DATA_SAVER_OK');
process.exit(failed.length ? 1 : 0);
