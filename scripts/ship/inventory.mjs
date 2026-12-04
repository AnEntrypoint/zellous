import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';

// The feature inventory of the maturity pass may grow and never shrink: every witness it names exists, and no feature id
// that any committed version of the note held is missing.
const root = new URL('../..', import.meta.url).pathname;
const note = 'docs/notes/maturity-2026-12-04.md';
const rows = (text) => text.split('\n').filter((l) => /^\| F\d+ \|/.test(l)).map((l) => { const [, id, feature, witnesses] = l.split('|').map((c) => c.trim()); return { id, feature, witnesses }; });
const now = rows(process.argv.includes('--red') ? readFileSync(root + note, 'utf8').replace(/^\| F01 \|.*\n/m, '').replace('`key-protect`', '`no-such-witness`') : readFileSync(root + note, 'utf8'));
const git = (...args) => execFileSync('git', ['-C', root, ...args], { encoding: 'utf8', maxBuffer: 1 << 26 });
const held = new Set(rows(readFileSync(root + note, 'utf8')).map((r) => r.id));
for (const commit of git('log', '--format=%H', '--', note).split('\n').filter(Boolean)) for (const r of rows(git('show', commit + ':' + note))) held.add(r.id);
const missing = [...held].filter((id) => !now.some((r) => r.id === id));
const gone = now.flatMap((r) => [...r.witnesses.matchAll(/`([a-z0-9-]+)`/g)].map((m) => m[1]).filter((w) => !existsSync(root + 'scripts/ship/' + w + '.mjs')).map((w) => r.id + ' ' + w));
const bare = now.filter((r) => !/`[a-z0-9-]+`/.test(r.witnesses) && !r.witnesses.startsWith('Gap')).map((r) => r.id);
console.log((missing.length ? 'FAIL  ' : 'ok    ') + 'inventory-kept every feature once listed is still listed  ' + (missing.join(' ') || held.size + ' features'));
console.log((gone.length || bare.length ? 'FAIL  ' : 'ok    ') + 'inventory-witnessed every named witness exists  ' + [...gone, ...bare].join(', '));
console.log('gaps ' + now.filter((r) => r.witnesses.startsWith('Gap')).map((r) => r.id).join(' '));
const bad = missing.length + gone.length + bare.length;
if (process.argv.includes('--red')) { const caught = missing.includes('F01') && gone.includes('F02 no-such-witness'); console.log(caught ? 'INVENTORY_RED_OK' : 'INVENTORY_RED_FAIL'); process.exit(caught ? 0 : 1); }
console.log(bad ? 'INVENTORY_FAIL ' + bad : 'INVENTORY_OK');
process.exit(bad ? 1 : 0);
