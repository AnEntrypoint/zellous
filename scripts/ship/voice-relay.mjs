import { check, createRig, eventually, failed, redRun, wait } from './term-rig.mjs';
import { hostAddress, startTurnResponder } from './turn-responder.mjs';

// Relay-only calls, by clicks, on local relays and a local relay server: the connections are given relay servers only,
// no signal or presence names this device's own address, sound arrives, and without a relay server the call is not joined.
if (process.argv.includes('--red')) {
  const cases = [
    ['relay-stun', 'with the whole server list handed to a relay-only call, public STUN servers are asked', [['/src/voice.js', 'iceServers: peer.relayOnly ? relayServers() : ICE_SERVERS', 'iceServers: ICE_SERVERS']]],
    ['relay-needs', 'with a call joined without a relay server, it connects directly', [['/src/voice.js', "{ this._emit('removed', { reason: 'relay-server', message: RELAY_ONLY_NEEDS_SERVER }); return; }", '{}'], ['/src/voice.js', 'if (this.forceRelay && !relayServers().length) return;', ''], ['/src/voice.js', 'peer.relayOnly = this.forceRelay;', 'peer.relayOnly = this.forceRelay && relayServers().length > 0;']]],
    ['relay-clear', 'with relay-only never applied, this device\u2019s address is in the signals', [['/src/voice.js', 'this.forceRelay = !!on;', 'this.forceRelay = false;']]],
  ];
  let all = true;
  for (const [expect, name, page] of cases) all = redRun(process.argv[1], { name, env: { TERM_PAGE_MUTATIONS: JSON.stringify(page) }, expect }) && all;
  console.log(all ? 'VOICE_RELAY_RED_OK ' + cases.length : 'VOICE_RELAY_RED_FAIL');
  process.exit(all ? 0 : 1);
}

const OWN = hostAddress();
const RELAYED = '127.0.0.2';
let rig;
let at = 'start';
const turn = await startTurnResponder({ username: 'witness', password: 'passphrase-one', relayIp: RELAYED });
const watchPeers = (page) => page.evaluate(() => {
  window.__made = [];
  if (window.__Peer) return;
  window.__Peer = window.RTCPeerConnection;
  window.RTCPeerConnection = class extends window.__Peer { constructor(config) { super(config); window.__made.push({ config, pc: this }); } };
});
const settings = async (page, act) => {
  await page.locator('.ds-g3-ibtn[aria-label="user settings"]').click({ timeout: 8000 });
  await page.locator('.ds-g3-set-nav p', { hasText: /^Voice & Audio$/ }).first().click({ timeout: 8000 });
  await act();
  await page.keyboard.press('Escape');
  await wait(1000);
};
const relayOnly = (page) => page.getByLabel('Relay-only calls', { exact: true }).first().click({ timeout: 15000 });
const giveServer = async (page) => {
  await page.locator('#vx-turn-list').fill(turn.url + ' witness passphrase-one');
  await page.locator('#vx-turn-save').click();
  await eventually(async () => /Saved/.test(await page.locator('#vx-turn-report').textContent().catch(() => '') || ''), 15000);
};
// Signals are sealed on the relays: what a page puts in them is taken where it hands them to be sealed.
const listen = (page) => page.evaluate(() => {
  const session = window.nostrVoice.session();
  window.__said = [];
  if (session.__listening) return;
  session.__listening = true;
  const publish = session._publishSignal.bind(session);
  session._publishSignal = (to, type, data) => { window.__said.push(JSON.stringify({ type, data, reflexive: session._reflexiveAddrs() })); return publish(to, type, data); };
});
const said = async (pages) => (await Promise.all(pages.map((p) => p.evaluate(() => window.__said)))).flat();
const join = async (page) => {
  await page.locator('.ca-rail-channels a:visible', { hasText: /^General$/ }).first().click({ timeout: 10000 });
  await page.getByRole('button', { name: /^join/i }).first().click({ timeout: 3000 }).catch(() => {});
};
const leave = async (page) => { await page.evaluate(() => window.nostrVoice.disconnect()); await wait(1500); };
const link = (page) => page.evaluate(async () => {
  const peer = [...window.nostrVoice._peers.values()].find((p) => p.pc.connectionState === 'connected');
  if (!peer) return null;
  const stats = await peer.pc.getStats();
  const all = [...stats.values()];
  const pair = all.find((s) => s.type === 'candidate-pair' && s.nominated && s.state === 'succeeded');
  return pair ? { local: stats.get(pair.localCandidateId).candidateType, remote: stats.get(pair.remoteCandidateId).candidateType, rtt: pair.currentRoundTripTime, packets: all.filter((s) => s.type === 'inbound-rtp').reduce((n, s) => n + s.packetsReceived, 0) } : null;
});
const call = async (a, b) => {
  await listen(a);
  await listen(b);
  const started = Date.now();
  await join(a);
  await join(b);
  const up = await eventually(async () => !!(await link(a)) && !!(await link(b)), 40000);
  const ms = Date.now() - started;
  await wait(5000);
  return { up, ms, a: await link(a), b: await link(b) };
};
const voiceRecords = async (since) => {
  const all = (await Promise.all(rig.urls.map((url) => rig.stored(url, { kinds: [30078], since, limit: 1000 })))).flat();
  const of = (head) => [...new Map(all.filter((e) => (e.tags.find((t) => t[0] === 'd')?.[1] || '').startsWith(head)).map((e) => [e.id, e])).values()];
  return { signals: of('zellous-rtc:'), presence: of('zellous-voice:') };
};
const seconds = () => Math.floor(Date.now() / 1000);

