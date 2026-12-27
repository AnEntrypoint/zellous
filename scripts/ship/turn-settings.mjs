import { check, createRig, eventually, failed, redRun, wait } from './term-rig.mjs';
import { startTurnResponder } from './turn-responder.mjs';

if (process.argv.includes('--red')) {
  const cases = [
    ['turn-check', 'with a relay candidate never recognised, a working server is called refused', [['/src/ice.js', 'if (e.candidate && / typ relay /', 'if (false && / typ relay /']]],
    ['turn-saved', 'with the list never kept, it is gone after a reload', [['/features/turn-settings.js', 'if (turns.length) localStorage.setItem(DEVICE_ONLY_KEY_HOLDING_A_PASSWORD, String(text).trim()); else', 'if (turns.length) void 0; else']]],
    ['turn-applied', 'with the stored list never applied, connections are made without it', [['/features/turn-settings.js', 'try { ww.ice.useTurnServers(ww.ice.parseTurnList(turnText())); }', 'try { void 0; }']]],
  ];
  let all = true;
  for (const [expect, name, page] of cases) all = redRun(process.argv[1], { name, env: { TERM_PAGE_MUTATIONS: JSON.stringify(page) }, expect }) && all;
  console.log(all ? 'TURN_RED_OK' : 'TURN_RED_FAIL');
  process.exit(all ? 0 : 1);
}

let rig;
let at = 'start';
const turn = await startTurnResponder({ username: 'witness', password: 'passphrase-one' });
try {
  rig = await createRig();
  const page = await rig.createServer('Reach');
  const open = async () => {
    await page.locator('.ds-g3-ibtn[aria-label="user settings"]').click({ timeout: 8000 });
    await page.locator('.ds-g3-set-nav p', { hasText: /^Voice & Audio$/ }).first().click({ timeout: 8000 });
    await page.locator('#vx-turn-list').scrollIntoViewIfNeeded({ timeout: 15000 });
  };
  const report = () => page.locator('#vx-turn-report').textContent().catch(() => '');
  const says = (re) => eventually(async () => re.test(await report() || ''), 20000);
  const used = () => page.evaluate(() => { const u = window.__zellous.wireweave.ice.turnServersInUse(); return u.voice.filter((url) => u.data.includes(url)).concat(u.data.length === u.voice.length ? [] : ['voice and transfers differ']); });

  at = 'default';
  await open();
  check('control: no relay server is set by default', (await page.locator('#vx-turn-list').inputValue()) === '' && (await used()).length === 0);

  at = 'bad';
  await page.locator('#vx-turn-list').fill('https://not.a.relay x y');
  await page.locator('#vx-turn-save').click();
  check('a line that is no relay address is refused, saying what it must look like', await says(/must look like turn:/), await report());

  at = 'wrong';
  await page.locator('#vx-turn-list').fill(turn.url + ' witness wrong');
  await page.locator('#vx-turn-check').click();
  check('a wrong password is told apart', await says(/no relay was granted, the user name or password was refused/), await report());

  at = 'good';
  await page.locator('#vx-turn-list').fill(turn.url + ' witness passphrase-one');
  await page.locator('#vx-turn-check').click();
  check('turn-check a server that grants a relay is reported as granting', await says(/a relay was granted/) && turn.seen.granted > 0, await report());
  await page.locator('#vx-turn-save').click();
  check('saving says when it takes effect', await says(/Saved/), await report());

  at = 'reload';
  await page.reload({ waitUntil: 'load' });
  await wait(9000);
  await open();
  check('turn-saved the list is still there after a reload', (await page.locator('#vx-turn-list').inputValue()).startsWith(turn.url));
  check('turn-applied connections made after the reload are offered it', (await used()).includes(turn.url), (await used()).join(','));
  const synced = await page.evaluate(() => JSON.stringify(window.__zellous.wireweave.account.priv));
  check('the password is in nothing the account publishes', !synced.includes('passphrase-one'));
  const relayed = (await Promise.all(rig.urls.map((url) => rig.stored(url, { limit: 500 })))).flat();
  check('and in no event on the relays', relayed.length > 0 && !JSON.stringify(relayed).includes('passphrase-one'), relayed.length + ' events');
  check('no page errors', rig.errors.length === 0, rig.errors.slice(0, 3).join(' | '));
} catch (e) {
  check('harness', false, at + ': ' + String(e && e.message).split('\n').slice(0, 5).join(' / '));
}
console.log(failed.length ? 'TURN_FAIL ' + failed.length : 'TURN_OK');
turn.close();
await rig?.close();
process.exit(failed.length ? 1 : 0);
