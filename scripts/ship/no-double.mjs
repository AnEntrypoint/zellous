import { NT, check, createRig, eventually, failed, redRun, wait, wireweaveDir } from './term-rig.mjs';

// A bridged message is listed once however many relays return it, however often it is replayed and after a reload,
// and no message id stands twice in the list the page holds or in the rows it draws.
if (process.argv.includes('--red')) {
  const results = [
    ['with the relay pool passing on an event it already passed on', ['/src/relay-pool.js', 'if (sub.seen.has(event.id)) return;', ''], 'double-ids'],
    ['with the chat list adding a message it already holds', ['/src/chat.js', 'if (existing) {', 'if (false) {'], 'double-ids'],
  ].map(([name, change, expect]) => redRun(process.argv[1], { name, env: { TERM_PAGE_MUTATIONS: JSON.stringify([change, ...(change[0] === '/src/chat.js' ? [['/src/relay-pool.js', 'if (sub.seen.has(event.id)) return;', '']] : [])]) }, expect }));
  console.log(results.every(Boolean) ? 'NO_DOUBLE_RED_OK ' + results.length : 'NO_DOUBLE_RED_FAIL');
  process.exit(results.every(Boolean) ? 0 : 1);
}

const { hexChannelId } = await import(wireweaveDir + '/src/channel-hex.js');
let rig;
let at = 'start';
try {
  rig = await createRig();
  const owner = await rig.createServer('Bridged house');
  const ids = await rig.channelOf(owner);
  const hex = await hexChannelId(ids.channel, ids.server);
  const bridge = NT.generateSecretKey();
  const bridged = (key, text, name, at) => NT.finalizeEvent({ kind: 42, created_at: at ?? Math.floor(Date.now() / 1000), tags: [['e', hex, '', 'root'], ['t', 'zdb-bridge'], ['zdb-name', name]], content: text }, key);
  const toRelays = (urls, event) => Promise.all(urls.map((u) => rig.publish(u, event)));
  const now = Math.floor(Date.now() / 1000);
  at = 'seed';
  const earlier = [];
  for (let i = 0; i < 6; i++) { const e = bridged(bridge, 'from discord ' + i, 'Dana', now - 60 + i); earlier.push(e); await toRelays(rig.urls, e); }
  const lonely = bridged(bridge, 'on one relay only', 'Dana', now - 30);
  await toRelays(rig.urls.slice(0, 1), lonely);
  at = 'join';
  const member = await rig.joinServer(ids.server);
  const has = (text) => eventually(async () => (await member.getByText(text, { exact: true }).count()) > 0, 20000);
  await has('from discord 5');
  await has('on one relay only');
  const listed = () => member.evaluate(() => {
    const ids = window.chat.messages.map((m) => m.id);
    const rows = [...document.querySelectorAll('.ds-g3-msg')].map((r) => r.textContent);
    return { ids, rows };
  });
  const doubled = (snapshot, texts) => ({
    ids: snapshot.ids.length - new Set(snapshot.ids).size,
    rows: texts.filter((t) => snapshot.rows.filter((r) => r.includes(t)).length > 1).length,
  });
  const texts = [...earlier.map((e) => e.content), lonely.content];
  const verdict = async (name) => {
    const snapshot = await listed();
    const d = doubled(snapshot, texts);
    check('double-ids ' + name + ': no id twice in the list, no text twice in the rows', d.ids === 0 && d.rows === 0, snapshot.ids.length + ' messages, ' + d.ids + ' repeated ids, ' + d.rows + ' texts drawn twice');
  };
  await verdict('after joining, with the same events on three relays');
  at = 'live';
  const live = bridged(bridge, 'live from discord', 'Dana');
  await toRelays(rig.urls, live);
  await has('live from discord');
  await toRelays(rig.urls, live);
  await toRelays(rig.urls, earlier[3]);
  await wait(1500);
  texts.push(live.content);
  await verdict('after a live message and a replay of two events on every relay');
  at = 'edit';
  const edit = NT.finalizeEvent({ kind: 42, created_at: live.created_at + 2, tags: [['e', hex, '', 'root'], ['t', 'zdb-bridge'], ['zdb-name', 'Dana'], ['edit', live.id, String(live.created_at)]], content: 'live from discord, edited' }, bridge);
  await toRelays(rig.urls, edit);
  await has('live from discord, edited');
  await wait(1000);
  const after = await listed();
  check('double-ids an edited bridged message is listed once, in its new text', after.rows.filter((r) => r.includes('live from discord')).length === 1, after.rows.filter((r) => r.includes('live from discord')).length + ' rows');
  at = 'reload';
  await member.reload();
  await member.waitForFunction(() => window.appReady === true, null, { timeout: 30000 });
  await has('from discord 5');
  await wait(1500);
  await verdict('after a reload');
  check('double-errors no page error', !rig.errors.length, rig.errors.slice(0, 3).join(' | '));
} catch (e) {
  check('double-run reached the end', false, 'at ' + at + ': ' + String(e && e.message || e).split('\n')[0].slice(0, 400));
} finally {
  await rig?.close();
}
console.log(failed.length ? 'NO_DOUBLE_FAIL ' + failed.length : 'NO_DOUBLE_OK');
process.exit(failed.length ? 1 : 0);
