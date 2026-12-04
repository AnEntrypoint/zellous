import { createRequire } from 'node:module';
import { spawnSync } from 'node:child_process';
import { launchOptions, remapWebSockets, startDevServer } from './rig.mjs';
import { startBunker } from './bunker-rig.mjs';
import { waitFor } from './wait-for.mjs';

// Every way into the app, walked in a real page over a relay on this host: the local key, a backup, signing out and
// back in, recovery after the browser is wiped, the passphrase (key-protect.mjs), an extension (NIP-07) and a remote
// signer (NIP-46). It states how each behaves today; a change to any of them fails a check.
const require = createRequire(new URL('../../package.json', import.meta.url));
const { chromium } = require('playwright');
const wireweaveDir = process.env.WIREWEAVE_DIR || new URL('../../../wireweave', import.meta.url).pathname;
const NT = createRequire(wireweaveDir + '/package.json')('nostr-tools');
const { WebSocketServer } = await import(wireweaveDir + '/node_modules/ws/wrapper.mjs');
const { EphemeralRelay } = await import(wireweaveDir + '/src/ephemeral-relay.js');
const PORT = Number(process.env.PORT || 5395);
const RPORT = Number(process.env.RELAY_PORT || 7695);
const relayUrl = 'ws://127.0.0.1:' + RPORT;
const mutations = JSON.parse(process.env.LOGIN_MUTATIONS || '[]');

if (process.argv.includes('--red')) {
  const { redRun } = await import('./term-rig.mjs');
  const results = [
    ['with a new key made on every load', ['/page/start.js', 'const newKey = !auth.init();', 'localStorage.removeItem("zn_sk"); const newKey = true; auth.init();'], 'login-local'],
    ['with import keeping the old key', ['/bridge/auth.js', 'const r = a.importKey(input);', 'const r = { pubkey: a.pubkey, privkey: a.privkey };'], 'login-recover'],
    ['with the extension key kept on this page', ['/bridge/auth.js', 'const pk = await a.loginWithExtension();', 'const sk0 = localStorage.getItem("zn_sk"); const pk = await a.loginWithExtension(); localStorage.setItem("zn_sk", sk0);'], 'login-nip07'],
    ['with the remote signer session not restored', ['/wireweave-bridge.js', 'if (ww.remote) await ww.remote.restore()', 'if (!ww) await ww.remote.restore()'], 'login-nip46'],
  ].map(([name, change, expect]) => redRun(process.argv[1], { name, env: { LOGIN_MUTATIONS: JSON.stringify([change]) }, expect }));
  console.log(results.every(Boolean) ? 'LOGIN_RED_OK ' + results.length : 'LOGIN_RED_FAIL');
  process.exit(results.every(Boolean) ? 0 : 1);
}

const failed = [];
const check = (name, ok, detail = '') => { console.log((ok ? 'ok    ' : 'FAIL  ') + name + (detail ? '  ' + detail : '')); if (!ok) failed.push(name); };
const eventually = (fn, ms = 20000) => waitFor(fn, { timeout: ms, interval: 150, what: 'condition' }).then(() => true, () => false);
const pause = (ms) => new Promise((r) => setTimeout(r, ms));
const hex = (bytes) => Buffer.from(bytes).toString('hex');
const errors = [];

const relay = new EphemeralRelay({ WebSocketServer, port: RPORT, verifyEvent: NT.verifyEvent });
const dev = startDevServer(PORT, { env: { WIREWEAVE_DIR: wireweaveDir } });
const APP = 'http://127.0.0.1:' + PORT + '/nostr-chat/?local=1';
let browser;
let at = 'start';