try {
  rig = await createRig();
  const owner = await rig.createServer('Quiet line');
  const member = await rig.joinServer((await rig.channelOf(owner)).server);
  for (const page of [owner, member]) { await page.context().grantPermissions(['microphone']); await watchPeers(page); }

  at = 'direct';
  const t0 = seconds();
  const direct = await call(owner, member);
  const open = await voiceRecords(t0);
  const direct0 = await said([owner, member]);
  check('control: a call as it was connects, and what its signals carry names this device\u2019s address, which relays cannot read', direct.up && direct0.join('\n').includes(OWN) && open.signals.length > 0 && !JSON.stringify(open.signals).includes(OWN), 'up ' + direct.up + ', ' + open.signals.length + ' signals');
  await leave(owner); await leave(member);

  at = 'no server';
  await wait(1100);
  const t1 = seconds();
  await settings(owner, async () => {
    await relayOnly(owner);
    if (!process.env.SHOTS) return;
    await owner.setViewportSize({ width: 390, height: 780 });
    await wait(800);
    await owner.getByLabel('Relay-only calls', { exact: true }).first().scrollIntoViewIfNeeded();
    await owner.screenshot({ path: process.env.SHOTS + '/relay-only-phone.png' });
    await owner.setViewportSize({ width: 1440, height: 900 });
    await wait(800);
  });
  await owner.evaluate(() => { window.__made = []; });
  await join(owner);
  const told = await eventually(() => owner.evaluate(() => document.body.innerText.includes('Relay-only calls need a relay server')), 10000);
  await wait(3000);
  const nothing = await owner.evaluate(() => ({ connected: window.state.voiceConnected, made: window.__made.length }));
  const unsent = await voiceRecords(t1);
  const mine = await owner.evaluate(() => window.state.nostrPubkey);
  check('relay-needs without a relay server the call is not joined, saying what to do, and nothing is sent', told && !nothing.connected && nothing.made === 0 && !unsent.signals.concat(unsent.presence).some((e) => e.pubkey === mine), JSON.stringify({ told, ...nothing }));
  await leave(owner);

  at = 'relay';
  await settings(owner, () => giveServer(owner));
  await settings(member, async () => { await giveServer(member); await relayOnly(member); });
  await wait(1100);
  const t2 = seconds();
  for (const page of [owner, member]) await page.evaluate(() => { window.__made = []; });
  const hidden = await call(owner, member);
  check('relay-connects two relay-only people hear each other through the relay server', hidden.up && [hidden.a, hidden.b].every((l) => l && l.local === 'relay' && l.packets > 50) && turn.seen.forwarded > 50, JSON.stringify({ a: hidden.a, b: hidden.b, forwarded: turn.seen.forwarded }));
  const configs = (await Promise.all([owner, member].map((p) => p.evaluate(() => window.__made.filter((m) => m.pc.localDescription || m.pc.remoteDescription).map((m) => ({ policy: m.config.iceTransportPolicy, urls: m.config.iceServers.flatMap((s) => [].concat(s.urls)) })))))).flat();
  check('relay-stun every connection is given the relay server only and may use nothing else', configs.length >= 2 && configs.every((c) => c.policy === 'relay' && c.urls.length && c.urls.every((u) => u.startsWith('turn:'))), JSON.stringify(configs.slice(0, 2)));
  const quiet = await voiceRecords(t2);
  const carried = await said([owner, member]);
  const text = JSON.stringify(quiet) + carried.join('\n');
  const candidates = carried.join('\n').match(/typ [a-z]+/g) || [];
  check('relay-clear nothing a signal carries and no presence record names this device\u2019s address or any direct candidate', quiet.signals.length > 0 && carried.length > 0 && !text.includes(OWN) && candidates.length > 0 && candidates.every((c) => c === 'typ relay') && quiet.presence.every((e) => !(JSON.parse(e.content || '{}').reflexive || []).length), quiet.signals.length + ' signals, ' + carried.length + ' handed to be sealed, candidates ' + [...new Set(candidates)].join(','));
  console.log('measured on this host: connected after ' + direct.ms + ' ms direct and ' + hidden.ms + ' ms relay-only; round trip ' + direct.a?.rtt + ' s direct and ' + hidden.a?.rtt + ' s through a relay server on the same host');
  check('relay-errors no page errors', rig.errors.length === 0, rig.errors.slice(0, 3).join(' | '));
} catch (e) {
  check('relay-run reached the end', false, at + ': ' + String(e && e.message).split('\n').slice(0, 4).join(' / '));
}
console.log(failed.length ? 'VOICE_RELAY_FAIL ' + failed.length : 'VOICE_RELAY_OK');
turn.close();
await rig?.close();
process.exit(failed.length ? 1 : 0);
