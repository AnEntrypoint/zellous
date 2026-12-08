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
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, permissions: ['microphone'] });
  const page = await context.newPage();
  page.errs = [];
  page.on('pageerror', (e) => page.errs.push(e.message));
  await page.addInitScript(remapWebSockets, relayPort);
  await page.goto(APP + query);
  await page.waitForFunction(() => window.appReady === true, null, { timeout: 45000 });
  await page.locator('#frSkip').click({ timeout: 8000 }).catch(() => {});
  return page;
};
const general = async (page) => { await page.locator('.ca-rail-channels a', { hasText: 'general' }).first().click(); };
const say = async (page, text) => { const box = page.locator('.ds-g3-comp textarea'); if (await box.fill(text, { timeout: 8000 }).then(() => true, () => false)) await box.press('Enter'); };
const message = (page, text) => page.locator('.ds-g3-msg', { hasText: text }).first();
const sees = (page, text, ms = 15000) => message(page, text).waitFor({ timeout: ms }).then(() => true, () => false);
const author = (page, text) => message(page, text).locator('.ds-g3-who').first();
const item = (page, name) => page.locator('.ds-ep-ctxmenu .ds-ep-ctxmenu-item', { has: page.locator('.ds-ep-ctxmenu-label', { hasText: new RegExp('^' + name + '$') }) });
const menuOn = async (page, text) => {
  await page.keyboard.press('Escape');
  await author(page, text).click({ button: 'right', timeout: 8000 });
  await page.locator('.ds-ep-ctxmenu').waitFor({ timeout: 5000 });
};
const setRole = async (page, text, role) => { await menuOn(page, text); await item(page, 'Roles').click(); await item(page, role).click(); await page.keyboard.press('Escape'); };
const timeoutByClicks = async (page, text) => {
  await menuOn(page, text);
  await item(page, 'Timeout').click();
  await item(page, '10 minutes').click();
  await page.getByRole('button', { name: 'Timeout', exact: true }).click();
};
const join = async (sid) => {
  const page = await open('&room=' + encodeURIComponent(sid));
  pages.push(page);
  await page.locator('#serverJoinPreviewModal button', { hasText: /join/i }).last().click();
  await page.waitForTimeout(1500);
  await page.getByRole('button', { name: 'Skip setup' }).click({ timeout: 4000 }).catch(() => {});
  await page.waitForFunction((s) => window.state.currentServerId === s && (window.state.channels || []).some((c) => c.name === 'general'), sid, { timeout: 20000 });
  await general(page);
  return page;
};
const timedOut = (page, sid, pk) => page.evaluate(([s, p]) => window.nostrBans.isTimedOut(s, p), [sid, pk]);

const demote = async (page) => { await menuOn(page, 'hello from the second member'); await item(page, 'Roles').click(); await item(page, 'Member').click(); };
const banned = (page, sid, pk) => page.evaluate(([s, p]) => window.nostrBans.isBanned(s, p), [sid, pk]);
const roleOf = (page, sid, pk) => page.evaluate(([s, p]) => window.serverRoles.getRole(s, p), [sid, pk]);
const muteOf = (page, sid, pk) => page.evaluate(([s, p]) => !!window.nostrBans.voiceMod(s, p)?.mute, [sid, pk]);
const dialog = (page) => page.locator('#keepActionsModal');
const answer = (page, name) => dialog(page).getByRole('button', { name, exact: true }).click({ timeout: 5000 });

