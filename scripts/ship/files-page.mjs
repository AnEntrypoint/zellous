import { freshKey } from './rig.mjs';
import path from 'node:path';
import { createServer as httpServer } from 'node:http';
import { createServer as netServer } from 'node:net';
import { createRequire } from 'node:module';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { answerRelays, launchOptions, root, startDevServer } from './rig.mjs';
import { waitFor } from './wait-for.mjs';

// The Files panel by clicks from the first screen: two browsers, a relay and a file server on this host.
const wireweaveDir = path.resolve(process.env.WIREWEAVE_DIR || path.join(root, '..', 'wireweave'));
if (process.argv.includes('--red')) {
  const { mutated, redRun } = await import('./term-rig.mjs');
  const { rmSync } = await import('node:fs');
  const page = [
    ['without the warning before saving a program', ['/features/files-panel.js', 'if (files.isRisky(file.name, file.type) && !', 'if (false && !'], 'file-name'],
    ['with the panel left open where permissions switch it off', ['/features/files-panel.js', 'list.hidden = off;', 'list.hidden = false;'], 'file-off'],
  ];
  const library = [
    ['without the hash of the bytes being checked', ['src/files.js', 'if (plain && await verifyBytes(plain, file.sha256)) return plain;', 'return got.bytes;'], 'file-hash'],
    ['with new records listed while relays are unreadable', ['src/files.js', 'if (goodAsOf !== null && event.created_at > goodAsOf && !isStaff(event.pubkey)) continue;', ''], 'file-health'],
  ];
  let ok = true;
  for (const [name, change, expect] of page) ok = redRun(process.argv[1], { name, env: { FILES_PAGE_MUTATIONS: JSON.stringify([change]) }, expect }) && ok;
  for (const [name, change, expect] of library) {
    const broken = mutated(wireweaveDir, [change]);
    ok = redRun(process.argv[1], { name, env: { WIREWEAVE_DIR: broken }, expect }) && ok;
    rmSync(broken, { recursive: true, force: true });
  }
  console.log(ok ? 'FILES_PAGE_RED_OK ' + (page.length + library.length) : 'FILES_PAGE_RED_FAIL');
  process.exit(ok ? 0 : 1);
}

const require = createRequire(path.join(root, 'package.json'));
const { chromium } = require('playwright');
const { WebSocket, WebSocketServer } = require('ws');
const { EphemeralRelay } = await import(pathToFileURL(wireweaveDir + '/src/ephemeral-relay.js').href);
const freePort = () => new Promise((resolve) => { const s = netServer(); s.listen(0, '127.0.0.1', () => { const { port } = s.address(); s.close(() => resolve(port)); }); });

const blobs = new Map();
const sha = (bytes) => createHash('sha256').update(bytes).digest('hex');
const fileServer = httpServer((req, res) => {
  const cors = { 'access-control-allow-origin': '*', 'access-control-allow-methods': 'GET, PUT, HEAD, OPTIONS', 'access-control-allow-headers': '*' };
  if (req.method === 'OPTIONS') { res.writeHead(204, cors); return res.end(); }
  const chunks = [];
  req.on('data', (c) => chunks.push(c));
  req.on('end', () => {
    if (req.method === 'PUT') {
      const body = Buffer.concat(chunks);
      blobs.set(sha(body), { body, type: req.headers['content-type'] || '' });
      res.writeHead(200, { ...cors, 'content-type': 'application/json' });
      return res.end(JSON.stringify({ url: base + '/' + sha(body) }));
    }
    const kept = blobs.get(req.url.slice(1).split('.')[0]);
    res.writeHead(kept ? 200 : 404, { ...cors, ...(kept ? { 'content-type': kept.type } : {}) });
    res.end(kept ? kept.body : 'no');
  });
});
await new Promise((r) => fileServer.listen(0, '127.0.0.1', r));
const base = 'http://127.0.0.1:' + fileServer.address().port;

