import { startRig, stopRig, bootRoom, closeAll, evalPoll, wait, report, failures } from './voice-room-rig.mjs';

const waitFor = async (fn, limit = 8000, step = 150) => { const t0 = Date.now(); while (Date.now() - t0 < limit) { if (await fn()) return Date.now() - t0; await wait(step); } return null; };
const publishAs = (peer, spec) => peer.page.evaluate(async (s) => {
  const ww = window.__zellous.wireweave; const sess = window.nostrVoice.session();
  const created = Math.floor(Date.now() / 1000) + (s.bump || 0);
  const tags = s.kind === 20043 ? [['r', sess.roomId], ['u', s.user], ['s', s.on ? '1' : '0'], ['ms', String(Date.now())]] : [['d', 'zellous-voice-guests:' + sess.roomId], ['s', sess.serverId]];
  const content = s.kind === 20043 ? '' : JSON.stringify({ v: 1, ts: Date.now(), guests: s.guests });
  const ev = await ww.auth.sign({ kind: s.kind, created_at: created, tags, content });
  ww.pool.publish(ev);
  return ev.id;
}, spec);
const tiles = (peer) => peer.page.evaluate(() => [...document.querySelectorAll('.ds-g3-vtile')].map((t) => ({ name: (t.querySelector('.ds-g3-vnm') || {}).textContent, via: t.dataset.via || null, talk: t.classList.contains('talk'), badge: !!t.querySelector('.ds-g3-vvia'), muted: !!t.querySelector('.ds-g3-vmo'), img: (t.querySelector('img.ds-g3-vav-img') || {}).src || null, role: t.getAttribute('role'), label: t.getAttribute('aria-label') })));
const rail = (peer) => peer.page.evaluate(() => [...document.querySelectorAll('.ca-rail-channels .vu')].map((r) => ({ text: r.textContent.trim(), via: r.dataset.via || null, talk: r.classList.contains('talk'), img: !!r.querySelector('img') })));
const guestTiles = async (p) => (await tiles(p)).filter((t) => t.via === 'discord');
const talking = async (p, name) => { const t = (await guestTiles(p)).find((x) => x.name === name); return !!(t && t.talk); };

