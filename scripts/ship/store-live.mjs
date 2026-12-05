import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { pathToFileURL } from 'node:url';
import { check as record, createRig, eventually, failed, redRun, wait, wireweaveDir } from './term-rig.mjs';

// A file store by clicks against the real released store: the line the dialog prints for checking the release file first
// is run as printed (it fetches the file from GitHub, compares its sum and runs that copy), with only --name already in it.
// Pair, deposit what only the store holds, fetch it as a second member, a copy beside a public one, and removal.
const WARNING = 'A store is run by an admin on their own computer. They keep what you deposit, can see that you did, and see your network address.';
const extra = JSON.parse(process.env.STORE_MUTATIONS || '[]');
// A red run stops at the check it is about.
const check = (name, ok, detail) => { record(name, ok, detail); if (name.split(' ')[0] === process.env.STORE_STOP) throw 'done'; };
// --held: the store is started with --quarantine on, and only what a held deposit looks like is run.
const heldRun = process.argv.includes('--held');

if (process.argv.includes('--red')) {
  const cases = [
    ['without the warning before the first use of a store', ['/features/file-stores.js', "const mark = 'zellous-store-warned:' + store;", "return true; const mark = 'zellous-store-warned:' + store;"], 'store-warned'],
    ['without the bytes being sent to the store', ['/features/files-panel.js', 'try { await deposit(store.key, listed,', 'try { if (0) await deposit(store.key, listed,'], 'store-only'],
    ['without asking for the owner\u2019s copy when nothing holds the file', ['/features/files-panel.js', 'return askForCopy(store, file, row, send, refused);', 'return refused(e);'], 'store-resend'],
    ['without asking the store for the file after sending it again', ['/features/files-panel.js', 'await givenBack(store.key, file); say(', 'say('], 'store-resend-add'],
  ];
  const ok = cases.map(([name, change, expect]) => redRun(process.argv[1], { name, env: { STORE_MUTATIONS: JSON.stringify([change]), STORE_STOP: expect }, expect })).every(Boolean);
  console.log(ok ? 'STORE_LIVE_RED_OK ' + cases.length : 'STORE_LIVE_RED_FAIL');
  process.exit(ok ? 0 : 1);
}

