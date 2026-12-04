import { execFileSync } from 'node:child_process';
import { rmSync } from 'node:fs';
import { check, failed, mutated, redRun, wireweaveDir } from './term-rig.mjs';

const { SHARESIES_TAG } = await import(wireweaveDir + '/src/sharesies-release.js');

if (process.argv.includes('--red')) {
  const stale = mutated(wireweaveDir, [['src/sharesies-release.js', `'${SHARESIES_TAG}'`, "'v2.0.5'"]]);
  const red = redRun(process.argv[1], { name: 'with an older tag printed', env: { WIREWEAVE_DIR: stale }, expect: 'sharesies-tag-latest' });
  rmSync(stale, { recursive: true, force: true });
  console.log(red ? 'SHARESIES_TAG_RED_OK' : 'SHARESIES_TAG_RED_FAILED');
  process.exit(red ? 0 : 1);
}

const listed = execFileSync('git', ['ls-remote', '--tags', '--refs', 'https://github.com/AnEntrypoint/sharesies'], { encoding: 'utf8', timeout: 30000 });
const order = (tag) => tag.slice(1).split('.').map(Number);
const tags = [...listed.matchAll(/refs\/tags\/(v\d+\.\d+\.\d+)$/gm)].map((m) => m[1]).sort((a, b) => { const [x, y] = [order(a), order(b)]; return x[0] - y[0] || x[1] - y[1] || x[2] - y[2]; });
check('sharesies-tag-latest the printed command names the newest sharesies release', tags.length > 0 && tags.at(-1) === SHARESIES_TAG, 'printed ' + SHARESIES_TAG + ', newest ' + (tags.at(-1) ?? 'none listed'));
console.log(failed.length ? 'SHARESIES_TAG_FAILED' : 'SHARESIES_TAG_OK');
process.exit(failed.length ? 1 : 0);
