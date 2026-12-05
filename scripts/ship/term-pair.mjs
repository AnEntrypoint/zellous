import { createRequire } from 'node:module';
import { createHash } from 'node:crypto';
import { spawn, spawnSync, execFileSync } from 'node:child_process';
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import net from 'node:net';
import { launchOptions, mapWebSocketHosts, startDevServer } from './rig.mjs';
import { waitFor } from './wait-for.mjs';
const require = createRequire(new URL('../../package.json', import.meta.url));
const { chromium } = require('playwright');
const sibling = (name) => new URL('../../../' + name, import.meta.url).pathname;
const wireweaveDir = process.env.WIREWEAVE_DIR || sibling('wireweave');
const toolDir = sibling('wireweave');
const sharesiesDir = process.env.SHARESIES_DIR || sibling('sharesies');
if (process.argv.includes('--red')) {
  const { mutated, redRun } = await import('./term-rig.mjs');
  const dir = mkdtempSync(join(tmpdir(), 'term-pair-red-'));
  cpSync(join(wireweaveDir, 'src'), join(dir, 'src'), { recursive: true });
  cpSync(join(wireweaveDir, 'package.json'), join(dir, 'package.json'));
  const target = join(dir, 'src', 'capabilities', 'pairing.js');
  const source = readFileSync(target, 'utf8');
  const broken = source.replace('return globalThis.crypto.subtle.verify(', 'return true || globalThis.crypto.subtle.verify(').replace("if (typeof mac !== 'string' || !HEX64.test(mac)) return false", '');
  if (broken === source) { console.log('TERM_PAIR_RED_FAIL the safeguard to remove was not found'); process.exit(1); }
  writeFileSync(target, broken);
  const run = spawnSync(process.execPath, [process.argv[1]], { env: { ...process.env, WIREWEAVE_DIR: dir }, encoding: 'utf8', timeout: 200000 });
  rmSync(dir, { recursive: true, force: true });
  const caught = String(run.stdout).split('\n').find((l) => l.startsWith('FAIL  term-pair-stranger'));
  console.log(caught ? 'ok    without the code secret check a stranger is believed: ' + caught.slice(6, 160) : 'FAIL  the check passed with the safeguard removed\n' + String(run.stdout).slice(-600));
  const untagged = mutated(wireweaveDir, [['src/sharesies-release.js', "releases/download/' + SHARESIES_TAG + '/'", "releases/latest/download/'"]]);
  const named = redRun(process.argv[1], { name: 'with the tag left out of the command', env: { WIREWEAVE_DIR: untagged }, expect: 'term-pair-tag' });
  rmSync(untagged, { recursive: true, force: true });
  const silent = redRun(process.argv[1], { name: 'with the dialog silent about the name', env: { TERM_PAGE_MUTATIONS: JSON.stringify([['/features/terminal-share.js', "'the program’s name') + ' and who", "'nothing') + ' and who"]]) }, expect: 'term-pair-public' });
  console.log(caught && run.status === 1 && named && silent ? 'TERM_PAIR_RED_OK' : 'TERM_PAIR_RED_FAIL');
  process.exit(caught && run.status === 1 && named && silent ? 0 : 1);
}
const NT = createRequire(toolDir + '/package.json')('nostr-tools');
const { WebSocketServer, WebSocket } = await import(toolDir + '/node_modules/ws/wrapper.mjs');
const { EphemeralRelay } = await import(toolDir + '/src/ephemeral-relay.js');
const { readDelegation, shares } = await import(wireweaveDir + '/src/capabilities/index.js');
const { createAnswer, parsePairCode } = await import(sharesiesDir + '/src/zellous/pairing.js');
const createTestnet = (await import(sharesiesDir + '/node_modules/hyperdht/testnet.js')).default;
const freePort = () => new Promise((resolve) => { const s = net.createServer(); s.listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => resolve(p)); }); });

