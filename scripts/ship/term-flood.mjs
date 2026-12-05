import { createRequire } from 'node:module';
import { check, createRig, eventually, failed, NT, redRun, wait, wireweaveDir } from './term-rig.mjs';

// A guest joining a share whose room strangers have filled: what they left on the relays (three minutes of ten a second)
// is not sent to it, and it is watching within 3 s. A flood still running against a host with no places held for guests
// that claim a pass is not judged here.
if (process.argv.includes('--red')) {
  const ok = redRun(process.argv[1], { name: 'with the guest reading everyone in the room', env: { TERM_PAGE_MUTATIONS: JSON.stringify([['/deps/wireweave/src/terminal-guest.js', 'presenceFrom: [delegation.host], ', '']]) }, expect: 'flood-join' });
  console.log(ok ? 'TERM_FLOOD_RED_OK 1' : 'TERM_FLOOD_RED_FAIL');
  process.exit(ok ? 0 : 1);
}

const LEFT = Number(process.env.LEFT || 1800);
const { WebSocket } = await import(createRequire(wireweaveDir + '/package.json').resolve('ws').replace(/index\.js$/, 'wrapper.mjs'));
let rig;
let at = 'start';
try {
  rig = await createRig();
  const owner = await rig.createServer('Crowded');
  const ids = await rig.channelOf(owner);
  const guest = await rig.joinServer(ids.server);
  const guestKey = (await rig.channelOf(guest)).pubkey;
  at = 'share';
  const host = await rig.share(owner, { typing: true });
  await owner.getByRole('button', { name: /^Who may watch the terminal/ }).click();
  await owner.locator('#accessPerson').fill(NT.nip19.npubEncode(guestKey));
  await owner.locator('#accessGive').click();
  await eventually(async () => (await owner.locator('#accessList [data-grantee="' + guestKey + '"]').count()) === 1);
  await owner.locator('#terminalAccessModal button', { hasText: 'Close' }).click();
  host.type('echo crowded-$((40+2))\r');
  at = 'strangers';
  const tag = (e) => String(e.tags.find((t) => t[0] === 'd')?.[1]);
  const room = async () => {
    const all = await rig.stored(rig.urls[0], { kinds: [30078] });
    const shared = all.find((e) => tag(e).startsWith('zellous-delegation:'));
    const host = shared && JSON.parse(shared.content).host;
    return all.filter((e) => e.pubkey === host).map(tag).find((d) => d.startsWith('wireweave-data:wwdata'));
  };
  let address = '';
  if (!(await eventually(async () => !!(address = await room() || ''), 30000))) throw new Error('the host room was not found on the relays');
  const old = Math.floor(Date.now() / 1000) - 600;
  const left = Array.from({ length: LEFT }, () => NT.finalizeEvent({ kind: 30078, created_at: old, tags: [['d', address]], content: JSON.stringify({ action: 'join', name: 'stranger', ts: old * 1000 }) }, NT.generateSecretKey()));
  for (const url of rig.urls) await new Promise((resolve, reject) => {
    const ws = new WebSocket(url);
    let taken = 0;
    const timer = setTimeout(() => reject(new Error('the relay took ' + taken)), 60000);
    ws.once('error', reject);
    ws.once('open', () => left.forEach((e) => ws.send(JSON.stringify(['EVENT', e]))));
    ws.on('message', (raw) => { if (JSON.parse(String(raw))[0] === 'OK' && ++taken === left.length) { clearTimeout(timer); ws.close(); resolve(); } });
  });
  await wait(8000);
  const held = (await rig.stored(rig.urls[0], { kinds: [30078], '#d': [address] })).length;
  check('flood-left the relays hold what strangers left', held >= LEFT, held + ' held for the room');
  let taken = 0;
  guest.on('websocket', (ws) => ws.on('framereceived', (f) => { if (String(f.payload).includes('stranger')) taken += 1; }));
  at = 'watch';
  const watch = guest.getByRole('button', { name: /^Watch the terminal/ });
  await watch.waitFor({ timeout: 30000 });
  const screen = () => guest.locator('[data-terminal-view] .xterm-rows').innerText().catch(() => '');
  const started = Date.now();
  await watch.click();
  const seen = await eventually(async () => /crowded-42/.test(await screen()), 90000);
  const ms = Date.now() - started;
  check('flood-join with ' + LEFT + ' announcements left by strangers, a guest with access is watching within 3 s', seen && ms <= 3000, 'seen ' + seen + ' after ' + ms + ' ms');
  check('flood-spared nothing a stranger left is sent to the guest', taken === 0, taken + ' sent');
  check('flood-quiet no page error', !rig.errors.length, rig.errors.slice(0, 3).join(' | '));
} catch (error) {
  check('flood-run reached the end', false, 'at ' + at + ': ' + String(error && error.message).split('\n').slice(0, 3).join(' | '));
} finally {
  await rig?.close();
}
console.log(failed.length ? 'TERM_FLOOD_FAIL ' + failed.length : 'TERM_FLOOD_OK');
process.exit(failed.length ? 1 : 0);
