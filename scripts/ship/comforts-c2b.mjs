import { startRig, stopRig, spawnPeer, makeServerWithVoice, joinServer, closeAll, evalPoll, wait, report, failures } from './voice-room-rig.mjs';

const TOTAL = 70;
const waitFor = async (fn, ms = 25000) => { const t0 = Date.now(); while (Date.now() - t0 < ms) { const v = await fn(); if (v) return v; await wait(300); } return null; };
await startRig();
const A = await spawnPeer('A'); const B = await spawnPeer('B');
const S = (p, fn, arg, ms) => evalPoll(p.page, fn, arg, ms);
const dismiss = () => Promise.all([A, B].map((p) => p.page.evaluate(() => { const b = document.querySelector('#frSkip'); if (b) b.click(); })));
const go = (p, name) => S(p, async (n) => { const c = window.state.channels.find((x) => x.name === n && x.type !== 'voice'); window.ui.actions.switchChannel(c); await new Promise((r) => setTimeout(r, 2500)); return c.id; }, name);
const look = () => A.page.evaluate(() => { const t = document.querySelector('.chat-thread'); const lines = [...t.querySelectorAll('.ds-g3-tx')].map((e) => e.textContent).filter((x) => /^history line/.test(x)); const jump = t.parentElement.querySelector('.chat-jump-latest'); return { count: lines.length, first: lines[0], sentinel: !!t.querySelector('.ds-g3-older'), welcome: !!t.querySelector('.ds-g3-welcome'), shimmer: !!t.querySelector('.ds-g3-shimmer'), fromBottom: Math.round(t.scrollHeight - t.scrollTop - t.clientHeight), jump: jump && !jump.hidden ? jump.getAttribute('aria-label') : null }; });

try {
  const sid = await makeServerWithVoice(A);
  await S(A, () => window.channelManager.showCreateModal(null, null)); await wait(400);
  await A.page.selectOption('#ccType', 'text'); await A.page.fill('#ccName', 'archive'); await A.page.locator('#ccSubmit').click(); await wait(3500);
  await joinServer(B, sid); await dismiss();
  const general = await S(A, () => window.state.channels.find((c) => c.type === 'text' && c.name !== 'archive').name);
  await go(A, general); const archive = await go(B, 'archive');
  await S(B, async (n) => {
    const ww = window.__zellous.wireweave;
    const channel = window.state.currentChannel; const server = window.state.currentServerId;
    const data = Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(server + ':' + channel.id))), (b) => b.toString(16).padStart(2, '0')).join('');
    const base = Math.floor(Date.now() / 1000) - 4000;
    for (let i = 1; i <= n; i++) {
      const ev = await ww.auth.sign({ kind: 42, created_at: base + i * 10, tags: [['e', data, '', 'root']], content: 'history line ' + i });
      ww.pool.publish(ev);
      await new Promise((r) => setTimeout(r, 150));
    }
  }, TOTAL, 90000);
  await wait(3000);
  await A.page.evaluate(() => { window.__states = []; new MutationObserver(() => { const t = document.querySelector('.chat-thread'); if (!t) return; const s = t.querySelector('.ds-g3-shimmer') ? 'shimmer' : t.querySelector('.ds-g3-welcome') ? 'welcome' : t.querySelector('.ds-g3-older') ? 'older' : 'none'; if (window.__states[window.__states.length - 1] !== s) window.__states.push(s); }).observe(document.body, { childList: true, subtree: true }); });
  await dismiss(); await go(A, 'archive');
  const first = await waitFor(async () => { const v = await look(); return v.count >= 50 && v.sentinel ? v : null; });
  await wait(4000);
  Object.assign(first || {}, await look());
  const lineNo = (t) => Number((/(\d+)$/.exec(t || '') || [])[1] || 0);
  const states = await A.page.evaluate(() => window.__states);
  report(!!first && first.count >= 50 && first.count < TOTAL && lineNo(first.first) > 1 && !first.welcome && states.includes('shimmer') && states.slice(states.indexOf('shimmer')).indexOf('welcome') === -1, 'opening a long channel shows placeholders while relays answer, then only the newest page (50 per relay) with a load-older marker and no start-of-channel card: ' + JSON.stringify(first) + ' seen ' + JSON.stringify(states));

  const before = await A.page.evaluate(() => { const t = document.querySelector('.chat-thread'); t.scrollTo({ top: 120, behavior: 'instant' }); t.dispatchEvent(new Event('scroll')); const top = t.getBoundingClientRect().top; const row = [...t.querySelectorAll('.ds-g3-msg')].find((m) => m.getBoundingClientRect().bottom > top); return { id: row.id, offset: Math.round(row.getBoundingClientRect().top - top) }; });
  const all = await waitFor(async () => { const v = await look(); return first && v.count > first.count ? v : null; });
  await wait(1200);
  const after = await A.page.evaluate((id) => { const t = document.querySelector('.chat-thread'); const row = document.getElementById(id); return { offset: Math.round(row.getBoundingClientRect().top - t.getBoundingClientRect().top), jump: (t.parentElement.querySelector('.chat-jump-latest') || {}).getAttribute('aria-label') }; }, before.id);
  report(!!all && lineNo(all.first) < lineNo(first && first.first) && Math.abs(after.offset - before.offset) <= 4 && !/new message/.test(after.jump), 'scrolling to the top loads the older messages and the reading position stays: ' + (all && all.count) + ' of ' + TOTAL + ' published lines, the same row moved ' + (after.offset - before.offset) + ' px, older rows not counted as new ("' + after.jump + '")');
  const start = await waitFor(async () => { await A.page.evaluate(() => { const t = document.querySelector('.chat-thread'); t.scrollTo({ top: 400, behavior: 'instant' }); t.scrollTo({ top: 0, behavior: 'instant' }); t.dispatchEvent(new Event('scroll')); }); await wait(900); const v = await look(); return v.welcome && !v.sentinel ? v : null; }, 40000);
  report(!!start && !!all && start.count >= all.count, 'with nothing older left the start-of-channel card marks the beginning: ' + JSON.stringify(start));

  await S(B, () => window.chat.send('fresh one while you read old ones'));
  const pill = await waitFor(async () => { const v = await look(); return v.jump && /1 new message/.test(v.jump) ? v : null; });
  await A.page.locator('.chat-jump-latest').click(); await wait(800);
  const bottom = await look();
  report(!!pill && pill.fromBottom > 200 && bottom.fromBottom < 80 && !bottom.jump, 'while scrolled up a pill counts new messages and jumps to the present: "' + (pill && pill.jump) + '", then ' + bottom.fromBottom + ' px from the bottom');
  console.log(failures.length ? 'COMFORTS_C2B_FAIL ' + failures.length : 'COMFORTS_C2B_OK');
} finally { await closeAll([A, B]); stopRig(); }
process.exit(failures.length ? 1 : 0);
