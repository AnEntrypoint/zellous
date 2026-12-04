import { join } from 'node:path';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { check, createRig, eventually, failed, NT, redRun } from './term-rig.mjs';

// Private channels from the first screen, by clicks (red checks K1, K2, K10, K11, K12 of
// docs/notes/private-channels.md at the page): make one, read, reply, remove someone, and then look for the
// words in everything the run left behind: the relays, every browser's storage, every console line.
if (process.argv.includes('--red')) {
  const results = [
    ['without the menu entry', ['/features/place-menus.js', "mayMakePrivate(serverId) && { label: 'Create private channel'", "false && { label: 'Create private channel'"], 'priv-ui-menu'],
    ['with drafts saved', ['/features/drafts.js', 'if (keep) unkept.delete(key); else unkept.add(key);', 'unkept.delete(key);'], 'priv-ui-store'],
    ['with the text kept in a reminder', ['/adapter/chat.js', "const withoutText = (item) => (sealedHere() ? { ...item, text: 'a message in a private channel', channelName: 'private channel' } : item);", 'const withoutText = (item) => item;'], 'priv-ui-store'],
    ['with private channels left out of search', ['/modules/inbox/index.js', '...openedPrivate(serverId, sealed())', ''], 'priv-ui-search'],
    ['without opening the new channel', ['/features/private-channels.js', 'if (made) window.ui.actions.switchChannel(made);', 'if (!made) window.ui.actions.switchChannel(made);'], 'priv-ui-opens'],
    ['without saying the old posts stay public', ['/features/private-channels.js', "from ? hint(staysPublic(from.name)", "false ? hint(staysPublic(from.name)"], 'priv-ui-convert'],
    ['without the lost-device text', ['/features/private-channels.js', '...LOST.map((line) => hint(line))', ''], 'priv-ui-lost'],
    ['without files in private channels', ['/features/files-panel.js', 'export const filesRefusal = (serverId, channel) => (', "export const filesRefusal = (serverId, channel) => (isSealed(channel) ? 'not-signed-in' : "], 'priv-ui-run'],
    ['with the text in the notification', ['/bridge/unread.js', "body: event.sealed ? 'Open Zellous to read it.' : event.content,", 'body: event.content,'], 'priv-ui-notify'],
    ['without Rename in the menu', ['/features/place-menus.js', 'serverId && mayRenamePrivate(serverId, channel) && {', 'false && {'], 'priv-ui-run'],
    ['with the text written to the console', ['/adapter/chat.js', 'const mentions = mentionsFor(key, text);', 'const mentions = mentionsFor(key, text); console.log(text);'], 'priv-ui-log'],
  ].map(([name, change, expect]) => redRun(process.argv[1], { name, env: { TERM_PAGE_MUTATIONS: JSON.stringify([change]) }, expect }));
  console.log(results.every(Boolean) ? 'PRIVATE_PAGE_RED_OK ' + results.length : 'PRIVATE_PAGE_RED_FAIL');
  process.exit(results.every(Boolean) ? 0 : 1);
}

const NAME = 'plans-quartz-71';
const NEW_NAME = 'plans-onyx-88';
const FILE = { name: 'ledger-gannet-6612.txt', folder: 'folder-teal-2201', body: 'the sealed figures are plover-3307', call: '@everyone meet at the weir-6118' };
const WORDS = { first: 'the vault code is heron-4411', draft: 'unsent thought about marmot-9080', reminder: 'collect the parcel osprey-3321', reply: 'noted, bringing the badger-5150', after: 'new plan after the change ibis-7007' };
const flat = (text) => String(text).replace(/\s+/g, ' ').trim();
const shot = async (page, name) => { if (process.env.SHOTS) await page.screenshot({ path: join(process.env.SHOTS, name + '.png') }); };
const printed = [];
const watch = (page, who) => { page.on('console', (m) => { printed.push(who + ' ' + m.text()); }); return page; };

