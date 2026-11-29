import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const FILES = ['docs/nostr-chat/index.html', 'docs/index.html', 'site/theme.mjs', 'scripts/dev-server.mjs', 'README.md', 'AGENTS.md'];
const read = (f) => fs.readFileSync(path.join(root, f), 'utf8');
const shas = (text, repo) => [...new Set([...text.matchAll(new RegExp(repo + '@([0-9a-f]{40})', 'g'))].map((m) => m[1]))];

let failed = false;
for (const repo of ['wireweave', 'design']) {
  const found = new Map();
  for (const f of FILES) for (const sha of shas(read(f), repo)) (found.get(sha) || found.set(sha, []).get(sha)).push(f);
  const page = shas(read('docs/nostr-chat/index.html'), repo);
  if (page.length !== 1) { console.log('PIN_FAIL ' + repo + ': docs/nostr-chat/index.html has ' + page.length + ' distinct pins'); failed = true; continue; }
  for (const [sha, files] of found) if (sha !== page[0]) { console.log('PIN_FAIL ' + repo + '@' + sha + ' in ' + files.join(', ') + ' differs from the page pin ' + page[0]); failed = true; }
  if (!failed) console.log('pin ' + repo + '@' + page[0] + ' in ' + [...found.values()].flat().length + ' file mentions');
}
const integrity = (read('docs/nostr-chat/index.html').match(/sha384-[A-Za-z0-9+/=]+/g) || []).length;
if (!integrity) { console.log('PIN_FAIL no sha384 integrity values in docs/nostr-chat/index.html'); failed = true; }
console.log(failed ? 'PIN_CHECK_FAILED' : 'PIN_CHECK_OK integrity values=' + integrity);
process.exit(failed ? 1 : 0);
