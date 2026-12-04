import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, symlinkSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { pathToFileURL } from 'node:url';
import { check, createRig, eventually, failed, mutated, redRun, sharesiesDir, wait, wireweaveDir } from './term-rig.mjs';

// A file store by clicks against the real sharesies store: pair, deposit what only the store holds, fetch it as a
// second member, a copy beside a public one, and removal. The command is run from the sharesies checkout with this
// wireweave. While the printed tag is older than the first release with a store, the pages are told it is that one.
const WARNING = 'A store is run by an admin on their own computer. They keep what you deposit, can see that you did, and see your network address.';
const extra = JSON.parse(process.env.STORE_MUTATIONS || '[]');

if (process.argv.includes('--red')) {
  const cases = [
    ['without the warning before the first use of a store', ['/features/file-stores.js', "const mark = 'zellous-store-warned:' + store;", "return true; const mark = 'zellous-store-warned:' + store;"], 'store-warned'],
    ['without the bytes being sent to the store', ['/features/files-panel.js', 'try { await deposit(store.key, listed,', 'try { if (0) await deposit(store.key, listed,'], 'store-only'],
  ];
  const ok = cases.map(([name, change, expect]) => redRun(process.argv[1], { name, env: { STORE_MUTATIONS: JSON.stringify([change]) }, expect })).every(Boolean);
  console.log(ok ? 'STORE_LIVE_RED_OK ' + cases.length : 'STORE_LIVE_RED_FAIL');
  process.exit(ok ? 0 : 1);
}

const release = await import(pathToFileURL(join(wireweaveDir, 'src/sharesies-release.js')).href);
const early = release.sharesiesStoreCommand('x', 'x') === '';
const tag = early ? release.SHARESIES_STORE_SINCE : release.SHARESIES_TAG;
process.env.TERM_PAGE_MUTATIONS = JSON.stringify([...(early ? [['/src/sharesies-release.js', "SHARESIES_TAG = '" + release.SHARESIES_TAG + "'", "SHARESIES_TAG = '" + tag + "'"]] : []), ...extra]);
if (early) console.log('note  the printed tag is ' + release.SHARESIES_TAG + '; the pages of this run are told ' + tag);

const current = mutated(sharesiesDir, []);
rmSync(join(current, 'node_modules'));
mkdirSync(join(current, 'node_modules'));
for (const name of readdirSync(join(sharesiesDir, 'node_modules'))) symlinkSync(name === 'wireweave' ? wireweaveDir : join(sharesiesDir, 'node_modules', name), join(current, 'node_modules', name));

const sha = (bytes) => createHash('sha256').update(bytes).digest('hex');
const blobs = new Map();
// A public file server that exists only inside the browsers: the store reads records by the same address rule as the
// page, which lists no http address. Nothing leaves this host.
const base = 'https://files.store-live.example';
const answerFiles = (page) => page.context().route(base + '/**', async (route) => {
  const request = route.request();
  const cors = { 'access-control-allow-origin': '*', 'access-control-allow-methods': 'GET, PUT, HEAD, OPTIONS', 'access-control-allow-headers': '*' };
  if (request.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: cors });
  if (request.method() === 'PUT') {
    const body = request.postDataBuffer();
    blobs.set(sha(body), body);
    return route.fulfill({ status: 200, headers: cors, contentType: 'application/json', body: JSON.stringify({ url: base + '/' + sha(body) }) });
  }
  const kept = blobs.get(new URL(request.url()).pathname.slice(1).split('.')[0]);
  return route.fulfill({ status: kept ? 200 : 404, headers: cors, body: kept || 'no' });
});
const home = join(tmpdir(), 'store-live-' + process.pid);
mkdirSync(home, { recursive: true });
const program = { text: '', child: null };
const held = (dir, hash) => existsSync(dir) && readdirSync(dir, { recursive: true }).some((name) => String(name).includes(hash));
const kept = (hash) => held(join(home, '.sharesies', 'store-files'), hash);
const flat = (text) => String(text).replace(/\s+/g, ' ').trim();

