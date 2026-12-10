import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';
import { createServer } from 'node:net';
import { answerRelays, launchOptions, root, startDevServer } from './rig.mjs';
import { waitFor } from './wait-for.mjs';

// The page side of server backup and template, by clicks, against a relay on this host: save both files, check
// them, offer the backup to restore, and make a second server from the template. The records themselves (restore to
// empty relays, newer records held back, changed bytes refused) are checked in wireweave's server-export test.
const require = createRequire(path.join(root, 'package.json'));
const { chromium } = require('playwright');
const { WebSocket, WebSocketServer } = require('ws');
const wireweaveDir = path.resolve(process.env.WIREWEAVE_DIR || path.join(root, '..', 'wireweave'));
const { EphemeralRelay } = await import(pathToFileURL(wireweaveDir + '/src/ephemeral-relay.js').href);
const freePort = () => new Promise((resolve) => { const s = createServer(); s.listen(0, '127.0.0.1', () => { const { port } = s.address(); s.close(() => resolve(port)); }); });
const failed = [];
const check = (name, ok, detail = '') => { console.log((ok ? 'ok    ' : 'FAIL  ') + name + (detail ? '  ' + detail : '')); if (!ok) failed.push(name); };

const relayPort = await freePort();
const relay = new EphemeralRelay({ WebSocketServer, port: relayPort });
let dev = null;
let browser = null;
try {
  const devPort = await freePort();
  dev = startDevServer(devPort, { env: { WIREWEAVE_DIR: wireweaveDir } });
  const app = 'http://127.0.0.1:' + devPort + '/nostr-chat/?local=1';
  await waitFor(() => fetch(app).then((r) => r.ok).catch(() => false), { timeout: 15000, interval: 100, what: 'dev server up' });
  browser = await chromium.launch(launchOptions);
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, acceptDownloads: true });
  await answerRelays(context, relayPort, WebSocket);
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message.split('\n')[0]));
  await page.goto(app);
  await page.waitForFunction(() => window.appReady === true, null, { timeout: 60000 });
  await page.locator('#frSkip').click({ timeout: 2000 }).catch(() => {});
  await page.evaluate(() => { window.stateSignals.setupOpen.value = false; });
  const made = await page.evaluate(async () => {
    const ww = window.__zellous.wireweave;
    await ww.servers.create('Export house');
    const sid = ww.servers.currentServerId;
    const wait = (ms) => new Promise((r) => setTimeout(r, ms));
    for (let i = 0; i < 100 && !(ww.channels.serverId === sid && ww.channels.channels.length); i += 1) await wait(100);
    await wait(1500);
    await ww.channels.create('seeds', 'text');
    await ww.roles.saveRole(sid, { id: 'gardener', name: 'Gardener', position: 300, allow: ['manage-messages'] });
    await wait(500);
    return { sid, me: ww.auth.pubkey };
  });
  const openEdit = () => page.evaluate((sid) => window.serverManager.showEditModal(sid), made.sid);
  const take = async (label) => {
    const [download] = await Promise.all([page.waitForEvent('download', { timeout: 30000 }), page.locator('#serverEditModal button', { hasText: label }).click()]);
    return download.path().then((p) => fs.readFileSync(p, 'utf8'));
  };
  await openEdit();
  await page.locator('#serverEditModal button', { hasText: 'Save a backup' }).waitFor({ timeout: 10000 });
  const backup = await take('Save a backup');
  const records = JSON.parse(backup).events;
  check('files-backup the saved backup holds signed records of this server', records.length >= 3 && records.every((e) => e.sig) && backup.includes('seeds') && backup.includes('Gardener'), records.length + ' records');
  const template = await take('Save as template');
  check('files-template the template holds the shape and no key or record', template.includes('seeds') && template.includes('Gardener') && !template.includes(made.me) && !template.includes('"sig"'));
  await page.locator('#serverEditModal button', { hasText: 'Restore' }).click();
  const file = (name, text) => ({ name, mimeType: 'application/json', buffer: Buffer.from(text) });
  const status = page.locator('#serverRestoreModal [role=status]');
  await page.locator('#serverRestoreModal input[type=file]').setInputFiles(file('b.json', backup));
  await waitFor(async () => /Saved .*(Nothing to publish|Will publish)/.test(await status.textContent()), { timeout: 30000, interval: 300, what: 'restore plan' });
  check('files-restore the restore says what it would publish', /Nothing to publish/.test(await status.textContent()), await status.textContent());
  await page.locator('#serverRestoreModal input[type=file]').setInputFiles(file('bad.json', backup.replace('seeds', 'weeds')));
  await waitFor(async () => /signature/.test(await status.textContent()), { timeout: 15000, interval: 300, what: 'refusal' });
  check('files-restore a changed file is refused', true, await status.textContent());
  await page.locator('#serverRestoreModal button', { hasText: 'Cancel' }).click();
  await page.evaluate(() => window.serverManager.showCreateModal());
  await page.locator('#createFromTemplate').click();
  await page.locator('#serverTemplateModal input[type=file]').setInputFiles(file('t.json', template));
  await page.locator('#templateName').fill('Second house');
  await page.locator('#serverTemplateModal button', { hasText: 'Create' }).click();
  await page.locator('#serverTemplateModal').waitFor({ state: 'detached', timeout: 60000 });
  const second = await page.evaluate(() => { const ww = window.__zellous.wireweave; const sid = ww.servers.currentServerId; return { sid, channels: ww.channels.channels.map((c) => c.name), roles: [...ww.policy.state(sid).roles.keys()], name: ww.servers.servers.find((s) => s.id === sid)?.name }; });
  check('files-create a second server has the same channels and role', second.sid !== made.sid && second.name === 'Second house' && second.channels.includes('seeds') && second.roles.includes('gardener'), JSON.stringify(second.channels));
  check('files-errors no page error', errors.length === 0, errors.slice(0, 3).join(' | '));
} catch (e) { check('files-run reached the end', false, String(e?.message || e).split('\n')[0].slice(0, 300)); }
finally { await browser?.close().catch(() => {}); dev?.kill(); try { relay.close(); } catch {} }
console.log(failed.length ? 'SERVER_FILES_FAIL ' + failed.length : 'SERVER_FILES_OK');
process.exit(failed.length ? 1 : 0);
