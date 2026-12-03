import { startRig, stopRig, spawnPeer, closeAll, evalPoll, wait, report, failures, WITNESS_BASE, require } from './voice-room-rig.mjs';
import { startBlossom } from './blossom-local.mjs';
import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path';
if (WITNESS_BASE) { console.log('DM_FILE_E2E_NOT_RUN: local rig only (it sends messages and uploads)'); process.exit(0); }
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAQAAAAECAIAAAAmkwkpAAAAEElEQVR4nGP8z8DwnwEOAA0RAgGfwTF1AAAAAElFTkSuQmCC', 'base64');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'dmfile-'));
const pngFile = path.join(tmp, 'pixel.png'); fs.writeFileSync(pngFile, PNG);
const SECRET = 'dm file secret ' + Math.random().toString(36).slice(2) + '\n'.repeat(3) + 'x'.repeat(2000);
const txtFile = path.join(tmp, 'notes.txt'); fs.writeFileSync(txtFile, SECRET);
let sentCache = []; let refresh = async () => {};
const pollSent = () => sentCache;
const waitFor = async (fn, limit = 30000, step = 200) => { const t0 = Date.now(); while (Date.now() - t0 < limit) { const v = await fn(); if (v) return v; await wait(step); } return null; };
await startRig();
const blossom = startBlossom(Number(process.env.BLOSSOM_PORT || 7792), { publicBase: 'https://blossom.witness.test' });
const A = await spawnPeer('A', {}); const B = await spawnPeer('B', {});
const openDm = (P, peer) => P.page.evaluate((pk) => { window.state.homeMode = true; window.state.currentServerId = null; window.state.activeDmPeer = pk; }, peer);
const dismiss = (P) => P.page.evaluate(() => { const b = document.querySelector('#frSkip'); if (b) b.click(); });
const view = (P) => P.page.evaluate(() => ({
  imgs: [...document.querySelectorAll('img.ds-g3-pic')].map((i) => ({ src: i.src.slice(0, 40), w: i.naturalWidth, alt: i.alt })),
  files: [...document.querySelectorAll('a.ds-g3-fchip')].map((a) => ({ href: a.href.slice(0, 30), dl: a.getAttribute('download'), label: a.getAttribute('aria-label') })),
  text: [...document.querySelectorAll('.ds-g3-tx')].map((x) => x.textContent.trim().slice(0, 160)),
  toasts: [...document.querySelectorAll('body *')].filter((e) => !e.children.length && !['SCRIPT', 'STYLE'].includes(e.tagName) && /Could not|limit|decrypt|Encrypting|Uploading|Sending/.test(e.textContent) && e.textContent.length < 220).map((x) => x.textContent.trim()),
}));
try {
  for (const P of [A, B]) await blossom.attach(P.page);
  await dismiss(A); await dismiss(B);
  await wait(1500);
  await openDm(A, B.pubkey); await openDm(B, A.pubkey);
  await wait(1500);
  const plus = await A.page.locator('.ds-g3-plus').count();
  const accept = await A.page.locator('.ds-g3-plus input[type=file]').getAttribute('accept');
  report(plus === 1 && !accept, 'dm: the DM composer exposes the attach button and accepts any file type (accept=' + accept + ')');
  await A.page.evaluate(() => { window.__sent = []; const s = WebSocket.prototype.send; WebSocket.prototype.send = function (d) { if (typeof d === 'string' && d.startsWith('["EVENT"')) { try { window.__sent.push(JSON.parse(d)[1]); } catch {} } return s.call(this, d); }; });
refresh = async () => { sentCache = await A.page.evaluate(() => window.__sent.map((e) => ({ kind: e.kind, id: e.id }))); };
const frames = { get length() { return pollSent().length; }, filter: (f) => pollSent().filter(f) };

  await A.page.locator('.ds-g3-plus input[type=file]').setInputFiles(pngFile);
  await A.page.waitForSelector('.ds-g3-pstage', { timeout: 5000 });
  report(await A.page.locator('.ds-g3-pstage img').count() === 1, 'dm: choosing an image stages a preview before sending');
  await A.page.locator('.ds-g3-pstage-s').click();
  const bImg = await waitFor(async () => { const v = await view(B); return v.imgs.find((i) => i.w > 0) || null; }, 45000);
  report(!!bImg && /^blob:/.test(bImg.src), 'dm: B receives the image and it renders as a decoded preview (' + JSON.stringify(bImg) + ')');
  const aImg = await waitFor(async () => (await view(A)).imgs.find((i) => i.w > 0), 8000);
  report(!!aImg, 'dm: A sees its own sent image too');

  await A.page.locator('.ds-g3-plus input[type=file]').setInputFiles(txtFile);
  await A.page.waitForSelector('.ds-g3-pstage', { timeout: 5000 });
  await A.page.locator('.ds-g3-pstage-s').click();
  const bFile = await waitFor(async () => (await view(B)).files.find((f) => f.dl === 'notes.txt'), 45000);
  report(!!bFile, 'dm: B receives the file as a download chip named notes.txt (' + JSON.stringify(bFile) + ')');
  const [dl] = await Promise.all([B.page.waitForEvent('download', { timeout: 15000 }), B.page.locator('a.ds-g3-fchip[download="notes.txt"]').first().click()]);
  const dlPath = path.join(tmp, 'got-notes.txt'); await dl.saveAs(dlPath);
  report(fs.readFileSync(dlPath, 'utf8') === SECRET, 'dm: the downloaded file on B is byte for byte the original (' + dl.suggestedFilename() + ')');

  const dmsent = await B.page.evaluate(() => window.dm.messages.filter((m) => m.file).map((m) => ({ url: m.file.url, x: m.file.x })));
  const raw = await (await fetch(blossom.local(dmsent[0].url))).arrayBuffer();
  const head = Buffer.from(raw).subarray(0, 8).toString('hex');
  report(head !== '89504e470d0a1a0a' && Buffer.from(raw).indexOf(Buffer.from('IHDR')) < 0, 'dm: the bytes on the Blossom host are ciphertext (first bytes ' + head + ', no PNG header)');
  const blobTxt = Buffer.from(await (await fetch(blossom.local(dmsent[1].url))).arrayBuffer());
  report(blobTxt.indexOf(Buffer.from('dm file secret')) < 0, 'dm: the text file is not readable on the host');
  await refresh(); const wraps = frames.filter((e) => e.kind === 1059); const plainKinds = frames.filter((e) => e.kind === 15 || e.kind === 14);
  report(wraps.length >= 4 && plainKinds.length === 0, 'dm: A published only gift wraps (kind 1059 x' + wraps.length + '), no plain kind 14 or 15 event left the page');

  await A.page.locator('textarea').first().click();
  await A.page.evaluate(() => { const ta = document.querySelector('.ds-g3-comp textarea'); const dt = new DataTransfer(); dt.items.add(new File([new Uint8Array([1, 2, 3])], 'pasted.bin', { type: 'application/octet-stream' })); ta.dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true })); });
  const pasted = await waitFor(() => A.page.locator('.ds-g3-pstage b').first().textContent().catch(() => null), 4000);
  report(pasted === 'pasted.bin', 'dm: pasting a file stages it (' + pasted + ')');
  await A.page.locator('.ds-g3-pstage-x').click();
  await A.page.evaluate(() => { const app = document.querySelector('.ca-app'); const dt = new DataTransfer(); dt.items.add(new File([new Uint8Array([4, 5, 6])], 'dropped.bin', { type: 'application/octet-stream' })); for (const t of ['dragenter', 'dragover', 'drop']) app.dispatchEvent(new DragEvent(t, { dataTransfer: dt, bubbles: true, cancelable: true })); });
  const dropped = await waitFor(() => A.page.locator('.ds-g3-pstage b').first().textContent().catch(() => null), 4000);
  report(dropped === 'dropped.bin', 'dm: dropping a file on the window stages it (' + dropped + ')');
  await refresh(); const before = new Set(frames.filter((e) => e.kind === 1059).map((e) => e.id)).size;
  await A.page.locator('.ds-g3-pstage-s').click();
  await waitFor(async () => (await view(B)).files.some((f) => f.dl === 'dropped.bin'), 45000);
  await wait(2500);
  await refresh(); const sentWraps = new Set(frames.filter((e) => e.kind === 1059).map((e) => e.id)).size - before;
  report(sentWraps === 2, 'dm: one dropped file produced exactly one DM (2 distinct wraps, peer and self, each sent to every relay), not a duplicate (' + sentWraps + ')');

  const big = path.join(tmp, 'big.bin'); fs.writeFileSync(big, Buffer.alloc(21 * 1024 * 1024, 7));
  await refresh(); const bw = frames.length;
  await A.page.locator('.ds-g3-plus input[type=file]').setInputFiles(big, { timeout: 120000 });
  await A.page.waitForSelector('.ds-g3-pstage', { timeout: 5000 });
  await A.page.locator('.ds-g3-pstage-s').click();
  const bigToast = await waitFor(async () => (await view(A)).toasts.find((t) => /limit.*20 MB/.test(t) && !/Action failed/.test(t)), 8000);
  await refresh(); report(!!bigToast && frames.length === bw, 'dm: a 21 MB file is refused with a clear toast and nothing is published (' + bigToast + ')');
  const kept = await waitFor(async () => (await A.page.locator('.ds-g3-pstage b').first().textContent().catch(() => null)) === 'big.bin' && !(await A.page.locator('.ds-g3-pstage-s').isDisabled()), 5000);
  report(!!kept, 'dm: after the refusal the file stays staged and Send is enabled again, so the sender can remove it or retry');
  await A.page.locator('.ds-g3-pstage-x').click().catch(() => {});

  const badKey = await evalPoll(A.page, async (peer) => {
    const ww = window.__zellous.wireweave;
    const pngBytes = new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8]);
    const enc = await ww.dmFile.encryptFile(pngBytes);
    const up = await ww.media.upload(new File([enc.cipher], 'e.bin', { type: 'application/octet-stream' }));
    const wrong = await ww.dmFile.encryptFile(pngBytes);
    await ww.ensureDM().sendRumor(peer, { kind: 15, content: up.url, tags: ww.dmFile.buildFileRumorTags({ type: 'image/png', name: 'wrongkey.png', size: 8, key: wrong.key, nonce: wrong.nonce, x: enc.x }) });
    return up.url;
  }, B.pubkey);
  const failedMsg = await waitFor(async () => (await view(B)).text.find((t) => /wrongkey\.png/.test(t) && /could not be decrypted/.test(t)), 45000);
  report(!!failedMsg, 'dm: a file whose key does not decrypt it shows a clear failure on the recipient (' + failedMsg + ')');

  await evalPoll(A.page, async (peer) => {
    const NT = window.NostrTools;
    const sk = NT.generateSecretKey();
    const other = NT.getPublicKey(NT.generateSecretKey());
    const ck = NT.nip44.v2.utils.getConversationKey(sk, other);
    const ev = NT.finalizeEvent({ kind: 1059, created_at: Math.floor(Date.now() / 1000) - 100, tags: [['p', peer]], content: NT.nip44.v2.encrypt('{"not":"for you"}', ck) }, sk);
    window.__zellous.wireweave.pool.publish(ev);
    return 1;
  }, B.pubkey);
  const toast = await waitFor(async () => (await view(B)).toasts.find((t) => /^A direct message to you could not be decrypted/.test(t)), 30000);
  report(!!toast, 'dm: a wrapper the recipient cannot decrypt raises an error toast instead of vanishing (' + toast + ')');

  await B.page.setViewportSize({ width: 390, height: 780 });
  await wait(800);
  const geo = await B.page.evaluate(() => { const r = [...document.querySelectorAll('img.ds-g3-pic, a.ds-g3-fchip')].map((e) => e.getBoundingClientRect()); return { vw: innerWidth, maxRight: Math.max(...r.map((x) => x.right)), n: r.length, scrollX: document.scrollingElement.scrollWidth - innerWidth }; });
  report(geo.n >= 3 && geo.maxRight <= geo.vw + 1 && geo.scrollX <= 1, 'dm: on a 390 px phone the image and file chips fit the screen (' + JSON.stringify(geo) + ')');
  await openDm(B, A.pubkey);
  await B.page.evaluate(() => { const ta = document.querySelector('.ds-g3-comp textarea'); const dt = new DataTransfer(); dt.items.add(new File([new Uint8Array(10)], 'a-very-long-file-name-that-keeps-going-and-going-and-going-forever.pdf', { type: 'application/pdf' })); ta.dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true })); });
  await B.page.waitForSelector('.ds-g3-pstage', { timeout: 4000 });
  const stage = await B.page.evaluate(() => { const r = document.querySelector('.ds-g3-pstage').getBoundingClientRect(); return { right: r.right, vw: innerWidth }; });
  report(stage.right <= stage.vw + 1, 'dm: the staged long file name stays inside the phone width (' + JSON.stringify(stage) + ')');
  console.log(failures.length ? 'DM_FILE_E2E_FAIL ' + failures.length : 'DM_FILE_E2E_OK');
} finally { await closeAll([A, B]); blossom.close(); stopRig(); }
process.exit(failures.length ? 1 : 0);
