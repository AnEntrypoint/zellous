import { createServer as httpServer } from 'node:http';
import { join } from 'node:path';
import { check, createRig, eventually, failed, NT, redRun } from './term-rig.mjs';

// A forwarded web app signed by the page: the pairing dialog, the bar's controls, who is connected, kick and end, by clicks.
if (process.argv.includes('--red')) {
  const results = [
    ['without a bar for forwarded shares', ['/modules/terminal-shares/index.js', 'return live.filter(({ delegation }) => delegation.channel', "return live.filter(({ delegation }) => delegation.cap === 'terminal' && delegation.channel"], 'fwd-bar'],
    ['with the dialog worded for a terminal', ['/features/terminal-share.js', 'if (forward) title.textContent', 'if (!forward) title.textContent'], 'fwd-dialog'],
    ['with hidden dialog fields still drawn', ['/css/modals.css', '.modal-hint, .modal-field, ', ''], 'fwd-fields'],
    ['without a grant of their own for a named admin', ['/modules/terminal-shares/index.js', "|| (delegation.cap === 'forward' && canGrant(delegation))", ''], 'fwd-admin'],
  ].map(([name, change, expect]) => redRun(process.argv[1], { name, env: { TERM_PAGE_MUTATIONS: JSON.stringify([change]) }, expect }));
  console.log(results.every(Boolean) ? 'FORWARD_SHARE_RED_OK' : 'FORWARD_SHARE_RED_FAIL');
  process.exit(results.every(Boolean) ? 0 : 1);
}

const app = httpServer((req, res) => res.end('notes'));
await new Promise((r) => app.listen(Number(process.env.APP_PORT || 0), '127.0.0.1', r));
const port = app.address().port;
const shot = async (page, name) => { if (process.env.SHOTS) await page.screenshot({ path: join(process.env.SHOTS, name + '.png') }); };

