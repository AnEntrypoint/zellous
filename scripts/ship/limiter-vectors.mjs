const wireweaveDir = process.env.WIREWEAVE_DIR || new URL('../../../wireweave', import.meta.url).pathname;
const { createPlayLimiter } = await import(wireweaveDir + '/src/soundboard-schema.js');

const RECEIVE = [['A', 0, 'ok'], ['A', 1400, 'cooldown', 1100], ['A', 1500, 'ok'], ['B', 1600, 'ok'], ['A', 4000, 'ok'], ['B', 4100, 'ok'], ['C', 5000, 'ok'], ['A', 6600, 'busy', 3400], ['B', 6700, 'busy', 3300], ['C', 7600, 'busy', 2400], ['D', 8000, 'busy', 2000], ['A', 9900, 'busy', 100], ['D', 10000, 'ok'], ['A', 10001, 'busy', 1499], ['B', 10100, 'busy', 1400]];
const SEND = [['A', 0, 'ok'], ['A', 2400, 'cooldown', 100], ['A', 2500, 'ok']];

const bad = [];
const check = (name, list, judge) => {
  const limiter = createPlayLimiter();
  for (const [who, at, want, wait] of list) {
    const v = judge(limiter, who, at);
    const got = v.ok ? 'ok' : v.reason;
    const okWait = wait === undefined || v.waitMs === wait;
    console.log((got === want && okWait ? 'ok   ' : 'FAIL ') + name + ' ' + who + '@' + at + ' ' + got + (v.ok ? '' : ' wait ' + v.waitMs));
    if (got !== want || !okWait) bad.push(name + ' ' + who + '@' + at);
  }
};
check('receive', RECEIVE, (l, who, at) => l.admit(who, at));
check('send', SEND, (l, who, at) => { const v = l.check(who, at); if (v.ok) l.admit(who, at); return v; });
console.log(bad.length ? 'LIMITER_VECTORS_FAIL ' + bad.length : 'LIMITER_VECTORS_OK');
process.exit(bad.length ? 1 : 0);
