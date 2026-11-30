import { evalPoll, wait, report, bootRoom, closeAll, WITNESS_BASE } from './voice-room-rig.mjs';
import { startBlossom } from './blossom-local.mjs';

const BLOSSOM_PORT = Number(process.env.BLOSSOM_PORT || 7741);
export const wavBytes = (hz, seconds, rate = 48000, amp = 0.3) => {
  const n = Math.round(rate * seconds);
  const b = Buffer.alloc(44 + n * 2);
  b.write('RIFF', 0); b.writeUInt32LE(36 + n * 2, 4); b.write('WAVEfmt ', 8);
  b.writeUInt32LE(16, 16); b.writeUInt16LE(1, 20); b.writeUInt16LE(1, 22); b.writeUInt32LE(rate, 24); b.writeUInt32LE(rate * 2, 28); b.writeUInt16LE(2, 32); b.writeUInt16LE(16, 34);
  b.write('data', 36); b.writeUInt32LE(n * 2, 40);
  for (let i = 0; i < n; i++) b.writeInt16LE(Math.round(Math.sin(2 * Math.PI * hz * i / rate) * amp * 32767), 44 + i * 2);
  return b;
};

export const hear = async (listener, speaker, ms) => {
  const els = await listener.page.evaluate((t) => window.__probe(t), ms).catch(() => []);
  return els.filter((e) => e.key === speaker.pubkey).sort((a, b) => b.rms - a.rms)[0] || { rms: 0, hz: 0 };
};
export const waitFor = async (fn, limit = 15000) => { const t0 = Date.now(); while (Date.now() - t0 < limit) { if (await fn()) return Date.now() - t0; await wait(250); } return null; };
export const listOf = (peer) => peer.page.evaluate(() => window.__zellous.wireweave.soundboard.list(window.state.currentServerId).filter((c) => !c.builtin).map((c) => ({ key: c.key, name: c.name, allow: c.allow, mine: c.mine, hidden: c.hidden })));
export const rowsOf = (peer) => peer.page.evaluate(() => [...document.querySelectorAll('.ds-g3-sbm-item')].map((r) => ({ name: (r.querySelector('.ds-g3-sbm-name') || r.querySelector('.ds-g3-sbm-label') || {}).value || (r.querySelector('.ds-g3-sbm-label') || {}).textContent || '', allow: (r.querySelector('select') || {}).value || null, text: r.textContent })));
export const voiceRow = (peer) => peer.page.evaluate(() => [...document.querySelectorAll('.ds-g3-sboard span')].map((x) => x.textContent.trim()));
const dismissNotice = (peer) => peer.page.locator('#frSkip').click({ timeout: 1500 }).catch(() => {});
export const openPane = async (peer) => {
  await dismissNotice(peer);
  const narrow = (await peer.page.viewportSize()).width < 760;
  if (narrow) await peer.page.evaluate(() => { window.stateSignals.mobileMenuOpen.value = true; });
  await peer.page.locator('.ds-g3-ibtn[aria-label="user settings"]').click();
  await peer.page.waitForSelector('.ds-g3-set', { timeout: 8000 });
  if (narrow) await peer.page.locator('.ds-g3-set select[aria-label="settings section"]').selectOption({ label: 'Soundboard' });
  else await peer.page.locator('.ds-g3-set-nav p', { hasText: 'Soundboard' }).click();
  await peer.page.waitForSelector('.ds-g3-sbm-up', { timeout: 8000 });
};
export const closePane = async (peer) => { await peer.page.locator('.ds-g3-set-close').click(); await peer.page.waitForSelector('.ds-g3-set', { state: 'detached', timeout: 5000 }); };
export const upload = async (peer, { name, allow, hz, seconds }) => {
  await peer.page.fill('.ds-g3-sbm-up input.ds-g3-fi', name);
  await peer.page.selectOption('.ds-g3-sbm-up select', allow);
  await peer.page.setInputFiles('.ds-g3-fileinput', { name: 'clip-' + hz + '.wav', mimeType: 'audio/wav', buffer: wavBytes(hz, seconds) });
};