const { SHARESIES_TAG, SHARESIES_RUN_COMMAND, SHARESIES_SHA256 } = await import(pathToFileURL(join(wireweaveDir, 'src/sharesies-release.js')).href);
// Told by the witness to, the page finds that the store does not give the file back, whatever the store does.
const LOSES = ['/features/files-panel.js', 'try { await withStore(key, (guest) => guest.fetch({', "try { if (window.__storeLoses) throw new Error('not available'); await withStore(key, (guest) => guest.fetch({"];
process.env.TERM_PAGE_MUTATIONS = JSON.stringify([...extra, LOSES]);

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
  rig = await createRig();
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
  const sum = flat(await box.locator('.sharesies-sum').innerText());
  const checked = await box.locator('.sharesies-checked').inputValue();
  check('store-command the dialog prints the release file command, its sum and the checking line', printed === SHARESIES_RUN_COMMAND + ' store --pair ' + code + ' --name "Shelf"' && sum.includes(SHARESIES_SHA256) && /npx does not check it/.test(sum) && checked.includes('sha256sum -c && npx -y -p ') && checked.endsWith(' sharesies store --pair ' + code + ' --name "Shelf"'), printed.replace(code, 'zpair1\u2026'));
  const child = spawn('script', ['-qfec', checked + (heldRun ? ' --quarantine on' : ''), '/dev/null'], { detached: true, cwd: home, env: { ZL_RUN: process.env.ZL_RUN || '', PATH: process.env.PATH, HOME: home, TERM: 'xterm', COLUMNS: '200', LINES: '40', npm_config_cache: join(home, 'npm') } });
  program.child = child;
  const hear = (d) => { program.text += String(d).replace(/\x1b\[[0-9;?]*[A-Za-z]/g, ''); };
  child.stdout.on('data', hear);
  child.stderr.on('data', hear);
  const started = Date.now();
  if (!await eventually(() => /Type yes to continue/.test(program.text), 240000)) throw new Error('the program did not ask: ' + program.text.slice(-600));
  const verified = /sharesies-[0-9.]+\.tgz: OK/.test(program.text);
  console.log('note  checked, installed and asking after ' + Math.round((Date.now() - started) / 1000) + ' s; ' + SHARESIES_TAG);
  check('store-sum the checking line passes the sum before it runs anything', verified, flat(program.text).slice(0, 200).replace(code, 'zpair1\u2026'));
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

  if (heldRun) {
    at = 'held';
    const body = 'held until the admin lets it through';
    await openFiles(owner);
    await choose(owner, 'queued.txt', body, 'only:' + key);
    await answer(owner, 'Use it');
    const waiting = await says(owner, /waiting for its admin/);
    const marked = await eventually(async () => /Kept by Shelf \(waiting for its admin\)/.test(await row(owner, 'queued.txt').innerText()), 20000);
    await openFiles(member);
    const early = await eventually(async () => (await row(member, 'queued.txt').count()) === 1, 30000) ? (await save(member, 'queued.txt', 'Use it')).body : 'not listed';
    const refusal = await status(member);
    check('store-held a held deposit is said to wait for the store\u2019s admin, is marked so, and nobody can fetch it', waiting && marked && early === null, 'status ' + waiting + ', marked ' + marked + ', member: ' + refusal);
    const release = spawn('script', ['-qfec', SHARESIES_RUN_COMMAND + ' store release ' + sha(body), '/dev/null'], { cwd: home, env: { ZL_RUN: process.env.ZL_RUN || '', PATH: process.env.PATH, HOME: home, TERM: 'xterm', COLUMNS: '200', LINES: '40', npm_config_cache: join(home, 'npm') } });
    let out = '';
    release.stdout.on('data', (d) => { out += d; });
    await new Promise((done) => { const timer = setTimeout(() => { release.kill('SIGKILL'); done(); }, 120000); release.on('exit', () => { clearTimeout(timer); done(); }); });
    await wait(3000);
    const late = await save(member, 'queued.txt');
    check('store-released once the admin releases it at the computer, another member saves it', /released/.test(out) && late.body === body, flat(out).slice(-80) + ' | ' + (late.body === null ? await status(member) : 'saved'));
    check('store-quiet no page error', !rig.errors.length, rig.errors.slice(0, 3).join(' | '));
    throw 'done';
  }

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

  at = 'resend';
  const lostBody = 'only the shelf has this';
  const folder = join(home, '.sharesies', 'store-files');
  rmSync(join(folder, 'blobs', sha(lostBody)));
  await act(member, 'Save', 'secret.txt');
  const said404 = await says(member, /did not give it/);
  const reason = await status(member);
  await act(owner, 'Send again to Shelf', 'secret.txt');
  const mine = row(owner, 'secret.txt').getByLabel('Your copy of secret.txt for Shelf');
  const asks = await mine.waitFor({ timeout: 30000 }).then(() => true, () => false);
  let wrong = false;
  const offer = async (body) => mine.setInputFiles({ name: 'secret.txt', mimeType: 'text/plain', buffer: Buffer.from(body) });
  if (asks) {
    await offer('some other text');
    wrong = await says(owner, /not the same file/, 15000);
    await offer(lostBody);
  }
  const resent = asks && await eventually(async () => (await mine.count()) === 0 && /The store Shelf keeps a copy/.test(await status(owner)), 90000);
  const mended = resent ? await save(member, 'secret.txt') : { body: null };
  check('store-resend after the store lost a file, its owner is asked for their copy, another file is refused, and the store keeps it again', said404 && asks && wrong && resent && mended.body === lostBody, 'member told: ' + reason + ' | asked ' + asks + ', wrong refused ' + wrong + ', taken ' + resent + ', saved ' + (mended.body === lostBody));

  // A store that takes the bytes and still gives nothing back, as releases up to 2.0.15 did once their index held the file.
  rmSync(join(folder, 'blobs', sha(lostBody)));
  await owner.evaluate(() => { window.__storeLoses = true; });
  await act(owner, 'Send again to Shelf', 'secret.txt');
  if (await mine.waitFor({ timeout: 30000 }).then(() => true, () => false)) await offer(lostBody);
  const told = await says(owner, /says it has it but does not give it back/);
  const printedAdd = (await status(owner)).split('in place of FILE: ')[1] || '';
  rmSync(join(folder, 'blobs', sha(lostBody)), { force: true });
  const own = join(home, 'secret.txt');
  writeFileSync(own, lostBody);
  const adding = spawn('script', ['-qfec', printedAdd.replace(/FILE$/, "'" + own + "'"), '/dev/null'], { cwd: home, env: { ZL_RUN: process.env.ZL_RUN || '', PATH: process.env.PATH, HOME: home, TERM: 'xterm', COLUMNS: '200', LINES: '40', npm_config_cache: join(home, 'npm') } });
  let added = '';
  adding.stdout.on('data', (d) => { added += d; });
  await new Promise((done) => { const timer = setTimeout(() => { adding.kill('SIGKILL'); done(); }, 120000); adding.on('exit', () => { clearTimeout(timer); done(); }); });
  await owner.evaluate(() => { window.__storeLoses = false; });
  const healed = told ? await save(member, 'secret.txt') : { body: null };
  check('store-resend-add a store that cannot give it back is not said to keep it, and the printed command, run at that computer as printed, puts it back and a member saves it', told && printedAdd === SHARESIES_RUN_COMMAND + ' store add FILE' && /kept /.test(added) && healed.body === lostBody, 'told ' + told + ' | ' + flat(added).slice(-120) + ' | saved ' + (healed.body === lostBody));

  // A store that has forgotten the file altogether takes it from its owner by clicks alone.
  const indexFile = join(folder, 'index.json');
  const index = JSON.parse(readFileSync(indexFile, 'utf8'));
  delete index.files[sha(lostBody)];
  writeFileSync(indexFile, JSON.stringify(index));
  rmSync(join(folder, 'blobs', sha(lostBody)));
  await act(owner, 'Send again to Shelf', 'secret.txt');
  const again = await mine.waitFor({ timeout: 30000 }).then(() => true, () => false);
  if (again) await offer(lostBody);
  const taken = again && await eventually(async () => (await mine.count()) === 0 && /The store Shelf keeps a copy/.test(await status(owner)), 90000);
  const back = taken ? await save(member, 'secret.txt') : { body: null };
  check('store-resend-forgotten a store that forgot the file keeps it again from the owner\u2019s copy and a member saves it', taken && kept(sha(lostBody)) && back.body === lostBody, 'asked ' + again + ', taken ' + taken + ', saved ' + (back.body === lostBody) + ' | ' + await status(owner));
  const offered = await owner.locator('.files-restore').count() + await member.locator('.files-restore').count();
  check('store-resend-private a file listed only on a store was never offered to or sent to a public file server', !blobs.has(sha(lostBody)) && offered === 0, 'on a public server ' + blobs.has(sha(lostBody)) + ', public offers ' + offered);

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
  if (error !== 'done') check('store-run reached the end', false, 'at ' + at + ': ' + String(error && error.message).split('\n').slice(0, 4).join(' | ') + ' || ' + flat(program.text).slice(-400).replace(/zpair1[0-9a-z]+/g, 'zpair1\u2026'));
} finally {
  if (program.child) try { process.kill(-program.child.pid, 'SIGKILL'); } catch {}
  await rig?.close();
  rmSync(home, { recursive: true, force: true });
}
console.log(failed.length ? 'STORE_LIVE_FAIL ' + failed.length : 'STORE_LIVE_OK');
process.exit(failed.length ? 1 : 0);