let rig;
let at = 'start';
try {
  rig = await createRig();
  at = 'server';
  const owner = watch(await rig.createServer('Private house'), 'owner');
  const ids = await rig.channelOf(owner);
  const member = watch(await rig.joinServer(ids.server), 'member');
  const stranger = watch(await rig.joinServer(ids.server), 'stranger');
  // The file server of the private files: it keeps every body and header it is given. No public one is ever asked.
  const blobs = new Map();
  const uploads = [];
  const STORE = 'https://files.private-page.example';
  for (const page of [owner, member, stranger]) {
    for (const real of ['blossom.nostr.build', 'files.sovbit.host', 'nostrcheck.me']) await page.context().route('https://' + real + '/**', (route) => route.abort());
    await page.context().route(STORE + '/**', async (route) => {
      const request = route.request();
      const cors = { 'access-control-allow-origin': '*', 'access-control-allow-methods': 'GET, PUT, HEAD, OPTIONS', 'access-control-allow-headers': '*' };
      if (request.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: cors });
      if (request.method() === 'PUT') {
        const body = request.postDataBuffer() || Buffer.alloc(0);
        const hash = createHash('sha256').update(body).digest('hex');
        const signed = Buffer.from(String((await request.allHeaders()).authorization || '').slice(6), 'base64').toString();
        uploads.push(body.toString('latin1') + ' ' + JSON.stringify(await request.allHeaders()) + ' ' + signed + ' ' + request.url());
        blobs.set(hash, body);
        return route.fulfill({ status: 200, headers: { ...cors, 'content-type': 'application/json' }, body: JSON.stringify({ url: STORE + '/' + hash }) });
      }
      const kept = blobs.get(new URL(request.url()).pathname.slice(1).split('.')[0]);
      return route.fulfill(kept ? { status: 200, headers: { ...cors, 'content-type': 'application/octet-stream' }, body: kept } : { status: 404, headers: cors, body: 'no' });
    });
    await page.evaluate((base) => { window.__zellous.wireweave.media.servers = [base]; }, STORE);
  }
  const memberKey = await member.evaluate(() => window.state.nostrPubkey);
  const input = (page) => page.locator('.ds-g3-comp textarea').first();
  const say = async (page, text) => { await input(page).fill(text); await input(page).press('Enter'); };
  const line = (page, text) => page.locator('.ds-g3-msg', { hasText: text });
  const sees = (page, text, ms = 30000) => eventually(async () => (await line(page, text).count()) === 1, ms);
  await say(member, 'hello, I am new here');
  check('priv-ui-general the member is heard in an ordinary channel', await sees(owner, 'hello, I am new here'));

  const menu = async (page, target = '.ca-rail-servers a[aria-label="Private house"]') => {
    await page.locator(target).first().click({ button: 'right' });
    await page.locator('.ds-ep-ctxmenu').first().waitFor({ timeout: 8000 });
    return page.locator('.ds-ep-ctxmenu .ds-ep-ctxmenu-label').allInnerTexts();
  };
  const choose = (page, label) => page.locator('.ds-ep-ctxmenu .ds-ep-ctxmenu-item', { has: page.locator('.ds-ep-ctxmenu-label', { hasText: new RegExp('^' + label + '$') }) }).click({ timeout: 8000 });
  const giveRole = async (on) => {
    await menu(owner);
    await choose(owner, 'Roles and permissions');
    await owner.locator('#rolesTab-people').click();
    await owner.locator('#rolePerson').selectOption(memberKey);
    const box = owner.locator('#rolePersonRoles label', { hasText: 'Moderator' }).locator('input');
    await box.setChecked(on);
    await owner.locator('#personSave').click();
    const sure = owner.getByRole('dialog').getByRole('button', { name: /^(Save anyway|Continue|Confirm|Yes)/ });
    await sure.first().click({ timeout: 1500 }).catch(() => {});
    await owner.waitForTimeout(1500);
    await owner.locator('#rolesModal button', { hasText: /^Close$/ }).first().click({ timeout: 4000 }).catch(() => owner.keyboard.press('Escape'));
  };
  at = 'role';
  await giveRole(true);

  at = 'make';
  const theirs = await menu(member);
  await member.keyboard.press('Escape');
  const mine = await menu(owner);
  check('priv-ui-menu the owner finds Create private channel, a member does not', mine.includes('Create private channel') && !theirs.includes('Create private channel'), 'owner ' + mine.includes('Create private channel') + ', member ' + theirs.includes('Create private channel'));
  await choose(owner, 'Create private channel');
  const dialog = owner.locator('#privateNew');
  const said = flat(await dialog.innerText());
  check('priv-ui-warn the dialog says what relays see, that a removal takes nothing back and that a remote signer may be slow', /Relays see who posts here/.test(said) && /keeps everything they could already read, for good/.test(said) && /remote signer, opening a private channel can be slow/.test(said) && /cannot be taken back/.test(said), said.slice(0, 120));
  await owner.locator('#privateName').fill(NAME);
  await dialog.locator('label', { hasText: 'Admin' }).locator('input').uncheck();
  await dialog.locator('label', { hasText: 'Moderator' }).locator('input').check();
  await shot(owner, '1-new');
  await owner.locator('#privateMake').click();
  const row = (page, name = NAME) => page.locator('.ca-rail-channels a', { hasText: name });
  await row(owner).first().waitFor({ timeout: 30000 });
  const opened = await eventually(async () => (await input(owner).getAttribute('placeholder')) === 'Message #' + NAME, 15000);
  check('priv-ui-opens making it opens it, so nothing typed next goes to the channel left behind', opened, await input(owner).getAttribute('placeholder'));
  if (!opened) throw new Error('not in the new channel');
  await say(owner, WORDS.first);
  check('priv-ui-post the owner posts in it', await sees(owner, WORDS.first));

  at = 'read';
  check('priv-ui-listed the member sees it by name, someone without the role does not', await eventually(async () => (await row(member).count()) === 1, 30000) && (await row(stranger).count()) === 0, 'member ' + await row(member).count() + ', stranger ' + await row(stranger).count());
  await row(member).first().click();
  check('priv-ui-read the member reads the post', await sees(member, WORDS.first), flat(await member.locator('.ds-g3-comp').first().innerText().catch(() => '')));
  await say(member, WORDS.reply);
  check('priv-ui-reply and replies', await sees(owner, WORDS.reply));
  await shot(member, '2-member');

  at = 'files';
  const openFiles = async (page, name = NAME) => { await menu(page, '.ca-rail-channels a:has-text("' + name + '")'); await choose(page, 'Files'); await page.locator('#filesPanel').waitFor({ timeout: 10000 }); };
  const fileRow = (page) => page.locator('#filesList .files-row[data-name="' + FILE.name + '"]').first();
  await openFiles(owner);
  const noteSaid = flat(await owner.locator('#filesNote').innerText());
  await owner.locator('#filesPick').setInputFiles({ name: FILE.name, mimeType: 'text/plain', buffer: Buffer.from(FILE.body) });
  await owner.locator('#filesFolder').fill(FILE.folder);
  await owner.locator('#filesAdd').click({ timeout: 15000 });
  await fileRow(owner).waitFor({ timeout: 30000 });
  await openFiles(member);
  const theyList = await eventually(async () => (await fileRow(member).count()) === 1, 30000);
  let got = '';
  if (theyList) {
    const [download] = await Promise.all([member.waitForEvent('download', { timeout: 20000 }), fileRow(member).getByRole('button', { name: 'Save ' + FILE.name }).click()]);
    got = readFileSync(await download.path(), 'utf8');
  }
  check('priv-ui-file a file added in the private channel is listed to a member and saves as the same bytes, after saying it is encrypted first', /Encrypted in this browser before upload/.test(noteSaid) && theyList && got === FILE.body && uploads.length === 1, 'listed ' + theyList + ', same ' + (got === FILE.body) + ', uploads ' + uploads.length);
  await shot(member, '2b-files');
  const fileKeys = await owner.evaluate(async ([sid]) => (await window.__zellous.wireweave.files.list(sid, window.state.currentChannel.id)).map((f) => f.secret), [ids.server]);
  for (const page of [owner, member]) await page.locator('#filesClose').click();
  check('priv-ui-file-line the channel says a file was added, to those who read it', await sees(member, 'Added a file: ' + FILE.name));

  at = 'notify';
  const general = owner.locator('.ca-rail-channels a', { hasText: 'general' }).first();
  await member.locator('.ca-rail-channels a', { hasText: 'general' }).first().click();
  await member.evaluate(() => {
    window.__notes = [];
    window.__realNotification = window.Notification;
    window.Notification = Object.assign(function (title, options) { window.__notes.push(title + ' | ' + (options && options.body)); this.close = () => {}; }, { permission: 'granted' });
    window.state.pref_desktop = true;
    Object.defineProperty(document, 'hidden', { configurable: true, get: () => true });
  });
  await say(owner, FILE.call);
  const notes = () => member.evaluate(() => window.__notes);
  const rung = await eventually(async () => (await notes()).length >= 1, 20000);
  const counted = await member.evaluate((name) => { const c = window.state.channels.find((x) => x.name === name); return { unread: window.nostrUnread.countFor(c.id), pings: window.nostrUnread.pingsFor()[c.id] || 0 }; }, NAME);
  const told = (await notes()).join(' / ');
  check('priv-ui-notify a call in a private channel one is not looking at is counted, pings, and notifies without its text or the channel name', rung && counted.unread >= 1 && counted.pings === 1 && /in a private channel \| Open Zellous to read it\./.test(told) && !told.includes('weir-6118') && !told.includes(NAME), JSON.stringify(counted) + ' ' + told);
  await member.evaluate(() => { delete document.hidden; window.Notification = window.__realNotification; window.state.pref_desktop = false; });
  await row(member).first().click();

  at = 'storage';
  await input(owner).fill(WORDS.draft);
  await owner.waitForTimeout(900);
  const whileTyping = await owner.evaluate(() => JSON.stringify({ ...localStorage }));
  await general.click();
  await row(owner).first().click();
  check('priv-ui-draft the draft is still there after looking elsewhere', (await input(owner).inputValue()) === WORDS.draft, await input(owner).inputValue());
  await say(owner, '/remind 90 ' + WORDS.reminder);
  await member.waitForTimeout(500);
  await menu(owner, '.ca-rail-channels a:has-text("' + NAME + '")');
  await choose(owner, 'About this private channel');
  const info = flat(await owner.locator('#privateInfo').innerText());
  check('priv-ui-lost the channel says what to do after a lost device, a lost key and a stolen one, and that a remote signer may be slow', /You hold the current key/.test(info) && /Lost a device but kept your key/.test(info) && /Lost your key: nothing can be recovered/.test(info) && /Device or key stolen/.test(info) && /remote signer, opening a private channel can be slow/.test(info), info.slice(0, 160));
  await shot(owner, '3-info');
  await owner.locator('#privateInfoClose').click();

  at = 'search';
  const search = async (page, words) => {
    const open = page.getByRole('button', { name: 'Open search' });
    if (await open.isVisible().catch(() => false)) await open.click();
    await page.locator('.ds-g3-srch input').fill(words);
    await page.waitForTimeout(2500);
    return flat(await page.locator('body').innerText());
  };
  const clear = async (page) => { await page.locator('.ds-g3-srch input').fill(''); await page.locator('.ds-g3-srch input').press('Escape'); };
  await general.click();
  await search(owner, 'heron-4411');
  const listedHit = await eventually(async () => (await owner.getByText(WORDS.first).count()) >= 1, 15000);
  await shot(owner, '3b-search');
  if (listedHit) await owner.getByText(WORDS.first).first().click();
  const landed = await eventually(async () => (await input(owner).getAttribute('placeholder')) === 'Message #' + NAME, 10000);
  check('priv-ui-search a search from another channel finds what was read in the private one and opens it there', listedHit && landed, 'found ' + listedHit + ', landed ' + landed);
  await clear(owner).catch(() => {});
  await search(stranger, 'heron-4411');
  const strangerSees = (await stranger.getByText(WORDS.first).count()) > 0;
  check('priv-ui-search-closed someone without the key finds nothing', !strangerSees, 'stranger sees it ' + strangerSees);
  await clear(stranger).catch(() => {});
  await row(owner).first().click();

  at = 'search file';
  await general.click();
  await search(owner, 'gannet');
  check('priv-ui-search-file a search finds a private file by its name', await eventually(async () => (await owner.getByText('Added a file: ' + FILE.name).count()) >= 1, 15000));
  await clear(owner).catch(() => {});
  await row(owner).first().click();

  at = 'removal';
  await giveRole(false);
  await row(owner).first().click();
  await owner.waitForTimeout(4000);
  await say(owner, WORDS.after);
  check('priv-ui-rotated after the role is taken away the owner posts under a new key', await sees(owner, WORDS.after, 45000), flat(await owner.locator('.ds-g3-comp').first().innerText().catch(() => '')));
  await member.waitForTimeout(5000);
  check('priv-ui-removed the person removed reads nothing posted after', !(await member.locator('body').innerText()).includes(WORDS.after));
  await shot(member, '4-removed');

  at = 'rename';
  await menu(owner, '.ca-rail-channels a:has-text("' + NAME + '")');
  await choose(owner, 'Rename');
  await owner.locator('#privateRenameName').fill(NEW_NAME);
  await owner.locator('#privateRenameSave').click();
  const renamed = await eventually(async () => (await row(owner, NEW_NAME).count()) === 1 && (await row(owner).count()) === 0, 30000);
  check('priv-ui-rename the owner renames it from its menu and the list carries the new name', renamed, 'new ' + await row(owner, NEW_NAME).count() + ', old ' + await row(owner).count());

  at = 'left behind';
  const keys = await owner.evaluate((sid) => {
    const room = window.__zellous.wireweave.privateSessions.open(sid, window.state.currentChannel.id);
    return [...room.held.values()].flatMap((k) => [k.key, btoa(String.fromCharCode(...k.key.match(/../g).map((h) => parseInt(h, 16))))]);
  }, ids.server);
  const secrets = [NAME, NEW_NAME, ...Object.values(WORDS), FILE.name, FILE.folder, 'plover-3307', 'weir-6118', ...keys, ...fileKeys];
  const found = (text) => secrets.filter((s) => String(text).includes(s));
  const inBodies = found(uploads.join('\n'));
  check('priv-ui-file-plain nothing of it is in any body or header the file server was sent', uploads.length === 1 && fileKeys.length === 1 && !inBodies.length, uploads.length + ' uploads, found ' + inBodies.join(', '));
  const events = (await Promise.all(rig.urls.map((url) => rig.stored(url, {})))).flat();
  check('priv-ui-plain no stored event of the run holds the name, a message or a key', events.length > 20 && keys.length >= 6 && keys.every((k) => k.length >= 40) && !found(JSON.stringify(events)).length, events.length + ' events, ' + keys.length / 2 + ' keys, found ' + found(JSON.stringify(events)).join(', '));
  const stored = ['owner-while-typing ' + whileTyping];
  for (const [who, page] of [['owner', owner], ['member', member], ['stranger', stranger]]) {
    stored.push(who + ' ' + await page.evaluate(async () => {
      const dump = [JSON.stringify({ ...localStorage }), JSON.stringify({ ...sessionStorage }), document.cookie];
      for (const { name } of await indexedDB.databases()) {
        const db = await new Promise((resolve, reject) => { const r = indexedDB.open(name); r.onsuccess = () => resolve(r.result); r.onerror = () => reject(r.error); });
        for (const table of db.objectStoreNames) dump.push(JSON.stringify(await new Promise((resolve, reject) => { const r = db.transaction(table).objectStore(table).getAll(); r.onsuccess = () => resolve(r.result); r.onerror = () => reject(r.error); })));
        db.close();
      }
      return dump.join('\n');
    }));
  }
  const kept = stored.flatMap((dump) => found(dump).map((s) => dump.split(' ')[0] + ': ' + s));
  check('priv-ui-store nothing of it is written to any browser, drafts and reminders included', !kept.length && /zellous-reminders/.test(stored[1]), kept.join(', ') || 'reminder kept ' + /zellous-reminders/.test(stored[1]));
  for (const page of [owner, member, stranger]) await page.evaluate(() => console.log('witness listening'));
  await owner.waitForTimeout(300);
  const spoken = printed.flatMap((l) => found(l).map((s) => l.split(' ')[0] + ': ' + s));
  check('priv-ui-log no console line of the run holds the name, a message or a key', !spoken.length && printed.filter((l) => l.endsWith('witness listening')).length === 3, spoken.slice(0, 3).join(', ') || printed.length + ' lines read');
  at = 'convert';
  await menu(owner);
  await choose(owner, 'Create channel');
  await owner.locator('#ccName').fill('lounge');
  await owner.locator('#ccSubmit').click();
  const lounge = () => owner.locator('.ca-rail-channels a', { hasText: 'lounge' });
  await lounge().first().waitFor({ timeout: 20000 });
  await menu(owner, '.ca-rail-channels a:has-text("lounge")');
  await choose(owner, 'Channel settings');
  await owner.locator('#csRestricted').check();
  await owner.locator('#csSave').click();
  await owner.waitForTimeout(1500);
  const offered = await menu(owner, '.ca-rail-channels a:has-text("lounge")');
  await choose(owner, 'Continue as a private channel');
  const before = flat(await owner.locator('#privateNew').innerText());
  check('priv-ui-convert a restricted channel can be continued as a private one, saying first that the old posts stay public', offered.includes('Continue as a private channel') && /already posted in #lounge stays public on the relays, for good/.test(before) && (await owner.locator('#privateName').inputValue()) === 'lounge', before.slice(0, 140));
  await owner.locator('#privateMake').click();
  const after = await eventually(async () => /Made\. What was already posted in #lounge stays public/.test(flat(await owner.locator('body').innerText())), 20000);
  const both = await owner.evaluate(() => window.state.channels.filter((c) => c.name === 'lounge').map((c) => c.type).sort().join(','));
  check('priv-ui-converted the new channel is private and open, the old one stays, and it is said again', after && both === 'private,text' && (await owner.evaluate(() => window.state.currentChannel.type)) === 'private', both);
  check('priv-ui-errors no page error', !rig.errors.length, rig.errors.slice(0, 3).join(' | '));
} catch (e) {
  check('priv-ui-run reached the end', false, 'at ' + at + ': ' + (e && e.message || e).split('\n')[0].slice(0, 1500));
} finally {
  await rig?.close();
}
console.log(failed.length ? 'PRIVATE_PAGE_FAIL ' + failed.length : 'PRIVATE_PAGE_OK');
process.exit(failed.length ? 1 : 0);