const failed = [];
const check = (name, ok, detail = '') => { console.log((ok ? 'ok    ' : 'FAIL  ') + name + (detail ? '  ' + detail : '')); if (!ok) failed.push(name); };
const until = (fn, ms = 20000) => waitFor(fn, { timeout: ms, interval: 150, what: 'condition' }).then(() => true, () => false);
const pause = (ms) => new Promise((r) => setTimeout(r, ms));

const relayPort = await freePort();
const relay = new EphemeralRelay({ WebSocketServer, port: relayPort });
const devPort = await freePort();
const dev = startDevServer(devPort, { env: { WIREWEAVE_DIR: wireweaveDir } });
const APP = 'http://127.0.0.1:' + devPort + '/nostr-chat/?local=1';
const errors = [];
let browser = null;
let at = 'start';
const person = async (who, query = '') => {
  const context = await browser.newContext({ viewport: { width: 1280, height: 860 }, acceptDownloads: true });
  const relays = await answerRelays(context, relayPort, WebSocket);
  for (const [suffix, from, to] of JSON.parse(process.env.FILES_PAGE_MUTATIONS || '[]')) {
    await context.route((url) => url.pathname.endsWith(suffix), async (route) => {
      const response = await route.fetch();
      const body = await response.text();
      if (!body.includes(from)) { console.log('MUTATION_MISSING ' + suffix); return route.abort(); }
      await route.fulfill({ response, body: body.replace(from, () => to) });
    });
  }
  const page = await context.newPage();
  page.on('pageerror', (e) => errors.push(who + ' ' + e.message.split('\n')[0]));
  page.on('console', (m) => { if (m.type() === 'error' && !/^WebSocket connection to |^Failed to load resource/.test(m.text()) && !/Could not|files:/.test(m.text())) errors.push(who + ' ' + m.text().slice(0, 200)); });
  await page.goto(APP + query);
  await page.waitForFunction(() => window.appReady === true, null, { timeout: 45000 });
  await page.evaluate((address) => { const ww = window.__zellous.wireweave; ww.media.servers = [address]; ww.files.addressOk = (url) => url.startsWith(address + '/'); }, base);
  return { page, relays };
};

