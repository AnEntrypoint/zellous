import { execFileSync } from 'node:child_process';
import { rmSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { check, failed, mutated, redRun, wireweaveDir } from './term-rig.mjs';

const { SHARESIES_TAG, SHARESIES_SHA256, SHARESIES_FILE_URL } = await import(wireweaveDir + '/src/sharesies-release.js');

if (process.argv.includes('--red')) {
  const cases = [['with an older tag printed', `'${SHARESIES_TAG}'`, "'v2.0.9'", 'sharesies-tag-latest'], ['with another sum printed', SHARESIES_SHA256, '0'.repeat(64), 'sharesies-sum']];
  const red = cases.map(([name, from, to, expect]) => {
    const stale = mutated(wireweaveDir, [['src/sharesies-release.js', from, to]]);
    const seen = redRun(process.argv[1], { name, env: { WIREWEAVE_DIR: stale }, expect });
    rmSync(stale, { recursive: true, force: true });
    return seen;
  }).every(Boolean);
  console.log(red ? 'SHARESIES_TAG_RED_OK' : 'SHARESIES_TAG_RED_FAILED');
  process.exit(red ? 0 : 1);
}

const listed = execFileSync('git', ['ls-remote', '--tags', '--refs', 'https://github.com/AnEntrypoint/sharesies'], { encoding: 'utf8', timeout: 30000 });
const order = (tag) => tag.slice(1).split('.').map(Number);
const tags = [...listed.matchAll(/refs\/tags\/(v\d+\.\d+\.\d+)$/gm)].map((m) => m[1]).sort((a, b) => { const [x, y] = [order(a), order(b)]; return x[0] - y[0] || x[1] - y[1] || x[2] - y[2]; });
check('sharesies-tag-latest the printed command names the newest sharesies release', tags.length > 0 && tags.at(-1) === SHARESIES_TAG, 'printed ' + SHARESIES_TAG + ', newest ' + (tags.at(-1) ?? 'none listed'));
let got = '';
try {
  const answer = await fetch(SHARESIES_FILE_URL, { signal: AbortSignal.timeout(90000) });
  got = answer.ok ? createHash('sha256').update(Buffer.from(await answer.arrayBuffer())).digest('hex') : 'HTTP ' + answer.status;
} catch (e) { got = e.name; }
check('sharesies-sum the printed sum is that of the release file the printed command fetches', got === SHARESIES_SHA256, 'printed ' + SHARESIES_SHA256.slice(0, 16) + ', fetched ' + got.slice(0, 16));
console.log(failed.length ? 'SHARESIES_TAG_FAILED' : 'SHARESIES_TAG_OK');
process.exit(failed.length ? 1 : 0);
