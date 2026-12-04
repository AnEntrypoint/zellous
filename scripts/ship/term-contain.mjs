import { rmSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { check, createRig, eventually, failed, mutated, NT, redRun, sharesiesDir, sharesiesRelease, wait, wireweaveDir } from './term-rig.mjs';

// Who gets to type: only a program that reports bubblewrap or docker as witnessed, which sharesies 2.0.13 and later do
// on Linux. By clicks in the share dialog against the current program and the exported 2.0.12 one (whose firejail let
// a guest out), with stand-ins for the sandbox tools; then a person who holds typing from an older page types nothing.
if (process.argv.includes('--red')) {
  const lax = mutated(wireweaveDir, [['src/capabilities/pairing.js', 'sandbox.active === true && sandbox.witnessed === true && SHELL_SANDBOXES.includes(sandbox.kind)', 'sandbox.active === true']]);
  const open = mutated(wireweaveDir, [['src/terminal-guest.js', " && isContained(this.view.sandbox) }", ' }']]);
  const results = [
    redRun(process.argv[1], { name: 'with any sandbox taken as contained, a firejail host is offered typing', env: { WIREWEAVE_DIR: lax }, expect: 'contain-firejail' }),
    redRun(process.argv[1], { name: 'with the viewer trusting the grant alone, typing reaches an uncontained shell', env: { WIREWEAVE_DIR: open }, expect: 'contain-held-grant' }),
  ];
  for (const dir of [lax, open]) rmSync(dir, { recursive: true, force: true });
  console.log(results.every(Boolean) ? 'TERM_CONTAIN_RED_OK ' + results.length : 'TERM_CONTAIN_RED_FAIL');
  process.exit(results.every(Boolean) ? 0 : 1);
}

let rig;
let at = 'start';
const old = sharesiesRelease('v2.0.12');
const elsewhere = mkdtempSync(join(tmpdir(), 'contain-cwd-'));
try {
  rig = await createRig();
  const offer = async (name, options) => {
    const owner = await rig.createServer(name);
    const seen = {};
    const typing = !!options.typing;
    const host = await rig.share(owner, { ...options, typing, confirming: async (page) => {
      seen.rule = await page.locator('#pairSandbox').innerText();
      seen.enabled = await page.locator('#pairTyping').isEnabled();
      if (process.env.SHOTS) await page.screenshot({ path: join(process.env.SHOTS, 'contain-' + name.replace(/ /g, '-') + '.png') });
    } });
    const ids = await rig.channelOf(owner);
    const events = await rig.stored(rig.urls[0], { kinds: [30078], authors: [ids.pubkey], '#s': [ids.server] });
    const delegation = events.find((e) => e.tags.some((t) => t[0] === 'd' && t[1].startsWith('zellous-delegation:')));
    seen.scopes = delegation ? JSON.parse(delegation.content).scopes.join() : 'none';
    return { owner, host, ids, ...seen };
  };
  const refused = (s, why) => !s.enabled && s.scopes === 'view' && why.test(s.rule) && /viewing only/.test(s.rule) && /2\.0\.13/.test(s.rule);
  const shown = (s) => 'enabled=' + s.enabled + ' scopes=' + s.scopes + ' ' + s.rule;

  at = 'firejail';
  const jail = await offer('Jail house', { dir: old, flags: ['--input', '--sandbox', '--sandbox-kind', 'firejail', '--cwd', elsewhere] });
  check('contain-firejail a 2.0.12 program using firejail gets no typing grant, and the dialog says why and to update', refused(jail, /firejail, which let a guest out/), shown(jail));
  jail.host.stop();

  at = 'old bwrap';
  const before = await offer('Old house', { dir: old, flags: ['--input', '--sandbox', '--sandbox-kind', 'bwrap', '--cwd', elsewhere] });
  check('contain-old a 2.0.12 program using bubblewrap, which does not call it witnessed, gets no typing grant', refused(before, /not shown to hold/), shown(before));
  before.host.stop();

  at = 'danger';
  const bare = await offer('Bare house', { flags: ['--input', '--danger-shell'] });
  check('contain-bare a shell outside any sandbox gets no typing grant, whatever was confirmed at the terminal', refused(bare, /not in a sandbox/), shown(bare));
  bare.host.stop();

  at = 'bwrap';
  const held = await offer('Held house', { typing: true });
  check('contain-bwrap a current program using bubblewrap is offered typing', held.enabled && held.scopes.split(',').includes('input') && /sandbox \(bwrap\)/.test(held.rule), shown(held));
  const typist = async (s, word) => {
    const guest = await rig.joinServer(s.ids.server);
    const guestKey = (await rig.channelOf(guest)).pubkey;
    await s.owner.getByRole('button', { name: /^Who may watch the terminal/ }).click();
    await s.owner.locator('#accessPerson').fill(NT.nip19.npubEncode(guestKey));
    await s.owner.locator('#accessType').check();
    await s.owner.locator('#accessGive').click();
    await eventually(async () => (await s.owner.locator('#accessList [data-grantee="' + guestKey + '"]').count()) === 1);
    await s.owner.locator('#terminalAccessModal button', { hasText: 'Close' }).click();
    const panel = guest.locator('.ds-g3-termpanel');
    await guest.getByRole('button', { name: /^Watch the terminal/ }).click({ timeout: 30000 });
    await eventually(async () => (await panel.getAttribute('data-state')) === 'live', 45000);
    const text = () => panel.innerText().then((t) => t.replace(/\n/g, ' | ')).catch(() => '');
    await wait(2000);
    s.host.type('\x1d');
    await wait(500);
    s.host.type('y');
    await wait(3000);
    await guest.locator('[data-terminal-view] .xterm').click();
    await guest.keyboard.type('echo ' + word + '-$((7*7))');
    await guest.keyboard.press('Enter');
    const ran = await eventually(() => s.host.text.includes(word + '-49'), 15000);
    return { ran, panel: await text() };
  };
  const good = await typist(held, 'typed');
  check('contain-types a person given typing on it types into the shell', good.ran, good.panel.slice(0, 200) + ' host: ' + held.host.text.slice(-200));
  held.host.stop();

  at = 'a grant from an older page';
  // The sharer's page as it was before this rule: it offers typing on an unsandboxed shell. The viewer's page is current.
  process.env.TERM_PAGE_MUTATIONS = JSON.stringify([['/features/terminal-share.js', "if (window.__zellous.capabilities.isContained(sandbox)) return { offered: true,", 'if (sandbox) return { offered: true,']]);
  const stale = await offer('Stale house', { typing: true, flags: ['--input', '--danger-shell'] });
  delete process.env.TERM_PAGE_MUTATIONS;
  const blocked = await typist(stale, 'leaked');
  check('contain-held-grant typing granted earlier on an uncontained shell is not usable, and the viewer is told why', stale.scopes.split(',').includes('input') && !blocked.ran && /Typing is off/.test(blocked.panel) && /2\.0\.13/.test(blocked.panel), 'scopes=' + stale.scopes + ' ran=' + blocked.ran + ' ' + blocked.panel.slice(0, 400));
  stale.host.stop();
  check('contain-errors no page error', !rig.errors.length, rig.errors.slice(0, 3).join(' | '));
} catch (e) {
  check('contain-run reached the end', false, 'at ' + at + ': ' + String(e && e.message || e).split('\n').slice(0, 3).join(' / ').slice(0, 500) + ' ' + (rig?.hosts.at(-1)?.text.slice(-400) || ''));
} finally {
  await rig?.close();
  for (const dir of [old, elsewhere]) rmSync(dir, { recursive: true, force: true });
}
console.log(failed.length ? 'TERM_CONTAIN_FAIL ' + failed.length : 'TERM_CONTAIN_OK');
process.exit(failed.length ? 1 : 0);
