import { freshKey } from './rig.mjs';
import { createRequire } from 'node:module';
import net from 'node:net';
import { spawnSync } from 'node:child_process';
import { launchOptions, remapWebSockets, startDevServer } from './rig.mjs';
import { waitFor } from './wait-for.mjs';
const require = createRequire(new URL('../../package.json', import.meta.url));
const { chromium } = require('playwright');
const wireweaveDir = process.env.WIREWEAVE_DIR || new URL('../../../wireweave', import.meta.url).pathname;
const toolDir = new URL('../../../wireweave', import.meta.url).pathname;
const { WebSocketServer } = await import(toolDir + '/node_modules/ws/wrapper.mjs');
const { EphemeralRelay } = await import(toolDir + '/src/ephemeral-relay.js');
const freePort = () => new Promise((resolve) => { const s = net.createServer(); s.listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => resolve(p)); }); });

if (process.argv.includes('--red')) {
  const caught = { csp: 'cap-csp', thirdparty: 'cap-thirdparty' };
  let missed = 0;
  for (const [fault, name] of Object.entries(caught)) {
    const run = spawnSync(process.execPath, [process.argv[1]], { env: { ...process.env, CSP_RED: fault }, encoding: 'utf8', timeout: 200000 });
    const failedLines = String(run.stdout).split('\n').filter((l) => l.startsWith('FAIL'));
    const seen = run.status === 1 && failedLines.some((l) => l.includes(name)) && !failedLines.some((l) => l.includes('harness'));
    console.log((seen ? 'ok    ' : 'FAIL  ') + 'with the ' + fault + ' fault the ' + name + ' check fails  ' + failedLines.map((l) => l.slice(6, 90)).join(' | '));
    if (!seen) missed++;
  }
  console.log(missed ? 'CSP_RED_FAIL ' + missed : 'CSP_RED_OK');
  process.exit(missed ? 1 : 0);
}
const RED = process.env.CSP_RED || '';
const FROM_CDN = process.env.CSP_CDN === '1';
const devPort = await freePort();
const relayPort = await freePort();
const relay = new EphemeralRelay({ WebSocketServer, port: relayPort });
const dev = startDevServer(devPort, { env: { WIREWEAVE_DIR: wireweaveDir } });
const ORIGIN = 'http://127.0.0.1:' + devPort;
const APP = ORIGIN + '/nostr-chat/' + (FROM_CDN ? '?cdn=1' : '?local=1');
const PINNED = /^https:\/\/cdn\.jsdelivr\.net\/gh\/AnEntrypoint\/[\w-]+@[0-9a-f]{40}\//;
const FOREIGN = 'https://third.party.invalid/extra.js';
let browser;
let at = 'start';
const failed = [];
const check = (name, ok, detail) => { console.log((ok ? 'ok    ' : 'FAIL  ') + name + (detail ? '  ' + detail : '')); if (!ok) failed.push(name); };
const eventually = (fn, ms = 15000) => waitFor(fn, { timeout: ms, interval: 200, what: 'condition' }).then(() => true, () => false);
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const scripts = new Set();
const errors = [];

const faulted = (html) => {
  if (RED === 'csp') return html.replace(/<meta http-equiv="Content-Security-Policy"[^>]*>/, '');
  if (RED === 'nowasm') return html.replace(" 'wasm-unsafe-eval'", '');
  if (RED === 'thirdparty') return html.replace('</body>', '<script src="' + FOREIGN + '"></script></body>');
  return html;
};

