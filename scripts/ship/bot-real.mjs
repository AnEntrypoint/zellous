import { spawn } from 'node:child_process';
import { mkdirSync, readFileSync, rmSync, existsSync } from 'node:fs';
import { createServer } from 'node:net';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { pathToFileURL } from 'node:url';
import { check, createRig, eventually, failed, NT, wait, wireweaveDir } from './term-rig.mjs';

// Bots by clicks against the real program: the command the dialog prints is run as printed (npx fetches the
// tagged release from GitHub), with only --listen added so it cannot meet a port in use.
const from = (dir, file) => import(pathToFileURL(join(dir, file)).href);
const { SHARESIES_TAG, SHARESIES_RUN_COMMAND, SHARESIES_SHA256 } = await from(wireweaveDir, 'src/sharesies-release.js');
const { hexChannelId } = await from(wireweaveDir, 'src/channel-hex.js');
const freePort = () => new Promise((resolve) => { const s = createServer(); s.listen(0, '127.0.0.1', () => { const { port } = s.address(); s.close(() => resolve(port)); }); });
const flat = (text) => String(text).replace(/\s+/g, ' ').trim();

const home = join(tmpdir(), 'bot-real-' + process.pid);
mkdirSync(home, { recursive: true });
const programs = [];
const run = (command) => {
  const child = spawn('script', ['-qfec', command, '/dev/null'], { detached: true, cwd: home, env: { ZL_RUN: process.env.ZL_RUN || '', PATH: process.env.PATH, HOME: home, TERM: 'xterm', COLUMNS: '200', LINES: '40', npm_config_cache: join(home, 'npm') } });
  const program = { text: '', child, done: false, type: (t) => child.stdin.write(t), stop: () => { try { process.kill(-child.pid, 'SIGTERM'); } catch {} } };
  let asked = false;
  child.stdout.on('data', (d) => {
    program.text += String(d).replace(/\x1b\[[0-9;?]*[A-Za-z]/g, '');
    if (!asked && /Ok to proceed\?/.test(program.text)) { asked = true; child.stdin.write('y\r'); }
  });
  child.on('exit', () => { program.done = true; });
  programs.push(program);
  return program;
};
const call = async (url, text) => { try { const r = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ text }), signal: AbortSignal.timeout(20000) }); return r.status; } catch (e) { return e.name; } };

