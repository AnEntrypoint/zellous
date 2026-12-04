import { check, createRig, eventually, failed, redRun, wait } from './term-rig.mjs';

// Who the page contacts on its own: nothing beyond its own origin, the pinned libraries and the relays at start, no
// connection opened early to anyone else, and no fetch of a link being sent while link previews are off.
if (process.argv.includes('--red')) {
  const results = [
    ['with a connection to a font host opened early', ['/nostr-chat/', '<link rel="manifest"', '<link rel="preconnect" href="https://fonts.googleapis.com"><link rel="manifest"'], 'privacy-early'],
    ['with a link fetched whatever the preview switch says', ['/adapter/chat.js', '|| window.state.messagePreviewEnabled === false ', ''], 'privacy-preview-off'],
  ].map(([name, change, expect]) => redRun(process.argv[1], { name, env: { TERM_PAGE_MUTATIONS: JSON.stringify([change]) }, expect }));
  console.log(results.every(Boolean) ? 'PRIVACY_RED_OK ' + results.length : 'PRIVACY_RED_FAIL');
  process.exit(results.every(Boolean) ? 0 : 1);
}

const ALLOWED = new Set(['127.0.0.1', 'localhost', 'cdn.jsdelivr.net']);
let rig;
let at = 'start';
try {
  rig = await createRig();
  const page = await rig.createServer('Quiet house');
  await page.waitForTimeout(4000);
  const seen = await page.evaluate(() => ({
    fetched: [...new Set(performance.getEntriesByType('resource').map((e) => new URL(e.name, location.href)).filter((u) => /^https?:$/.test(u.protocol)).map((u) => u.hostname))],
    early: [...document.querySelectorAll('link[rel=preconnect],link[rel=dns-prefetch],link[rel=prefetch],link[rel=preload],link[rel=modulepreload]')].map((l) => new URL(l.href, location.href).hostname),
  }));
  check('privacy-boot starting the page fetches from its own origin and the pinned libraries only', seen.fetched.every((h) => ALLOWED.has(h)), seen.fetched.join(' '));
  check('privacy-early no connection is opened early to any other host', seen.early.every((h) => ALLOWED.has(h)), seen.early.join(' ') || 'none');
  at = 'links';
  const asked = [];
  await page.context().route('https://preview.example/**', (route) => { asked.push(route.request().url()); return route.fulfill({ contentType: 'text/html', headers: { 'access-control-allow-origin': '*' }, body: '<html><head><meta property="og:title" content="Otter page"></head></html>' }); });
  const send = async (text) => {
    const box = page.locator('.ds-g3-comp textarea').first();
    await box.fill(text);
    await box.press('Enter');
    return eventually(() => page.evaluate((t) => window.chat.messages.some((m) => m.content === t), text), 15000);
  };
  const carded = (text) => page.evaluate((t) => (window.chat.messages.find((m) => m.content === t)?.previews || []).map((p) => p.title).join(), text);
  await page.evaluate(() => { window.stateSignals.messagePreviewEnabled.value = false; });
  await wait(500);
  const quiet = 'see https://preview.example/off';
  const sentOff = await send(quiet);
  await wait(3000);
  check('privacy-preview-off with link previews off a link is sent without being fetched', sentOff && !asked.length && !(await carded(quiet)), 'sent=' + sentOff + ' fetched ' + asked.length);
  await page.evaluate(() => { window.stateSignals.messagePreviewEnabled.value = true; });
  await wait(1500);
  const loud = 'see https://preview.example/on';
  const sentOn = await send(loud);
  check('privacy-preview-on with them on the card is made as before', sentOn && asked.length > 0 && await eventually(async () => (await carded(loud)) === 'Otter page', 10000), 'fetched ' + asked.length + ' card ' + await carded(loud));
  check('privacy-errors no page error', !rig.errors.length, rig.errors.slice(0, 3).join(' | '));
} catch (e) {
  check('privacy-run reached the end', false, 'at ' + at + ': ' + String(e && e.message || e).split('\n')[0].slice(0, 400));
} finally {
  await rig?.close();
}
console.log(failed.length ? 'PRIVACY_FAIL ' + failed.length : 'PRIVACY_OK');
process.exit(failed.length ? 1 : 0);
