import { createRequire } from 'node:module';
import net from 'node:net';
import { launchOptions, remapWebSockets, startDevServer } from './rig.mjs';
import { evalPoll } from './eval-poll.mjs';
import { waitFor } from './wait-for.mjs';
const require = createRequire(new URL('../../package.json', import.meta.url));
const { chromium } = require('playwright');
const wireweaveDir = process.env.WIREWEAVE_DIR || new URL('../../../wireweave', import.meta.url).pathname;
const toolDir = new URL('../../../wireweave', import.meta.url).pathname;
const { WebSocketServer } = await import(toolDir + '/node_modules/ws/wrapper.mjs');
const { EphemeralRelay } = await import(toolDir + '/src/ephemeral-relay.js');
const freePort = () => new Promise((resolve) => { const s = net.createServer(); s.listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => resolve(p)); }); });
const devPort = await freePort();
const relayPort = await freePort();
const relay = new EphemeralRelay({ WebSocketServer, port: relayPort });
const dev = startDevServer(devPort, { env: { WIREWEAVE_DIR: wireweaveDir } });
const APP = 'http://127.0.0.1:' + devPort + '/nostr-chat/?local=1';
let browser;
let at = 'start';
const pages = [];
const failed = [];
const check = (name, ok, detail) => { console.log((ok ? 'ok    ' : 'FAIL  ') + name + (detail ? '  ' + detail : '')); if (!ok) failed.push(name); };
const eventually = (fn, ms) => waitFor(fn, { timeout: ms, interval: 150, what: 'condition' }).then(() => true, () => false);
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

const open = async (query = '') => {
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, permissions: ['clipboard-read', 'clipboard-write'] });
  const page = await context.newPage();
  page.errs = [];
  page.on('pageerror', (e) => page.errs.push(e.message));
  await page.addInitScript(remapWebSockets, relayPort);
  await page.goto(APP + query);
  await page.waitForFunction(() => window.appReady === true, null, { timeout: 45000 });
  await page.locator('#frSkip').click({ timeout: 8000 }).catch(() => {});
  pages.push(page);
  return page;
};
const clip = (page) => page.evaluate(() => navigator.clipboard.readText());
const toast = (page) => page.evaluate(() => document.getElementById('uiToast')?.textContent || '');
const serverMenu = async (page, label) => {
  await page.keyboard.press('Escape');
  await page.locator('.ca-rail-servers a[aria-label="Doors"]:visible').first().click({ button: 'right', timeout: 8000 });
  await page.locator('.ds-ep-ctxmenu .ds-ep-ctxmenu-item', { has: page.locator('.ds-ep-ctxmenu-label', { hasText: new RegExp('^' + label + '$') }) }).click({ timeout: 5000 });
};
const refusal = async (page, words) => {
  const line = page.locator('#joinPreviewRefusal');
  const said = await eventually(async () => (await line.textContent().catch(() => '') || '').includes(words), 12000);
  return said && (await page.locator('#joinPreviewConfirm').isDisabled());
};
const arrive = async (link) => {
  const page = await open('&' + new URL(link).search.slice(1));
  await page.locator('#serverJoinPreviewModal').waitFor({ timeout: 10000 });
  return page;
};
const enter = async (page) => {
  await page.locator('#joinPreviewConfirm').click({ timeout: 12000 });
  return page.waitForFunction((s) => window.state.currentServerId === s, sid, { timeout: 15000 }).then(() => true, () => false);
};
const joined = (page) => page.evaluate((s) => (window.state.servers || []).some((x) => x.id === s), sid);
let A;
let sid;
const dialog = async () => { await serverMenu(A, 'Invites'); await A.locator('#invitesModal').waitFor({ timeout: 8000 }); };
const make = async (expiry, uses) => {
  const before = await A.locator('#invitesLink').inputValue().catch(() => '');
  await A.locator('#invitesModal select[aria-label="Expiry"]').selectOption(expiry);
  await A.locator('#invitesModal select[aria-label="Use limit"]').selectOption(uses);
  await A.locator('#invitesCreate').click();
  await eventually(async () => { const v = await A.locator('#invitesLink').inputValue().catch(() => ''); return !!v && v !== before; }, 12000);
  return A.locator('#invitesLink').inputValue();
};
const row = (link) => A.locator('#invitesList [data-code="' + new URL(link).searchParams.get('invite').split('.')[1] + '"]');

