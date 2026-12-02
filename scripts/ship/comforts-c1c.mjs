import { startRig, stopRig, spawnPeer, makeServerWithVoice, joinServer, closeAll, evalPoll, wait, report, failures } from './voice-room-rig.mjs';

const waitFor = async (fn, ms = 15000) => { const t0 = Date.now(); while (Date.now() - t0 < ms) { const v = await fn(); if (v) return v; await wait(300); } return null; };

await startRig();
const A = await spawnPeer('A'); const B = await spawnPeer('B');
const S = (p, fn, arg) => evalPoll(p.page, fn, arg);
const go = (p, id) => S(p, async (i) => { const c = window.state.channels.find((x) => x.id === i); window.ui.actions.switchChannel(c); await new Promise((r) => setTimeout(r, 2500)); }, id);
const rows = (p) => p.page.evaluate(() => [...document.querySelectorAll('.ds-g3-msg')].map((m) => ({ text: ((m.querySelector('.ds-g3-tx') || {}).textContent || '').trim(), edited: !!m.querySelector('.ds-g3-edited'), id: m.id })).filter((m) => m.text && !/joined/.test(m.text)));
const send = async (p, text) => { const box = p.page.locator('.ds-g3-box textarea'); await box.fill(text); await box.press('Enter'); };
const has = (list, text) => list.some((m) => m.text === text);
const press = (p, text, label, shift) => p.page.evaluate(([t, l, s]) => { const row = [...document.querySelectorAll('.ds-g3-msg')].find((m) => ((m.querySelector('.ds-g3-tx') || {}).textContent || '').trim() === t); const b = row && row.querySelector('.ds-g3-bar [aria-label="' + l + '"]'); if (!b) return false; b.dispatchEvent(new MouseEvent('click', { bubbles: true, shiftKey: s })); return true; }, [text, label, shift]);
const toastUndo = (p) => p.page.evaluate(() => { const b = [...document.querySelectorAll('button')].find((x) => x.textContent.trim() === 'Undo'); if (b) b.click(); return !!b; });

try {
  const sid = await makeServerWithVoice(A);
  await joinServer(B, sid);
  const chan = await S(A, () => window.state.channels.find((c) => c.type === 'text').id);
  await go(A, chan); await S(B, (s) => window.serverManager.switchTo(s), sid); await wait(2000); await go(B, chan);

  await send(A, 'first line'); await wait(1200); await send(A, 'second line');
  await waitFor(async () => has(await rows(B), 'second line'));
  await A.page.locator('.ds-g3-box textarea').fill('half written');
  await A.page.locator('.ds-g3-box textarea').fill('');
  await A.page.locator('.ds-g3-box textarea').press('ArrowUp'); await wait(600);
  const bar = await A.page.evaluate(() => ({ bar: (document.querySelector('.ds-g3-editbar') || {}).textContent || '', value: document.querySelector('.ds-g3-box textarea').value }));
  report(/Editing your message/.test(bar.bar) && bar.value === 'second line', 'up arrow on an empty composer starts a real edit of the last message: "' + bar.bar + '", composer "' + bar.value + '"');
  await A.page.locator('.ds-g3-box textarea').press('Escape'); await wait(500);
  const cancelled = await A.page.evaluate(() => ({ bar: !!document.querySelector('.ds-g3-editbar'), value: document.querySelector('.ds-g3-box textarea').value }));
  report(!cancelled.bar && cancelled.value === '', 'Escape cancels the edit and restores the composer');
  const clicked = await press(A, 'first line', 'edit message', false); await wait(500);
  await send(A, 'first line, corrected');
  const onB = await waitFor(async () => { const r = await rows(B); return has(r, 'first line, corrected') && !has(r, 'first line') ? r : null; });
  const onA = await rows(A);
  const order = (r) => r.map((m) => m.text).filter((t) => /line/.test(t));
  report(clicked && !!onB && onB.find((m) => m.text === 'first line, corrected').edited && JSON.stringify(order(onB)) === JSON.stringify(['first line, corrected', 'second line']) && JSON.stringify(order(onA)) === JSON.stringify(order(onB)), 'the edit replaces the message in place with an (edited) mark on both sides: ' + JSON.stringify(order(onB || [])));
  await B.page.reload(); await B.page.waitForFunction(() => window.appReady === true, null, { timeout: 60000 }); await wait(3000);
  await S(B, (s) => window.serverManager.switchTo(s), sid); await wait(2500); await go(B, chan);
  const hist = await waitFor(async () => { const r = await rows(B); return has(r, 'first line, corrected') ? r : null; });
  report(!!hist && !has(hist, 'first line') && JSON.stringify(order(hist)) === JSON.stringify(['first line, corrected', 'second line']), 'after a reload the history shows only the edited version, in its original place: ' + JSON.stringify(order(hist || [])));

  const del = await press(A, 'second line', 'delete message', false); await wait(700);
  const hidden = !has(await rows(A), 'second line');
  const stillOnB = has(await rows(B), 'second line');
  const undone = await toastUndo(A); await wait(7500);
  report(del && hidden && stillOnB && undone && has(await rows(A), 'second line') && has(await rows(B), 'second line'), 'delete hides the message with an Undo toast; Undo brings it back and nothing was published (B kept it)');
  await press(A, 'second line', 'delete message', false);
  const gone = await waitFor(async () => !has(await rows(B), 'second line'), 20000);
  report(!!gone && !has(await rows(A), 'second line'), 'left alone, the deletion is published after the undo window and B drops the message');
  await send(A, 'quick one'); await waitFor(async () => has(await rows(B), 'quick one'));
  const t0 = Date.now();
  await press(A, 'quick one', 'delete message', true);
  const fast = await waitFor(async () => !has(await rows(B), 'quick one'), 5000);
  report(!!fast && Date.now() - t0 < 5000, 'Shift and delete publishes at once (B dropped it after ' + (Date.now() - t0) + ' ms, the undo window is 6000)');
  console.log(failures.length ? 'COMFORTS_C1C_FAIL ' + failures.length : 'COMFORTS_C1C_OK');
} finally { await closeAll([A, B]); stopRig(); }
process.exit(failures.length ? 1 : 0);
