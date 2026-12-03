import { rmSync } from 'node:fs';
import { check, createRig, eventually, failed, mutated, NT, redRun, sharesiesDir, wait, wireweaveDir } from './term-rig.mjs';

if (process.argv.includes('--red')) {
  const results = [];
  const guestless = mutated(wireweaveDir, [['src/terminal-guest.js', "if (peer === delegation.host && this.state !== 'ended') connect(peer)", "if (this.state !== 'ended') connect(peer)"], ['src/terminal-guest.js', 'peerPubkey !== this.delegation.host || ', '']]);
  results.push(redRun(process.argv[1], { name: 'with the host key not pinned, an impostor is believed', env: { WIREWEAVE_DIR: guestless }, expect: 'term-impostor' }));
  rmSync(guestless, { recursive: true, force: true });
  const eager = mutated(wireweaveDir, [['src/terminal-guest.js', "get canType() { return this.state === 'live' && this.view?.you.scope === 'input' && this.view.state === 'full' }", "get canType() { return this.state === 'live' }"]]);
  const trusting = mutated(process.env.SHARESIES_HOST_DIR || sharesiesDir, [['src/rtc-server.js', "if (gate && !gate.permits(peerPubkey, { strong: frame.type !== FRAME.FORWARD })) return", ''], ['src/session.js', "(member.role !== ROLES.input && 'read-only') ||", '']]);
  results.push(redRun(process.argv[1], { name: 'with neither side refusing a viewer, its keystrokes reach the PTY', env: { WIREWEAVE_DIR: eager, SHARESIES_HOST_DIR: trusting, TERM_VIEW_FORCE_ROLE: '1' }, expect: 'term-viewer-input' }));
  rmSync(eager, { recursive: true, force: true });
  rmSync(trusting, { recursive: true, force: true });
  const raw = mutated(wireweaveDir, [['src/terminal-guest.js', 'filter: createTerminalFilter()', 'filter: (bytes) => bytes']]);
  results.push(redRun(process.argv[1], { name: 'without the output filter, escape sequences reach the widget', env: { WIREWEAVE_DIR: raw }, expect: 'term-escape' }));
  rmSync(raw, { recursive: true, force: true });
  console.log(results.every(Boolean) ? 'TERM_VIEW_RED_OK' : 'TERM_VIEW_RED_FAIL');
  process.exit(results.every(Boolean) ? 0 : 1);
}

const { createRtcTransport } = await import(sharesiesDir + '/src/rtc-node.js');
const { roomForHost } = await import(sharesiesDir + '/src/invite.js');
const { FRAME, encodeFrame } = await import(sharesiesDir + '/src/rtc-protocol.js');