const devPort = await freePort();
const relayPorts = [await freePort(), await freePort(), await freePort()];
const relays = relayPorts.map((port) => new EphemeralRelay({ WebSocketServer, port }));
const urls = relayPorts.map((port) => 'ws://127.0.0.1:' + port);
const dev = startDevServer(devPort, { env: { WIREWEAVE_DIR: wireweaveDir } });
const APP = 'http://127.0.0.1:' + devPort + '/nostr-chat/?local=1';
const home = join(tmpdir(), 'term-pair-home-' + process.pid);
mkdirSync(home, { recursive: true });
let browser;
let testnet;
let at = 'start';
const hosts = [];
const failed = [];
const check = (name, ok, detail) => { console.log((ok ? 'ok    ' : 'FAIL  ') + name + (detail ? '  ' + detail : '')); if (!ok) failed.push(name); };
const eventually = (fn, ms = 20000) => waitFor(fn, { timeout: ms, interval: 200, what: 'condition' }).then(() => true, () => false);
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

const publish = (url, event) => new Promise((resolve, reject) => {
  const ws = new WebSocket(url);
  const timer = setTimeout(() => reject(new Error('the relay did not answer')), 10000);
  ws.once('error', reject);
  ws.once('open', () => ws.send(JSON.stringify(['EVENT', event])));
  ws.on('message', (raw) => { if (JSON.parse(String(raw))[0] === 'OK') { clearTimeout(timer); ws.close(); resolve(); } });
});
const stored = (url, filter) => new Promise((resolve, reject) => {
  const ws = new WebSocket(url);
  const seen = [];
  const timer = setTimeout(() => reject(new Error('the relay did not answer')), 10000);
  ws.once('error', reject);
  ws.once('open', () => ws.send(JSON.stringify(['REQ', 'w', filter])));
  ws.on('message', (raw) => { const m = JSON.parse(String(raw)); if (m[0] === 'EVENT') seen.push(m[2]); if (m[0] === 'EOSE') { clearTimeout(timer); ws.close(); resolve(seen); } });
});