let rig;
let at = 'start';
try {
  rig = await createRig();
  at = 'server';
  const owner = await rig.createServer('Web apps');
  const ids = await rig.channelOf(owner);
  const admin = await rig.joinServer(ids.server);
  const member = await rig.joinServer(ids.server);
  const adminKey = (await rig.channelOf(admin)).pubkey;
  const memberKey = (await rig.channelOf(member)).pubkey;
  await owner.evaluate(([s, p]) => window.serverRoles.setRole(s, p, 'admin'), [ids.server, adminKey]);
  await owner.waitForFunction(([s, p]) => window.serverRoles.getRole(s, p) === 'admin', [ids.server, adminKey], { timeout: 20000 });

  at = 'pairing';
  let dialog = '';
  const host = await rig.share(owner, {
    typing: true, command: [], flags: ['--forward', String(port), '--forward-label', 'notes', '--forward-full'], started: /forwarding 127\.0\.0\.1 port/,
    confirming: async (page) => { dialog = await page.locator('#shareTerminalModal').innerText(); await shot(page, '1-pairing-dialog'); },
  });
  check('fwd-dialog the pairing dialog is about a web app: its title, the port once, full use instead of typing', /Share a local web app in #general/.test(dialog) && new RegExp('Web app: notes, port ' + port + ' on your computer').test(dialog) && /Allow full use/.test(dialog) && !/Allow typing|Share a terminal|Program:/.test(dialog), dialog.replace(/\s+/g, ' ').slice(0, 220));

  at = 'bar';
  const bar = (page) => page.locator('.ds-g3-termbar').first();
  const barText = (page) => bar(page).innerText().catch(() => '');
  check('fwd-bar the sharer has a bar with who is there, access and end', await eventually(async () => new RegExp('You are sharing a web app: notes \\(port ' + port + '\\)').test(await barText(owner))) && (await bar(owner).getByRole('button').allInnerTexts()).join() === 'Who is there,Access,End share', (await barText(owner)).replace(/\s+/g, ' '));
  check('a member without access is told so and offered no way in', await eventually(async () => /sharing a web app/.test(await barText(member)) && /no access yet/.test(await barText(member))) && (await bar(member).getByRole('button').count()) === 0, (await barText(member)).replace(/\s+/g, ' '));
  await shot(owner, '2-sharer-bar');

  at = 'access';
  await owner.getByRole('button', { name: /^Who may use the web app/ }).click();
  const box = owner.locator('#terminalAccessModal');
  const words = await box.innerText();
  check('fwd-fields only the field for the chosen kind of target is shown', await owner.locator('#accessPerson').isVisible() && !(await owner.locator('#accessRole').isVisible()), 'person ' + await owner.locator('#accessPerson').isVisible() + ', role ' + await owner.locator('#accessRole').isVisible());
  await owner.locator('#accessPerson').fill(NT.nip19.npubEncode(memberKey));
  await owner.locator('#accessGive').click();
  check('the sharer gives one person access in the words of a web app', await eventually(async () => (await owner.locator('#accessList [data-grantee="' + memberKey + '"]').count()) === 1) && /Who may use notes/.test(words) && /Full use/.test(words) && !/type|terminal|screen/i.test(words) && /may read/.test(await owner.locator('#accessList').innerText()), (await owner.locator('#accessList').innerText()).replace(/\s+/g, ' '));
  await shot(owner, '3-access');
  await box.locator('button', { hasText: 'Close' }).click();
  check('the member is told they have access and that the page for it is not there yet', await eventually(async () => /You have access\. The page that opens the app is not available yet/.test(await barText(member))) && (await bar(member).getByRole('button').count()) === 0, (await barText(member)).replace(/\s+/g, ' '));

  at = 'who is there';
  await owner.getByRole('button', { name: /^Who is connected to the web app/ }).click();
  const panel = owner.locator('.ds-g3-termpanel');
  const panelText = () => panel.innerText().catch(() => '');
  check('the sharer connects to their own share and sees who is there', await eventually(async () => (await panel.getAttribute('data-state').catch(() => '')) === 'live' && /Your web app/.test(await panelText()) && /Connected:\s*you/.test(await panelText()), 40000) && (await panel.locator('[data-terminal-view]').count()) === 0, (await panelText()).replace(/\s+/g, ' '));
  const offered = await eventually(async () => (await admin.getByRole('button', { name: /^Who is connected to the web app/ }).count()) === 1);
  if (offered) await admin.getByRole('button', { name: /^Who is connected to the web app/ }).click();
  const there = owner.locator('.ds-g3-termpanel [data-viewer="' + adminKey + '"]');
  check('fwd-admin a named admin connects and the sharer sees them', offered && await eventually(async () => (await there.count()) === 1, 40000), (await panelText()).replace(/\s+/g, ' ') + ' | admin: ' + (await admin.locator('.ds-g3-termpanel').innerText().catch(() => 'no panel')).replace(/\s+/g, ' '));
  await shot(owner, '4-who-is-there');

  at = 'kick';
  const kicked = Date.now();
  await there.getByRole('button', { name: /^remove / }).click({ timeout: 8000 });
  const gone = await eventually(async () => (await admin.locator('.ds-g3-termpanel').getAttribute('data-state').catch(() => '')) === 'ended' && (await there.count()) === 0, 15000);
  check('the sharer removes them and they are gone at both ends', gone, (Date.now() - kicked) + ' ms: ' + (await admin.locator('.ds-g3-termpanel').innerText().catch(() => 'no panel')).replace(/\s+/g, ' '));
  await panel.locator('.ds-g3-shhead .ds-g3-evx').click();

  at = 'end';
  await owner.getByRole('button', { name: /^End the share of/ }).click();
  check('ending the share takes the bar away and stops the program', await eventually(async () => (await owner.locator('.ds-g3-termbar').count()) === 0 && (await member.locator('.ds-g3-termbar').count()) === 0 && (host.exited || /forwarding ended/.test(host.text)), 30000), host.text.slice(-120).replace(/\s+/g, ' '));
  check('no page error', !rig.errors.length, rig.errors.slice(0, 3).join(' | '));
} catch (error) {
  check('run at ' + at, false, String(error && error.message).split('\n')[0] + ' | ' + (rig?.hosts.at(-1)?.text.slice(-300) || ''));
} finally {
  await rig?.close();
  app.close();
}
console.log(failed.length ? 'FORWARD_SHARE_FAIL ' + failed.length : 'FORWARD_SHARE_OK');
process.exit(failed.length ? 1 : 0);