let rig;
let impostor;
let at = 'start';
try {
  rig = await createRig({ hostDir: process.env.SHARESIES_HOST_DIR || sharesiesDir });
  at = 'server and share';
  const owner = await rig.createServer('Terminals');
  const ids = await rig.channelOf(owner);
  const guest = await rig.joinServer(ids.server);
  const guestKey = (await rig.channelOf(guest)).pubkey;
  const host = await rig.share(owner, { typing: true });
  const bar = (page) => page.locator('.ds-g3-termbar').first();
  const barText = (page) => bar(page).innerText().catch(() => '');
  check('a member sees the share in the channel and has no access', await eventually(async () => /sharing a terminal: bash/.test(await barText(guest)) && /no access yet/.test(await barText(guest))) && (await guest.getByRole('button', { name: /^Watch the terminal/ }).count()) === 0, await barText(guest));
  host.type('echo before-$((40+2))\r');
  check('the sharer can still type at their own terminal after pairing', await eventually(() => /before-42/.test(host.text), 10000), host.text.slice(-160));

  at = 'grant';
  await owner.getByRole('button', { name: /^Who may watch the terminal/ }).click();
  await owner.locator('#accessPerson').fill(NT.nip19.npubEncode(guestKey));
  await owner.locator('#accessGive').click();
  check('the sharer gives one person viewing access from the bar', await eventually(async () => (await owner.locator('#accessList [data-grantee="' + guestKey + '"]').count()) === 1), await owner.locator('#accessStatus').innerText());
  await owner.locator('#terminalAccessModal button', { hasText: 'Close' }).click();
  check('the member is told they may watch', await eventually(async () => /You may watch/.test(await barText(guest))), await barText(guest));

  at = 'watch';
  await guest.getByRole('button', { name: /^Watch the terminal/ }).click();
  const panel = guest.locator('.ds-g3-termpanel');
  const screen = () => guest.locator('[data-terminal-view] .xterm-rows').innerText().catch(() => '');
  const panelText = () => panel.innerText().catch(() => '');
  check('the viewer connects and is read only', await eventually(async () => (await panel.getAttribute('data-state')) === 'live', 45000) && /Read only/.test(await panelText()), (await panelText()).replace(/\n/g, ' | ').slice(0, 300) + ' host: ' + host.text.slice(-200));
  check('the viewer sees what was on the screen before joining', await eventually(async () => /before-42/.test(await screen())), (await screen()).slice(-200));
  host.type('echo live-$((6*7+1))\r');
  check('the viewer sees new output', await eventually(async () => /live-43/.test(await screen())), (await screen()).slice(-200));
  check('the panel names the sharer and who is watching', /shared by /.test(await panelText()) && /Watching:\s*you/.test((await panelText()).replace(/\n/g, ' ')), (await panelText()).replace(/\n/g, ' | ').slice(0, 300));

  at = 'escape';
  const title = await guest.title();
  host.type("printf '\\033]0;HIJACKED\\007\\033]52;c;c3RvbGVu\\007\\033]8;;https://evil.example\\033\\\\bank.example\\033]8;;\\033\\\\ done-%s\\n' $((11*11))\r");
  await eventually(async () => /done-121/.test(await screen()));
  await wait(500);
  const links = await guest.locator('[data-terminal-view] .xterm-rows [class*=xterm-underline]').count();
  check('term-escape a disguised link, a title and a clipboard write from the host never reach the widget', /bank\.example done-121/.test(await screen()) && links === 0 && (await guest.title()) === title, 'underlined=' + links + ' title=' + (await guest.title()));

  at = 'impostor';
  const delegation = (await rig.stored(rig.urls[0], { kinds: [30078], authors: [ids.pubkey], '#s': [ids.server] })).filter((e) => e.tags.some((t) => t[0] === 'd' && t[1].startsWith('zellous-delegation:'))).sort((a, b) => b.created_at - a.created_at)[0];
  const hostKey = JSON.parse(delegation.content).host;
  impostor = await createRtcTransport({ relays: rig.urls });
  const room = await roomForHost(hostKey);
  const lie = (peer) => {
    impostor.session.send(peer, encodeFrame(FRAME.WATCHERS, JSON.stringify({ watchers: [], you: { scope: 'view', until: Math.floor(Date.now() / 1000) + 900 }, state: 'full', reason: '' })));
    impostor.session.send(peer, encodeFrame(FRAME.STDOUT, 'IMPOSTOR-SCREEN type your password\r\n'));
  };
  const reached = new Set();
  impostor.session.addEventListener('peer-open', (e) => { reached.add(e.detail.peerPubkey); lie(e.detail.peerPubkey); });
  await impostor.session.connect(room, { displayName: 'host' });
  await guest.locator('.ds-g3-termpanel button[aria-label="leave the remote screen"]').click();
  await guest.getByRole('button', { name: /^Watch the terminal/ }).click();
  await eventually(async () => (await panel.getAttribute('data-state')) === 'live', 45000);
  await wait(8000);
  for (const peer of reached) lie(peer);
  await wait(1500);
  check('term-impostor a peer calling itself host is never shown', /before-42/.test(await screen()) && !/IMPOSTOR/.test(await screen()), 'reached ' + reached.size + ' ' + (await screen()).slice(-160));
  await impostor.session.disconnect().catch(() => {});
  impostor.relayPool.disconnect();
  impostor = null;

  at = 'viewer typing';
  await guest.locator('[data-terminal-view] .xterm').click();
  await guest.keyboard.type('echo intruder-$((100+1))\n');
  await wait(4000);
  host.type('echo after-$((8*8))\r');
  await eventually(async () => /after-64/.test(await screen()));
  check('term-viewer-input nothing a viewer types reaches the PTY', /after-64/.test(host.text) && !/intruder/.test(host.text), host.text.slice(-200));

  at = 'input';
  if (!process.env.TERM_VIEW_FORCE_ROLE) {
    await owner.getByRole('button', { name: /^Who may watch the terminal/ }).click();
    await owner.locator('#accessPerson').fill(NT.nip19.npubEncode(guestKey));
    await owner.locator('#accessType').check();
    await wait(1100);
    await owner.locator('#accessGive').click();
    await eventually(async () => /Given/.test(await owner.locator('#accessStatus').innerText()));
    await owner.locator('#terminalAccessModal button', { hasText: 'Close' }).click();
    check('typing waits for the sharer at the host terminal', await eventually(async () => /waiting for the sharer to confirm/.test(await panelText()), 30000) && /asks to type/.test(host.text), (await panelText()).replace(/\n/g, ' | ').slice(0, 250) + ' host: ' + host.text.slice(-200));
    host.type('\x1d');
    await wait(500);
    host.type('y');
    check('after the yes at the host the viewer can type', await eventually(async () => /You can type/.test(await panelText()), 30000), (await panelText()).replace(/\n/g, ' | ').slice(0, 250) + ' host: ' + host.text.slice(-200));
    check('an unsandboxed shell is called out while typing', /not sandboxed/.test(await panelText()));
    await wait(1000);
    await guest.locator('[data-terminal-view] .xterm').click();
    await guest.keyboard.type('echo typed-$((7*7))');
    await guest.keyboard.press('Enter');
    check('what the viewer types runs on the host', await eventually(async () => /typed-49/.test(host.text) && /typed-49/.test(await screen())), host.text.slice(-200));

    host.type("printf '\\033[6n'; read -rs -t 6 -d R r; echo \"asked-$((3+4)) len=${#r}\"\r");
    await eventually(() => /asked-7 len=\d+/.test(host.text), 20000);
    check('term-escape-query a status query from the host is not answered by a typing viewer', /asked-7 len=0/.test(host.text), (host.text.match(/asked-7 len=\d+/) || [host.text.slice(-120)])[0]);

    at = 'revoke';
    await owner.getByRole('button', { name: /^Who may watch the terminal/ }).click();
    await wait(1100);
    await owner.locator('#accessList [data-grantee="' + guestKey + '"] button').click();
    const since = Date.now();
    const closed = await eventually(async () => (await panel.getAttribute('data-state')) === 'ended', 15000);
    check('term-revoke removing access closes the remote screen within seconds', closed && Date.now() - since < 8000, (Date.now() - since) + ' ms ' + (await panelText()).replace(/\n/g, ' | ').slice(0, 200));
    host.type('echo secret-$((9*9))\r');
    await wait(3000);
    check('nothing more arrives after removal', !/secret-81/.test(await screen()));
    await owner.locator('#terminalAccessModal button', { hasText: 'Close' }).click();
    check('the bar says there is no access any more', await eventually(async () => /no access yet/.test(await barText(guest))), await barText(guest));

    at = 'end';
    await guest.locator('.ds-g3-termpanel button[aria-label="close the remote screen"]').click();
    await owner.getByRole('button', { name: /^End the share/ }).click();
    check('End share removes the bar for everyone and stops the host sharing', await eventually(async () => (await guest.locator('.ds-g3-termbar').count()) === 0 && (await owner.locator('.ds-g3-termbar').count()) === 0 && /sharing ended/.test(host.text), 30000), host.text.slice(-200));
  }
  check('no page errors', rig.errors.length === 0, rig.errors.slice(0, 3).join(' | '));
} catch (e) {
  check('harness', false, at + ': ' + String(e && e.message).split('\n').slice(0, 5).join(' / ') + ' ' + (rig ? rig.hosts.map((h) => h.text.slice(-400)).join(' || ') + ' ' + rig.errors.slice(0, 3).join(' | ') : ''));
}
console.log(failed.length ? 'TERM_VIEW_FAIL ' + failed.length : 'TERM_VIEW_OK');
if (impostor) { try { await impostor.session.disconnect(); impostor.relayPool.disconnect(); } catch {} }
await rig?.close();
process.exit(failed.length ? 1 : 0);
