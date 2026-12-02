import { startRig, stopRig, spawnPeer, makeServerWithVoice, joinServer, closeAll, evalPoll, wait, report, failures } from './voice-room-rig.mjs';

const waitFor = async (fn, ms = 20000) => { const t0 = Date.now(); while (Date.now() - t0 < ms) { const v = await fn(); if (v) return v; await wait(400); } return null; };
const blockSockets = () => {
  const Real = window.WebSocket;
  window.__blocked = [];
  const Wrapped = function (url, protocols) {
    const ws = new Real(url, protocols);
    if (localStorage.getItem('__relaysDown')) ws.close(); else window.__blocked.push(ws);
    return ws;
  };
  Wrapped.prototype = Real.prototype;
  Object.assign(Wrapped, { CONNECTING: 0, OPEN: 1, CLOSING: 2, CLOSED: 3 });
  window.WebSocket = Wrapped;
};

await startRig();
const A = await spawnPeer('A'); const B = await spawnPeer('B');
const S = (p, fn, arg) => evalPoll(p.page, fn, arg);
const ready = async (p) => { await p.page.waitForFunction(() => window.appReady === true, null, { timeout: 60000 }); await wait(3000); };
const go = (p, id) => S(p, async (i) => { const c = window.state.channels.find((x) => x.id === i); window.ui.actions.switchChannel(c); await new Promise((r) => setTimeout(r, 2500)); }, id);
const look = (p) => p.page.evaluate(() => ({ strip: [...document.querySelectorAll('[class*=banner]')].map((e) => e.textContent.trim()).filter((t) => /relay|offline|Reconnecting/i.test(t))[0] || '', queued: [...document.querySelectorAll('.ds-g3-queued')].length, outbox: window.nostrNet.outboxCount(), text: [...document.querySelectorAll('.ds-g3-text, .ds-g3-msg')].map((e) => e.textContent).join('\n') }));

try {
  const sid = await makeServerWithVoice(A);
  await joinServer(B, sid);
  await A.page.addInitScript(blockSockets);
  await A.page.reload(); await ready(A);
  await S(A, (s) => { window.state.homeMode = false; window.serverManager.switchTo(s); }, sid); await wait(3000);
  const chan = await S(A, () => window.state.channels.find((c) => c.type === 'text').id);
  await go(A, chan); await S(B, (s) => { window.serverManager.switchTo(s); }, sid); await wait(2000); await go(B, chan);

  await A.page.context().setOffline(true);
  const off = await waitFor(async () => { const v = await look(A); return /You are offline/.test(v.strip) ? v : null; }, 8000);
  await A.page.context().setOffline(false);
  report(!!off, 'browser offline shows the strip at once: "' + (off && off.strip) + '"');
  await wait(2500);

  await A.page.evaluate(() => { localStorage.setItem('__relaysDown', '1'); for (const w of window.__blocked) { try { w.close(); } catch {} } });
  const down = await waitFor(async () => { const v = await look(A); return /Reconnecting: 0 of \d+ relays connected/.test(v.strip) ? v : null; }, 20000);
  report(!!down, 'with every relay gone the strip counts them: "' + (down && down.strip) + '"');
  await A.page.locator('.ds-g3-box textarea').fill('sent while disconnected');
  await A.page.locator('.ds-g3-box textarea').press('Enter');
  const q = await waitFor(async () => { const v = await look(A); return v.queued && v.outbox >= 1 && /1 message is saved/.test(v.strip) ? v : null; }, 20000);
  report(!!q, 'the message stays on screen as "Sending, will retry" (' + (q && q.queued) + ') with ' + (q && q.outbox) + ' saved: "' + (q && q.strip) + '"');
  const bBefore = await look(B);
  await A.page.reload(); await wait(9000);
  const afterReload = await A.page.evaluate(() => ({ outbox: window.nostrNet && window.nostrNet.outboxCount(), stored: (localStorage.getItem('wireweave.outbox') || '').includes('sent while disconnected') }));
  report(afterReload.outbox >= 1 && afterReload.stored && !/sent while disconnected/.test(bBefore.text), 'after a reload with the relays still down the message is still saved (' + afterReload.outbox + '), and B never received it yet');
  await A.page.evaluate(() => { localStorage.removeItem('__relaysDown'); window.nostrNet.reconnectAll(); });
  const got = await waitFor(async () => /sent while disconnected/.test((await look(B)).text), 40000);
  const clear = await waitFor(async () => { const v = await look(A); return v.outbox === 0 ? v : null; }, 20000);
  report(!!got && !!clear && !clear.strip, 'on reconnect it is delivered to B, the outbox empties (' + (clear && clear.outbox) + ') and the strip goes away ("' + (clear && clear.strip) + '")');
  console.log(failures.length ? 'COMFORTS_C1B_FAIL ' + failures.length : 'COMFORTS_C1B_OK');
} finally { await closeAll([A, B]); stopRig(); }
process.exit(failures.length ? 1 : 0);
