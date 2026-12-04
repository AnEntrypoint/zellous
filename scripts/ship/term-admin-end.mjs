import { rmSync, readdirSync, symlinkSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { check, createRig, eventually, failed, mutated, NT, redRun, sharesiesDir, wireweaveDir } from './term-rig.mjs';

// A second admin ends someone else's share, by clicks, with the real sharesies host: the share goes from both
// pages, and a host that runs the same wireweave stops.
if (process.argv.includes('--red')) {
  const broken = mutated(wireweaveDir, [['src/capabilities/decide.js', "b.admin && b.grantee === '*' && b.author !== delegation.owner", 'false']]);
  const ok = redRun(process.argv[1], { name: 'with a block on everyone leaving the share listed', env: { WIREWEAVE_DIR: broken }, expect: 'term-admin-end' });
  rmSync(broken, { recursive: true, force: true });
  console.log(ok ? 'TERM_ADMIN_END_RED_OK' : 'TERM_ADMIN_END_RED_FAIL');
  process.exit(ok ? 0 : 1);
}

// The sharesies checkout, copied, with this wireweave in the place of the one it has installed.
const current = mutated(sharesiesDir, []);
rmSync(join(current, 'node_modules'));
mkdirSync(join(current, 'node_modules'));
for (const name of readdirSync(join(sharesiesDir, 'node_modules'))) symlinkSync(name === 'wireweave' ? wireweaveDir : join(sharesiesDir, 'node_modules', name), join(current, 'node_modules', name));

let rig;
let at = 'start';
try {
  rig = await createRig({ hostDir: current });
  at = 'server';
  const owner = await rig.createServer('Two admins');
  const ids = await rig.channelOf(owner);
  const second = await rig.joinServer(ids.server);
  const secondKey = (await rig.channelOf(second)).pubkey;
  await owner.evaluate(([s, k]) => window.__zellous.wireweave.roles.setMemberRoles(s, k, ['admin']), [ids.server, secondKey]);
  await second.waitForFunction(([s, k]) => window.__zellous.wireweave.roles.policy.state(s).members.get(k)?.includes('admin'), [ids.server, secondKey], { timeout: 20000 });
  at = 'share';
  const host = await rig.share(owner, {});
  const bars = (page) => page.locator('.ds-g3-termbar').count();
  const seen = await eventually(async () => (await bars(second)) === 1 && (await bars(owner)) === 1, 30000);
  at = 'end';
  const end = second.getByRole('button', { name: /^End the share/ });
  await end.click({ timeout: 15000 });
  await second.getByRole('button', { name: /^(End share|End|Confirm)$/ }).click({ timeout: 2000 }).catch(() => {});
  const gone = await eventually(async () => (await bars(second)) === 0 && (await bars(owner)) === 0, 30000);
  const listed = await owner.evaluate((s) => { const ww = window.__zellous.wireweave; return window.__zellous.capabilities.shares({ events: ww.roles.policy.events(s), server: s, now: Date.now(), verify: window.NostrTools.verifyEvent }).length; }, ids.server);
  check('term-admin-end a second admin ends the share and it leaves both pages', seen && gone && listed === 0, 'seen ' + seen + ', gone ' + gone + ', still listed ' + listed);
  const stopped = await eventually(() => /sharing ended/.test(host.text), 30000);
  check('term-admin-host the sharer program running the same wireweave stops sharing', stopped, host.text.slice(-200).replace(/\s+/g, ' '));
  check('term-admin-quiet no page errors', rig.errors.length === 0, rig.errors.slice(0, 3).join(' | '));
} catch (e) {
  check('term-admin-run reached the end', false, 'at ' + at + ': ' + String(e && e.message).split('\n')[0] + ' ' + (rig ? rig.hosts.map((h) => h.text.slice(-300)).join(' ') : ''));
}
console.log(failed.length ? 'TERM_ADMIN_END_FAIL ' + failed.length : 'TERM_ADMIN_END_OK');
await rig?.close();
rmSync(current, { recursive: true, force: true });
process.exit(failed.length ? 1 : 0);