const ready = async (page) => {
  await page.waitForFunction(() => window.appReady === true && !!window.state.nostrPubkey, null, { timeout: 45000 });
  await page.locator('#frSkip').click({ timeout: 2500 }).catch(() => {});
};
const open = async (setup) => {
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, permissions: ['clipboard-read', 'clipboard-write'] });
  for (const suffix of new Set(mutations.map(([s]) => s))) {
    await context.route((url) => url.pathname.endsWith(suffix), async (route) => {
      const response = await route.fetch();
      let body = await response.text();
      for (const [, from, to] of mutations.filter(([s]) => s === suffix)) {
        if (!body.includes(from)) { console.log('MUTATION_MISSING ' + suffix + ': ' + from); return route.abort(); }
        body = body.replace(from, () => to);
      }
      await route.fulfill({ response, body });
    });
  }
  await context.addInitScript(remapWebSockets, RPORT);
  if (setup) await setup(context);
  const page = await context.newPage();
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto(APP);
  await ready(page);
  return page;
};
const reload = async (page) => { await page.reload(); await ready(page); };
const stored = (page) => page.evaluate(() => Object.fromEntries(['zn_sk', 'zn_pk', 'zn_sk_enc', 'zn_bunker'].map((k) => [k, localStorage.getItem(k)])));
const pubkey = (page) => page.evaluate(() => window.state.nostrPubkey);
const security = async (page) => {
  if (!(await page.locator('#g3-import-key').isVisible().catch(() => false))) {
    await page.evaluate(() => { window.stateSignals.setupOpen.value = false; });
    await page.click('.ds-g3-ibtn[aria-label="user settings"]');
    await page.getByText('Key & Security', { exact: true }).first().click();
    await page.locator('#g3-import-key').waitFor({ timeout: 10000 });
  }
};
const twice = async (page, label) => { const b = page.locator('.ds-g3-evb', { hasText: label }).first(); await b.click(); await page.locator('.ds-g3-evb-armed').first().click(); };
const importHere = async (page, text) => {
  await security(page);
  await page.fill('#g3-import-key', text);
  const loaded = page.waitForEvent('load', { timeout: 15000 }).then(() => true, () => false);
  await twice(page, /^Import$/);
  return loaded;
};
const signedHere = (page, content) => page.evaluate(async (text) => { const e = await window.auth.sign({ kind: 1, created_at: Math.floor(Date.now() / 1000), tags: [], content: text }); return e; }, content);

