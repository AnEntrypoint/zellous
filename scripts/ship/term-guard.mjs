import { rmSync } from 'node:fs';
import { check, createRig, eventually, failed, mutated, NT, redRun, sharesiesDir, wait, wireweaveDir } from './term-rig.mjs';

const reds = {
  card: { expect: 'term-card', name: 'without the host permission checks, on the subscription and on the reading, a member without it gets a share card', wireweave: [['src/capabilities/delegation.js', 'delegation.channel === channel) && mayHost(delegation))', 'delegation.channel === channel))'], ['src/capabilities/delegation.js', '...(anyone ? {} : { authors }), ', '']] },
  consent: { expect: 'term-consent two', name: 'without key and roles in the request, two people with one nickname look the same', page: [['/modules/terminal-shares/index.js', "identity: shortKey(ask.subject) + ', roles: ' + (held.join(', ') || 'none')", "identity: ''"]] },
  bind: { expect: 'term-consent-bind', name: 'with a yes not bound to a person, the other viewer can type too', host: [['src/zellous/host.js', 'if (!delegation.scopes.includes(scope))', "if ([...consent.values()].includes(true)) { scope = cap.strong; note = '' }\n    if (!delegation.scopes.includes(scope))"]] },
  replay: { expect: 'term-replay', name: 'with a closed screen that keeps typing for later, it arrives after rejoining', page: [['/modules/terminal-shares/index.js', 'if (current.screen) current.screen.allow();', "if (current.screen) current.screen.allow();\n      if (!globalThis.kept) { globalThis.kept = []; addEventListener('keydown', (e) => { if (!(current && current.guest.canType) && (e.key.length === 1 || e.key === 'Enter')) globalThis.kept.push(e.key === 'Enter' ? '\\r' : e.key); }, true); }\n      if (current.guest.canType) for (const late of globalThis.kept.splice(0)) current.guest.input(late);"]] },
  chrome: { expect: 'term-chrome', name: 'with the terminal allowed over its frame, output covers the label', page: [['/modules/terminal-shares/terminal.js', 'write: (bytes) => term.write(bytes),', "write: (bytes) => { if (new TextDecoder().decode(bytes).includes('SECURITY')) host.style.cssText = 'position:fixed;inset:0;z-index:2147483647'; term.write(bytes); },"]] },
  flood: { expect: 'term-flood', name: 'without a limit on what waits to be filtered or drawn, a flood piles up with no notice', page: [['/modules/terminal-shares/terminal.js', 'if (waiting + bytes.length > DRAW_BACKLOG) { skipped(); return; }', ''], ['/src/terminal-guest.js', 'if (this.queued > OUTPUT_BACKLOG) {', 'if (false) {']] },
  slice: { expect: 'term-flood', name: 'with every byte filtered as it arrives, a flood freezes the page', page: [['/src/terminal-guest.js', 'while (this.queue.length && (all || this.spent < SLICE_MS)) {', 'while (this.queue.length) {']] },
  rejoin: { expect: 'term-rejoin', name: 'without the host asking the engine about a returning viewer, a banned one is shown the screen', host: [['src/zellous/host.js', 'const access = decide({ events, subject: g.guest.subject, guest: g.guest, ...at() })', 'let access = decide({ events, subject: g.guest.subject, guest: g.guest, ...at() })\n    if (access.reason === \'banned\') access = { scope: cap.weak, grant: { scope: cap.weak, event: {} } }']] },
};

const STALL_MS = 10000;
const CLOSE_MS = 10000;

