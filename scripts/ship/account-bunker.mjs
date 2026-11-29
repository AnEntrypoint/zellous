import { createRequire } from 'node:module';
import { spawn } from 'node:child_process';
import { evalPoll } from './eval-poll.mjs';
import { startThirdPartyRelay } from './relay-rig.mjs';
import { startBunker } from './bunker-rig.mjs';
import { wait, dump, untilTrue, snapshot, bootAccountPage } from './account-rig.mjs';
const require = createRequire(new URL('../../package.json', import.meta.url));
const { chromium } = require('playwright');
const root = new URL('../..', import.meta.url).pathname;
const wireweaveDir = process.env.WIREWEAVE_DIR || new URL('../../../wireweave', import.meta.url).pathname;
const tools = require(wireweaveDir + '/node_modules/nostr-tools');

const PORT = Number(process.env.PORT || 5392);
const BASE = Number(process.env.RELAY_BASE || 7730);
const ports = { app: BASE, transport: BASE + 1 };
const APP_HOST = 'relay.primal.net';
const HOSTS = { [APP_HOST]: ports.app };
const SIGN_WAIT_MS = Number(process.env.SIGN_WAIT_MS || 12000);

const failed = [];
const check = (name, ok, detail) => { console.log((ok ? 'ok   ' : 'FAIL ') + name + (detail ? '  ' + detail : '')); if (!ok) failed.push(name); };
const launchOptions = { headless: true, args: ['--no-sandbox'], ...(process.env.CHROME_EXE ? { executablePath: process.env.CHROME_EXE } : {}) };
const hex = (bytes) => Array.from(bytes).map((b) => b.toString(16).padStart(2, '0')).join('');

const servers = [];
const dev = spawn('node', ['scripts/dev-server.mjs'], { cwd: root, env: { ...process.env, ZELLOUS_LOCAL_DEPS: '1', PORT: String(PORT) }, stdio: 'ignore' });
const done = (code) => { try { dev.kill(); } catch {} for (const s of servers) { try { s.close(); } catch {} } process.exit(code); };
const mapUrl = (u) => { try { const x = new URL(u); if (x.hostname === '127.0.0.1') return u; return 'ws://127.0.0.1:' + (HOSTS[x.hostname] || 9); } catch { return 'ws://127.0.0.1:9'; } };
const withTimeout = (p, ms) => Promise.race([p, new Promise((r) => setTimeout(() => r({ timedOut: true }), ms))]);
const settled = (page, fn, arg) => withTimeout(evalPoll(page, fn, arg, SIGN_WAIT_MS + 5000).then((value) => ({ value }), (e) => ({ error: e.message })), SIGN_WAIT_MS);

