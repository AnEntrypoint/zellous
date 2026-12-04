import { rmSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { check, createRig, eventually, failed, mutated, NT, redRun, sharesiesDir, sharesiesRelease, wait, wireweaveDir } from './term-rig.mjs';

// Who gets to type into a shared program: one in bubblewrap or docker that sharesies calls witnessed (2.0.13 and later
// on Linux), or one whose sharer confirmed the danger at that computer, and then the typist is warned first. By clicks
// against the current program, a copy that judges its sandbox as on macOS, and the exported 2.0.12 (whose firejail let a guest out),
// with stand-ins for the sandbox tools. ONLY=<cases> runs some of them.
if (process.argv.includes('--red')) {
  const lax = mutated(wireweaveDir, [['src/capabilities/pairing.js', 'sandbox.active === true && sandbox.witnessed === true && SHELL_SANDBOXES.includes(sandbox.kind)', 'sandbox.active === true']]);
  const open = mutated(wireweaveDir, [['src/terminal-guest.js', ' && mayType(this.view.sandbox) }', ' }']]);
  const strict = mutated(wireweaveDir, [['src/capabilities/pairing.js', 'isContained(sandbox) || isDangerConfirmed(sandbox)', 'isContained(sandbox)']]);
  const loose = mutated(wireweaveDir, [['src/capabilities/pairing.js', 'sandbox.active === false && sandbox.dangerConfirmed === true', 'sandbox.active === false']]);
  const results = [
    redRun(process.argv[1], { name: 'with any sandbox taken as contained, a firejail host is offered typing', env: { WIREWEAVE_DIR: lax, ONLY: 'firejail' }, expect: 'contain-firejail' }),
    redRun(process.argv[1], { name: 'with the viewer trusting the grant alone, typing reaches an unconfirmed program', env: { WIREWEAVE_DIR: open, ONLY: 'stale' }, expect: 'contain-held-grant' }),
    redRun(process.argv[1], { name: 'with only sandboxes allowed, a confirmed danger loses its typing', env: { WIREWEAVE_DIR: strict, ONLY: 'mac' }, expect: 'contain-mac-types' }),
    redRun(process.argv[1], { name: 'without asking for the confirmation, a bare program is offered typing', env: { WIREWEAVE_DIR: loose, ONLY: 'none' }, expect: 'contain-none' }),
    redRun(process.argv[1], { name: 'without the warning, the typist learns nothing before typing', env: { TERM_PAGE_MUTATIONS: JSON.stringify([['/modules/terminal-shares/index.js', 'if (caps.isDangerConfirmed(sandbox)) return', "if (caps.isDangerConfirmed(sandbox)) return ''; return"]]), ONLY: 'mac' }, expect: 'contain-mac-warned' }),
  ];
  for (const dir of [lax, open, strict, loose]) rmSync(dir, { recursive: true, force: true });
  console.log(results.every(Boolean) ? 'TERM_CONTAIN_RED_OK ' + results.length : 'TERM_CONTAIN_RED_FAIL');
  process.exit(results.every(Boolean) ? 0 : 1);
}

const only = (process.env.ONLY || '').split(',').filter(Boolean);
const wanted = (name) => !only.length || only.includes(name);
const WARNING = /computer runs what you type without a sandbox/;
let rig;
let at = 'start';
const old = sharesiesRelease('v2.0.12');
// The program as it judges its own sandbox on macOS. This host cannot load the macOS builds of its libraries, so only
// the platform its report is made from changes.
const mac = mutated(sharesiesDir, [['src/contain.js', 'dangerShell, platform = process.platform }) {', "dangerShell, platform = 'darwin' }) {"]]);
const elsewhere = mkdtempSync(join(tmpdir(), 'contain-cwd-'));
try {
  rig = await createRig();
  const offer = async (name, options) => {
    at = name;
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
    return { name, owner, host, ids, ...seen };
  };
  const shown = (s) => 'enabled=' + s.enabled + ' scopes=' + s.scopes + ' ' + s.rule;
  const offered = (s, why) => s.enabled && s.scopes.split(',').includes('input') && why.test(s.rule);
  const refused = (s, why) => !s.enabled && s.scopes === 'view' && why.test(s.rule) && /can only watch/.test(s.rule) && /2\.0\.13/.test(s.rule) && /--sandbox/.test(s.rule) && /--danger-shell/.test(s.rule);
  const typist = async (s, line, expected) => {
    at = s.name + ' typist';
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
    const before = await text();
    if (process.env.SHOTS) await guest.screenshot({ path: join(process.env.SHOTS, 'contain-' + s.name.replace(/ /g, '-') + '-typist.png') });
    const early = s.host.text.includes(expected);
    await guest.locator('[data-terminal-view] .xterm').click();
    await guest.keyboard.type(line);
    await guest.keyboard.press('Enter');
    const ran = await eventually(() => s.host.text.includes(expected), 15000);
    return { ran, early, before };
  };
  const said = (t) => 'ran=' + t.ran + ' ' + t.before.slice(0, 330);
  const types = async (key, s, { warned, shell = true }) => {
    const t = await typist(s, shell ? 'echo ' + key + '-$((7*7))' : key + '-typed', shell ? key + '-49' : key + '-typed');
    check('contain-' + key + '-types a person given typing there types into the program', t.ran && !t.early, said(t));
    check('contain-' + key + '-warned ' + (warned ? 'the typist is warned before the first keystroke that it runs without a sandbox' : 'the typist of a contained program is shown no sandbox warning'), warned ? WARNING.test(t.before) : !/without a sandbox|Typing is off/.test(t.before), said(t));
  };

  if (wanted('bwrap')) {
    const s = await offer('Bubble house', { typing: true, flags: ['--input', '--sandbox', '--sandbox-kind', 'bwrap'] });
    check('contain-bwrap a program in bubblewrap is offered typing', offered(s, /sandbox \(bwrap\)/), shown(s));
    await types('bwrap', s, { warned: false });
    s.host.stop();
  }
  if (wanted('docker')) {
    const s = await offer('Docker house', { typing: true, flags: ['--input', '--sandbox', '--sandbox-kind', 'docker'] });
    check('contain-docker a program in docker is offered typing', offered(s, /sandbox \(docker\)/), shown(s));
    await types('docker', s, { warned: false });
    s.host.stop();
  }
  if (wanted('mac')) {
    const s = await offer('Mac house', { typing: true, dir: mac, flags: ['--input', '--danger-shell'] });
    check('contain-mac a program on a macOS style host whose sharer confirmed the danger is offered typing, and called dangerous', offered(s, /Danger: this program is not sandboxed/), shown(s));
    await types('mac', s, { warned: true });
    s.host.stop();
  }
  if (wanted('mac-boxed')) {
    const s = await offer('Mac box house', { dir: mac, flags: ['--input', '--sandbox', '--sandbox-kind', 'docker'] });
    check('contain-mac-boxed docker on a macOS style host is not witnessed: view only, with why and how', refused(s, /not shown to hold/), shown(s));
    s.host.stop();
  }
  if (wanted('program')) {
    const s = await offer('Program house', { typing: true, command: ['cat'], flags: ['--input', '--danger-shell'] });
    check('contain-program a program that is not a shell is offered typing once the danger is confirmed', offered(s, /Danger: this program is not sandboxed/), shown(s));
    await types('program', s, { warned: true, shell: false });
    s.host.stop();
    const b = await offer('Boxed program house', { typing: true, command: ['cat'], flags: ['--input', '--sandbox'] });
    check('contain-boxed-program a program that is not a shell is offered typing in a sandbox', offered(b, /sandbox \(bwrap\)/), shown(b));
    await types('boxed-program', b, { warned: false, shell: false });
    b.host.stop();
  }
  if (wanted('none')) {
    const s = await offer('Bare house', { command: ['cat'], flags: ['--input'] });
    check('contain-none a program with no sandbox and no confirmed danger gets view only, with why and how', refused(s, /nobody at that computer confirmed/), shown(s));
    s.host.stop();
  }
  if (wanted('firejail')) {
    const s = await offer('Jail house', { dir: old, flags: ['--input', '--sandbox', '--sandbox-kind', 'firejail', '--cwd', elsewhere] });
    check('contain-firejail a 2.0.12 program using firejail gets view only, with why and how', refused(s, /firejail, which let a guest out/), shown(s));
    s.host.stop();
  }
  if (wanted('old')) {
    const s = await offer('Old house', { dir: old, flags: ['--input', '--sandbox', '--sandbox-kind', 'bwrap', '--cwd', elsewhere] });
    check('contain-old a 2.0.12 program using bubblewrap, which does not call it witnessed, gets view only', refused(s, /not shown to hold/), shown(s));
    s.host.stop();
  }
  if (wanted('stale')) {
    // The sharer's page as it was before this rule offers typing on anything; the viewer's page is current.
    process.env.TERM_PAGE_MUTATIONS = JSON.stringify([...JSON.parse(process.env.TERM_PAGE_MUTATIONS || '[]'), ['/features/terminal-share.js', 'if (caps.isContained(sandbox)) return { offered: true,', 'if (sandbox) return { offered: true,']]);
    const s = await offer('Stale house', { typing: true, command: ['cat'], flags: ['--input'] });
    delete process.env.TERM_PAGE_MUTATIONS;
    const t = await typist(s, 'leaked-typed', 'leaked-typed');
    check('contain-held-grant typing granted earlier on a program that may not be typed into is not usable, and the viewer is told why', s.scopes.split(',').includes('input') && !t.ran && /Typing is off/.test(t.before) && /--danger-shell/.test(t.before), 'scopes=' + s.scopes + ' ' + said(t));
    s.host.stop();
  }
  check('contain-errors no page error', !rig.errors.length, rig.errors.slice(0, 3).join(' | '));
} catch (e) {
  check('contain-run reached the end', false, 'at ' + at + ': ' + String(e && e.message || e).split('\n').slice(0, 3).join(' / ').slice(0, 500) + ' ' + (rig?.hosts.at(-1)?.text.slice(-400) || ''));
} finally {
  await rig?.close();
  for (const dir of [old, mac, elsewhere]) rmSync(dir, { recursive: true, force: true });
}
console.log(failed.length ? 'TERM_CONTAIN_FAIL ' + failed.length : 'TERM_CONTAIN_OK');
process.exit(failed.length ? 1 : 0);
