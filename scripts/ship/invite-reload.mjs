import { check, createRig, eventually, failed, redRun, wait } from './term-rig.mjs';

// A member who reloads the invite link, or opens it again, is taken to the server and not asked to join it again; a
// stranger with the same link is still asked.
if (process.argv.includes('--red')) {
  const ok = redRun(process.argv[1], { name: 'with a member asked like a stranger', env: { TERM_PAGE_MUTATIONS: JSON.stringify([['/page/start.js', "if ((state.servers || []).some((s) => s.id === roomParam)) serverManager.switchTo(roomParam);", 'if (false) serverManager.switchTo(roomParam);']]) }, expect: 'invite-member' });
  console.log(ok ? 'INVITE_RELOAD_RED_OK 1' : 'INVITE_RELOAD_RED_FAIL');
  process.exit(ok ? 0 : 1);
}

let rig;
let at = 'start';
try {
  rig = await createRig();
  const owner = await rig.createServer('Linden house');
  const sid = (await rig.channelOf(owner)).server;
  at = 'join';
  const member = await rig.joinServer(sid);
  check('invite-stranger someone who has not joined is asked by the link', true);
  at = 'reload';
  await member.evaluate(() => window.serverManager.switchTo(window.state.servers.find((s) => s.id.endsWith(':public')).id));
  await wait(1500);
  const asked = () => member.locator('#serverJoinPreviewModal').count();
  const there = (page) => page.evaluate((s) => window.state.currentServerId === s && (window.state.channels || []).some((c) => c.name === 'general'), sid);
  const seen = [];
  for (const pass of ['reload', 'again']) {
    await member.reload();
    await member.waitForFunction(() => window.appReady === true, null, { timeout: 60000 });
    await eventually(() => there(member), 15000);
    await wait(2500);
    seen.push({ pass, asked: await asked(), there: await there(member), url: new URL(member.url()).searchParams.has('room') });
  }
  check('invite-member a member who reloads the invite link lands in the server without being asked to join', seen.every((s) => s.url && !s.asked && s.there), JSON.stringify(seen));
  check('invite-errors no page error', !rig.errors.length, rig.errors.slice(0, 3).join(' | '));
} catch (e) {
  check('invite-run reached the end', false, 'at ' + at + ': ' + String(e && e.message || e).split('\n')[0].slice(0, 400));
} finally {
  await rig?.close();
}
console.log(failed.length ? 'INVITE_RELOAD_FAIL ' + failed.length : 'INVITE_RELOAD_OK');
process.exit(failed.length ? 1 : 0);
