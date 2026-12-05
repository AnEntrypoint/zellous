import { createRequire } from 'node:module';
import { spawn, spawnSync, execFileSync } from 'node:child_process';
import { chmodSync, cpSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import net from 'node:net';
import { answerRelays, launchOptions, mapWebSocketHosts, startDevServer } from './rig.mjs';
import { waitFor } from './wait-for.mjs';

const require = createRequire(new URL('../../package.json', import.meta.url));
const { chromium } = require('playwright');
const sibling = (name) => new URL('../../../' + name, import.meta.url).pathname.replace(/\/$/, '');
export const wireweaveDir = process.env.WIREWEAVE_DIR || sibling('wireweave');
const toolDir = sibling('wireweave');
export const sharesiesDir = process.env.SHARESIES_DIR || sibling('sharesies');
export const NT = createRequire(toolDir + '/package.json')('nostr-tools');
const { WebSocketServer, WebSocket } = await import(toolDir + '/node_modules/ws/wrapper.mjs');
const { EphemeralRelay } = await import(toolDir + '/src/ephemeral-relay.js');

export const failed = [];
export const check = (name, ok, detail) => { console.log((ok ? 'ok    ' : 'FAIL  ') + name + (detail ? '  ' + detail : '')); if (!ok) failed.push(name); };
export const eventually = (fn, ms = 20000) => waitFor(fn, { timeout: ms, interval: 200, what: 'condition' }).then(() => true, () => false);
export const wait = (ms) => new Promise((r) => setTimeout(r, ms));
// Asked for on every address, as the relay listens: a port free on 127.0.0.1 alone may be held on another.
const freePort = () => new Promise((resolve) => { const s = net.createServer(); s.listen(0, () => { const p = s.address().port; s.close(() => resolve(p)); }); });
const strip = (text) => text.replace(/\x1b\][^\x07\x1b]*(\x07|\x1b\\)/g, '').replace(/\x1b\[[0-9;?]*[ -/]*[@-~]/g, '').replace(/\r/g, '');

export const mutated = (dir, changes) => {
  const out = mkdtempSync(join(tmpdir(), 'term-red-'));
  for (const name of readdirSync(dir)) {
    if (name === 'node_modules') symlinkSync(join(dir, name), join(out, name));
    else if (!name.startsWith('.')) cpSync(join(dir, name), join(out, name), { recursive: true });
  }
  for (const [file, from, to] of changes) {
    const source = readFileSync(join(out, file), 'utf8');
    if (!source.includes(from)) throw new Error('the safeguard to remove was not found in ' + file + ': ' + from);
    writeFileSync(join(out, file), source.replace(from, () => to));
  }
  return out;
};

// This host allows no user namespaces and runs no docker: stand-ins that only run the command after "--", so a host
// reports the sandbox it was asked for. What the real tools hold is witnessed in sharesies on its release machines.
export const sandboxStandIns = (dir) => {
  mkdirSync(dir, { recursive: true });
  for (const name of ['bwrap', 'firejail']) {
    writeFileSync(join(dir, name), '#!/bin/sh\nif [ "$1" = --version ]; then echo "bubblewrap 0.11.1"; exit 0; fi\nwhile [ $# -gt 0 ] && [ "$1" != -- ]; do shift; done\nshift\nexec "$@"\n');
    chmodSync(join(dir, name), 0o755);
  }
  // docker run [options] <image> <command...>
  writeFileSync(join(dir, 'docker'), '#!/bin/sh\nif [ "$1" = version ]; then echo 28.0.4; exit 0; fi\n[ "$1" = run ] || exit 0\nwhile [ $# -gt 0 ] && [ "$1" != debian:stable-slim ]; do shift; done\nshift\nexec "$@"\n');
  chmodSync(join(dir, 'docker'), 0o755);
  return dir;
};

// An older release of the program, exported from the checkout (which is only read) beside the installed dependencies.
export const sharesiesRelease = (tag) => {
  const out = mkdtempSync(join(tmpdir(), 'sharesies-' + tag + '-'));
  execFileSync('tar', ['-x', '-C', out], { input: execFileSync('git', ['-C', process.env.SHARESIES_GIT || sharesiesDir, 'archive', tag], { maxBuffer: 1 << 28 }) });
  symlinkSync(join(sharesiesDir, 'node_modules'), join(out, 'node_modules'));
  return out;
};

export const redRun = (script, { name, env, expect, args = [] }) => {
  const run = spawnSync(process.execPath, [script, ...args], { env: { ...process.env, ...env }, encoding: 'utf8', timeout: 260000 });
  const lines = String(run.stdout).split('\n');
  const caught = lines.find((l) => l.startsWith('FAIL  ' + expect));
  const seen = !!caught && run.status === 1;
  console.log((seen ? 'ok    ' : 'FAIL  ') + name + ': ' + (caught ? caught.slice(6, 200) : 'the ' + expect + ' check passed with the safeguard removed\n' + lines.slice(-14).join('\n')));
  return seen;
};

export async function createRig({ hostDir = sharesiesDir, relayCount = 3 } = {}) {
  const createTestnet = (await import(sharesiesDir + '/node_modules/hyperdht/testnet.js')).default;
  const devPort = await freePort();
  const relayPorts = [];
  while (relayPorts.length < relayCount) relayPorts.push(await freePort());
  const relays = relayPorts.map((port) => new EphemeralRelay({ WebSocketServer, port }));
  const urls = relayPorts.map((port) => 'ws://127.0.0.1:' + port);
  const dev = startDevServer(devPort, { env: { WIREWEAVE_DIR: wireweaveDir } });
  // TERM_APP: the deployed page instead of the dev server; its sockets still all go to the local relays.
  const APP = process.env.TERM_APP || 'http://127.0.0.1:' + devPort + '/nostr-chat/?local=1';
  const home = join(tmpdir(), 'term-home-' + process.pid);
  mkdirSync(home, { recursive: true });
  const bin = sandboxStandIns(join(home, 'stand-ins'));
  const testnet = await createTestnet(3, { teardown() {} });
  await waitFor(() => fetch(APP).then((r) => r.ok).catch(() => false), { timeout: 15000, interval: 100, what: 'dev server up' });
  console.log('sharesies at ' + execFileSync('git', ['-C', sharesiesDir, 'rev-parse', '--short', 'HEAD'], { encoding: 'utf8' }).trim());
  const browser = await chromium.launch({ ...launchOptions, args: [...launchOptions.args, '--disable-features=WebRtcHideLocalIpsWithMdns'] });
  const hosts = [];
  // A run that dies without closing the rig still takes its server and its hosts with it.
  process.on('exit', () => { try { dev.kill('SIGKILL'); } catch {} for (const host of hosts) host.stop(); });
  const errors = [];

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

  const runHost = (code, { command = ['bash'], flags = ['--input', '--danger-shell'], dir = hostDir, standIns = true } = {}) => {
    const boot = testnet.bootstrap.map((n) => n.host + ':' + n.port);
    const words = ['node', join(dir, 'sharesies.mjs'), '--pair', code, ...flags, ...boot.flatMap((b) => ['--bootstrap', b]), ...command];
    const child = spawn('script', ['-qfec', words.map((w) => "'" + w + "'").join(' '), '/dev/null'], { detached: true, cwd: home, env: { ZL_RUN: process.env.ZL_RUN || '', PATH: (standIns ? bin + ':' : '') + process.env.PATH, HOME: home, TERM: 'xterm', COLUMNS: '100', LINES: '30' } });
    const host = { child, text: '', exited: false };
    child.stdout.on('data', (d) => { host.text += strip(String(d)); });
    child.stderr.on('data', (d) => { host.text += strip(String(d)); });
    child.on('exit', () => { host.exited = true; });
    host.type = (text) => child.stdin.write(text);
    host.stop = () => { if (!host.exited) try { process.kill(-child.pid, 'SIGKILL'); } catch {} };
    hosts.push(host);
    return host;
  };

  const open = async (query = '', { setup = false } = {}) => {
    const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const page = await context.newPage();
    page.on('pageerror', (e) => errors.push(e.message));
    const changes = JSON.parse(process.env.TERM_PAGE_MUTATIONS || '[]');
    for (const suffix of new Set(changes.map(([s]) => s))) {
      await context.route((url) => url.pathname.endsWith(suffix), async (route) => {
        const response = await route.fetch();
        let body = await response.text();
        for (const [, from, to] of changes.filter(([s]) => s === suffix)) {
          if (from && !body.includes(from)) { console.log('MUTATION_MISSING ' + suffix + ': ' + from); return route.abort(); }
          body = from ? body.replace(from, () => to) : body + to;
        }
        await route.fulfill({ response, body });
      });
    }
    if (process.env.TERM_APP) await answerRelays(context, relayPorts[0], WebSocket, { dev: false });
    else await page.addInitScript(mapWebSocketHosts, { hosts: {}, rest: relayPorts[0] });
    await page.addInitScript((list) => { if (!localStorage.getItem('zn_relays')) localStorage.setItem('zn_relays', JSON.stringify(list)); }, urls);
    await page.goto(APP + query);
    await page.waitForFunction(() => window.appReady === true, null, { timeout: 45000 });
    if (!setup) await page.locator('#frSkip').click({ timeout: 8000 }).catch(() => {});
    return page;
  };

  const channelOf = (page) => page.evaluate(() => ({ pubkey: window.state.nostrPubkey, server: window.state.currentServerId, channel: window.state.channels.find((c) => c.name === 'general').id }));
  const general = (page) => page.locator('.ca-rail-channels a', { hasText: 'general' }).first();

  const createServer = async (name) => {
    const page = await open();
    await page.locator('.ca-rail-server-add:visible').first().click();
    const box = page.getByRole('dialog', { name: /Create a server/i });
    await box.locator('input[type=text], input:not([type])').first().fill(name);
    await box.locator('input[type=text], input:not([type])').first().press('Enter');
    await page.waitForFunction((n) => (window.state.servers || []).some((s) => s.id === window.state.currentServerId && s.name === n) && (window.state.channels || []).some((c) => c.name === 'general'), name, { timeout: 20000 });
    await general(page).click();
    return page;
  };

  const joinServer = async (sid) => {
    const page = await open('&room=' + encodeURIComponent(sid));
    await page.locator('#serverJoinPreviewModal button', { hasText: /join/i }).last().click();
    await page.waitForTimeout(1500);
    await page.getByRole('button', { name: 'Skip setup' }).click({ timeout: 4000 }).catch(() => {});
    await page.waitForFunction((s) => window.state.currentServerId === s && (window.state.channels || []).some((c) => c.name === 'general'), sid, { timeout: 20000 });
    await general(page).click();
    return page;
  };

  const openShare = async (page) => {
    await general(page).click({ button: 'right' });
    await page.locator('.ds-ep-ctxmenu .ds-ep-ctxmenu-item', { has: page.locator('.ds-ep-ctxmenu-label', { hasText: /^Share a terminal$/ }) }).click({ timeout: 8000 });
    await page.locator('#pairCommand').waitFor({ timeout: 15000 });
    const command = await page.locator('#pairCommand').inputValue();
    return (command.match(/--pair (zpair1[0-9a-z]+)/) || [])[1];
  };

  const share = async (page, { typing = false, command, flags, dir, started = /Ctrl\+C closes sharesies/, confirming } = {}) => {
    const host = runHost(await openShare(page), { command, flags, dir });
    if (!(await eventually(() => host.text.includes('Type yes to continue')))) throw new Error('the host did not ask: ' + host.text.slice(-300));
    host.type('yes\r');
    await page.locator('#pairWords').waitFor({ timeout: 30000 });
    if (confirming) await confirming(page);
    if (typing) await page.locator('#pairTyping').check();
    await page.locator('#pairConfirm').click();
    await page.locator('#pairEnd').waitFor({ timeout: 20000 });
    if (!(await eventually(() => started.test(host.text), 30000))) throw new Error('the host did not start: ' + host.text.slice(-300));
    await page.locator('#pairClose').click();
    return host;
  };

  const close = async () => {
    for (const host of hosts) host.stop();
    try { await browser.close(); } catch {}
    try { await testnet.destroy(); } catch {}
    try { dev.kill(); } catch {}
    rmSync(home, { recursive: true, force: true });
  };

  return { urls, publish, stored, runHost, open, createServer, joinServer, openShare, share, channelOf, general, errors, hosts, close };
}