try {
  await waitFor(() => fetch(APP).then((r) => r.ok).catch(() => false), { timeout: 15000, interval: 100, what: 'dev server up' });
  browser = await chromium.launch(launchOptions);
  at = 'create server';
  A = await open();
  await A.locator('.ca-rail-server-add:visible').first().click();
  const box = A.getByRole('dialog', { name: /Create a server/i });
  await box.locator('input[type=text], input:not([type])').first().fill('Doors');
  await box.getByRole('button', { name: 'Create', exact: true }).click();
  await A.waitForFunction(() => (window.state.servers || []).some((s) => s.id === window.state.currentServerId && s.name === 'Doors') && (window.state.channels || []).some((c) => c.name === 'general'), null, { timeout: 20000 });
  sid = await A.evaluate(() => window.state.currentServerId);

  at = 'copy invite';
  await serverMenu(A, 'Copy invite link');
  await eventually(async () => (await clip(A)).includes('invite='), 12000);
  const first = await clip(A);
  check('copying the invite link makes a signed invite', /[?&]invite=[0-9a-f]{64}\.[0-9a-f]{16}/.test(first), first.slice(0, 80));
  const B = await arrive(first);
  check('control: a fresh invite lets a new person in', (await enter(B)) && (await joined(B)));

  at = 'revoke';
  await dialog();
  check('the invite is listed with its use', await eventually(async () => (await row(first).textContent().catch(() => '') || '').includes('1 used'), 12000), await row(first).textContent().catch(() => ''));
  await A.screenshot({ path: (process.env.OUT_DIR || '.') + '/invites-dialog.png' });
  await row(first).getByRole('button', { name: 'Revoke' }).click();
  check('revoking marks it revoked', await eventually(async () => (await row(first).textContent().catch(() => '') || '').includes('revoked'), 12000));
  const C = await arrive(first);
  check('a revoked invite is refused on the join screen', await refusal(C, 'revoked'), await C.locator('#joinPreviewRefusal').textContent().catch(() => ''));
  await C.locator('#joinPreviewConfirm').click({ timeout: 1500, force: true }).catch(() => {});
  await wait(1500);
  check('and the person is not in the server', !(await joined(C)));

  at = 'use limit';
  const once = await make('0', '1');
  const D = await arrive(once);
  check('control: a one use invite works once', (await enter(D)) && (await joined(D)));
  await wait(1500);
  const E = await arrive(once);
  check('a second person is refused: used up', await refusal(E, 'as many times'), await E.locator('#joinPreviewRefusal').textContent().catch(() => ''));

  at = 'revoked while the screen is open';
  const slow = await make('0', '0');
  const F = await arrive(slow);
  await eventually(async () => !(await F.locator('#joinPreviewConfirm').isDisabled()), 12000);
  await row(slow).getByRole('button', { name: 'Revoke' }).click();
  await eventually(async () => (await row(slow).textContent().catch(() => '') || '').includes('revoked'), 12000);
  await F.locator('#joinPreviewConfirm').click({ timeout: 4000 });
  check('an invite revoked while the join screen is open is refused on pressing join', await refusal(F, 'revoked') && !(await joined(F)));

  at = 'paste and expiry';
  await A.locator('#invitesModal').getByRole('button', { name: 'Close' }).click();
  const short = await evalPoll(A, async (s) => { const ww = window.__zellous.wireweave; return location.origin + location.pathname + '?room=' + encodeURIComponent(s) + '&invite=' + await ww.invites.create(s, { expiresInS: 3 }); }, sid);
  await wait(5000);
  const G = await open();
  await G.locator('.ca-rail-server-add:visible').first().click();
  await G.getByRole('dialog', { name: /Create a server/i }).getByRole('button', { name: /invite link or server ID/i }).click({ timeout: 8000 });
  await G.locator('#joinServerId').fill(short);
  await G.locator('#joinServerForm button[type=submit]').click();
  check('an expired invite pasted into the join box is refused', await refusal(G, 'expired'), await G.locator('#joinPreviewRefusal').textContent().catch(() => ''));
  const unknown = short.replace(/\.[0-9a-f]{16}$/, '.0000000000000000');
  const H = await arrive(unknown);
  check('a made up code is refused', await refusal(H, 'could not be found'));
  const errs = pages.flatMap((p) => p.errs);
  check('no page errors', errs.length === 0, errs.slice(0, 3).join(' | '));
} catch (e) {
  check('harness', false, at + ': ' + String(e && e.message).split('\n').slice(0, 6).join(' / '));
  for (let i = 0; i < pages.length; i++) await pages[i].screenshot({ path: (process.env.OUT_DIR || '.') + '/in-' + i + '.png' }).catch(() => {});
}
console.log(failed.length ? 'INVITES_FAIL ' + failed.length : 'INVITES_OK');
try { await browser?.close(); } catch {}
try { dev.kill(); } catch {}
process.exit(failed.length ? 1 : 0);
