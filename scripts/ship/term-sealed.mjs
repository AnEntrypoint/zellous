import { check, createRig, eventually, failed, redRun } from './term-rig.mjs';

// A whole terminal share against the sharesies checkout, read back from the relays it used: what a host that seals and
// the page leave in clear. The delegation keeps the program name (held for a decision) and is not judged here.
if (process.argv.includes('--red')) {
  const cases = [
    ['without the page saying it opens a sealed answer', ['/features/terminal-share.js', 'if (open) await publish(caps.pairOpensFor(', 'if (0) await publish(caps.pairOpensFor('], 'term-sealed-answer'],
    ['without the guest sealing its signals', ['/deps/wireweave/src/terminal-guest.js', 'seal: sessionSeal(', 'unused: sessionSeal('], 'term-sealed-signals'],
  ];
  const ok = cases.map(([name, change, expect]) => redRun(process.argv[1], { name, env: { TERM_PAGE_MUTATIONS: JSON.stringify([change]) }, expect })).every(Boolean);
  console.log(ok ? 'TERM_SEALED_RED_OK ' + cases.length : 'TERM_SEALED_RED_FAIL');
  process.exit(ok ? 0 : 1);
}

let rig;
let at = 'start';
try {
  rig = await createRig();
  const owner = await rig.createServer('Sealed');
  const ids = await rig.channelOf(owner);
  const guest = await rig.joinServer(ids.server);
  const guestKey = (await rig.channelOf(guest)).pubkey;
  at = 'share';
  const host = await rig.share(owner, { typing: true });
  at = 'watch';
  const { NT } = await import('./term-rig.mjs');
  await owner.getByRole('button', { name: /^Who may watch the terminal/ }).click();
  await owner.locator('#accessPerson').fill(NT.nip19.npubEncode(guestKey));
  await owner.locator('#accessGive').click();
  await eventually(async () => (await owner.locator('#accessList [data-grantee="' + guestKey + '"]').count()) === 1);
  await owner.locator('#terminalAccessModal button', { hasText: 'Close' }).click();
  await guest.getByRole('button', { name: /^Watch the terminal/ }).click({ timeout: 30000 });
  host.type('echo sealed-$((40+2))\r');
  const screen = () => guest.locator('[data-terminal-view] .xterm-rows').innerText().catch(() => '');
  check('term-sealed-live a member given access watches the screen of a share with this host', await eventually(async () => /sealed-42/.test(await screen()), 60000), (await screen()).slice(-120));
  at = 'relays';
  const all = new Map();
  for (const url of rig.urls) for (const event of await rig.stored(url, { kinds: [30078] })) all.set(event.id, event);
  const d = (event) => String((event.tags.find((t) => t[0] === 'd') || [])[1]);
  const parsed = (event) => { try { return JSON.parse(event.content); } catch { return {}; } };
  const signals = [...all.values()].filter((e) => d(e).startsWith('wireweave-data-rtc:'));
  const clear = signals.filter((e) => parsed(e).enc !== 'nip44' || /candidate|ice-pwd|fingerprint|offer|answer|:ice/i.test(e.content + d(e)));
  check('term-sealed-signals every signal of the share is sealed: no address, password, fingerprint or kind on a relay', signals.length >= 3 && !clear.length, signals.length + ' signals, ' + clear.length + ' in clear');
  const answers = [...all.values()].filter((e) => d(e).startsWith('zellous-pair:')).map(parsed);
  check('term-sealed-answer the pairing answer holds no program name and no containment report in clear', answers.length >= 1 && answers.every((a) => a.sealed && !a.label && !a.sandbox), JSON.stringify(answers.map((a) => Object.keys(a))));
  check('term-sealed-quiet no page error', !rig.errors.length, rig.errors.slice(0, 3).join(' | '));
} catch (error) {
  check('term-sealed-run reached the end', false, 'at ' + at + ': ' + String(error && error.message).split('\n').slice(0, 3).join(' | '));
} finally {
  await rig?.close();
}
console.log(failed.length ? 'TERM_SEALED_FAIL ' + failed.length : 'TERM_SEALED_OK');
process.exit(failed.length ? 1 : 0);
