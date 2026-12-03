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
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, permissions: ['microphone', 'camera'] });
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
const joinVoice = async (page, ms = 25000) => {
  await page.locator('.ca-rail-channels a[data-channel="' + voiceId + '"]').first().click();
  await page.getByRole('button', { name: /^join/i }).first().click({ timeout: 3000 }).catch(() => {});
  return page.waitForFunction(() => window.state.voiceConnected === true, null, { timeout: ms }).then(() => true, () => false);
};
const button = (page, label) => page.locator('button[aria-label="' + label + '"]:visible').first();
const press = async (page, label) => { await button(page, label).click({ timeout: 4000 }).catch(() => {}); await wait(900); };
const session = (page, expr, arg) => page.evaluate(([e, a]) => new Function('s', 'a', 'return ' + e)(window.nostrVoice.session(), a), [expr, arg ?? null]);

let A;
let sid;
let voiceId;
let stamp = 0;
const deny = (who, bits) => {
  stamp = Math.max(Math.floor(Date.now() / 1000), stamp + 1);
  return evalPoll(A, async ({ sid, channel, who, bits, at }) => {
    const ww = window.__zellous.wireweave;
    const signed = await ww.auth.sign({ kind: 30078, created_at: at, tags: [['d', 'zellous-override:' + sid + ':' + channel + ':' + who], ['s', sid]], content: JSON.stringify({ allow: [], deny: bits }) });
    ww.pool.publish(signed);
    ww.policy.ingest(sid, signed);
  }, { sid, channel: voiceId, who, bits, at: stamp });
};