try {
  await waitFor(() => fetch(APP).then((r) => r.ok).catch(() => false), { timeout: 15000, interval: 100, what: 'dev server up' });
  browser = await chromium.launch({ ...launchOptions, args: [...launchOptions.args, '--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream', '--mute-audio'] });
  at = 'create server';
  const A = await open();
  pages.push(A);
  await A.locator('.ca-rail-server-add:visible').first().click();
  const box = A.getByRole('dialog', { name: /Create a server/i });
  await box.locator('input[type=text], input:not([type])').first().fill('Ranks');
  await box.getByRole('button', { name: 'Create', exact: true }).click();
  await A.waitForFunction(() => (window.state.servers || []).some((s) => s.id === window.state.currentServerId && s.name === 'Ranks') && (window.state.channels || []).some((c) => c.name === 'general'), null, { timeout: 20000 });
  const sid = await A.evaluate(() => window.state.currentServerId);
  await general(A);
  at = 'members join';
  const B = await join(sid);
  const C = await join(sid);
  const D = await join(sid);
  const [bKey, cKey, dKey] = await Promise.all([B, C, D].map((p) => p.evaluate(() => window.state.nostrPubkey)));
  await say(B, 'hello from the second member');
  await say(C, 'hello from the third member');
  await say(D, 'hello from the fourth member');
  await sees(A, 'hello from the fourth member');
  at = 'make admin';
  await setRole(A, 'hello from the second member', 'Admin');
  check('the second member is an admin', await eventually(() => B.evaluate((s) => window.serverRoles.isAdmin(s), sid), 10000));
  check('control: promoting asks nothing', (await dialog(A).count()) === 0);

  at = 'admin acts';
  await sees(B, 'hello from the fourth member');
  await timeoutByClicks(B, 'hello from the third member');
  await menuOn(B, 'hello from the fourth member');
  await item(B, 'Ban').click();
  await B.getByRole('button', { name: 'Ban', exact: true }).click();
  check('the admin timeout and ban reach the owner', (await eventually(() => timedOut(A, sid, cKey), 10000)) && (await eventually(() => banned(A, sid, dKey), 10000)));

  at = 'demote then cancel';
  await demote(A);
  await dialog(A).waitFor({ timeout: 8000 });
  const text = await dialog(A).innerText();
  check('demoting asks, naming what would stop holding', /Keep what/.test(text) && /Bans: /.test(text) && /Timeouts: /.test(text), text.replace(/\n/g, ' | ').slice(0, 220));
  await A.screenshot({ path: (process.env.OUT_DIR || '.') + '/keep-dialog.png' });
  await answer(A, 'Cancel');
  await wait(2000);
  check('cancel changes nothing', (await roleOf(A, sid, bKey)) === 'admin' && (await banned(A, sid, dKey)));
  await demote(A);
  await dialog(A).waitFor({ timeout: 8000 });
  await A.keyboard.press('Escape');
  await wait(1000);
  check('so does Escape', (await dialog(A).count()) === 0 && (await roleOf(A, sid, bKey)) === 'admin');

  at = 'demote and keep';
  await demote(A);
  await answer(A, 'Keep them');
  check('the person is demoted everywhere', (await eventually(async () => (await roleOf(C, sid, bKey)) === 'member', 10000)));
  await wait(3000);
  check('the ban and the timeout still hold for the owner and the others', (await banned(A, sid, dKey)) && (await banned(C, sid, dKey)) && (await timedOut(A, sid, cKey)) && (await timedOut(C, sid, cKey)));
  await say(C, 'still timed out');
  check('and the timed-out member still cannot be heard', !(await sees(A, 'still timed out', 4000)));
  at = 'fresh load';
  await A.reload();
  await A.waitForFunction(() => window.appReady === true, null, { timeout: 45000 });
  await A.locator('#frSkip').click({ timeout: 3000 }).catch(() => {});
  await A.waitForFunction((s) => (window.state.servers || []).some((v) => v.id === s), sid, { timeout: 20000 });
  if ((await A.evaluate(() => window.state.currentServerId)) !== sid) await A.locator('.ca-rail-servers a[aria-label="Ranks"]').first().click();
  await general(A);
  check('a freshly loaded owner agrees', (await eventually(() => banned(A, sid, dKey), 10000)) && (await eventually(() => timedOut(A, sid, cKey), 5000)));

  at = 'second admin';
  await sees(A, 'hello from the second member');
  await setRole(A, 'hello from the second member', 'Admin');
  await eventually(() => B.evaluate((s) => window.serverRoles.isAdmin(s), sid), 10000);
  const E = await join(sid);
  const eKey = await E.evaluate(() => window.state.nostrPubkey);
  await say(E, 'hello from the fifth member');
  await sees(B, 'hello from the fifth member');
  await menuOn(B, 'hello from the fifth member');
  await item(B, 'Server mute').click();
  await B.keyboard.press('Escape');
  check('the admin server mute reaches the owner', await eventually(() => muteOf(A, sid, eKey), 10000));
  await sees(A, 'hello from the second member');
  await wait(1500);
  await demote(A);
  const second = await dialog(A).innerText({ timeout: 8000 });
  check('only what they did since is listed', /Server mutes and deafens: /.test(second) && !/Bans: /.test(second), second.replace(/\n/g, ' | ').slice(0, 220));
  await answer(A, 'Let them lapse');
  check('letting them lapse lifts the mute', await eventually(async () => !(await muteOf(A, sid, eKey)), 8000));
  check('and what was kept before stays', await banned(A, sid, dKey));
  const errs = pages.flatMap((p) => p.errs);
  check('no page errors', errs.length === 0, errs.slice(0, 3).join(' | '));
} catch (e) {
  check('harness', false, at + ': ' + String(e && e.message).split('\n').slice(0, 6).join(' / '));
  for (let i = 0; i < pages.length; i++) await pages[i].screenshot({ path: (process.env.OUT_DIR || '.') + '/kp-' + i + '.png' }).catch(() => {});
}
console.log(failed.length ? 'KEEP_ACTIONS_FAIL ' + failed.length : 'KEEP_ACTIONS_OK');
try { await browser?.close(); } catch {}
try { dev.kill(); } catch {}
process.exit(failed.length ? 1 : 0);
