import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

// The page is pushed and deployed by every commit, the library only when its pin moves: a name the page takes from the
// library must exist in the pinned commit, or the deployed page throws where the checkout works.
const root = new URL('../../', import.meta.url).pathname;
const library = process.env.WIREWEAVE_DIR || join(root, '..', 'wireweave');
const pin = process.env.PIN || (readFileSync(join(root, 'docs/nostr-chat/index.html'), 'utf8').match(/wireweave@([0-9a-f]{40})/) || [])[1];
if (!pin) { console.log('PIN_EXPORTS_FAIL no wireweave pin in the page'); process.exit(1); }
const out = mkdtempSync(join(tmpdir(), 'pin-exports-'));
let missing = [];
let used = 0;
try {
  execFileSync('tar', ['-x', '-C', out], { input: execFileSync('git', ['-C', library, 'archive', pin, 'src', 'package.json'], { maxBuffer: 1 << 28 }) });
  symlinkSync(join(library, 'node_modules'), join(out, 'node_modules'));
  const pinned = await import(pathToFileURL(join(out, 'src', 'index.js')).href);
  for (const name of readdirSync(join(root, 'docs/js'), { recursive: true }).filter((n) => String(n).endsWith('.js'))) {
    const text = readFileSync(join(root, 'docs/js', String(name)), 'utf8');
    const wanted = [];
    if (/__zellous\.capabilities\b/.test(text) || /\bcaps\b/.test(text)) for (const [, key] of text.matchAll(/\bcaps(?:\(\))?\.([A-Za-z_][A-Za-z0-9_]*)/g)) wanted.push(['capabilities', key]);
    if (/wireweave-bridge\.js$/.test(String(name))) for (const [, key] of text.matchAll(/\bmod\.([A-Za-z_][A-Za-z0-9_]*)/g)) wanted.push(['', key]);
    for (const [space, key] of wanted) {
      used++;
      const home = space ? pinned[space] : pinned;
      if (!home || !(key in home)) missing.push(name + ' uses ' + (space ? space + '.' : '') + key);
    }
  }
} finally { rmSync(out, { recursive: true, force: true }); }
missing = [...new Set(missing)];
for (const line of missing) console.log('missing in ' + pin.slice(0, 7) + ': ' + line);
console.log(missing.length || !used ? 'PIN_EXPORTS_FAIL ' + missing.length : 'PIN_EXPORTS_OK ' + used + ' uses');
process.exit(missing.length || !used ? 1 : 0);