try {
  await waitFor(() => fetch(APP).then((r) => r.ok).catch(() => false), { timeout: 15000, interval: 100, what: 'dev server up' });
  browser = await chromium.launch({ ...launchOptions, args: [...launchOptions.args, '--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream', '--auto-select-desktop-capture-source=Entire screen', '--mute-audio'] });
  at = 'create server';
  A = await open();
  await A.locator('.ca-rail-server-add:visible').first().click();
  const box = A.getByRole('dialog', { name: /Create a server/i });
  await box.locator('input[type=text], input:not([type])').first().fill('Rooms');
  await box.getByRole('button', { name: 'Create', exact: true }).click();
  await A.waitForFunction(() => (window.state.servers || []).some((s) => s.id === window.state.currentServerId && s.name === 'Rooms') && (window.state.channels || []).some((c) => c.type === 'voice'), null, { timeout: 20000 });
  sid = await A.evaluate(() => window.state.currentServerId);
  voiceId = await A.evaluate(() => window.state.channels.find((c) => c.type === 'voice').id);
  at = 'member joins';
  const B = await open('&room=' + encodeURIComponent(sid));
  await B.locator('#serverJoinPreviewModal button', { hasText: /join/i }).last().click();
  await B.waitForTimeout(1500);
  await B.getByRole('button', { name: 'Skip setup' }).click({ timeout: 4000 }).catch(() => {});
  await B.waitForFunction((s) => window.state.currentServerId === s && (window.state.channels || []).some((c) => c.type === 'voice'), sid, { timeout: 20000 });
  const bKey = await B.evaluate(() => window.state.nostrPubkey);
  check('both join the voice room', (await joinVoice(A)) && (await joinVoice(B)));
  await eventually(() => session(A, 's.getParticipants().some((p) => p.pubkey === a)', bKey), 30000);
  const muted = () => B.evaluate(() => window.state.micMuted === true);
  const heard = () => session(A, '!s.peerSilenced(a)', bKey);
  const unmute = async () => { if (await muted()) await press(B, 'unmute microphone'); };

  at = 'speak';
  await unmute();
  check('control: the member can unmute and is heard', !(await muted()) && (await heard()));
  await deny(bKey, ['voice-speak']);
  check('a speak deny on the channel mutes the member within 5 s', await eventually(muted, 5000));
  await press(B, 'unmute microphone');
  check('the unmute button cannot undo it', await muted());
  const sound = B.locator('.ds-g3-sboard [role="button"]').first();
  await B.evaluate(() => document.getElementById('uiToast')?.remove());
  await sound.click({ timeout: 4000 }).catch(() => {});
  check('the soundboard refuses to play and says why', await eventually(() => B.evaluate(() => (document.getElementById('uiToast')?.textContent || '').includes('permission to play sounds')), 5000), await B.evaluate(() => document.getElementById('uiToast')?.textContent || ''));
  await session(B, '(s.serverMuted = false, s.setMuted(false))');
  check('and a modified client that unmutes anyway is silenced by the others', !(await heard()));
  await deny(bKey, []);
  await eventually(heard, 5000);
  await wait(1000);
  await unmute();
  check('lifting it lets the member speak again', !(await muted()) && (await heard()));
  await B.evaluate(() => document.getElementById('uiToast')?.remove());
  await press(B, 'mute microphone');
  await unmute();
  await session(B, '(window.__clips = 0, s.addEventListener("clip-started", () => window.__clips++))');
  await sound.click({ timeout: 4000 }).catch(() => {});
  check('control: without the deny a sound plays', await eventually(() => B.evaluate(() => window.__clips > 0), 8000), await B.evaluate(() => document.getElementById('uiToast')?.textContent || ''));
  await wait(2500);

  at = 'camera';
  const camera = () => session(B, '!!s.cameraStream && !s.screenSharing');
  await deny(bKey, ['voice-video']);
  await wait(1500);
  await press(B, 'turn camera on');
  check('a video deny stops the camera button', !(await camera()));
  await deny(bKey, []);
  await wait(1500);
  await press(B, 'turn camera on');
  check('control: without the deny the camera starts', await eventually(camera, 5000));
  await deny(bKey, ['voice-video']);
  check('a deny while the camera is on stops it within 5 s', await eventually(async () => !(await camera()), 5000));
  await deny(bKey, []);
  await wait(1500);

  at = 'screen';
  const screen = () => session(B, '!!s.screenSharing');
  await deny(bKey, ['screen-share']);
  await wait(1500);
  await press(B, 'share your screen');
  check('a screen share deny stops the share button', !(await screen()));
  await deny(bKey, []);
  await wait(1500);
  await press(B, 'share your screen');
  const started = await eventually(screen, 6000);
  check('control: without the deny the screen share starts', started);
  await deny(bKey, ['screen-share']);
  check('a deny while sharing stops it within 5 s', started && (await eventually(async () => !(await screen()), 5000)));
  await deny(bKey, []);
  await wait(1500);

  at = 'page';
  const page = 'https://elsewhere.example/ok';
  const frame = () => A.evaluate(() => document.querySelector('iframe.ds-g3-shframe')?.getAttribute('src') || '');
  const sharePage = async () => {
    await B.locator('.ds-g3-shrow', { hasText: 'Share a page' }).first().click({ timeout: 4000 });
    await B.locator('#sh-page-url').fill(page);
    await B.locator('#sh-page-url').press('Enter');
  };
  await deny(bKey, ['page-share']);
  await wait(1500);
  await sharePage().catch(() => {});
  check('a page share deny stops the share', !(await eventually(async () => (await frame()) === page, 5000)));
  await B.keyboard.press('Escape');
  await deny(bKey, []);
  await wait(1500);
  await sharePage().catch(() => {});
  const up = await eventually(async () => (await frame()) === page, 8000);
  check('control: without the deny the page is shown', up);
  await deny(bKey, ['page-share']);
  check('a deny while sharing takes the page down within 5 s', up && (await eventually(async () => (await frame()) === '', 5000)));
  await deny(bKey, []);
  await wait(1500);

  at = 'join';
  await deny(bKey, ['voice-join']);
  check('a join deny removes the member from the room within 5 s', await eventually(() => B.evaluate(() => window.state.voiceConnected !== true), 5000));
  check('and they cannot join again', !(await joinVoice(B, 5000)));
  check('the owner no longer holds a connection to them', await eventually(() => session(A, '!s.peers.has(a)', bKey), 8000));
  await deny(bKey, []);
  await wait(1500);
  check('control: without the deny they can join', await joinVoice(B));
  const errs = pages.flatMap((p) => p.errs);
  check('no page errors', errs.length === 0, errs.slice(0, 3).join(' | '));
} catch (e) {
  check('harness', false, at + ': ' + String(e && e.message).split('\n').slice(0, 6).join(' / '));
  for (let i = 0; i < pages.length; i++) await pages[i].screenshot({ path: (process.env.OUT_DIR || '.') + '/vp-' + i + '.png' }).catch(() => {});
}
console.log(failed.length ? 'VOICE_PERMS_FAIL ' + failed.length : 'VOICE_PERMS_OK');
try { await browser?.close(); } catch {}
try { dev.kill(); } catch {}
process.exit(failed.length ? 1 : 0);
