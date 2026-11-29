import { createRequire } from 'node:module';
import { spawn } from 'node:child_process';
import { evalPoll } from './eval-poll.mjs';
import { waitFor, pause } from './wait-for.mjs';
import { startThirdPartyRelay, startFaultProxy } from './relay-rig.mjs';
import { dump, kindsOn, untilTrue, snapshot, bootAccountPage } from './account-rig.mjs';
const require = createRequire(new URL('../../package.json', import.meta.url));
const { chromium } = require('playwright');
const root = new URL('../..', import.meta.url).pathname;

const PORT = Number(process.env.PORT || 5391);
const BASE = Number(process.env.RELAY_BASE || 7710);
const SLOW_MS = 1500;
const REJECTED_KIND_ABSENCE_WINDOW_MS = 9000;
const CHURN_DWELL_PER_SERVER_MS = 2500;
const ports = { a: BASE, b: BASE + 1, bFront: BASE + 2, c: BASE + 3, cFront: BASE + 4, d: BASE + 5, empty: BASE + 6,  };
const HOSTS = { 'relay.primal.net': ports.a, 'nos.lol': ports.bFront, 'relay.damus.io': ports.cFront };
const SECRET_TEXT = 'private-witness-status';

const failed = [];
const check = (name, ok, detail) => { console.log((ok ? 'ok   ' : 'FAIL ') + name + (detail ? '  ' + detail : '')); if (!ok) failed.push(name); };
const launchOptions = { headless: true, args: ['--no-sandbox'], ...(process.env.CHROME_EXE ? { executablePath: process.env.CHROME_EXE } : {}) };

const servers = [];
const dev = spawn('node', ['scripts/dev-server.mjs'], { cwd: root, env: { ...process.env, ZELLOUS_LOCAL_DEPS: '1', PORT: String(PORT) }, stdio: 'ignore' });
const done = (code) => { try { dev.kill(); } catch {} for (const s of servers) { try { s.close(); } catch {} } process.exit(code); };

