import { startRig, stopRig, spawnPeer, closeAll, evalPoll, wait, report, failures, WITNESS_BASE, RELAY_PORT, require, wireweaveDir, generateSecretKey, hex } from './voice-room-rig.mjs';
const nip19 = await import(wireweaveDir + '/node_modules/nostr-tools/lib/esm/nip19.js');
const { getPublicKey } = await import(wireweaveDir + '/node_modules/nostr-tools/lib/esm/pure.js');

// A first visit with no identity offers a choice before any key is made: import a key (nsec or 64 hex), or make one.
// The import keeps what that key has: the servers it owns (kind 34550), the servers it joined and its synced settings
// (the self-encrypted sync event), all restored on a fresh browser. The key is made here, never the owner's.
// RED (--red): the same fresh browser makes its own key instead of importing; it must not see the key's servers.
const RED = process.argv.includes('--red');
if (WITNESS_BASE) { console.log('IDENTITY_IMPORT_NOT_RUN: local rig only (it publishes keys and servers)'); process.exit(0); }
await startRig();
const sk = generateSecretKey();
const nsec = nip19.nsecEncode(sk);
const pubkey = getPublicKey(sk);
const errorsOf = (peer) => { peer.errors = []; peer.page.on('pageerror', (e) => peer.errors.push(e.message)); };
const waitFor = async (fn, limit = 45000, step = 300) => { const t0 = Date.now(); while (Date.now() - t0 < limit) { const v = await fn(); if (v) return v; await wait(step); } return null; };
const choice = (page) => page.evaluate(() => { const p = document.querySelector('.ov-auth-panel'); const active = document.querySelector('.ov-auth-tab.is-active'); return { open: !!p, title: (document.querySelector('.ov-auth-title') || {}).textContent || '', tab: active ? active.textContent : '' }; });
const importKey = async (page, value) => {
  await page.locator('.ov-auth-panel input.ov-auth-input').fill(value);
  await page.locator('.ov-auth-primary', { hasText: 'Import' }).click();
};
const cleanup = async (peers) => { await closeAll(peers.filter(Boolean)); };