let rig;
let at = 'start';
try {
  rig = await createRig();
  at = 'server';
  const owner = await rig.createServer('Bot house');
  const ids = await rig.channelOf(owner);
  const member = await rig.joinServer(ids.server);
  const menu = async (page, label) => {
    await page.locator('.ca-rail-servers a[aria-label="Bot house"]').first().click({ button: 'right' });
    await page.locator('.ds-ep-ctxmenu .ds-ep-ctxmenu-item', { has: page.locator('.ds-ep-ctxmenu-label', { hasText: new RegExp('^' + label + '$') }) }).click({ timeout: 8000 });
  };
  at = 'command';
  await menu(owner, 'Bots');
  const box = owner.locator('#botsModal');
  await box.locator('#botChannels label', { hasText: '#general' }).locator('input').check();
  await owner.locator('#botWantedName').fill('Build robot');
  await owner.locator('#botRate').fill('2');
  await owner.locator('#botPair').click();
  const printed = await owner.locator('#botCommand').inputValue({ timeout: 15000 });
  const notes = flat(await owner.locator('#botsModal .sharesies-sum').innerText());
  const others = await Promise.all(['checked', 'github'].map((kind) => owner.locator('#botsModal .sharesies-' + kind).inputValue()));
  check('bot-real-command the dialog prints the release file command with the code and the name, its sum, and the two other ways', printed.startsWith(SHARESIES_RUN_COMMAND + ' bot --pair zpair1') && / --name "Build robot"$/.test(printed) && notes.includes(SHARESIES_SHA256) && /npx does not check it/.test(notes) && others[0].includes(SHARESIES_SHA256 + '  sharesies-') && /sha256sum -c && npx -y -p /.test(others[0]) && others[1].startsWith('npx github:AnEntrypoint/sharesies#' + SHARESIES_TAG + ' bot --pair '), printed.replace(/zpair1[0-9a-z]+/, 'zpair1\u2026'));
  at = 'program';
  const listen = '127.0.0.1:' + await freePort();
  const fetched = Date.now();
  const program = run(printed + ' --listen ' + listen);
  if (!await eventually(() => /Type yes to continue/.test(program.text), 300000)) throw new Error('the program did not ask: ' + program.text.slice(-600));
  console.log('note  fetched and asking after ' + Math.round((Date.now() - fetched) / 1000) + ' s; installed from ' + SHARESIES_TAG);
  program.type('yes\r');
  await owner.locator('#botWords').waitFor({ timeout: 60000 });
  const words = await owner.locator('#botWords').innerText();
  const said = flat(program.text);
  check('bot-real-pair the program and the dialog show the same six words', words.split(' ').length === 6 && words.split(' ').every((w) => new RegExp('\\b' + w + '\\b').test(said)), words);
  await owner.locator('#botConfirm').click();
  if (!await eventually(() => /\/hook\/\S+/.test(program.text) && /Listening on/.test(program.text), 60000)) throw new Error('no webhook: ' + program.text.slice(-600));
  const hookOf = (p) => p.text.match(/http:\/\/127\.0\.0\.1:\d+\/hook\/[A-Za-z0-9_-]+/g)?.at(-1);
  const hook = hookOf(program);
  await box.locator('#botsClose').click();
  at = 'post';
  const line = (page, text) => page.locator('.ds-g3-msg', { hasText: text });
  const sees = (page, text) => eventually(async () => (await line(page, text).count()) === 1, 30000);
  await wait(2000);
  const sent = Date.now();
  const first = await call(hook, 'build 201 passed');
  const shown = await sees(member, 'build 201 passed') && await sees(owner, 'build 201 passed');
  const took = Date.now() - sent;
  const head = flat(await line(member, 'build 201 passed').locator('.ds-g3-head').first().innerText().catch(() => ''));
  check('bot-real-post a call to the webhook reaches both browsers, marked BOT with the granted name', first === 200 && shown && /^Build robot ?BOT/.test(head), 'answer ' + first + ', shown after ' + took + ' ms, ' + head);
  const second = await call(hook, 'build 202 passed');
  const third = await call(hook, 'build 203 too many');
  await wait(3000);
  check('bot-real-rate past the grant\u2019s two a minute the program answers 429 and nothing is shown', second === 200 && third === 429 && (await line(member, 'build 203').count()) === 0, 'answers ' + second + ' then ' + third);
  at = 'scope';
  const saved = JSON.parse(readFileSync(join(home, '.sharesies', 'bot.json'), 'utf8'));
  const key = Uint8Array.from(Buffer.from(saved.key, 'hex'));
  const announcements = await owner.evaluate(() => window.state.channels.find((c) => c.name === 'announcements')?.id);
  const forge = async (text, channel) => { const event = NT.finalizeEvent({ kind: 42, created_at: Math.floor(Date.now() / 1000), tags: [['e', await hexChannelId(channel, ids.server), '', 'root']], content: text }, key); await Promise.all(rig.urls.map((u) => rig.publish(u, event))); };
  await forge('posted around the program', announcements);
  await member.locator('.ca-rail-channels a', { hasText: 'announcements' }).first().click();
  await wait(3000);
  check('bot-real-scope its own key posting where it was not granted is not shown', (await line(member, 'posted around the program').count()) === 0);
  await rig.general(member).click();
  at = 'rotate';
  const rotate = run(SHARESIES_RUN_COMMAND + ' bot rotate main');
  if (!await eventually(() => /\/hook\/\S+/.test(rotate.text), 200000)) throw new Error('no new address: ' + rotate.text.slice(-600));
  const next = hookOf(rotate);
  const old = await call(hook, 'build 204 old address');
  console.log('note  waiting out the minute of the rate limit');
  await wait(62000);
  const fresh = await call(next, 'build 205 new address');
  check('bot-real-rotate after a new token the old address answers 404 and the new one posts', next !== hook && old === 404 && fresh === 200 && await sees(member, 'build 205'), 'old ' + old + ', new ' + fresh);
  at = 'audit';
  await wait(22000);
  await menu(owner, 'Audit log');
  const log = owner.locator('#auditList');
  const audit = await eventually(async () => /added the bot .*Build robot/.test(flat(await log.innerText())) && /The bot Build robot \(bot\)/.test(flat(await log.innerText())), 30000);
  check('bot-real-audit the log has the grant and what the program itself reported', audit, flat(await log.innerText()).slice(0, 400));
  await owner.locator('#auditModal button', { hasText: 'Close' }).click();
  at = 'revoke';
  await menu(owner, 'Bots');
  const row = owner.locator('#botsList [data-bot]').first();
  await row.locator('.bots-remove').click();
  const removed = Date.now();
  let after = 0;
  const dead = await eventually(async () => (after = await call(next, 'build 206 after removal')) === 404, 30000);
  const deadAfter = Date.now() - removed;
  await forge('posted around the program after removal', ids.channel);
  await wait(3000);
  check('bot-real-revoke after Remove the webhook stops answering and nothing new of its key is shown, what it said stays', dead && (await line(member, 'after removal').count()) === 0 && (await line(member, 'build 201 passed').count()) === 1, 'webhook ' + after + ' after ' + deadAfter + ' ms');
  check('bot-real-quiet no page error', !rig.errors.length, rig.errors.slice(0, 3).join(' | '));
} catch (error) {
  check('bot-real-run reached the end', false, 'at ' + at + ': ' + String(error && error.message).split('\n').slice(0, 4).join(' | ').replace(/\/hook\/[A-Za-z0-9_-]+/g, '/hook/…'));
} finally {
  for (const program of programs) program.stop();
  await rig?.close();
  await wait(1000);
  rmSync(home, { recursive: true, force: true });
}
console.log(failed.length ? 'BOT_REAL_FAIL ' + failed.length : 'BOT_REAL_OK ' + SHARESIES_TAG);
process.exit(failed.length ? 1 : 0);