await startRig();
const { peers } = await bootRoom(3);
const [A, B, C] = peers;
try {
  await evalPoll(A.page, () => { window.nostrVoice.session().bridge = true; window.nostrVoice.setMuted(true); });
  await wait(16000);
  for (const p of [B, C]) await evalPoll(p.page, () => window.nostrVoice.setMuted(true));
  await wait(4000);
  const before = await tiles(B);
  report(before.length === 3 && before.every((t) => !t.via), 'guests: before any roster B shows three ordinary tiles (' + before.map((t) => t.name).join(', ') + ')');

  const roster = [{ id: '111111111111111111', name: 'Dana (Discord)', avatar: 'https://cdn.discordapp.com/avatars/1/a.png', selfMute: false, selfDeaf: false, since: Date.now() }, { id: '222222222222222222', name: 'Eli', avatar: '', selfMute: true, selfDeaf: false, since: Date.now() }];
  const t0 = Date.now();
  await publishAs(A, { kind: 30078, guests: roster });
  const shown = await waitFor(async () => (await guestTiles(B)).length === 2);
  const gt = await guestTiles(B);
  report(shown !== null, 'guests: B shows the two Discord users as tiles ' + shown + ' ms after the roster (' + gt.map((t) => t.name).join(', ') + ')');
  const dana = gt.find((t) => t.name === 'Dana (Discord)'); const eli = gt.find((t) => t.name === 'Eli');
  report(!!dana && dana.badge && dana.img === 'https://cdn.discordapp.com/avatars/1/a.png' && !!eli && eli.badge && !eli.img, 'guests: via-Discord badge on both, Dana has the guild avatar image, Eli (no avatar) an initial');
  report(!!eli && eli.muted && !!dana && !dana.muted, 'guests: the muted icon shows for the self-muted guest only');
  report(!!dana && /in Discord/.test(dana.label || '') && !!eli && /muted/.test(eli.label || '') && dana.role === 'group', 'guests: accessible labels ("' + (dana && dana.label) + '", "' + (eli && eli.label) + '")');
  const all = await tiles(B);
  const bridgeHidden = await waitFor(async () => (await tiles(B)).filter((t) => !t.via).length === 2, 30000, 500);
  report(bridgeHidden !== null, 'guests: the bridge peer own tile is hidden ' + bridgeHidden + ' ms later (ordinary tiles ' + (await tiles(B)).filter((t) => !t.via).length + ', was 3; it hides once its presence says bridge)');
  const r = await rail(B);
  report(r.filter((x) => x.via === 'discord').length === 2 && r.some((x) => /Dana \(Discord\)/.test(x.text) && /Discord/.test(x.text)), 'guests: the rail lists both guests with the Discord badge (' + r.map((x) => (x.via ? '*' : '') + x.text).join(' | ') + ')');
  report(r.some((x) => x.via === 'discord' && x.img), 'guests: the rail row for Dana carries the guild avatar image');
  const noNpub = [...all, ...r].every((x) => !/npub1/.test(x.name || x.text || '') || !x.via);
  report(noNpub, 'guests: no npub shown for a guest');

  const mutedAudio = () => B.page.evaluate(() => [...document.querySelectorAll('audio[data-voice-peer]')].map((e) => (e.muted || e.volume === 0 ? 1 : 0)));
  const menuItems = () => B.page.locator('.ds-ep-ctxmenu .ds-ep-ctxmenu-label').allInnerTexts();
  await B.page.locator('.ds-g3-vtile[data-via=discord]').first().click({ button: 'right' });
  await B.page.locator('.ds-ep-ctxmenu').waitFor({ timeout: 5000 });
  const offered = await menuItems(); const note = (await B.page.locator('.ds-ep-ctxmenu-note').allInnerTexts()).join(' ');
  report(offered.includes('Copy name') && offered.includes('Mute the whole Discord bridge') && !offered.some((t) => /Ban|Server mute|Block|Mute for me/.test(t)) && /one by one/.test(note), 'guests: the tile menu offers the whole bridge and says why (' + offered.join(', ') + ')');
  const before2 = await mutedAudio();
  await B.page.locator('.ds-ep-ctxmenu-item', { hasText: 'Mute the whole Discord bridge' }).click();
  await wait(500);
  const during = await mutedAudio();
  await B.page.locator('.ds-ep-ctxmenu-item', { hasText: 'Mute the whole Discord bridge' }).click();
  await wait(500);
  const after2 = await mutedAudio();
  const sum = (a) => a.reduce((x, y) => x + y, 0);
  report(before2.length > 1 && sum(before2) === 0 && sum(during) === 1 && sum(after2) === 0, 'guests: muting the bridge mutes one real audio element and unmuting restores it (' + [before2, during, after2].map((a) => a.join('')).join(' > ') + ')');
  report(await B.page.locator('.ds-ep-ctxmenu input[type=range]').count() === 1, 'guests: and a volume slider for the whole bridge');
  await B.page.keyboard.press('Escape');
  await B.page.locator('.ca-rail-channels .vu[data-via=discord]').first().click({ button: 'right' });
  await B.page.locator('.ds-ep-ctxmenu').waitFor({ timeout: 5000 });
  report((await menuItems()).includes('Mute the whole Discord bridge'), 'guests: the sidebar row opens the same menu');
  await B.page.keyboard.press('Escape');

  await publishAs(A, { kind: 20043, user: '111111111111111111', on: true });
  const on = await waitFor(() => talking(B, 'Dana (Discord)'), 3000, 100);
  report(on !== null, 'guests: the ring lights on the tile ' + on + ' ms after a start edge');
  report((await rail(B)).some((x) => x.via && x.talk), 'guests: and on the rail row');
  await wait(2400);
  report(await talking(B, 'Dana (Discord)'), 'guests: still on 2.5 s later without a repeat');
  const offAt = await waitFor(async () => !(await talking(B, 'Dana (Discord)')), 6000, 100);
  report(offAt !== null && offAt < 2000, 'guests: with no repeat the ring goes off by 4 s after the edge (off ' + offAt + ' ms after the 2.5 s check, total about ' + (offAt + 2500) + ' ms)');

  let stuck = false;
  for (let i = 0; i < 3; i++) { await publishAs(A, { kind: 20043, user: '111111111111111111', on: true }); await wait(1000); }
  stuck = !(await talking(B, 'Dana (Discord)'));
  await wait(2000); await publishAs(A, { kind: 20043, user: '111111111111111111', on: true }); await wait(2000);
  report(!stuck && await talking(B, 'Dana (Discord)'), 'guests: repeating the start every 1 to 3 s keeps the ring on across more than 6 s');
  await publishAs(A, { kind: 20043, user: '111111111111111111', on: false });
  const stop = await waitFor(async () => !(await talking(B, 'Dana (Discord)')), 3000, 100);
  report(stop !== null && stop < 1500, 'guests: a stop edge clears the ring in ' + stop + ' ms');

  await publishAs(A, { kind: 20043, user: '222222222222222222', on: true });
  await wait(1500);
  report(!(await talking(B, 'Eli')), 'guests: no ring for a self-muted guest even with a start edge');

  await publishAs(C, { kind: 30078, guests: [{ id: '333', name: 'Mallory', avatar: '', selfMute: false, selfDeaf: false, since: 1 }], bump: 5 });
  await publishAs(C, { kind: 20043, user: '111111111111111111', on: true });
  await wait(2500);
  const afterForge = await guestTiles(B);
  report(!afterForge.some((t) => t.name === 'Mallory') && afterForge.length === 2 && !afterForge.some((t) => t.talk), 'guests: a roster and an edge forged by a member are ignored (' + afterForge.map((t) => t.name + (t.talk ? ' TALK' : '')).join(', ') + ')');

  await publishAs(A, { kind: 30078, guests: [roster[1]], bump: 2 });
  const gone = await waitFor(async () => (await guestTiles(B)).length === 1, 6000);
  report(gone !== null && (await guestTiles(B))[0].name === 'Eli', 'guests: Dana is removed ' + gone + ' ms after a roster without her');
  await publishAs(A, { kind: 30078, guests: [], bump: 3 });
  const empty = await waitFor(async () => (await guestTiles(B)).length === 0 && (await tiles(B)).length === 3, 6000);
  report(empty !== null, 'guests: an empty roster removes every guest and the bridge peer tile returns (' + (await tiles(B)).length + ' tiles)');
  console.log(failures.length ? 'GUESTS_UI_FAIL ' + failures.length : 'GUESTS_UI_OK');
} finally { await closeAll(peers); stopRig(); }
process.exit(failures.length ? 1 : 0);