try {
  await waitFor(() => fetch(APP).then((r) => r.ok).catch(() => false), { timeout: 15000, interval: 100, what: 'dev server up' });
  browser = await chromium.launch({ ...launchOptions, args: [...launchOptions.args, '--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream', '--mute-audio'] });
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, permissions: ['microphone'], serviceWorkers: 'block' });
  if (RED) {
    await context.route((url) => url.origin === ORIGIN && url.pathname === '/nostr-chat/', async (route) => { const response = await route.fetch(); await route.fulfill({ response, body: faulted(await response.text()) }); });
    await context.route(FOREIGN, (route) => route.fulfill({ contentType: 'text/javascript', body: 'window.__foreign=1' }));
  }
  const page = await context.newPage();
  context.on('request', (request) => { if (request.resourceType() === 'script') scripts.add(request.url()); });
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => { if (/Content Security Policy/.test(m.text())) errors.push(m.text()); });
  await page.addInitScript(remapWebSockets, relayPort);
  await page.addInitScript(() => { window.__violations = []; document.addEventListener('securitypolicyviolation', (e) => window.__violations.push(e.violatedDirective + ' ' + e.blockedURI + ' ' + e.sourceFile + ':' + e.lineNumber + ':' + e.columnNumber)); });

  at = 'boot';
  await page.goto(APP);
  await page.waitForFunction(() => window.appReady === true, null, { timeout: 45000 });
  await freshKey(page);
  check('the app boots from the first screen under the policy', true);
  if (await page.evaluate(() => !!window.__zbAsset)) check('the noise filter arrives on its own once the page has loaded, before voice is used', await page.waitForFunction(() => performance.getEntriesByType('resource').some((e) => /\/noise-filter-[0-9a-f]{12}\.js$/.test(e.name)), null, { timeout: 20000 }).then(() => true, () => false));

  at = 'use the app';
  await page.locator('.ca-rail-server-add:visible').first().click();
  const box = page.getByRole('dialog', { name: /Create a server/i });
  await box.locator('input[type=text], input:not([type])').first().fill('Policy');
  await box.locator('input[type=text], input:not([type])').first().press('Enter');
  await page.waitForFunction(() => (window.state.servers || []).some((s) => s.id === window.state.currentServerId && s.name === 'Policy') && (window.state.channels || []).some((c) => c.name === 'general'), null, { timeout: 20000 });
  check('a dialog form submits by the keyboard without leaving the page', page.url() === APP, page.url().replace(ORIGIN, ''));
  await page.locator('.ca-rail-channels a', { hasText: 'general' }).first().click();
  const composer = page.locator('.ds-g3-comp textarea');
  await composer.fill('words under the policy');
  await composer.press('Enter');
  check('a message is sent', await page.locator('.ds-g3-msg', { hasText: 'words under the policy' }).first().waitFor({ timeout: 12000 }).then(() => true, () => false));

  at = 'server page';
  await page.locator('.ca-rail-servers a[aria-label="Policy"]').first().click({ button: 'right' });
  await page.locator('.ds-ep-ctxmenu .ds-ep-ctxmenu-item', { has: page.locator('.ds-ep-ctxmenu-label', { hasText: /^Create page$/ }) }).click({ timeout: 6000 });
  await page.locator('#pcTitle').fill('Rules');
  await page.locator('#pcTitle').press('Enter');
  await page.locator('#pageCreateModal').waitFor({ state: 'detached', timeout: 10000 });
  await page.locator('.ca-rail-channels a', { hasText: 'Rules' }).first().click();
  await page.locator('.cm-page-edit').first().click({ timeout: 10000 });
  await page.locator('#peHtml').fill('<h2>Be kind</h2><img src="data:," onerror="window.__owned=1">');
  await page.locator('#peSubmit').click();
  check('a server page renders its markup through the first-party sanitiser', await page.locator('.cm-page-body h2', { hasText: 'Be kind' }).waitFor({ timeout: 15000 }).then(() => true, () => false));

  at = 'voice';
  await page.locator('.ca-rail-channels a', { hasText: 'General' }).last().click();
  check('voice connects with its worklets', await eventually(() => page.evaluate(() => window.state.voiceConnected === true), 20000));
  await wait(5000);

  const worklets = await page.evaluate(async () => {
    const map = document.querySelector('script[type=importmap]');
    const where = (name) => map ? new URL(name, new URL(JSON.parse(map.textContent).imports.wireweave, location.href)).href : window.__zbAsset(name.split('/').pop().replace('.js', ''));
    const ctx = new AudioContext();
    const out = [];
    for (const name of ['vad/tap-worklet.js', 'vad/lane-tap-worklet.js']) out.push(await ctx.audioWorklet.addModule(where(name)).then(() => 'ok', (e) => name + ' ' + e.message));
    await ctx.close();
    return out;
  });
  check('the voice worklets load under the policy', worklets.every((r) => r === 'ok'), worklets.join(' | '));

  const frames = await page.evaluate(async () => {
    const ctx = new AudioContext({ sampleRate: 48000 });
    await ctx.resume();
    try {
      let node;
      if (window.__zbAsset) {
        await ctx.audioWorklet.addModule(window.__zbAsset('rnnoise-worklet'));
        node = new AudioWorkletNode(ctx, 'zellous-rnnoise', { numberOfInputs: 1, numberOfOutputs: 1, channelCount: 1, channelCountMode: 'explicit', outputChannelCount: [1], processorOptions: { channels: 1 } });
        node.frames = 0;
        node.port.onmessage = (e) => { node.frames = e.data.frames; };
      } else node = await (await import('../js/features/rnnoise-factory.js')).rnnoiseFactory(ctx, 1);
      const tone = ctx.createOscillator();
      const sink = ctx.createGain();
      sink.gain.value = 0;
      tone.connect(node).connect(sink).connect(ctx.destination);
      tone.start();
      await new Promise((r) => setTimeout(r, 2500));
      node.port.postMessage('stop');
      return node.frames;
    } catch (e) { return e.message; } finally { await ctx.close(); }
  });
  check('noise suppression processes sound under the policy', frames > 0, 'frames=' + frames);

  const held = await page.evaluate(async () => {
    if (!window.__zbAsset) return null;
    const out = {};
    const attempt = async (name, run) => { try { out[name] = await run(); } catch (e) { out[name] = 'error ' + e.message; } };
    for (const name of ['marked', 'dompurify', 'bip39', 'xterm', 'xterm-fit']) await attempt(name, async () => Object.keys(await import(window.__zbAsset(name))).length > 0);
    await attempt('xterm-css', async () => (await (await fetch(window.__zbAsset('xterm-css'))).text()).includes('.xterm'));
    await attempt('lane-worker', () => new Promise((resolve) => {
      const source = 'import ' + JSON.stringify(window.__zbAsset('lane-worker')) + ';';
      const worker = new Worker(URL.createObjectURL(new Blob([source], { type: 'text/javascript' })), { type: 'module' });
      const channel = new MessageChannel();
      const done = (value) => { worker.terminate(); resolve(value); };
      worker.onmessage = (e) => done(e.data.type === 'lane-ready' ? true : e.data.message);
      worker.onerror = (e) => done(e.message || 'worker failed');
      setTimeout(() => done('no answer'), 10000);
      worker.postMessage({ type: 'lane', id: 1, moduleUrl: window.__zbAsset('rnnoise'), sampleRate: 48000, port: channel.port2 }, [channel.port2]);
    }));
    return out;
  });
  if (held) check('every file held in the page loads from it', Object.values(held).every((r) => r === true), JSON.stringify(held));

  at = 'injection';
  const quiet = await page.evaluate(() => ({ violations: window.__violations.slice(), owned: !!window.__owned }));
  check('using the app breaks no rule of the policy', quiet.violations.length === 0 && errors.length === 0, [...quiet.violations, ...errors].slice(0, 4).join(' | '));
  check('page markup runs nothing', !quiet.owned);
  await page.evaluate(() => {
    const inline = document.createElement('script');
    inline.textContent = 'window.__inline = 1';
    document.body.appendChild(inline);
    document.body.insertAdjacentHTML('beforeend', '<img src="data:," onerror="window.__attribute = 1">');
  });
  await wait(1500);
  const injected = await page.evaluate(() => ({ inline: !!window.__inline, attribute: !!window.__attribute }));
  check('cap-csp an injected inline script and an onerror attribute do not run', !injected.inline && !injected.attribute, JSON.stringify(injected));

  at = 'script origins';
  const all = [...scripts];
  const outside = all.filter((url) => !url.startsWith(ORIGIN + '/') && !url.startsWith('blob:' + ORIGIN) && !PINNED.test(url));
  check('cap-thirdparty every script comes from the app origin or a pinned commit', all.length > 5 && outside.length === 0 && !(await page.evaluate(() => !!window.__foreign)), all.length + ' scripts; outside: ' + outside.join(' '));
  if (FROM_CDN && await page.evaluate(() => !!document.querySelector('script[type=importmap]'))) {
    const listed = await page.evaluate(() => Object.keys(JSON.parse(document.querySelector('script[type=importmap]').textContent).integrity));
    const remote = all.filter((url) => PINNED.test(url) && !/-worklet\.js$|lane-worker\.js$/.test(url));
    const bare = remote.filter((url) => !listed.includes(url));
    check('cap-thirdparty every pinned module the page loads has an integrity value', remote.length > 20 && bare.length === 0, remote.length + ' pinned; without: ' + bare.slice(0, 5).join(' '));
  }
} catch (e) {
  check('harness', false, at + ': ' + String(e && e.message).split('\n').slice(0, 5).join(' / ') + ' ' + errors.slice(0, 4).join(' | '));
}
console.log(failed.length ? 'CSP_FAIL ' + failed.length : 'CSP_OK');
try { await browser?.close(); } catch {}
try { dev.kill(); } catch {}
process.exit(failed.length ? 1 : 0);