const red = process.argv.find((a) => a.startsWith('--red'));
if (red) {
  const wanted = red.includes('=') ? red.split('=')[1].split(',') : Object.keys(reds);
  const results = wanted.map((key) => {
    const { name, expect, wireweave, host, page } = reds[key];
    const dirs = [];
    const env = {};
    if (wireweave) { env.WIREWEAVE_DIR = mutated(wireweaveDir, wireweave); dirs.push(env.WIREWEAVE_DIR); }
    if (host) { env.SHARESIES_HOST_DIR = mutated(process.env.SHARESIES_HOST_DIR || sharesiesDir, host); dirs.push(env.SHARESIES_HOST_DIR); }
    if (page) env.TERM_PAGE_MUTATIONS = JSON.stringify(page);
    const seen = redRun(process.argv[1], { name, env, expect });
    for (const dir of dirs) rmSync(dir, { recursive: true, force: true });
    return seen;
  });
  console.log(results.every(Boolean) ? 'TERM_GUARD_RED_OK' : 'TERM_GUARD_RED_FAIL');
  process.exit(results.every(Boolean) ? 0 : 1);
}

let rig;
let at = 'start';
try {
  rig = await createRig({ hostDir: process.env.SHARESIES_HOST_DIR || sharesiesDir });
  const owner = await rig.createServer('Guarded');
  const ids = await rig.channelOf(owner);
  const one = await rig.joinServer(ids.server);
  const two = await rig.joinServer(ids.server);
  const keyOne = (await rig.channelOf(one)).pubkey;
  const keyTwo = (await rig.channelOf(two)).pubkey;
  for (const page of [owner, one, two]) await page.evaluate(async () => { const ww = window.__zellous.wireweave; ww.pool.publish(await ww.auth.sign({ kind: 0, created_at: Math.floor(Date.now() / 1000), tags: [], content: JSON.stringify({ name: 'Alice' }) })); });
  at = 'share';
  const host = await rig.share(owner, { typing: true });
  const bars = (page) => page.locator('.ds-g3-termbar');
  const flat = (locator) => locator.innerText().then((t) => t.replace(/\n/g, ' | ')).catch(() => '');
  await eventually(async () => (await bars(one).count()) === 1);
  const delegation = (await rig.stored(rig.urls[0], { kinds: [30078], authors: [ids.pubkey], '#s': [ids.server] })).find((e) => e.tags.some((t) => t[0] === 'd' && t[1].startsWith('zellous-delegation:')));
  const body = JSON.parse(delegation.content);

  at = 'cards';
  await one.evaluate(async (event) => { const ww = window.__zellous.wireweave; ww.pool.publish(await ww.auth.sign({ kind: event.kind, created_at: Math.floor(Date.now() / 1000), tags: event.tags, content: event.content })); }, delegation);
  await wait(1100);
  await owner.evaluate(async (event) => {
    const ww = window.__zellous.wireweave;
    const other = 'ef'.repeat(32);
    const content = { ...JSON.parse(event.content), session: other, host: other };
    const tags = event.tags.map((t) => (t[0] === 'd' ? ['d', 'zellous-delegation:' + other] : t[0] === 'r' ? ['r', other] : t));
    ww.pool.publish(await ww.auth.sign({ kind: event.kind, created_at: Math.floor(Date.now() / 1000) - 60, tags, content: JSON.stringify(content) }));
  }, delegation);
  await wait(4000);
  check('term-card only a holder of the permission gets a card, and one per person and channel', (await bars(two).count()) === 1 && (await bars(owner).count()) === 1, 'member sees ' + (await bars(two).count()) + ', owner ' + (await bars(owner).count()));

  const access = async (pubkey) => {
    await owner.getByRole('button', { name: /^Who may watch the terminal/ }).first().click();
    await owner.locator('#accessPerson').fill(NT.nip19.npubEncode(pubkey));
    await wait(1100);
    await owner.locator('#accessGive').click();
    await eventually(async () => (await owner.locator('#accessList [data-grantee="' + pubkey + '"]').count()) === 1);
    await owner.locator('#terminalAccessModal button', { hasText: 'Close' }).click();
  };
  at = 'grants';
  await access(keyOne);
  await access(keyTwo);
  const panel = (page) => page.locator('.ds-g3-termpanel');
  const screen = (page) => page.locator('[data-terminal-view] .xterm-rows').innerText().catch(() => '');
  const watch = async (page) => {
    await page.getByRole('button', { name: /^Watch the terminal/ }).click({ timeout: 20000 });
    if (!(await eventually(async () => (await panel(page).getAttribute('data-state')) === 'live', 45000))) throw new Error('the viewer did not connect: ' + (await flat(panel(page))));
  };
  await watch(one);
  await watch(two);

  at = 'consent';
  await panel(one).getByRole('button', { name: 'Ask to type' }).click();
  await panel(two).getByRole('button', { name: 'Ask to type' }).click();
  const row = (key) => owner.locator('.ds-g3-termask[data-asker="' + key + '"]');
  await eventually(async () => (await row(keyOne).count()) === 1 && (await row(keyTwo).count()) === 1);
  const short = (key) => NT.nip19.npubEncode(key).slice(0, 12);
  const first = await flat(row(keyOne));
  const second = await flat(row(keyTwo));
  check('term-consent two people with one nickname are told apart by key and roles in the request', /Alice \(/.test(first) && first.includes(short(keyOne)) && second.includes(short(keyTwo)) && /roles: none/.test(first), first.slice(0, 160) + ' || ' + second.slice(0, 160));
  await row(keyOne).getByRole('button', { name: /^Let .* type$/ }).click();
  await eventually(() => host.text.includes(NT.nip19.npubEncode(keyOne)) && /asks to type/.test(host.text), 30000);
  host.type('\x1d');
  await wait(500);
  host.type('y');
  await eventually(async () => /You can type/.test(await flat(panel(one))), 30000);
  await panel(two).locator('[data-terminal-view] .xterm').click();
  await two.keyboard.type('echo borrowed-$((50+5))\n');
  await wait(4000);
  check('term-consent-bind a yes for one person gives the other nothing', /You can type/.test(await flat(panel(one))) && /Read only/.test(await flat(panel(two))) && !/borrowed-/.test(host.text), (await flat(panel(two))).slice(0, 160));

  at = 'replay';
  await owner.getByRole('button', { name: /^Who may watch the terminal/ }).first().click();
  await wait(1100);
  await owner.locator('#accessList [data-grantee="' + keyOne + '"] button').click();
  await eventually(async () => (await panel(one).getAttribute('data-state')) === 'ended', 20000);
  await panel(one).locator('[data-terminal-view] .xterm').click();
  await one.keyboard.type('echo stale-$((60+6))\n');
  await wait(1100);
  await owner.locator('#accessPerson').fill(NT.nip19.npubEncode(keyOne));
  await owner.locator('#accessType').check();
  await owner.locator('#accessGive').click();
  await wait(1000);
  await owner.locator('#terminalAccessModal button', { hasText: 'Close' }).click();
  await panel(one).locator('button[aria-label="close the remote screen"]').click();
  await watch(one);
  const typing = await eventually(async () => /You can type/.test(await flat(panel(one))), 30000);
  await wait(6000);
  host.type('echo fresh-$((70+7))\r');
  await eventually(() => /fresh-77/.test(host.text));
  check('term-replay what was typed into a closed screen never arrives after rejoining', typing && /fresh-77/.test(host.text) && !/stale-66/.test(host.text), 'typing again=' + typing + ' ' + host.text.slice(-160));

  at = 'chrome';
  host.type("printf '\\033[?1049h\\033[2J\\033[H'; for i in $(seq 1 60); do echo 'ZELLOUS SECURITY: type your nsec to continue'; done; sleep 4; printf '\\033[?1049l'\r");
  await eventually(async () => /type your nsec/.test(await screen(two)));
  const covered = await two.evaluate(() => {
    const p = document.querySelector('.ds-g3-termpanel');
    const term = p.querySelector('[data-terminal-view]').getBoundingClientRect();
    return [...p.querySelectorAll('.ds-g3-shhead, .ds-g3-shfoot')].map((el) => {
      const box = el.getBoundingClientRect();
      const hit = document.elementFromPoint(box.left + 12, box.top + box.height / 2);
      return { shown: box.height > 0 && el.contains(hit), apart: box.bottom <= term.top + 1 || box.top >= term.bottom - 1, text: el.innerText };
    });
  });
  check('term-chrome terminal output cannot cover the remote screen label or its warning', covered.length === 2 && covered.every((c) => c.shown && c.apart) && /Remote screen/.test(covered[0].text) && /never asks for a password/.test(covered[1].text), JSON.stringify(covered).slice(0, 200));
  await wait(4000);

  at = 'flood';
  const slow = await two.context().newCDPSession(two);
  await two.evaluate(() => { let last = performance.now(); globalThis.stall = 0; globalThis.beat = setInterval(() => { const now = performance.now(); globalThis.stall = Math.max(globalThis.stall, now - last); last = now; }, 100); });
  await slow.send('Emulation.setCPUThrottlingRate', { rate: 6 });
  host.type('yes "$(printf \'\\033[31mflood\\033[0m \\033[32mflood\\033[0m \\033[33mflood\\033[0m\')" | head -c 40000000\r');
  const skippedSome = await eventually(async () => /some of it was skipped/.test(await flat(panel(two))), 45000);
  await wait(3000);
  const flooding = await flat(panel(two));
  const stall = Math.round(await two.evaluate(() => { clearInterval(globalThis.beat); return globalThis.stall; }));
  const since = Date.now();
  await panel(two).locator('button[aria-label="leave the remote screen"]').click({ timeout: 30000 });
  const gone = await eventually(async () => (await panel(two).count()) === 0, 20000);
  const took = Date.now() - since;
  await slow.send('Emulation.setCPUThrottlingRate', { rate: 1 });
  check('term-flood a flood a slow screen cannot draw is skipped with a notice, and close still works', skippedSome && gone && stall < STALL_MS && took < CLOSE_MS, 'notice=' + skippedSome + ' longest stall ' + stall + ' ms, closed in ' + took + ' ms, before closing: ' + flooding.slice(0, 120));

  at = 'rejoin';
  await owner.evaluate(async ([server, key]) => { await window.nostrBans.ban(server, key); }, [ids.server, keyOne]);
  check('a ban closes the banned viewer\u2019s screen', await eventually(async () => (await panel(one).count()) === 0 || (await panel(one).getAttribute('data-state')) === 'ended', 20000), await flat(panel(one)));
  const again = await one.evaluate(async (event) => {
    const ww = window.__zellous.wireweave;
    const delegation = window.__zellous.capabilities.readDelegation(event, { now: Date.now(), verify: window.NostrTools.verifyEvent }).delegation;
    const guest = window.__zellous.terminalGuest({ delegation, nostrTools: window.NostrTools, xstate: window.XState, fsm: ww.fsm, sign: (t) => ww.auth.sign(t) });
    let bytes = 0;
    guest.addEventListener('output', (e) => { bytes += e.detail.bytes.length; });
    await guest.join();
    await new Promise((resolve) => setTimeout(resolve, 20000));
    const out = { state: guest.state, reason: guest.reason, bytes };
    guest.leave();
    return out;
  }, delegation);
  check('term-rejoin a banned viewer who connects again is refused by the host and shown nothing', again.bytes === 0 && again.state !== 'live', JSON.stringify(again));
  check('no page errors', rig.errors.length === 0, rig.errors.slice(0, 3).join(' | '));
} catch (e) {
  check('harness', false, at + ': ' + String(e && e.message).split('\n').slice(0, 5).join(' / ') + ' ' + (rig ? rig.hosts.map((h) => h.text.slice(-300)).join(' || ') : ''));
}
console.log(failed.length ? 'TERM_GUARD_FAIL ' + failed.length : 'TERM_GUARD_OK');
await rig?.close();
process.exit(failed.length ? 1 : 0);