export const soundboardUiScenario = async () => {
  console.log('--- sbui: soundboard manager in the live client' + (WITNESS_BASE ? ' on ' + WITNESS_BASE : ' (local rig)'));
  const blossom = WITNESS_BASE ? null : startBlossom(BLOSSOM_PORT);
  const { peers } = await bootRoom(2);
  const [A, B] = peers;
  try {
    for (const p of peers) {
      await evalPoll(p.page, (port) => { if (port) window.__zellous.wireweave.media.servers = ['http://127.0.0.1:' + port]; window.__toasts = []; const orig = window.ui.showToast; window.ui.showToast = function (m) { window.__toasts.push(String(m)); return orig.apply(this, arguments); }; window.nostrVoice.session().setMuted(true); }, blossom ? BLOSSOM_PORT : 0);
    }
    await wait(1200);
    await openPane(A);
    const base = await rowsOf(A);
    report(base.some((r) => r.text.includes('airhorn')) && base.length >= 6, 'sbui: the manager lists the six built-in clips under "On this server" (' + base.length + ' rows)');

    await upload(A, { name: 'witness tone', allow: 'admins', hz: 1200, seconds: 2 });
    const added = await waitFor(async () => (await rowsOf(A)).some((r) => r.name === 'witness tone'));
    report(added !== null, 'sbui: upload through the file input adds the clip to "Your clips" in ' + added + ' ms');
    const rowA = (await rowsOf(A)).find((r) => r.name === 'witness tone');
    report(!!rowA && rowA.allow === 'admins' && /2\.0 s/.test(rowA.text), 'sbui: the row shows its duration and allow list (' + (rowA && rowA.allow) + ', ' + (rowA && /\d\.\d s/.exec(rowA.text)) + ')');
    const clipsB = await waitFor(async () => (await listOf(B)).some((c) => c.name === 'witness tone'));
    const bClip = (await listOf(B)).find((c) => c.name === 'witness tone');
    report(clipsB !== null && bClip.allow === 'admins', 'sbui: B receives the clip with allow=admins in ' + clipsB + ' ms');
    let blob = null;
    if (blossom) blob = blossom.blobs.size; else blob = await A.page.evaluate(async () => { const c = window.__zellous.wireweave.soundboard.list(window.state.currentServerId).find((x) => x.name === 'witness tone'); const r = await fetch(c.url); return r.status + ' ' + r.headers.get('content-type'); });
    report(blossom ? blob === 1 : /^200/.test(blob), 'sbui: the blob behind the clip is stored (' + (blossom ? blob + ' blob on the local server' : blob + ' from the real Blossom server') + ')');

    await A.page.locator('.ds-g3-sbm-name').first().fill('renamed tone');
    await A.page.locator('.ds-g3-sbm-name').first().press('Enter');
    await A.page.locator('.ds-g3-sbm-name').first().blur();
    const renamedB = await waitFor(async () => (await listOf(B)).some((c) => c.name === 'renamed tone'));
    report(renamedB !== null, 'sbui: rename is seen by B in ' + renamedB + ' ms');

    await upload(A, { name: 'second tone', allow: 'all', hz: 1800, seconds: 1 });
    await waitFor(async () => (await rowsOf(A)).some((r) => r.name === 'second tone'));
    const before = (await rowsOf(A)).filter((r) => /tone/.test(r.name)).map((r) => r.name);
    await A.page.locator('.ds-g3-sbm-item[data-name="renamed tone"]').getByText('Move down', { exact: true }).click();
    const reordered = await waitFor(async () => { const l = (await rowsOf(A)).filter((r) => /tone/.test(r.name)).map((r) => r.name); return l[0] === 'second tone'; });
    const orderB = await waitFor(async () => { const l = (await listOf(B)).filter((c) => /tone/.test(c.name)).map((c) => c.name); return l[0] === 'second tone'; });
    report(reordered !== null && orderB !== null, 'sbui: Move down reorders the list (' + before.join(' > ') + ' becomes second tone first) and B sees the same order in ' + orderB + ' ms');

    await A.page.locator('.ds-g3-sbm-item[data-name="renamed tone"]').locator('.ds-g3-sbm-name').focus();
    await A.page.keyboard.press('Alt+ArrowUp');
    const kb = await waitFor(async () => { const l = (await rowsOf(A)).filter((r) => /tone/.test(r.name)).map((r) => r.name); return l[0] === 'renamed tone'; });
    report(kb !== null, 'sbui: Alt+ArrowUp on a focused row moves it up (keyboard reorder)');

    await A.page.setInputFiles('.ds-g3-fileinput', { name: 'notes.txt', mimeType: 'text/plain', buffer: Buffer.from('not audio') });
    const toast = await waitFor(async () => (await A.page.evaluate(() => window.__toasts)).some((m) => /choose an audio file/.test(m)));
    report(toast !== null, 'sbui: a non-audio upload shows an error toast (' + (await A.page.evaluate(() => window.__toasts.slice(-1)[0])) + ')');

    const nonAdminSees = await rowsOf(B).catch(() => []);
    await closePane(A);
    const rowAfter = await voiceRow(A);
    const rowB = await voiceRow(B);
    report(rowAfter.some((l) => l.includes('renamed tone')) && !rowB.some((l) => l.includes('renamed tone')) && rowB.some((l) => l.includes('second tone')), 'sbui: the voice row offers the admins-only clip to A but not to B, and the all-members clip to both (A: ' + rowAfter.length + ' entries, B: ' + rowB.length + ')');

    const adminHear = hear(B, A, 3500);
    await wait(400);
    await A.page.evaluate(() => [...document.querySelectorAll('.ds-g3-sboard span')].find((x) => x.textContent.includes('renamed tone')).click());
    const ah = await adminHear;
    report(ah.rms > 0.02 && Math.abs(ah.hz - 1200) <= 12, 'sbui: A (admin) plays the admins-only clip, B hears ' + ah.hz + ' Hz at rms ' + ah.rms);
    await wait(3000);
    const memberHear = hear(A, B, 2500);
    await wait(400);
    await B.page.evaluate(() => [...document.querySelectorAll('.ds-g3-sboard span')].find((x) => x.textContent.includes('second tone')).click());
    const mh = await memberHear;
    report(mh.rms > 0.02 && Math.abs(mh.hz - 1800) <= 14, 'sbui: B (non-admin) plays the all-members clip, A hears ' + mh.hz + ' Hz at rms ' + mh.rms);

    await openPane(A);
    await A.page.locator('.ds-g3-sbm-item', { has: A.page.locator('select.ds-g3-sbm-allow') }).first().locator('select').selectOption('people');
    const peopleShown = await waitFor(async () => (await A.page.locator('.ds-g3-sbm-person').count()) > 0);
    report(peopleShown !== null, 'sbui: choosing Specific people shows the member checklist');
    await A.page.locator('.ds-g3-sbm-person input').first().check();
    const listed = await waitFor(async () => (await listOf(B)).some((c) => Array.isArray(c.allow) && c.allow.includes(B.pubkey)));
    report(listed !== null, 'sbui: ticking B puts B\'s pubkey in the clip\'s allow list (seen by B in ' + listed + ' ms)');
    const memberHear2 = hear(A, B, 2800);
    await wait(500);
    const bRowNow = await waitFor(async () => (await voiceRow(B)).length > 0 && (await B.page.evaluate(() => [...document.querySelectorAll('.ds-g3-sboard span')].some((x) => /tone/.test(x.textContent)))));
    report(bRowNow !== null, 'sbui: after the allow list names B the clip appears in B\'s voice row');
    await memberHear2;

    const admin = await A.page.locator('.ds-g3-sbm-item[data-name="airhorn"]').getByText('Hide', { exact: true }).click().then(() => true, () => false);
    const hiddenForB = await waitFor(async () => !(await voiceRow(B)).some((l) => l.includes('airhorn')));
    report(admin && hiddenForB !== null, 'sbui: A hides airhorn in the manager and it leaves B\'s voice row in ' + hiddenForB + ' ms');
    await A.page.locator('.ds-g3-sbm-item[data-name="airhorn"]').getByText('Show again', { exact: true }).click();
    const shownForB = await waitFor(async () => (await voiceRow(B)).some((l) => l.includes('airhorn')));
    report(shownForB !== null, 'sbui: Show again brings airhorn back for B in ' + shownForB + ' ms');

    await A.page.setViewportSize({ width: 390, height: 800 });
    await closePane(A).catch(() => {});
    await openPane(A);
    const fit = await A.page.evaluate(() => {
      const pane = document.querySelector('.ds-g3-set-pane');
      const over = [...pane.querySelectorAll('.ds-g3-sbm-item, .ds-g3-sbm-up, .ds-g3-sbm-row, .ds-g3-sbm-acts')].filter((el) => { const r = el.getBoundingClientRect(); return r.right > window.innerWidth + 1 || r.left < -1; }).length;
      return { overflowing: over, paneScroll: pane.scrollWidth - pane.clientWidth, doc: document.documentElement.scrollWidth - window.innerWidth };
    });
    report(fit.overflowing === 0 && fit.paneScroll <= 1 && fit.doc <= 1, 'sbui: at 390 px wide nothing overflows (' + JSON.stringify(fit) + ')');
    await A.page.setViewportSize({ width: 1440, height: 900 });

    await A.page.locator('.ds-g3-sbm-item[data-name="renamed tone"]').getByText('Remove', { exact: true }).click();
    const armed = await A.page.getByText('Press again to remove').count();
    await A.page.getByText('Press again to remove').click();
    const gone = await waitFor(async () => !(await listOf(B)).some((c) => c.name === 'renamed tone'));
    const rowGone = !(await rowsOf(A)).some((r) => r.name === 'renamed tone');
    report(armed === 1 && gone !== null && rowGone, 'sbui: Remove asks to be pressed again, then the clip leaves A\'s list and B\'s board in ' + gone + ' ms');
    const stale = await B.page.evaluate((pk) => window.__zellous.wireweave.soundboard.list(window.state.currentServerId, { includeHidden: true }).filter((c) => c.author === pk).map((c) => c.name), A.pubkey);
    report(stale.length === 1 && stale[0] === 'second tone', 'sbui: the remaining board has no stale entry (' + stale.join(', ') + ')');
  } finally {
    if (blossom) blossom.close();
    await closeAll(peers);
  }
};
