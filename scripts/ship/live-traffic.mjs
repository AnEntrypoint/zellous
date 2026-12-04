import { NT, check, createRig, eventually, failed, redRun, wait, wireweaveDir } from './term-rig.mjs';

// What an open channel costs upstream while others talk: the subscription requests a second browser sends as messages
// arrive from people it already knows, over three relays on this host, and that reactions and profile changes still
// reach it, both for messages in the first full filter and for ones that arrived afterwards.
if (process.argv.includes('--red')) {
  const results = [
    ['with a known author asked for again on every message', ['/src/chat.js', 'if (this.profiles.has(pubkey) && this._liveAuthors?.has(pubkey)) return;', ''], 'traffic-profiles'],
    ['with the whole reaction filter sent for every message', ['/src/reactions.js', 'const fold = !this._sent || recent.length > REACTION_RECENT_MAX;', 'const fold = true;'], 'traffic-reactions'],
    ['without a subscription for the newest messages', ['/src/reactions.js', "this.pool.subscribe(fold ? 'reactions-live' : 'reactions-recent'", "if (fold) this.pool.subscribe('reactions-live'"], 'traffic-react-new'],
  ].map(([name, change, expect]) => redRun(process.argv[1], { name, env: { TERM_PAGE_MUTATIONS: JSON.stringify([change]) }, expect }));
  console.log(results.every(Boolean) ? 'LIVE_TRAFFIC_RED_OK ' + results.length : 'LIVE_TRAFFIC_RED_FAIL');
  process.exit(results.every(Boolean) ? 0 : 1);
}

const { hexChannelId } = await import(wireweaveDir + '/src/channel-hex.js');
let rig;
let at = 'start';
try {
  rig = await createRig();
  const owner = await rig.createServer('Busy house');
  const ids = await rig.channelOf(owner);
  const hex = await hexChannelId(ids.channel, ids.server);
  const authors = Array.from({ length: 6 }, () => NT.generateSecretKey());
  const send = async (key, kind, tags, content) => {
    const event = NT.finalizeEvent({ kind, created_at: Math.floor(Date.now() / 1000), tags, content }, key);
    await Promise.all(rig.urls.map((u) => rig.publish(u, event)));
    return event;
  };
  at = 'seed';
  for (const [i, k] of authors.entries()) await send(k, 0, [], JSON.stringify({ name: 'talker ' + i }));
  const old = [];
  for (let i = 0; i < 40; i++) old.push(await send(authors[i % 6], 42, [['e', hex, '', 'root']], 'earlier line ' + i));
  at = 'join';
  const member = await rig.joinServer(ids.server);
  const has = (text) => eventually(async () => (await member.getByText(text, { exact: true }).count()) > 0, 20000);
  await has('earlier line 39');
  await member.waitForTimeout(6000);
  await member.evaluate(() => {
    window.__sent = [];
    const real = WebSocket.prototype.send;
    WebSocket.prototype.send = function (data) { window.__sent.push(String(data)); return real.call(this, data); };
  });
  at = 'live';
  const COUNT = 15;
  const fresh = [];
  for (let i = 0; i < COUNT; i++) { fresh.push(await send(authors[i % 6], 42, [['e', hex, '', 'root']], 'fresh line ' + i)); await wait(900); }
  await has('fresh line ' + (COUNT - 1));
  await wait(1500);
  const sent = await member.evaluate(() => window.__sent.filter((f) => f.startsWith('["REQ"')).map((f) => ({ id: JSON.parse(f)[1], bytes: f.length })));
  const of = (re) => sent.filter((f) => re.test(f.id));
  const sum = (list) => list.reduce((n, f) => n + f.bytes, 0);
  console.log('METRIC live-traffic.requests ' + sent.length + ' for ' + COUNT + ' messages on ' + rig.urls.length + ' relays');
  console.log('METRIC live-traffic.requestBytes ' + sum(sent) + ' bytes');
  console.log('METRIC live-traffic.perMessage ' + Math.round(sum(sent) / COUNT) + ' bytes over ' + rig.urls.length + ' relays');
  check('traffic-profiles messages from known authors ask for no profile', of(/^profiles-/).length === 0, of(/^profiles-/).length + ' requests, ' + sum(of(/^profiles-/)) + ' bytes');
  const reacting = of(/^reactions-/);
  const average = reacting.length ? Math.round(sum(reacting) / reacting.length) : 0;
  check('traffic-reactions a new message sends a small reaction filter', reacting.length > 0 && average < 1500, reacting.length + ' requests, ' + average + ' bytes each');
  at = 'react';
  const chip = (event, emoji) => eventually(() => member.evaluate(([id, e]) => window.nostrReactions.getFor(id).some((r) => r.content === e), [event.id, emoji]), 15000);
  await send(authors[1], 7, [['e', fresh[COUNT - 1].id], ['k', '42']], '\u{1F9A6}');
  await send(authors[2], 7, [['e', old[39].id], ['k', '42']], '\u{1F9A1}');
  check('traffic-react-new a reaction to a message that arrived afterwards is shown', await chip(fresh[COUNT - 1], '\u{1F9A6}'));
  check('traffic-react-old a reaction to an earlier message is shown', await chip(old[39], '\u{1F9A1}'));
  at = 'fold';
  for (let i = 0; i < 45; i++) { fresh.push(await send(authors[i % 6], 42, [['e', hex, '', 'root']], 'burst line ' + i)); await wait(120); }
  await has('burst line 44');
  await wait(1500);
  await send(authors[3], 7, [['e', fresh[2].id], ['k', '42']], '\u{1F989}');
  await send(authors[4], 7, [['e', fresh[fresh.length - 1].id], ['k', '42']], '\u{1F987}');
  check('traffic-react-folded reactions still arrive after the recent ones were folded into the full filter', await chip(fresh[2], '\u{1F989}') && await chip(fresh[fresh.length - 1], '\u{1F987}'));
  at = 'rename';
  await wait(1100);
  await send(authors[0], 0, [], JSON.stringify({ name: 'renamed otter' }));
  check('traffic-rename a known author changing their name is seen without being asked for', await eventually(() => member.evaluate((pk) => window.chat.resolveProfile(pk) === 'renamed otter', NT.getPublicKey(authors[0])), 15000));
  check('traffic-errors no page error', !rig.errors.length, rig.errors.slice(0, 3).join(' | '));
} catch (e) {
  check('traffic-run reached the end', false, 'at ' + at + ': ' + String(e && e.message || e).split('\n')[0].slice(0, 400));
} finally {
  await rig?.close();
}
console.log(failed.length ? 'LIVE_TRAFFIC_FAIL ' + failed.length : 'LIVE_TRAFFIC_OK');
process.exit(failed.length ? 1 : 0);