const owner = await spawnPeer('O', {});
const peers = [owner];
try {
  const other = await evalPoll(owner.page, async () => { await window.__zellous.servers.create('owned-elsewhere-' + Date.now().toString(36)); return window.state.currentServerId; });
  await wait(1500);

  // 1. Elsewhere: a visit that imports the key, joins the owner's server, makes its own and sets a synced setting.
  const A = await spawnPeer('A', { noKey: true }); peers.push(A); errorsOf(A);
  const firstA = await waitFor(async () => { const c = await choice(A.page); return c.open ? c : null; }, 40000);
  report(!!firstA && firstA.tab === 'Import key' && firstA.title === 'Choose your key', 'first visit: the choice opens on Import key before any key is made (' + JSON.stringify(firstA) + ')');
  const storedA = await A.page.evaluate(() => ({ sk: !!localStorage.getItem('zn_sk'), pk: !!localStorage.getItem('zn_pk') }));
  report(!storedA.sk && !storedA.pk, 'first visit: no key is stored while the choice is open');
  await importKey(A.page, nsec);
  const importedA = await waitFor(() => A.page.evaluate((p) => window.state.nostrPubkey === p, pubkey));
  report(!!importedA, 'import: the key pasted as nsec is the identity of this browser');
  const ownA = await evalPoll(A.page, async () => { await window.__zellous.servers.create('owned-here-' + Date.now().toString(36)); return window.state.currentServerId; });
  await evalPoll(A.page, async (sid) => { await window.__zellous.servers.join(sid, { name: 'elsewhere' }); }, other);
  await evalPoll(A.page, async () => { await window.nostrAccount.core.setPrivate({ privacy: { receipts: true } }); return true; });
  const sentA = await A.page.evaluate((sid) => (window.nostrAccount.core.priv.joined || []).includes(sid), other);
  report(sentA, 'sync: the synced settings carry the server this key joined');
  await wait(1500);

  // 2. A fresh browser with the same key, through the same choice.
  const B = await spawnPeer('B', { noKey: true }); peers.push(B); errorsOf(B);
  const choiceB = await waitFor(async () => { const c = await choice(B.page); return c.open ? c : null; }, 40000);
  if (RED) {
    await B.page.locator('.ov-auth-tab', { hasText: 'Make a new key' }).click();
    await B.page.locator('.ov-auth-primary', { hasText: 'Generate new key' }).click().catch(() => {});
    const madeB = await waitFor(() => B.page.evaluate(() => !!window.state.nostrPubkey), 20000);
    await wait(12000);
    const seen = await B.page.evaluate((ids) => ids.filter((id) => (window.state.servers || []).some((s) => s.id === id)), [ownA, other]);
    const receiptsB = await B.page.evaluate(() => !!(window.nostrAccount.core.priv.privacy || {}).receipts);
    const ok = !!choiceB && !!madeB && seen.length === 0 && !receiptsB;
    console.log((ok ? 'IDENTITY_IMPORT_RED_OK' : 'IDENTITY_IMPORT_RED_FAIL') + ' a made key sees ' + seen.length + ' of the key\'s servers and receipts ' + receiptsB);
    failures.length = 0;
  } else {
    report(!!choiceB && choiceB.tab === 'Import key', 'fresh browser: the same choice opens on Import key');
    await importKey(B.page, nsec);
    const pulledB = await waitFor(() => B.page.evaluate((ids) => ids.every((id) => (window.state.servers || []).some((s) => s.id === id)), [ownA, other]), 45000);
    report(!!pulledB, 'import on a fresh browser: the servers this key owns and joined are listed');
    const receiptsB = await waitFor(() => B.page.evaluate(() => !!(window.nostrAccount.core.priv.privacy || {}).receipts), 20000);
    report(!!receiptsB, 'import on a fresh browser: the synced setting is back');
    const sameB = await B.page.evaluate((p) => window.state.nostrPubkey === p, pubkey);
    report(sameB, 'import on a fresh browser: the identity is the same key');
    report(B.errors.length === 0, 'import on a fresh browser: no page errors' + (B.errors.length ? ' (' + B.errors[0].slice(0, 120) + ')' : ''));

    // 3. Make a new key from the same choice: the wizard opens (name, picture, backup, microphone).
    const C = await spawnPeer('C', { noKey: true }); peers.push(C); errorsOf(C);
    await waitFor(async () => (await choice(C.page)).open, 40000);
    await C.page.locator('.ov-auth-tab', { hasText: 'Make a new key' }).click();
    await C.page.locator('.ov-auth-primary', { hasText: 'Generate new key' }).click();
    const madeC = await waitFor(() => C.page.evaluate(() => !!localStorage.getItem('zn_sk') && !!document.getElementById('firstRun')), 20000);
    report(!!madeC, 'make: a new key is stored and the welcome steps open');
    report(C.errors.length === 0, 'make: no page errors' + (C.errors.length ? ' (' + C.errors[0].slice(0, 120) + ')' : ''));

    // 4. Close the choice without choosing: no key is made, the app runs signed out.
    const D = await spawnPeer('D', { noKey: true }); peers.push(D); errorsOf(D);
    await waitFor(async () => (await choice(D.page)).open, 40000);
    await D.page.keyboard.press('Escape');
    await wait(2000);
    const closedD = await D.page.evaluate(() => ({ sk: !!localStorage.getItem('zn_sk'), open: !!document.querySelector('.ov-auth-panel') }));
    report(!closedD.sk && !closedD.open, 'closed without choosing: no key is made and the choice is gone');
    const viewD = await D.page.evaluate(() => window.state.currentServerId === '0'.repeat(64) + ':public' && !window.state.nostrPubkey);
    report(viewD, 'closed without choosing: the public room is in view and no key is made');
    report(D.errors.length === 0, 'closed without choosing: no page errors' + (D.errors.length ? ' (' + D.errors[0].slice(0, 120) + ')' : ''));

    // 5. An invite link opened with no key: the choice is on top, and the invite comes after the key is made.
    const E = await spawnPeer('E', { noKey: true }); peers.push(E); errorsOf(E);
    await waitFor(async () => (await choice(E.page)).open, 40000);
    await E.page.goto(E.page.url().split('#')[0] + (E.page.url().includes('?') ? '&' : '?') + 'room=' + encodeURIComponent(other));
    await waitFor(async () => (await choice(E.page)).open, 40000);
    const onTop = await E.page.evaluate(() => { const b = document.getElementById('ov-auth-tab-generate'); const r = b.getBoundingClientRect(); return !!b.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2)) && !document.querySelector('.modal-overlay.open'); });
    report(onTop, 'invite link with no key: the key choice is on top and the join preview waits');
    await E.page.locator('.ov-auth-tab', { hasText: 'Make a new key' }).click({ timeout: 10000 });
    await E.page.locator('.ov-auth-primary', { hasText: 'Generate new key' }).click({ timeout: 10000 });
    const preview = await waitFor(() => E.page.evaluate(() => !!window.state.nostrPubkey && [...document.querySelectorAll('.modal-overlay.open')].some((d) => /Join Server/.test(d.innerText || ''))), 20000);
    report(!!preview, 'invite link with no key: after the key is made the join preview opens');
    await E.page.locator('#joinPreviewConfirm').click({ timeout: 10000 });
    const welcomed = await waitFor(() => E.page.evaluate((sid) => !!document.getElementById('firstRun') && window.state.currentServerId === sid, other), 20000);
    report(!!welcomed, 'invite link with no key: after joining, the welcome steps open (name, picture, backup)');
    report(E.errors.length === 0, 'invite link with no key: no page errors' + (E.errors.length ? ' (' + E.errors[0].slice(0, 120) + ')' : ''));
  }
} catch (e) { report(false, 'identity-import reached the end: ' + String(e.stack || e).split('\n').slice(0, 3).join(' | ')); }
finally { await cleanup(peers); stopRig(); }
if (RED) process.exit(0);
console.log(failures.length ? 'IDENTITY_IMPORT_FAIL ' + failures.length : 'IDENTITY_IMPORT_OK');
process.exit(failures.length ? 1 : 0);