const strip = (text) => text.replace(/\x1b\[[0-9;?]*[ -/]*[@-~]/g, '').replace(/\r/g, '');
const runHost = (code) => {
  const boot = testnet.bootstrap.map((n) => n.host + ':' + n.port);
  const words = ['node', join(sharesiesDir, 'sharesies.mjs'), '--pair', code, '--input', '--danger-shell', ...boot.flatMap((b) => ['--bootstrap', b]), 'bash'];
  const child = spawn('script', ['-qfec', words.map((w) => "'" + w + "'").join(' '), '/dev/null'], { detached: true, cwd: home, env: { ZL_RUN: process.env.ZL_RUN || '', PATH: process.env.PATH, HOME: home, TERM: 'xterm', COLUMNS: '120', LINES: '40' } });
  const host = { child, text: '', exited: false };
  child.stdout.on('data', (d) => { host.text += strip(String(d)); });
  child.stderr.on('data', (d) => { host.text += strip(String(d)); });
  child.on('exit', () => { host.exited = true; });
  host.stop = () => { if (!host.exited) try { process.kill(-child.pid, 'SIGKILL'); } catch {} };
  hosts.push(host);
  return host;
};

const forged = (code, pairIdValue, mac) => {
  const key = NT.generateSecretKey();
  const real = createAnswer({ code, sessionKey: key, session: NT.getPublicKey(NT.generateSecretKey()), cap: 'terminal', label: 'bash', scopes: ['view', 'input'], sandbox: { active: true, kind: 'bwrap', witnessed: true, shell: true, dangerConfirmed: false } });
  const content = JSON.parse(real.event.content);
  if (mac === null) delete content.mac; else content.mac = mac;
  return NT.finalizeEvent({ kind: 30078, created_at: real.event.created_at, tags: real.event.tags.map((t) => (t[0] === 'd' && pairIdValue ? ['d', 'zellous-pair:' + pairIdValue] : t)), content: JSON.stringify(content) }, key);
};

try {
  testnet = await createTestnet(3, { teardown() {} });
  await waitFor(() => fetch(APP).then((r) => r.ok).catch(() => false), { timeout: 15000, interval: 100, what: 'dev server up' });
  console.log('sharesies at ' + execFileSync('git', ['-C', sharesiesDir, 'rev-parse', '--short', 'HEAD'], { encoding: 'utf8' }).trim());
  browser = await chromium.launch(launchOptions);
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  for (const [suffix, from, to] of JSON.parse(process.env.TERM_PAGE_MUTATIONS || '[]')) {
    await context.route((url) => url.pathname.endsWith(suffix), async (route) => {
      const response = await route.fetch();
      const body = await response.text();
      if (!body.includes(from)) { console.log('MUTATION_MISSING ' + suffix + ': ' + from); return route.abort(); }
      await route.fulfill({ response, body: body.replace(from, () => to) });
    });
  }
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.addInitScript(mapWebSocketHosts, { hosts: {}, rest: relayPorts[0] });
  await page.addInitScript((list) => { if (!localStorage.getItem('zn_relays')) localStorage.setItem('zn_relays', JSON.stringify(list)); }, urls);

  at = 'server';
  await page.goto(APP);
  await page.waitForFunction(() => window.appReady === true, null, { timeout: 45000 });
  await page.locator('#frSkip').click({ timeout: 8000 }).catch(() => {});
  await page.locator('.ca-rail-server-add:visible').first().click();
  const box = page.getByRole('dialog', { name: /Create a server/i });
  await box.locator('input[type=text], input:not([type])').first().fill('Terminals');
  await box.locator('input[type=text], input:not([type])').first().press('Enter');
  await page.waitForFunction(() => (window.state.servers || []).some((s) => s.id === window.state.currentServerId && s.name === 'Terminals') && (window.state.channels || []).some((c) => c.name === 'general'), null, { timeout: 20000 });
  const me = await page.evaluate(() => ({ pubkey: window.state.nostrPubkey, server: window.state.currentServerId, channel: window.state.channels.find((c) => c.name === 'general').id }));

  let printed = '';
  const openShare = async () => {
    await page.locator('.ca-rail-channels a', { hasText: 'general' }).first().click({ button: 'right' });
    await page.locator('.ds-ep-ctxmenu .ds-ep-ctxmenu-item', { has: page.locator('.ds-ep-ctxmenu-label', { hasText: /^Share a terminal$/ }) }).click({ timeout: 8000 });
    await page.locator('#pairCommand').waitFor({ timeout: 15000 });
    const command = await page.locator('#pairCommand').inputValue();
    printed = command;
    return (command.match(/--pair (zpair1[0-9a-z]+)/) || [])[1];
  };
  const status = () => page.locator('#pairStatus').innerText().catch(() => '');

  at = 'pairing';
  const text = await openShare();
  const code = parsePairCode(text);
  check('term-pair-tag the printed command runs the package file of one sharesies release, never a branch or latest', /^npx -y https:\/\/github\.com\/AnEntrypoint\/sharesies\/releases\/download\/v(\d+\.\d+\.\d+)\/sharesies-\1\.tgz --pair zpair1/.test(printed), printed.slice(0, 100));
  check('the share dialog gives a code this machine can read, for this identity and local relays', code.user === me.pubkey && code.relays.every((u) => urls.includes(u)), code.relays.join(' '));
  for (const url of urls) {
    await publish(url, forged(code, null, null));
    await publish(url, forged(code, null, 'ab'.repeat(32)));
    await publish(url, forged({ ...code, nonce: Buffer.alloc(16, 7) }, createHash('sha256').update(code.nonce).digest('hex'), createHash('sha256').update('guess').digest('hex')));
  }
  await wait(5000);
  check('term-pair-stranger answers without the code secret are not shown', (await page.locator('#pairWords').count()) === 0 && /Waiting/.test(await status()), await status());

  const host = runHost(text);
  check('the terminal names whose code it is and asks before answering', await eventually(() => host.text.includes('Type yes to continue') && host.text.includes(NT.nip19.npubEncode(me.pubkey))), host.text.slice(-200));
  host.child.stdin.write('yes\r');
  await page.locator('#pairWords').waitFor({ timeout: 30000 });
  const words = (await page.locator('#pairWords').innerText()).trim();
  check('the browser and the terminal show the same six words', await eventually(() => host.text.includes('Fingerprint: ' + words)) && words.split(' ').length === 6, words);
  const rule = await page.locator('#pairSandbox').innerText();
  check('an unsandboxed shell is called dangerous before typing can be offered', /Danger: this program is not sandboxed/.test(rule) && await page.locator('#pairTyping').isEnabled() && !(await page.locator('#pairTyping').isChecked()), rule);
  const said = (await page.locator('#pairPublic').innerText({ timeout: 5000 }).catch(() => '')).trim();
  const named = (await page.locator('#pairProgram').innerText()).replace(/^Program: /, '').trim();
  if (process.env.SHOTS) {
    await page.screenshot({ path: join(process.env.SHOTS, 'share-confirm-desktop.png') });
    await page.setViewportSize({ width: 390, height: 780 });
    await wait(500);
    await page.screenshot({ path: join(process.env.SHOTS, 'share-confirm-phone.png') });
    await page.setViewportSize({ width: 1440, height: 900 });
    await wait(500);
  }
  await page.locator('#pairConfirm').click();
  check('the dialog says it is shared', await eventually(async () => /^Shared/.test(await status())), await status());

  at = 'delegation';
  const found = await stored(urls[1], { kinds: [30078], authors: [me.pubkey], '#s': [me.server] });
  const delegations = found.filter((e) => e.tags.some((t) => t[0] === 'd' && t[1].startsWith('zellous-delegation:')));
  const read = delegations.length ? readDelegation(delegations[0], { now: Date.now(), verify: NT.verifyEvent }) : { delegation: null, reason: 'none on the relay' };
  const clear = delegations.length ? JSON.parse(delegations[0].content).label : null;
  check('term-pair-public the dialog says the program’s name is public, as the record on the relays holds it', /Anyone reading the relays can see that this share exists, the program’s name and who was given access/.test(said) && !!clear && named.includes(clear), said.slice(0, 120) + ' | shown ' + named + ', in clear ' + clear);
  const listed = shares({ events: found, server: me.server, channel: me.channel, now: Date.now(), verify: NT.verifyEvent });
  check('a delegation for view only is on the relays and reads as a share of this channel', read.delegation?.owner === me.pubkey && read.delegation.scopes.join() === 'view' && read.delegation.relays.length === 3 && listed.length === 1, read.reason + ' shares=' + listed.length);
  const running = () => !host.exited && !/pairing refused|no signed delegation|sharesies: error/i.test(host.text);
  await wait(6000);
  check('the terminal accepted it and is running the share', running() && /bash|sharing|share/i.test(host.text.split('Confirm in Zellous')[1] || ''), (host.text.split('Confirm in Zellous')[1] || '').slice(-300));

  at = 'end';
  await page.locator('#pairEnd').click();
  check('End share tells the terminal, which stops sharing', await eventually(() => /ended|revoked|stopped/i.test((host.text.split('Confirm in Zellous')[1] || '')), 30000), (host.text.split('Confirm in Zellous')[1] || '').slice(-300));
  host.stop();
  await page.locator('#pairClose').click();

  at = 'burn';
  const second = parsePairCode(await openShare());
  const answers = [0, 1].map(() => createAnswer({ code: second, sessionKey: NT.generateSecretKey(), session: NT.getPublicKey(NT.generateSecretKey()), cap: 'terminal', label: 'bash', scopes: ['view'] }));
  await publish(urls[0], answers[0].event);
  await wait(800);
  await publish(urls[2], answers[1].event);
  check('term-pair-two a second program with the code burns it', await eventually(async () => /Someone else has your pairing code/.test(await status()), 10000) && (await page.locator('#pairConfirm').count()) === 0, await status());
  await wait(3500);
  check('a burnt code stays burnt', (await page.locator('#pairConfirm').count()) === 0 && /Someone else/.test(await status()));
  check('no page errors', errors.length === 0, errors.slice(0, 3).join(' | '));
} catch (e) {
  check('harness', false, at + ': ' + String(e && e.message).split('\n').slice(0, 4).join(' / ') + ' ' + hosts.map((h) => h.text.slice(-400)).join(' || '));
}
console.log(failed.length ? 'TERM_PAIR_FAIL ' + failed.length : 'TERM_PAIR_OK');
for (const host of hosts) host.stop();
try { await browser?.close(); } catch {}
try { await testnet?.destroy(); } catch {}
try { dev.kill(); } catch {}
rmSync(home, { recursive: true, force: true });
process.exit(failed.length ? 1 : 0);