let rig;
let at = 'start';
try {
  rig = await createRig({ hostDir: current });
  const filesAt = async (page) => { await answerFiles(page); await page.evaluate((address) => { window.__zellous.wireweave.media.servers = [address]; }, base); };
  at = 'server';
  const owner = await rig.createServer('Store house');
  const ids = await rig.channelOf(owner);
  const member = await rig.joinServer(ids.server);
  await filesAt(owner);
  await filesAt(member);
  const serverMenu = async (label) => {
    await owner.locator('.ca-rail-servers a[aria-label="Store house"]').first().click({ button: 'right' });
    await owner.locator('.ds-ep-ctxmenu .ds-ep-ctxmenu-item', { has: owner.locator('.ds-ep-ctxmenu-label', { hasText: new RegExp('^' + label + '$') }) }).click({ timeout: 8000 });
  };

  at = 'pair';
  await serverMenu('File stores');
  const box = owner.locator('#storesModal');
  await box.locator('#storeChannels label', { hasText: '#general' }).locator('input').check();
  await owner.locator('#storeWantedName').fill('Shelf');
  await owner.locator('#storePair').click();
  const printed = await owner.locator('#storeCommand').inputValue({ timeout: 15000 });
  const code = (printed.match(/--pair (zpair1[0-9a-z]+)/) || [])[1];
  check('store-command the dialog prints the tagged command with the code and the name', printed === 'npx github:AnEntrypoint/sharesies#' + tag + ' store --pair ' + code + ' --name "Shelf"', printed.replace(code, 'zpair1\u2026'));
  const child = spawn('script', ['-qfec', "node '" + join(current, 'sharesies.mjs') + "' store --pair " + code + " --name Shelf", '/dev/null'], { detached: true, cwd: home, env: { PATH: process.env.PATH, HOME: home, TERM: 'xterm', COLUMNS: '200', LINES: '40' } });
  program.child = child;
  const hear = (d) => { program.text += String(d).replace(/\x1b\[[0-9;?]*[A-Za-z]/g, ''); };
  child.stdout.on('data', hear);
  child.stderr.on('data', hear);
  if (!await eventually(() => /Type yes to continue/.test(program.text), 60000)) throw new Error('the program did not ask: ' + program.text.slice(-600));
  child.stdin.write('yes\r');
  await owner.locator('#storeWords').waitFor({ timeout: 60000 });
  const words = await owner.locator('#storeWords').innerText();
  const said = flat(program.text);
  check('store-pair the program and the dialog show the same six words', words.split(' ').length === 6 && words.split(' ').every((w) => new RegExp('\\b' + w + '\\b').test(said)), words);
  await owner.locator('#storeConfirm').click();
  if (!await eventually(() => /sharesies store "Shelf" serves/.test(program.text), 60000)) throw new Error('the store did not start: ' + program.text.slice(-600));
  const listed = await owner.locator('#storesList [data-store]').first().innerText();
  const key = await owner.locator('#storesList [data-store]').first().getAttribute('data-store');
  check('store-listed the dialog lists the store with what it serves', /^Shelf \(npub1/.test(listed) && /Serves #general/.test(listed), flat(listed));
  await owner.locator('#storesClose').click();

  const panel = (page) => page.locator('#filesPanel');
  const openFiles = async (page) => { await page.locator('.ds-g3-filesbtn:visible').first().click({ timeout: 15000 }); await panel(page).waitFor({ timeout: 8000 }); };
  const status = (page) => page.locator('#filesStatus').innerText();
  const says = (page, pattern, ms = 60000) => eventually(async () => pattern.test(await status(page)), ms);
  const row = (page, name) => page.locator('#filesList > .files-row[data-name="' + name + '"]');
  const act = (page, verb, name) => page.getByRole('button', { name: verb + ' ' + name, exact: true }).first().click({ timeout: 15000 });
  const answer = async (page, label) => {
    const asking = page.getByRole('button', { name: label, exact: true });
    if (!await asking.waitFor({ timeout: 8000 }).then(() => true, () => false)) return '';
    const text = await page.locator('[role=alertdialog]:visible, [role=dialog]:visible').last().innerText();
    await asking.click();
    return flat(text);
  };
  const choose = async (page, name, body, where) => {
    await page.locator('#filesPick').setInputFiles({ name, mimeType: 'text/plain', buffer: Buffer.from(body) });
    await page.locator('#filesWhere').selectOption(where, { timeout: 20000 });
    await page.locator('#filesAdd').click();
  };
  const save = async (page, name, label = null) => {
    const got = page.waitForEvent('download', { timeout: 60000 }).then(async (d) => readFileSync(await d.path()).toString(), () => null);
    await act(page, 'Save', name);
    const asked = label ? await answer(page, label) : '';
    return { asked, body: await got };
  };

  at = 'warn';
  await openFiles(owner);
  await choose(owner, 'secret.txt', 'only the shelf has this', 'only:' + key);
  const asked = await answer(owner, 'Cancel');
  const nothing = await says(owner, /Nothing was added/, 10000);
  await wait(2000);
  check('store-warned before the first use the admin\u2019s sight of deposits and addresses is said, and declining sends nothing', asked.includes(WARNING) && nothing && !kept(sha('only the shelf has this')) && (await row(owner, 'secret.txt').count()) === 0, asked.slice(0, 200) || 'nothing asked');

  at = 'only';
  await owner.locator('#filesAdd').click();
  await answer(owner, 'Use it');
  const took = await says(owner, /The store Shelf keeps a copy/);
  check('store-only a file listed only on the store is deposited there and on no public server', took && kept(sha('only the shelf has this')) && !blobs.has(sha('only the shelf has this')), await status(owner));
  await openFiles(member);
  const seen = await eventually(async () => (await row(member, 'secret.txt').count()) === 1, 30000);
  const note = seen ? flat(await row(member, 'secret.txt').locator('.files-kept').innerText()) : '';
  const fetched = seen ? await save(member, 'secret.txt', 'Use it') : { asked: '', body: null };
  check('store-fetch another member sees which store keeps it, is warned, and saves the same bytes from the store', note === 'Kept by Shelf. Not on any public file server.' && fetched.asked.includes(WARNING) && fetched.body === 'only the shelf has this', note + ' | saved ' + (fetched.body === null ? 'nothing: ' + await status(member) : fetched.body.length + ' bytes'));

  at = 'copy';
  await choose(owner, 'later.txt', 'public first, kept later', '');
  await says(owner, /^Added later\.txt/);
  const before = kept(sha('public first, kept later'));
  await act(owner, 'Keep a copy in Shelf', 'later.txt');
  const copied = await says(owner, /The store Shelf keeps a copy/);
  const marked = await eventually(async () => /Kept by Shelf/.test(await row(member, 'later.txt').innerText()), 30000);
  blobs.delete(sha('public first, kept later'));
  const rescued = marked ? await save(member, 'later.txt') : { body: null };
  check('store-copy a public file sent to the store is marked, and saves from the store once the public server lost it', !before && copied && marked && rescued.body === 'public first, kept later', 'before ' + before + ', copied ' + copied + ', marked ' + marked + ', saved ' + (rescued.body === null ? 'nothing: ' + await status(member) : 'the bytes') + ' | owner: ' + await status(owner) + ' | member row: ' + flat(await row(member, 'later.txt').innerText().catch(() => 'none')));

  at = 'remove';
  await owner.locator('#filesClose').click();
  await serverMenu('File stores');
  await owner.locator('#storesList .stores-remove').first().click();
  const removed = await eventually(async () => /Removed\. It serves/.test(await owner.locator('#storesList').innerText()), 15000);
  await owner.locator('#storesClose').click();
  const gone = await eventually(async () => (await member.locator('#filesPanel #filesWhere').isHidden()), 30000);
  const after = await save(member, 'secret.txt');
  check('store-removed after Remove the panel offers the store no more and nothing is fetched from it', removed && gone && after.body === null, await status(member));
  at = 'audit';
  await wait(25000);
  await serverMenu('Audit log');
  const log = owner.locator('#auditList');
  const audit = await eventually(async () => /store .*Shelf/i.test(flat(await log.innerText())), 30000);
  check('store-audit the log has the store being added and removed', audit, flat(await log.innerText()).slice(0, 500));
  check('store-quiet no page error', !rig.errors.length, rig.errors.slice(0, 3).join(' | '));
} catch (error) {
  check('store-run reached the end', false, 'at ' + at + ': ' + String(error && error.message).split('\n').slice(0, 4).join(' | ') + ' || ' + flat(program.text).slice(-400).replace(/zpair1[0-9a-z]+/g, 'zpair1\u2026'));
} finally {
  if (program.child) try { process.kill(-program.child.pid, 'SIGKILL'); } catch {}
  await rig?.close();
  rmSync(home, { recursive: true, force: true });
  rmSync(current, { recursive: true, force: true });
}
console.log(failed.length ? 'STORE_LIVE_FAIL ' + failed.length : 'STORE_LIVE_OK');
process.exit(failed.length ? 1 : 0);
