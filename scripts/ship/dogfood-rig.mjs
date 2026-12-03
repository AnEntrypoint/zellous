import fs from 'node:fs';
import path from 'node:path';
import { chromium, WORK, RELAY_PORT, wsInit, wait } from './voice-room-rig.mjs';

export const PHONE = process.env.VP === 'phone';

export async function openJourney({ out, silence }) {
  fs.mkdirSync(out, { recursive: true });
  const context = await chromium.launchPersistentContext(path.join(WORK, 'user'), {
    executablePath: process.env.CHROME_EXE || undefined,
    args: ['--no-sandbox', '--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream', '--use-file-for-fake-audio-capture=' + silence, ...(process.env.APP_URL ? ['--allow-running-insecure-content', '--disable-features=LocalNetworkAccessChecks,BlockInsecurePrivateNetworkRequests,PrivateNetworkAccessSendPreflights'] : [])],
    permissions: ['microphone', 'clipboard-read', 'clipboard-write'],
    ...(PHONE ? { viewport: { width: 390, height: 780 }, hasTouch: true, isMobile: true } : { viewport: { width: 1440, height: 900 } }),
  });
  const page = context.pages()[0] || await context.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push('pageerror ' + e.message));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text().slice(0, 160)); });
  await page.addInitScript(wsInit, RELAY_PORT);
  await page.addInitScript(() => { window.__shift = 0; window.__shiftFrom = []; new PerformanceObserver((l) => { for (const e of l.getEntries()) if (!e.hadRecentInput) { window.__shift += e.value; if (e.value >= 0.02) window.__shiftFrom.push(e.value.toFixed(3) + ' ' + e.sources.map((s) => (s.node && (s.node.className || s.node.nodeName)) + ' ' + Math.round(s.previousRect.x) + ',' + Math.round(s.previousRect.y) + '>' + Math.round(s.currentRect.x) + ',' + Math.round(s.currentRect.y)).join('; ')); } }).observe({ type: 'layout-shift', buffered: true }); });

  const results = [];
  let n = 0;
  const step = async (name, fn) => {
    const t0 = Date.now();
    const shift0 = await page.evaluate(() => window.__shift).catch(() => 0);
    let ok = true; let note = '';
    try { note = (await fn()) || ''; } catch (e) { ok = false; note = e.message.split('\n')[0].slice(0, e.long ? 2000 : 200); }
    const ms = Date.now() - t0;
    if (!ok) await page.screenshot({ path: path.join(out, 'fail-' + (n + 1) + '.png') }).catch(() => {});
    await wait(350);
    const seen = await page.evaluate(() => ({ from: window.__shiftFrom.splice(0), shift: window.__shift, toast: document.getElementById('uiToast')?.textContent.slice(0, 140) || '', wide: document.documentElement.scrollWidth - window.innerWidth })).catch(() => ({ shift: shift0, toast: '', wide: 0, from: [] }));
    const file = String(++n).padStart(2, '0') + '-' + name.replace(/[^a-z0-9]+/gi, '-') + '.png';
    await page.screenshot({ path: path.join(out, file) }).catch(() => {});
    const row = { n, name, ok, ms, shift: Number((seen.shift - shift0).toFixed(3)), toast: seen.toast, wide: seen.wide, note, errors: errors.splice(0), from: seen.from };
    results.push(row);
    console.log('STEP ' + JSON.stringify(row));
    if (!ok) for (let i = 0; i < 3; i++) await page.keyboard.press('Escape').catch(() => {});
  };
  const act = async (locator) => (PHONE ? locator.tap({ timeout: 6000 }) : locator.click({ timeout: 6000 }));
  const composer = () => page.locator('.ds-g3-comp textarea');
  const openRail = async () => { if (PHONE && !(await page.locator('.ca-rail.open').count())) await act(page.locator('.ds-g3-burger').first()); };
  const channel = async (name) => { await openRail(); await act(page.locator('.ca-rail-channels a', { hasText: name }).first()); await wait(600); };
  const closeAny = async () => { for (let i = 0; i < 3; i++) { await page.keyboard.press('Escape'); await wait(150); } };
  const summary = (label, complete) => {
    const slow = results.filter((r) => r.ms > 2000).map((r) => r.name + ' ' + r.ms + 'ms');
    console.log(label + ' ' + (PHONE ? 'phone' : 'desktop') + ' steps=' + results.length + ' failed=' + results.filter((r) => !r.ok).length + ' slow=' + JSON.stringify(slow) + ' shots=' + out);
    return complete && results.every((r) => r.ok) ? 0 : 1;
  };
  return { context, page, results, step, act, composer, openRail, channel, closeAny, summary };
}

export function silentWav(target) {
  const wav = Buffer.alloc(44 + 96000);
  wav.write('RIFF', 0); wav.writeUInt32LE(wav.length - 8, 4); wav.write('WAVEfmt ', 8); wav.writeUInt32LE(16, 16); wav.writeUInt16LE(1, 20); wav.writeUInt16LE(1, 22); wav.writeUInt32LE(48000, 24); wav.writeUInt32LE(96000, 28); wav.writeUInt16LE(2, 32); wav.writeUInt16LE(16, 34); wav.write('data', 36); wav.writeUInt32LE(96000, 40);
  fs.writeFileSync(target, wav);
  return target;
}
