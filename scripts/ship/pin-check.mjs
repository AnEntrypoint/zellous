import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { PIN_LINE, pagePin, pinLine } from './pins.mjs';
import { policyMatches } from './csp.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const FILES = ['docs/nostr-chat/index.html', 'docs/index.html', 'site/theme.mjs'];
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
const line = (read('README.md').match(PIN_LINE) || [''])[0];
if (!failed && line !== pinLine(pagePin('wireweave'), pagePin('design'))) { console.log('PIN_FAIL README.md pin line is stale: run node scripts/ship/pin.mjs ' + pagePin('design')); failed = true; }
for (const f of ['README.md', 'AGENTS.md', 'scripts/dev-server.mjs']) {
  const copies = (read(f).replace(PIN_LINE, '').match(/(?:wireweave|design)@[0-9a-f]{40}/g) || []);
  if (copies.length) { console.log('PIN_FAIL ' + f + ' holds its own copy of a pin: ' + copies.join(', ')); failed = true; }
}
const integrity = (read('docs/nostr-chat/index.html').match(/sha384-[A-Za-z0-9+/=]+/g) || []).length;
if (!integrity) { console.log('PIN_FAIL no sha384 integrity values in docs/nostr-chat/index.html'); failed = true; }
if (!policyMatches(read('docs/nostr-chat/index.html'))) { console.log('PIN_FAIL the content security policy does not carry the hash of the import map: run node scripts/ship/pin.mjs ' + pagePin('design')); failed = true; }
console.log(failed ? 'PIN_CHECK_FAILED' : 'PIN_CHECK_OK integrity values=' + integrity);
process.exit(failed ? 1 : 0);