try {
  const app = await startThirdPartyRelay({ port: ports.app }); servers.push(app);
  const transport = await startThirdPartyRelay({ port: ports.transport }); servers.push(transport);
  const userSecretKey = tools.generateSecretKey();
  const signerSecretKey = tools.generateSecretKey();
  const secret = hex(tools.generateSecretKey()).slice(0, 24);
  const bunker = await startBunker({ userSecretKey, signerSecretKey, secret, mapUrl });
  const transportUrl = 'ws://127.0.0.1:' + ports.transport;
  await bunker.start([transportUrl]);
  await wait(2500);
  const browser = await chromium.launch(launchOptions);

  const first = await bootAccountPage(browser, { port: PORT, hosts: HOSTS });
  await wait(2500);
  const throwawayPk = await first.page.evaluate(() => window.state.nostrPubkey);
  const bunkerUrl = bunker.bunkerUrl([transportUrl]);
  const tConnect = Date.now();
  const connected = await settled(first.page, async (url) => { const pk = await window.nostrRemote.connectBunker(url); return { pk, privkey: !!window.auth.privkey, skStored: !!localStorage.getItem('zn_sk'), saved: !!localStorage.getItem('zn_bunker') }; }, bunkerUrl);
  check('bunker:// connect adopts the bunker user key', !!connected.value && connected.value.pk === bunker.userPk && connected.value.pk !== throwawayPk, connected.error || JSON.stringify(connected.value) + ' in ' + (Date.now() - tConnect) + ' ms');
  check('no secret key on the page after connect (privkey null, zn_sk removed, session saved)', !!connected.value && !connected.value.privkey && !connected.value.skStored && connected.value.saved);
  const bad = await settled(first.page, async (url) => { try { await window.nostrRemote.connectBunker(url, { timeoutMs: 4000 }); return 'connected'; } catch (e) { return String((e && e.message) || e); } }, bunkerUrl.replace(secret, 'wrong-secret'));
  check('a bunker address with the wrong secret is refused', !!bad.value && bad.value !== 'connected', JSON.stringify(bad.value || bad));

  await first.page.reload();
  await first.page.waitForFunction(() => window.appReady === true, null, { timeout: 30000 });
  await first.page.getByText('Continue without a backup').click().catch(() => {});
  const restored = await untilTrue(async () => (await first.page.evaluate(() => window.state.nostrPubkey)) === bunker.userPk, 15000);
  check('reload restores the bunker session without prompting', restored >= 0, restored + ' ms');
  await wait(2000);

  const sid = await evalPoll(first.page, async () => { await window.__zellous.servers.create('bunker-witness'); return window.state.currentServerId; });
  await wait(2500);
  check('server id is owned by the bunker user key', sid.startsWith(bunker.userPk + ':'), sid);
  const sentOk = await settled(first.page, async () => { await window.chat.send('signed through the bunker'); return true; });
  await wait(1500);
  const events = await dump(ports.app, bunker.userPk);
  const verified = events.every((e) => tools.verifyEvent(e));
  check('server and chat events are on the app relay, signed by the user key, valid signatures', events.some((e) => e.kind === 34550) && events.some((e) => e.kind === 42) && verified && sentOk.value === true, 'kinds ' + [...new Set(events.map((e) => e.kind))].sort((a, b) => a - b).join(','));
  check('the bunker log shows sign_event for kinds 34550 and 42', [34550, 42].every((k) => bunker.log.some((l) => l.method === 'sign_event' && l.kind === k)), JSON.stringify(bunker.log.filter((l) => l.method === 'sign_event').map((l) => l.kind)));

  await evalPoll(first.page, async () => { await window.nostrAccount.core.setPrivate({ customStatus: { text: 'bunker private', emoji: '', expiresAt: 0 } }); });
  await wait(1500);
  const privKinds = (await dump(ports.app, bunker.userPk)).filter((e) => e.kind === 30078).map((e) => e.tags.find((t) => t[0] === 'd')[1]);
  const decryptsBefore = bunker.log.filter((l) => l.method === 'nip44_decrypt').length;
  const pulled = await evalPoll(first.page, async () => { const a = window.nostrAccount.core; a.priv.customStatus.text = ''; const r = await a.pullSync(); const text = a.priv.customStatus.text; const loose = await a._collect([{ kinds: [30078], authors: [window.state.nostrPubkey] }], 4000); return { r, text, loose: loose.map((e) => e.tags.find((t) => t[0] === 'd')[1]), open: a.pool.status().map((x) => x.status).join(',') }; });
  check('private settings round trip through the bunker nip44 methods', pulled.r.found && pulled.text === 'bunker private' && bunker.log.some((l) => l.method === 'nip44_encrypt') && bunker.log.filter((l) => l.method === 'nip44_decrypt').length > decryptsBefore, JSON.stringify(pulled) + ' relay 30078 d tags ' + JSON.stringify(privKinds));

  await evalPoll(first.page, async (id) => { await window.serverManager.deleteForEveryone(id, []); }, sid);
  await wait(2000);
  const tomb = (await dump(ports.app, bunker.userPk)).find((e) => e.kind === 34550 && e.tags.some((t) => t[0] === 'deleted' && t[1] === '1'));
  check('tombstone signed through the bunker: owner-signed kind 34550 with deleted=1, valid signature', !!tomb && tools.verifyEvent(tomb) && tomb.pubkey === bunker.userPk, tomb ? 'id ' + tomb.id.slice(0, 8) : 'none');
  const deletedInPage = await first.page.evaluate((id) => window.serverManager.isDeleted(id), sid);
  check('the page marks the server deleted', deletedInPage === true);

  await evalPoll(first.page, async () => { await window.__zellous.servers.create('bunker-offline'); });
  await wait(4000);
  bunker.stop();
  await evalPoll(first.page, () => { window.nostrRemote.requestTimeoutMs = 4000; });
  const tOff = Date.now();
  const offline = await settled(first.page, async () => { const t0 = performance.now(); try { await window.auth.sign({ kind: 1, created_at: Math.floor(Date.now() / 1000), tags: [], content: 'offline' }); return { signed: true }; } catch (e) { return { error: String((e && e.message) || e), ms: Math.round(performance.now() - t0) }; } });
  console.log('info offline sign: ' + JSON.stringify(offline) + ' after ' + (Date.now() - tOff) + ' ms');
  check('offline bunker: a signing request fails with a clear error after the timeout instead of hanging', !!offline.value && /did not answer/.test(offline.value.error || '') && offline.value.ms >= 3500 && offline.value.ms < 9000, JSON.stringify(offline.value || offline));
  check('offline bunker: the page keeps running (no page error)', first.page.errs.length === 0, first.page.errs.slice(0, 2).join(' | '));
  await bunker.start([transportUrl]);
  await wait(2500);
  const resigned = await settled(first.page, async () => { const t0 = performance.now(); try { await window.auth.sign({ kind: 1, created_at: Math.floor(Date.now() / 1000), tags: [], content: 'back' }); return { ok: true, ms: Math.round(performance.now() - t0) }; } catch (e) { return { error: String((e && e.message) || e) }; } });
  console.log('info sign after the bunker returned: ' + JSON.stringify(resigned) + ' bunker log tail ' + JSON.stringify(bunker.log.slice(-3)));
  const after = await settled(first.page, async () => { await window.chat.send('sent after the bunker returned'); return true; });
  const shown = await untilTrue(async () => (await first.page.evaluate(() => (window.state.chatMessages || []).map((m) => m.content || m.text))).some((t) => String(t).includes('after the bunker returned')), 20000);
  const where = await first.page.evaluate(() => ({ sid: window.state.currentServerId, ch: window.state.currentChannelId, n: (window.state.chatMessages || []).length, deleted: window.serverManager.isDeleted(window.state.currentServerId) }));
  check('reconnect: the next send is signed by the returned bunker and shown', after.value === true && shown >= 0, shown + ' ms ' + JSON.stringify(where));

  const qr = await bootAccountPage(browser, { port: PORT, hosts: HOSTS });
  await wait(1500);
  const flow = await evalPoll(qr.page, () => {
    const relays = window.nostrAccount.core.pool.relayList().slice(0, 2);
    const f = window.nostrRemote.startQr({ relays, name: 'Zellous', url: location.origin + location.pathname });
    window.__qrDone = false;
    f.promise.then((pk) => { window.__qrDone = pk; }, (e) => { window.__qrDone = 'error:' + e.message; });
    return { uri: f.uri, relays };
  });
  check('nostrconnect URI carries the client key, relays, secret and permissions', /^nostrconnect:\/\/[0-9a-f]{64}\?/.test(flow.uri) && flow.uri.includes('secret=') && /perms=/.test(flow.uri), flow.uri.slice(0, 90) + '...');
  const qrSvg = await evalPoll(qr.page, (uri) => { const q = window.QrCode(0, 'M'); q.addData(uri); q.make(); return q.createSvgTag({ cellSize: 4, margin: 2, scalable: true }).length; }, flow.uri);
  check('the QR encoder renders the URI', qrSvg > 500, qrSvg + ' chars of svg');
  bunker.stop();
  const bunker2 = await startBunker({ userSecretKey, signerSecretKey, secret, mapUrl });
  const answered = await bunker2.answerNostrConnect(flow.uri.replace(/relay=[^&]+/g, (m) => m));
  const qrDone = await untilTrue(async () => { const v = await qr.page.evaluate(() => window.__qrDone); return v !== false; }, 20000);
  const qrResult = await qr.page.evaluate(() => window.__qrDone);
  check('nostrconnect flow: the page adopts the signer after the signer answers', qrResult === bunker.userPk, 'result ' + JSON.stringify(qrResult) + ' in ' + qrDone + ' ms, relays ' + answered.relays.length);
  const sent = await settled(qr.page, async () => { await window.__zellous.servers.create('qr-witness'); await window.chat.send('signed after the QR flow'); return true; });
  check('after the QR flow chat is signed through the signer', sent.value === true && bunker2.log.some((l) => l.method === 'sign_event' && l.kind === 42), JSON.stringify(sent.value || sent));
  bunker2.stop();

  const errs = [first, qr].flatMap((p) => p.page.errs);
  check('no page errors', errs.length === 0, errs.slice(0, 3).join(' | '));
  console.log(failed.length ? 'ACCOUNT_BUNKER_FAIL ' + failed.join(',') : 'ACCOUNT_BUNKER_OK');
  await browser.close();
  done(failed.length ? 1 : 0);
} catch (e) {
  console.log('FAIL harness ' + (e && e.stack || e));
  done(1);
}
