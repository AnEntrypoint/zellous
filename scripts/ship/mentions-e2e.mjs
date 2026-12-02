import { startRig, stopRig, spawnPeer, makeServerWithVoice, joinServer, closeAll, evalPoll, wait, report, failures } from './voice-room-rig.mjs';

const waitFor = async (fn, ms = 15000) => { const t0 = Date.now(); while (Date.now() - t0 < ms) { const v = await fn(); if (v) return v; await wait(300); } return null; };

await startRig();
const A = await spawnPeer('A'); const B = await spawnPeer('B'); const C = await spawnPeer('C');
const peers = [A, B, C];
const S = (p, fn, arg) => evalPoll(p.page, fn, arg);
const go = (p, name) => S(p, async (n) => { const c = window.state.channels.find((x) => x.name === n && x.type !== 'voice'); window.ui.actions.switchChannel(c); await new Promise((r) => setTimeout(r, 2500)); return c.id; }, name);
const rowFor = (p, needle) => p.page.evaluate((t) => { const row = [...document.querySelectorAll('.ds-g3-msg')].find((m) => ((m.querySelector('.ds-g3-tx') || {}).textContent || '').includes(t)); if (!row) return null; return { me: row.classList.contains('ds-g3-me-mention'), marks: [...row.querySelectorAll('.ds-g3-tx .ds-g3-mention')].map((s) => s.textContent) }; }, needle);
const tagsFor = (p, needle) => p.page.evaluate((t) => { const m = window.chat.messages.find((x) => x.content.includes(t)); return m ? (m.mentions || []).map((x) => x.name + ':' + x.pubkey.slice(0, 6)) : null; }, needle);
const both = (needle) => Promise.all(peers.map((p) => waitFor(() => rowFor(p, needle))));
const box = (p) => p.page.locator('.ds-g3-box textarea');

try {
  const sid = await makeServerWithVoice(A);
  await S(A, () => window.channelManager.showCreateModal(null, null)); await wait(400);
  await A.page.selectOption('#ccType', 'text'); await A.page.fill('#ccName', 'side'); await A.page.locator('#ccSubmit').click(); await wait(3500);
  await joinServer(B, sid); await joinServer(C, sid);
  const general = await S(A, () => window.state.channels.find((c) => c.type === 'text' && c.name !== 'side').name);
  const names = ['long', 'long dong', 'Mary Jane Watson'];
  for (let i = 0; i < 3; i++) await S(peers[i], (n) => window.auth.setDisplayName(n), names[i]);
  await wait(2500);
  const dismissFirstRun = () => Promise.all(peers.map((p) => p.page.evaluate(() => { const b = document.querySelector('#frSkip'); if (b) b.click(); return !!b; })));
  await dismissFirstRun();
  for (const p of peers) await go(p, general);
  for (let i = 0; i < 3; i++) { await S(peers[i], (n) => window.chat.send('checking in as number ' + n), i + 1); await wait(900); }
  for (const p of peers) await waitFor(() => p.page.evaluate((n) => { const seen = new Set(window.chat.messages.map((m) => window.chat.resolveProfile(m.userId))); return n.every((x) => seen.has(x)); }, names), 25000);

  await dismissFirstRun(); await wait(500);
  await box(C).fill(''); await box(C).pressSequentially('@long d', { delay: 40 }); await wait(500);
  const options = await C.page.evaluate(() => [...document.querySelectorAll('.ds-g3-ac-it')].map((e) => e.textContent.trim()));
  const typed = await box(C).inputValue();
  await box(C).press('Tab');
  await waitFor(async () => (await box(C).inputValue()) !== typed, 3000);
  const completed = await box(C).inputValue();
  report(options.length === 1 && /long dong/.test(options[0]) && completed === '@long dong ', 'completion offers the whole two word name and inserts it: typed "' + typed + '", offered ' + JSON.stringify(options) + ', Tab gave "' + completed + '"');
  await box(C).pressSequentially('hello from completion', { delay: 10 }); await box(C).press('Enter');
  const r1 = await both('hello from completion');
  const t1 = await tagsFor(B, 'hello from completion');
  report(r1.every(Boolean) && r1.every((r) => JSON.stringify(r.marks) === '["@long dong"]') && r1[1].me && !r1[0].me && t1.length === 1 && t1[0] === 'long dong:' + B.pubkey.slice(0, 6), 'the sent message highlights "@long dong" for everyone, pings long dong and not long, and carries the p tag: marks ' + JSON.stringify(r1.map((r) => r && r.marks)) + ', mentioned [long, long dong] = ' + [r1[0] && r1[0].me, r1[1] && r1[1].me] + ', tags ' + JSON.stringify(t1));

  await box(B).fill('typed by hand: hi @Mary Jane Watson, are you there?'); await box(B).press('Enter');
  const r2 = await both('are you there');
  const t2 = await tagsFor(C, 'are you there');
  report(r2.every(Boolean) && r2.every((r) => JSON.stringify(r.marks) === '["@Mary Jane Watson"]') && r2[2].me && !r2[0].me && t2.join() === 'Mary Jane Watson:' + C.pubkey.slice(0, 6), 'a three word name typed by hand and followed by a comma: marks ' + JSON.stringify(r2[2] && r2[2].marks) + ', pings Mary Jane Watson, tags ' + JSON.stringify(t2));

  await S(B, () => window.chat.send('no tags here, like a bridged line: @Mary Jane Watson... and (@long dong)!'));
  const r3 = await both('like a bridged line');
  const t3 = await tagsFor(C, 'like a bridged line');
  report(r3.every(Boolean) && JSON.stringify(r3[2].marks) === '["@Mary Jane Watson","@long dong"]' && r3[2].me && !r3[0].me && t3.length === 0, 'without p tags the names are resolved from the member list, longest first, through "..." and ")!": ' + JSON.stringify(r3[2] && r3[2].marks) + ', long not pinged: ' + (r3[0] && !r3[0].me));

  await box(C).fill('just @long. nobody else'); await box(C).press('Enter');
  const r4 = await both('nobody else');
  report(r4.every(Boolean) && JSON.stringify(r4[0].marks) === '["@long"]' && r4[0].me && !r4[1].me, 'the one word name before a full stop pings long only: ' + JSON.stringify(r4[0] && r4[0].marks) + ', long dong pinged: ' + (r4[1] && r4[1].me));

  await go(A, 'side'); await go(B, 'side'); await wait(1500);
  await box(C).fill('ping in the other channel for @long dong'); await box(C).press('Enter');
  const pill = (p) => p.page.evaluate((g) => { const a = [...document.querySelectorAll('.ca-rail-channels a')].find((x) => x.title.split(':')[0] === g); return a ? ((a.querySelector('.ds-g3-ping') || {}).textContent || '') + '|' + a.classList.contains('unread') : null; }, general);
  const bPill = await waitFor(async () => { const v = await pill(B); return v && v.startsWith('1|') ? v : null; }, 20000);
  await wait(1500);
  const aPill = await pill(A);
  report(!!bPill && aPill === '|true', 'in another channel the mention counts for long dong (' + bPill + ') and only marks it unread for long (' + aPill + ')');
  console.log(failures.length ? 'MENTIONS_FAIL ' + failures.length : 'MENTIONS_OK');
} finally { await closeAll(peers); stopRig(); }
process.exit(failures.length ? 1 : 0);