try {
  await until(() => fetch(APP).then((r) => r.ok).catch(() => false), 15000);
  browser = await chromium.launch(launchOptions);
  at = 'server';
  const o = await person('owner');
  const owner = o.page;
  await freshKey(owner);
  await owner.locator('.ca-rail-server-add:visible').first().click();
  const box = owner.getByRole('dialog', { name: /Create a server/i });
  await box.locator('input[type=text], input:not([type])').first().fill('File house');
  await box.locator('input[type=text], input:not([type])').first().press('Enter');
  await owner.waitForFunction(() => (window.state.channels || []).some((c) => c.name === 'general') && window.state.currentServerId, null, { timeout: 30000 });
  const general = (page) => page.locator('.ca-rail-channels a:has-text("general")').first();
  await general(owner).click();
  const sid = await owner.evaluate(() => window.state.currentServerId);
  const m = await person('member', '&room=' + encodeURIComponent(sid));
  const member = m.page;
  await freshKey(member, { wizard: true });
  await member.locator('#serverJoinPreviewModal button', { hasText: /join/i }).last().click();
  await member.getByRole('button', { name: 'Skip setup' }).click({ timeout: 6000 }).catch(() => {});
  await member.waitForFunction((s) => window.state.currentServerId === s && (window.state.channels || []).some((c) => c.name === 'general'), sid, { timeout: 30000 });
  await general(member).click();
  const ownerKey = await owner.evaluate(() => window.state.nostrPubkey);

  const panel = (page) => page.locator('#filesPanel');
  const openFiles = async (page) => { await page.locator('.ds-g3-filesbtn:visible').first().click({ timeout: 15000 }); await panel(page).waitFor({ timeout: 8000 }); };
  const closeFiles = async (page) => { await page.locator('#filesClose').click(); await panel(page).waitFor({ state: 'detached', timeout: 8000 }); };
  const status = (page) => page.locator('#filesStatus').innerText();
  const row = (page, name) => page.locator('#filesList > .files-row[data-name="' + name + '"]');
  const act = (page, verb, name) => page.getByRole('button', { name: verb + ' ' + name, exact: true }).first().click({ timeout: 10000 });
  const add = async (page, name, body, mimeType = 'text/plain', folder = '') => {
    await page.locator('#filesPick').setInputFiles({ name, mimeType, buffer: Buffer.from(body) });
    await page.locator('#filesFolder').fill(folder);
    await page.locator('#filesAdd').click();
    return until(async () => /^Added /.test(await status(page)), 20000);
  };
  const download = async (page, verb, name, confirm = null) => {
    const got = page.waitForEvent('download', { timeout: 5000 }).then(async (d) => ({ name: d.suggestedFilename(), body: readFileSync(await d.path()) }), () => null);
    await act(page, verb, name);
    if (confirm) await page.getByRole('button', { name: confirm, exact: true }).click({ timeout: 4000 }).catch(() => console.log('note  nothing asked before saving ' + name));
    return got;
  };

  at = 'add';
  await openFiles(owner);
  const said = await panel(owner).locator('#filesNote').innerText();
  const added = await add(owner, 'plan.txt', 'first plan', 'text/plain', 'notes');
  await openFiles(member);
  const seen = await until(async () => (await row(member, 'plan.txt').count()) === 1);
  const folder = seen ? await panel(member).locator('.files-folder').first().innerText() : '';
  const saved = seen ? await download(member, 'Save', 'plan.txt') : null;
  check('file-add from the first screen: add a file in a folder, another member lists and saves the same bytes', added && seen && folder === 'notes/' && saved?.name === 'plan.txt' && saved.body.toString() === 'first plan' && /Anyone who reads relays/.test(said), 'added ' + added + ', listed ' + seen + ', folder ' + folder + ', saved ' + (saved && saved.body.toString()));
  const total = await until(async () => /Added on this server: 1 file, /.test(await panel(owner).locator('#filesTotal').innerText()));
  check('file-size the owner is told how much has been added on the server, a member is not', total && !(await panel(member).locator('#filesTotal').innerText()), await panel(owner).locator('#filesTotal').innerText());

  at = 'version';
  const others = await row(member, 'plan.txt').getByRole('button', { name: /^(Rename|Remove) / }).count();
  const chooser = owner.waitForEvent('filechooser', { timeout: 8000 });
  await act(owner, 'New version', 'plan.txt');
  await (await chooser).setFiles({ name: 'plan-v2.txt', mimeType: 'text/plain', buffer: Buffer.from('second plan') });
  await owner.locator('#filesAdd').click();
  const versioned = await until(async () => (await row(member, 'plan-v2.txt').count()) === 1 && (await row(member, 'plan.txt').count()) === 0);
  const earlier = versioned ? await row(member, 'plan-v2.txt').locator('summary').innerText() : '';
  await act(owner, 'Rename', 'plan-v2.txt');
  await owner.getByRole('textbox', { name: 'New name' }).fill('plan-final.txt');
  await panel(owner).getByRole('button', { name: 'Save name' }).click();
  const renamed = await until(async () => (await row(member, 'plan-final.txt').count()) === 1);
  check('file-change a new version and a rename reach the other browser, and only the owner of a file is offered them', versioned && earlier === 'Earlier versions (1)' && renamed && others === 0, 'version ' + versioned + ' (' + earlier + '), rename ' + renamed + ', offered to the other ' + others);

  at = 'name';
  await add(member, 'invoice\u202Egpj.exe', 'MZ pretend', 'application/octet-stream');
  await add(member, 'drawing.svg', '<svg xmlns="http://www.w3.org/2000/svg"><script>window.top.drawn = 1</script></svg>', 'image/svg+xml');
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhWkjWQAAAABJRU5ErkJggg==', 'base64');
  await add(member, 'dot.png', png, 'image/png');
  const here = await until(async () => (await panel(owner).locator('#filesList > .files-row').count()) === 4);
  const names = await panel(owner).locator('#filesList > .files-row > .files-name').allInnerTexts();
  const warned = await row(owner, 'invoicegpj.exe').innerText().catch(() => '');
  const refused = here ? await download(owner, 'Save', 'invoicegpj.exe', 'Cancel') : 'nothing';
  const kept = here ? await download(owner, 'Save', 'invoicegpj.exe', 'Save anyway') : null;
  const asked = here ? await (async () => { await act(owner, 'Save', 'drawing.svg'); const asks = await owner.getByRole('button', { name: 'Save anyway', exact: true }).isVisible(); await owner.getByRole('button', { name: 'Cancel', exact: true }).click({ timeout: 2000 }).catch(() => {}); return asks; })() : false;
  const shows = await row(owner, 'drawing.svg').getByRole('button', { name: /^Show / }).count();
  await act(owner, 'Show', 'dot.png').catch(() => {});
  const drawn = await until(() => owner.evaluate(() => [...document.querySelectorAll('#filesPanel img')].map((i) => i.alt + ' ' + i.naturalWidth).join() === 'dot.png 1'), 8000);
  check('file-name names are shown whole without what hides their ending, programs and svg are warned about and never drawn, a picture is', here && names.includes('invoicegpj.exe') && /Can do harm/.test(warned) && refused === null && kept?.name === 'invoicegpj.exe' && asked && shows === 0 && drawn, names.join(' ') + '; saved without leave: ' + !!refused + ', with leave: ' + (kept && kept.name) + ', svg asked ' + asked + ', svg offered to show ' + shows + ', picture drawn ' + drawn);

  at = 'hash';
  const hash = sha(Buffer.from('second plan'));
  const real = blobs.get(hash);
  blobs.set(hash, { body: Buffer.from('something else'), type: 'text/plain' });
  const swapped = await download(owner, 'Save', 'plan-final.txt');
  const swappedSaid = await status(owner);
  blobs.delete(hash);
  const missing = await download(owner, 'Save', 'plan-final.txt');
  const goneSaid = await status(owner);
  await row(owner, 'plan-final.txt').locator('.files-restore').setInputFiles({ name: 'plan.txt', mimeType: 'text/plain', buffer: Buffer.from('second plan') }, { timeout: 8000 }).catch(() => {});
  const back = await until(() => blobs.has(hash), 10000);
  const again = back ? await download(owner, 'Save', 'plan-final.txt') : null;
  check('file-hash different bytes are not saved, missing ones are said to be missing, and a copy puts them back', !swapped && /different bytes/.test(swappedSaid) && !missing && /No server returned/.test(goneSaid) && again?.body.toString() === 'second plan', 'swapped: ' + (swapped ? 'saved' : swappedSaid) + '; gone: ' + goneSaid + '; back ' + back);

  at = 'remove';
  await act(owner, 'Remove', 'dot.png');
  await owner.getByRole('button', { name: 'Remove', exact: true }).last().click({ timeout: 8000 });
  check('file-remove a removal by someone who may leaves the list for everyone', await until(async () => (await row(member, 'dot.png').count()) === 0 && (await row(owner, 'dot.png').count()) === 0));

  at = 'attachment';
  await closeFiles(member);
  await member.locator('.ds-g3-comp input.ds-g3-file').first().setInputFiles({ name: 'sketch.svg', mimeType: 'image/svg+xml', buffer: Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="9" height="9"/>') });
  await pause(500);
  await member.locator('.ds-g3-comp textarea').first().press('Enter');
  await closeFiles(owner);
  const message = owner.locator('.ds-g3-msg', { has: owner.locator('[href^="' + base + '"], [src^="' + base + '"]') }).last();
  const posted = await until(async () => (await message.count()) > 0, 20000);
  const pictures = posted ? await message.locator('img[src^="' + base + '"]').count() : -1;
  if (posted) { await message.hover(); await message.getByRole('button', { name: 'More' }).click({ timeout: 8000 }); await owner.getByText('Add to Files', { exact: true }).click({ timeout: 8000 }); }
  await openFiles(owner);
  const svg = sha(Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="9" height="9"/>'));
  const listedFromChat = await until(() => owner.evaluate(async ([s, hash]) => { const ww = window.__zellous.wireweave; return (await ww.files.list(s, window.state.currentChannel?.id || 'general')).some((f) => f.sha256 === hash); }, [sid, svg]));
  const rowNames = await panel(owner).locator('#filesList > .files-row > .files-name').allInnerTexts();
  check('file-chat an attached svg is not drawn in the chat, and Add to Files lists it', posted && pictures === 0 && listedFromChat, 'posted ' + posted + ', drawn ' + pictures + ', listed ' + listedFromChat + ' as ' + rowNames.join(' '));

  at = 'switched off';
  const deny = (denied) => owner.evaluate(([server, bits]) => window.__zellous.wireweave.roles.setOverride(server, window.state.currentChannel?.id || 'general', 'everyone', { allow: [], deny: bits }), [sid, denied]);
  await openFiles(member);
  await deny(['upload']);
  const off = await until(async () => /switched off/.test(await panel(member).locator('#filesNote').innerText()) && !(await panel(member).locator('#filesList').isVisible()) && !(await panel(member).locator('#filesAdd').isVisible()));
  const ownerKeeps = await panel(owner).locator('#filesList').isVisible() && await panel(owner).locator('#filesAdd').isVisible();
  check('file-off the upload override switches the panel off for those it denies, and says so', off && ownerKeeps, 'off for the member ' + off + ', owner keeps it ' + ownerKeeps + ': ' + (await panel(member).locator('#filesNote').innerText()));
  await deny([]);
  const on = await until(async () => await panel(member).locator('#filesAdd').isVisible() && await panel(member).locator('#filesList').isVisible());

  at = 'health';
  await pause(1500);
  o.relays.cut(1);
  const unreadable = await until(async () => /Most relays are not answering/.test(await status(owner)) && !(await panel(owner).locator('#filesAdd').isVisible()), 30000);
  await pause(1500);
  const sent = await add(member, 'while-away.txt', 'said while you could not read');
  await pause(2500);
  const held = (await row(owner, 'while-away.txt').count()) === 0;
  o.relays.mend();
  const after = await until(async () => (await row(owner, 'while-away.txt').count()) === 1 && await panel(owner).locator('#filesAdd').isVisible(), 60000);
  check('file-health with most relays unreadable nothing is added and nothing new from others is listed, until they answer', on && unreadable && sent && held && after, 'back on ' + on + ', said so ' + unreadable + ', member added ' + sent + ', held back ' + held + ', listed after ' + after);
  if (process.env.SHOTS) { await owner.screenshot({ path: join(process.env.SHOTS, 'files-owner.png') }); await member.setViewportSize({ width: 390, height: 800 }); await member.screenshot({ path: join(process.env.SHOTS, 'files-narrow.png') }); }
  check('file-quiet no page error and nothing drawn by a shared file ran', !errors.length && !(await owner.evaluate(() => window.drawn)), errors.slice(0, 3).join(' | '));
} catch (e) {
  check('file-run reached the end', false, 'at ' + at + ': ' + String(e && e.message || e).split('\n')[0]);
} finally {
  await browser?.close().catch(() => {});
  dev.kill();
  relay.close?.();
  fileServer.close();
}
console.log(failed.length ? 'FILES_PAGE_FAIL ' + failed.length : 'FILES_PAGE_OK');
process.exit(failed.length ? 1 : 0);
