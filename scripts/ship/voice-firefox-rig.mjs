import fs from 'node:fs';
import path from 'node:path';
import { require, wait, wsInit, rawAudioInit, probeInit, RELAY_PORT, PORT, WITNESS_BASE, WORK, hex, generateSecretKey, TONES } from './voice-room-rig.mjs';

// A Firefox peer for the voice witnesses. Its browser build lives in its own folder (PLAYWRIGHT_BROWSERS_PATH, or
// ~/.cache/zellous-browsers), never in the shared checkout's. Firefox's fake microphone is a 1000 Hz tone.
export const FIREFOX_HZ = 1000;
export const browsersRoot = () => process.env.PLAYWRIGHT_BROWSERS_PATH || path.join(process.env.HOME || '/config', '.cache', 'zellous-browsers');

export const spawnFirefox = async (tag, { key: forcedKey = null } = {}, prefs = {}) => {
  const { firefox } = require('playwright');
  const build = fs.readdirSync(browsersRoot()).filter((d) => d.startsWith('firefox-')).sort().pop();
  if (!build) throw new Error('no Firefox build in ' + browsersRoot() + ': PLAYWRIGHT_BROWSERS_PATH=' + browsersRoot() + ' node node_modules/playwright/cli.js install firefox');
  const browser = await firefox.launch({ headless: true, executablePath: path.join(browsersRoot(), build, 'firefox', 'firefox'), firefoxUserPrefs: { 'media.navigator.streams.fake': true, 'media.navigator.permission.disabled': true, 'media.autoplay.default': 0, 'media.autoplay.blocking_policy': 0, ...(process.env.FF_MDNS ? {} : { 'media.peerconnection.ice.obfuscate_host_addresses': false }), ...JSON.parse(process.env.FF_PREFS || '{}'), ...prefs } });
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const page = await context.newPage();
  page.on('pageerror', (e) => console.log('      pageerror ' + tag + ' ' + e.message));
  if (process.env.FF_CONSOLE) page.on('console', (m) => console.log('      [' + tag + '] ' + m.type() + ' ' + m.text().slice(0, 300)));
  if (!WITNESS_BASE) await page.addInitScript(wsInit, RELAY_PORT);
  await page.addInitScript(probeInit);
  if (process.env.FF_MIC === 'denied') await page.addInitScript(() => { navigator.mediaDevices.getUserMedia = () => Promise.reject(new DOMException('Permission denied', 'NotAllowedError')); });
  if (process.env.FF_MIC === 'pending') await page.addInitScript(() => { navigator.mediaDevices.getUserMedia = () => new Promise(() => {}); });
  const key = forcedKey || hex(generateSecretKey());
  await page.addInitScript((k) => { try { if (!localStorage.getItem('zn_sk')) localStorage.setItem('zn_sk', k); } catch {} }, key);
  await page.goto(WITNESS_BASE ? WITNESS_BASE + '?cb=' + Date.now() : 'http://127.0.0.1:' + PORT + '/nostr-chat/?local=1&cb=' + Date.now());
  for (let attempt = 0; attempt < 4; attempt++) {
    try {
      await page.waitForFunction(() => window.appReady === true, null, { timeout: 60000 });
      await page.locator('#frSkip').click({ timeout: 1500 }).catch(() => {});
      await page.evaluate(() => { window.stateSignals.setupOpen.value = false; });
      break;
    } catch { await wait(1500); }
  }
  const pubkey = await page.evaluate(() => window.state.nostrPubkey);
  return { tag, hz: FIREFOX_HZ, browser, context, page, pubkey, key, firefox: true, alive: true, pid: 0 };
};