const boot = (browser, { hosts = HOSTS, key = null, rest = ports.empty } = {}) => bootAccountPage(browser, { port: PORT, hosts, rest, key });
try {
  const impls = {};
  for (const name of ['a', 'b', 'c', 'd', 'empty']) { impls[name] = await startThirdPartyRelay({ port: ports[name] }); servers.push(impls[name]); }
  const bFront = await startFaultProxy({ port: ports.bFront, upstreamPort: ports.b, rejectKinds: [30078, 10002] }); servers.push(bFront);
  const cFront = await startFaultProxy({ port: ports.cFront, upstreamPort: ports.c, delayMs: SLOW_MS }); servers.push(cFront);
  await waitFor(() => fetch('http://127.0.0.1:' + PORT + '/nostr-chat/').then((r) => r.ok).catch(() => false), { timeout: 15000, what: 'dev server up' });
  const browser = await chromium.launch(launchOptions);

  const one = await boot(browser);
  await untilTrue(async () => (await snapshot(one.page)).open >= 3, 15000);
  const pk = await one.page.evaluate(() => window.state.nostrPubkey);
  const key = await one.page.evaluate(() => ({ sk: localStorage.getItem('zn_sk'), pk: localStorage.getItem('zn_pk') }));
  const open = (await snapshot(one.page)).open;
  check('three local relays connected (third-party impl, kind-rejecting front, slow front)', open >= 3, 'open=' + open);

  const tProfile = Date.now();
  await evalPoll(one.page, async () => { await window.nostrAccount.core.setPublic({ name: 'Witness One', about: 'account witness profile' }); });
  const sawA = await untilTrue(async () => (await kindsOn(ports.a, pk)).includes('0'), 6000);
  const sawB = await untilTrue(async () => (await kindsOn(ports.b, pk)).includes('0'), 6000);
  const sawC = await untilTrue(async () => (await kindsOn(ports.c, pk)).includes('0'), 8000);
  check('kind 0 reaches every relay', sawA >= 0 && sawB >= 0 && sawC >= 0, 'A ' + sawA + ' ms, B ' + sawB + ' ms, C(slow) ' + sawC + ' ms after publish returned (' + (Date.now() - tProfile) + ' ms total)');

  const tPriv = Date.now();
  const pushed = await evalPoll(one.page, async (text) => { const t0 = performance.now(); await window.nostrAccount.core.setPrivate({ privacy: { dm: 'nobody', receipts: true }, customStatus: { text, emoji: '', expiresAt: 0 } }); return Math.round(performance.now() - t0); }, SECRET_TEXT);
  await untilTrue(async () => (await kindsOn(ports.c, pk)).includes('30078:zellous-account:self'), SLOW_MS + 6000);
  const aEvents = await dump(ports.a, pk);
  const privOnA = aEvents.find((e) => e.kind === 30078 && e.tags.some((t) => t[0] === 'd' && t[1] === 'zellous-account:self'));
  check('private settings: NIP-44 ciphertext on relay A, no plaintext', !!privOnA && !privOnA.content.includes(SECRET_TEXT) && !privOnA.content.includes('nobody') && !/^\s*[{[]/.test(privOnA.content), privOnA ? 'content ' + privOnA.content.length + ' chars, d=' + (privOnA.tags.find((t) => t[0] === 'd') || [])[1] : 'none');
  check('private settings: pushSync returned at the fast ack, not the slow relay', pushed < SLOW_MS, pushed + ' ms');
  check('private settings: rejecting relay B kept no kind 30078 and answered OK false', !(await kindsOn(ports.b, pk)).includes('30078:zellous-account:self') && bFront.rejected.some((e) => e.kind === 30078), 'B rejected ' + bFront.rejected.length);
  check('private settings: slow relay C holds kind 30078', (await kindsOn(ports.c, pk)).includes('30078:zellous-account:self'));

  const added = await evalPoll(one.page, async (url) => window.nostrAccount.core.addRelay(url), 'ws://127.0.0.1:' + ports.d);
  await untilTrue(async () => (await kindsOn(ports.c, pk)).includes('10002'), SLOW_MS + 6000);
  const list = (await dump(ports.a, pk)).find((e) => e.kind === 10002);
  const listed = list ? list.tags.filter((t) => t[0] === 'r').map((t) => t[1]) : [];
  check('relay list: kind 10002 on A names the added relay', listed.includes('ws://127.0.0.1:' + ports.d), JSON.stringify(added) + ' listed ' + listed.length);
  check('relay list: rejecting relay B kept none, slow relay C holds it', !(await kindsOn(ports.b, pk)).includes('10002') && (await kindsOn(ports.c, pk)).includes('10002'));
  const mine = (await snapshot(one.page)).relays;
  check('relay list: event tags equal the pool list', JSON.stringify([...listed].sort()) === JSON.stringify([...mine].sort()));

  const two = await boot(browser, { key });
  const restored = await untilTrue(async () => { const s = await snapshot(two.page); return s.pub.name === 'Witness One' && s.priv.customStatus.text === SECRET_TEXT && s.relays.includes('ws://127.0.0.1:' + ports.d); }, 20000);
  const s2 = await snapshot(two.page);
  check('restore on a second browser from the same key: profile, private settings, relay list', restored >= 0, restored + ' ms; name=' + s2.pub.name + ' dm=' + s2.priv.privacy.dm + ' receipts=' + s2.priv.privacy.receipts + ' relays=' + s2.relays.length + ' pk match=' + (s2.pk === pk));

  const onlyB = await boot(browser, { key, hosts: { 'nos.lol': ports.bFront }, rest: 9 })
  await evalPoll(onlyB.page, () => { window.nostrAccount.core.pool.autoRotate = false; });
  await pause(REJECTED_KIND_ABSENCE_WINDOW_MS);
  const s3 = await snapshot(onlyB.page);
  check('only the kind-rejecting relay reachable: profile restored, private settings and relay list absent', s3.pub.name === 'Witness One' && s3.priv.customStatus.text !== SECRET_TEXT && !s3.relays.includes('ws://127.0.0.1:' + ports.d), 'name=' + s3.pub.name + ' status=' + JSON.stringify(s3.priv.customStatus.text) + ' relays=' + s3.relays.length);
  const tOnlyB = await evalPoll(onlyB.page, async () => { const t0 = performance.now(); const r = await window.nostrAccount.core.pushSync(); return { ms: Math.round(performance.now() - t0), ok: r.ok }; });
  check('only the kind-rejecting relay reachable: pushSync reports failure', tOnlyB.ok === false, JSON.stringify(tOnlyB));

  impls.d.close();
  const onlyC = await boot(browser, { key, hosts: { 'relay.damus.io': ports.cFront }, rest: 9 });
  await evalPoll(onlyC.page, () => { window.nostrAccount.core.pool.autoRotate = false; });
  const restoredC = await untilTrue(async () => (await snapshot(onlyC.page)).priv.customStatus.text === SECRET_TEXT, 15000);
  check('only the slow relay reachable (the rest refuse connections): private settings restored from it', restoredC >= 0, restoredC + ' ms after boot');
  const tOnlyC = await evalPoll(onlyC.page, async () => { const t0 = performance.now(); const r = await window.nostrAccount.core.pushSync(); return { ms: Math.round(performance.now() - t0), ok: r.ok }; });
  check('only the slow relay reachable: pushSync succeeds only after its delay, inside the 8 s ack window', tOnlyC.ok === true && tOnlyC.ms >= SLOW_MS - 200 && tOnlyC.ms < 8000, JSON.stringify(tOnlyC));

  const bothFaulty = await boot(browser, { key, hosts: { 'nos.lol': ports.bFront, 'relay.damus.io': ports.cFront }, rest: 9 });
  await evalPoll(bothFaulty.page, () => { window.nostrAccount.core.pool.autoRotate = false; });
  await untilTrue(async () => (await snapshot(bothFaulty.page)).open >= 2, 10000);
  const tFaulty = await evalPoll(bothFaulty.page, async () => { const t0 = performance.now(); const r = await window.nostrAccount.core.pushSync(); return { ms: Math.round(performance.now() - t0), ok: r.ok }; });
  check('one relay rejects at once, the other accepts after its delay: pushSync waits and reports success', tFaulty.ok === true && tFaulty.ms >= SLOW_MS - 200, JSON.stringify(tFaulty));

  const churn = await evalPoll(one.page, async (dwell) => {
    const out = [];
    for (const n of ['churn-a', 'churn-b', 'churn-c', 'churn-d']) { await window.__zellous.servers.create(n); await new Promise((r) => setTimeout(r, dwell)); out.push({ channels: (window.state.channels || []).length }); }
    const subs = [...window.nostrAccount.core.pool.subs.keys()];
    const perServer = (prefix) => subs.filter((k) => k.startsWith(prefix)).length;
    return { out, roles: perServer('roles-'), settings: perServer('settings-'), bans: perServer('bans-'), pages: perServer('pages-'), nicks: perServer('nicks-'), total: subs.length };
  }, CHURN_DWELL_PER_SERVER_MS);
  check('switching through four new servers keeps one set of per-server subscriptions and loads each server channels', churn.out.every((x) => x.channels > 0) && [churn.roles, churn.settings, churn.bans, churn.pages, churn.nicks].every((n) => n <= 1), JSON.stringify(churn));

  await one.page.reload();
  await one.page.waitForFunction(() => window.appReady === true, null, { timeout: 30000 });
  await one.page.getByText('Continue without a backup').click().catch(() => {});
  const reloaded = await untilTrue(async () => { const s = await snapshot(one.page); return s.pk === pk && s.pub.name === 'Witness One' && s.priv.customStatus.text === SECRET_TEXT; }, 20000);
  check('reload restores the same identity, profile and private settings', reloaded >= 0, reloaded + ' ms');

  const exported = await evalPoll(one.page, () => window.nostrAccount.core.exportJson());
  const three = await boot(browser);
  const imported = await evalPoll(three.page, async (text) => window.nostrAccount.core.importJson(text), exported);
  const s4 = await snapshot(three.page);
  check('export then import into a fresh identity', s4.pk !== pk && s4.pub.name === 'Witness One' && s4.priv.customStatus.text === SECRET_TEXT && s4.relays.includes('ws://127.0.0.1:' + ports.d), JSON.stringify(imported));
  const importedKinds = await kindsOn(ports.a, s4.pk);
  check('import published kinds 0, 10002 and 30078 under the new key', ['0', '10002', '30078:zellous-account:self'].every((k) => importedKinds.includes(k)), JSON.stringify(importedKinds));

  const stored = await evalPoll(one.page, () => { const a = window.nostrAccount.core; a.rememberCurrent(); const first = a.newThrowaway(); return { first, pk: window.state.nostrPubkey, ids: a.identities().length }; });
  await one.page.reload();
  await one.page.waitForFunction(() => window.appReady === true, null, { timeout: 30000 });
  await untilTrue(async () => !!(await one.page.evaluate(() => window.state.nostrPubkey)), 10000);
  const throwawayPk = await one.page.evaluate(() => window.state.nostrPubkey);
  const switched = await evalPoll(one.page, (target) => { const r = window.nostrAccount.core.switchTo(target); return { r, ids: window.nostrAccount.core.identities().map((x) => x.pubkey) }; }, pk);
  await one.page.reload();
  await one.page.waitForFunction(() => window.appReady === true, null, { timeout: 30000 });
  await one.page.getByText('Continue without a backup').click().catch(() => {});
  const back = await untilTrue(async () => { const s = await snapshot(one.page); return s.pk === pk && s.pub.name === 'Witness One'; }, 20000);
  check('multi-identity: new throwaway key, switch back, profile reloaded from relays', throwawayPk !== pk && back >= 0, 'ids stored ' + stored.ids + ', throwaway ' + throwawayPk.slice(0, 8) + ', back in ' + back + ' ms');

  const errs = [one, two, onlyB, onlyC, bothFaulty, three].flatMap((p) => p.page.errs);
  check('no page errors', errs.length === 0, errs.slice(0, 3).join(' | '));
  console.log(failed.length ? 'ACCOUNT_RELAYS_FAIL ' + failed.join(',') : 'ACCOUNT_RELAYS_OK');
  await browser.close();
  done(failed.length ? 1 : 0);
} catch (e) {
  console.log('FAIL harness ' + (e && e.stack || e));
  done(1);
}