try {
  browser = await chromium.launch(launchOptions);

  at = 'local';
  const a = await open();
  const first = await stored(a);
  const pk = await pubkey(a);
  const nsec = NT.nip19.nsecEncode(Uint8Array.from(Buffer.from(first.zn_sk || '00', 'hex')));
  const own = await signedHere(a, 'local key');
  await reload(a);
  check('login-local a first visit makes a key, keeps it in this browser and uses it again after a reload', /^[0-9a-f]{64}$/.test(first.zn_sk || '') && first.zn_pk === pk && NT.getPublicKey(Uint8Array.from(Buffer.from(first.zn_sk, 'hex'))) === pk && own.pubkey === pk && NT.verifyEvent(own) && (await pubkey(a)) === pk && (await stored(a)).zn_sk === first.zn_sk && !first.zn_sk_enc && !first.zn_bunker);

  at = 'backup';
  await security(a);
  await twice(a, 'Show my secret key');
  const shown = await a.locator('.ds-g3-secret code').first().innerText({ timeout: 5000 }).catch(() => '');
  check('login-backup the secret key shown for backup is the key in use', shown.trim() === nsec);

  at = 'sync';
  const pushed = await a.evaluate(async () => { await window.nostrAccount.core.setPrivate({ customStatus: { text: 'kept for recovery', emoji: '', expiresAt: 0 } }); return window.nostrAccount.core.pushSync(); });

  at = 'wipe';
  await security(a);
  await a.getByText('Data', { exact: true }).first().click();
  await a.locator('.ds-g3-evb', { hasText: 'Delete local data' }).first().waitFor({ timeout: 10000 });
  const wiped = a.waitForEvent('load', { timeout: 20000 }).then(() => true, () => false);
  await twice(a, 'Delete local data');
  await wiped;
  await ready(a);
  const fresh = await pubkey(a);
  check('login-wipe deleting local data forgets the key and starts a new one', fresh !== pk && (await stored(a)).zn_sk !== first.zn_sk);

  at = 'recover';
  const loaded = await importHere(a, nsec);
  await ready(a);
  const recovered = await a.evaluate(async () => { const c = window.nostrAccount.core; await c.pullSync(); return c.priv.customStatus.text; });
  check('login-recover importing the backed up key brings the identity and its synced settings back', loaded && (await pubkey(a)) === pk && (await stored(a)).zn_sk === first.zn_sk && pushed.ok && recovered === 'kept for recovery', 'synced ' + JSON.stringify(recovered));

  at = 'hex';
  const other = NT.generateSecretKey();
  await importHere(a, hex(other));
  await ready(a);
  const asHex = await pubkey(a);
  await security(a);
  await a.fill('#g3-import-key', 'not a key');
  await twice(a, /^Import$/);
  const refused = await eventually(async () => /not a valid/.test(await a.locator('.ds-g3-note-err').first().innerText().catch(() => '')), 8000);
  check('login-import a 64 character hex key is taken and a wrong one is refused and changes nothing', asHex === NT.getPublicKey(other) && refused && (await pubkey(a)) === asHex);

  at = 'signout';
  const signOut = async (page) => {
    await security(page);
    await page.getByRole('button', { name: 'Sign out of this browser' }).click();
    const loaded = page.waitForEvent('load', { timeout: 20000 }).then(() => true, () => false);
    await page.getByRole('button', { name: 'Sign out', exact: true }).click({ timeout: 8000 });
    const came = await loaded;
    await ready(page);
    return came;
  };
  const leaving = await stored(a);
  const left = await signOut(a);
  const gone = await stored(a);
  check('login-signout signing out, once confirmed, removes the key from this browser and the next load starts a new one', left && gone.zn_sk !== leaving.zn_sk && (await pubkey(a)) !== asHex && !gone.zn_sk_enc && !gone.zn_bunker);
  await a.context().close();

  at = 'nip07';
  const extSecret = NT.generateSecretKey();
  const extPk = NT.getPublicKey(extSecret);
  const asked = [];
  const e = await open(async (context) => {
    await context.exposeFunction('__extSign', (t) => { asked.push(t.kind); return NT.finalizeEvent({ kind: t.kind, created_at: t.created_at, tags: t.tags, content: t.content }, extSecret); });
    await context.exposeFunction('__extCrypt', (way, peer, text) => { const key = NT.nip44.getConversationKey(extSecret, peer); return way === 'e' ? NT.nip44.encrypt(text, key) : NT.nip44.decrypt(text, key); });
    await context.addInitScript((pubkeyHex) => { window.nostr = { getPublicKey: async () => pubkeyHex, signEvent: (t) => window.__extSign(t), nip44: { encrypt: (p, t) => window.__extCrypt('e', p, t), decrypt: (p, t) => window.__extCrypt('d', p, t) } }; }, extPk);
  });
  const before = await pubkey(e);
  await security(e);
  await e.getByRole('button', { name: 'Use extension' }).click();
  const became = await eventually(async () => (await pubkey(e)) === extPk, 15000);
  await pause(1500);
  const asExt = await stored(e);
  const extSigned = await signedHere(e, 'by the extension');
  check('login-nip07 signing in with an extension uses its key, signs through it and keeps no secret key on this page', before !== extPk && became && !asExt.zn_sk && !asExt.zn_pk && extSigned.pubkey === extPk && NT.verifyEvent(extSigned) && asked.includes(1) && await e.evaluate(() => !window.auth.nsecEncode()));
  await reload(e);
  const after = await pubkey(e);
  check('login-nip07-reload as today: after a reload the extension sign-in is not remembered and a local key is made', after !== extPk && /^[0-9a-f]{64}$/.test((await stored(e)).zn_sk || ''));
  await e.context().close();

  at = 'nip46';
  const userSecretKey = NT.generateSecretKey();
  const signerSecretKey = NT.generateSecretKey();
  const secret = hex(NT.generateSecretKey()).slice(0, 24);
  const bunker = await startBunker({ userSecretKey, signerSecretKey, secret });
  await bunker.start([relayUrl]);
  const userPk = NT.getPublicKey(userSecretKey);
  const b = await open();
  await security(b);
  await b.fill('#g3-bunker', bunker.bunkerUrl([relayUrl]));
  const connected = b.waitForEvent('load', { timeout: 40000 }).then(() => true, () => false);
  await twice(b, /^Connect$/);
  const came = await connected;
  await ready(b);
  const asBunker = await stored(b);
  check('login-nip46 a bunker address signs in with the signer\u2019s key and keeps no secret key of it on this page', came && (await pubkey(b)) === userPk && !asBunker.zn_sk && !!asBunker.zn_bunker && !asBunker.zn_bunker.includes(hex(userSecretKey)));
  await reload(b);
  const remote = await signedHere(b, 'by the signer');
  check('login-nip46-reload a reload restores the remote signer and signs through it', (await pubkey(b)) === userPk && remote.pubkey === userPk && NT.verifyEvent(remote) && bunker.log.some((l) => l.method === 'sign_event' && l.kind === 1));
  const outed = await signOut(b);
  check('login-nip46-signout signing out forgets the signer', outed && !(await stored(b)).zn_bunker && (await pubkey(b)) !== userPk);
  bunker.stop();
  await b.context().close();
  check('login-errors no page error', !errors.length, errors.slice(0, 3).join(' | '));
} catch (err) {
  check('login-run reached the end', false, 'at ' + at + ': ' + String(err && err.message || err).split('\n')[0].slice(0, 400));
} finally {
  await browser?.close().catch(() => {});
  try { dev.kill(); relay.wss.close(); } catch {}
}
if (!mutations.length) {
  const kept = spawnSync(process.execPath, [new URL('./key-protect.mjs', import.meta.url).pathname], { env: { ...process.env, WIREWEAVE_DIR: wireweaveDir }, encoding: 'utf8', timeout: 200000 });
  process.stdout.write(kept.stdout || '');
  check('login-passphrase the passphrase witness passes', kept.status === 0);
}
console.log(failed.length ? 'LOGIN_FAIL ' + failed.length : 'LOGIN_OK');
process.exit(failed.length ? 1 : 0);
