import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { PIN_LINE, pinLine } from './pins.mjs';

const root = fileURLToPath(new URL('../../', import.meta.url));
const read = (rel) => readFileSync(root + rel, 'utf8');
const CDN = 'https://cdn.jsdelivr.net/gh/AnEntrypoint';
const RELATIVE_IMPORT = /(?:\bfrom\s*|\bimport\s*\(\s*|\bimport\s+)['"](\.{1,2}\/[^'"]+)['"]/g;

const fetchBytes = async (url) => {
  for (let attempt = 0; attempt < 5; attempt++) {
    const res = await fetch(url, { signal: AbortSignal.timeout(15000) }).catch(() => null);
    if (res && res.ok) return Buffer.from(await res.arrayBuffer());
    await new Promise((r) => setTimeout(r, 2000));
  }
  throw new Error(`cannot fetch ${url}`);
};

const sri = (bytes) => 'sha384-' + createHash('sha384').update(bytes).digest('base64');

const wireweaveClosure = async (base, entry) => {
  const hashes = {};
  const queue = [new URL(entry, base).href];
  while (queue.length) {
    const batch = queue.splice(0, 8).filter((u) => !(u in hashes));
    await Promise.all(batch.map(async (url) => {
      if (url in hashes) return;
      const bytes = await fetchBytes(url);
      hashes[url] = sri(bytes);
      for (const m of bytes.toString('utf8').matchAll(RELATIVE_IMPORT)) {
        const next = new URL(m[1], url).href;
        if (!(next in hashes)) queue.push(next);
      }
    }));
  }
  return hashes;
};

const designSha = process.argv[2];
const chat = read('docs/nostr-chat/index.html');
const wireweaveSha = process.argv[3] || chat.match(/wireweave@([0-9a-f]{40})/)[1];
if (!/^[0-9a-f]{40}$/.test(designSha || '')) throw new Error('usage: pin.mjs <design sha> [wireweave sha]');

const designJs = `${CDN}/design@${designSha}/dist/247420.js`;
const designCss = `${CDN}/design@${designSha}/dist/247420.css`;
const [jsBytes, cssBytes, wireweave] = await Promise.all([
  fetchBytes(designJs),
  fetchBytes(designCss),
  wireweaveClosure(`${CDN}/wireweave@${wireweaveSha}/src/`, 'index.js'),
]);
const jsHash = sri(jsBytes);
const cssHash = sri(cssBytes);

const integrity = { [designJs]: jsHash, ...wireweave };
const integrityBlock = 'integrity: {\n' + Object.keys(integrity).sort().map((u) => `      '${u}': '${integrity[u]}'`).join(',\n') + '\n    }';

const cssLink = (html) => html.replace(
  /<link rel="stylesheet" href="https:\/\/cdn\.jsdelivr\.net\/gh\/AnEntrypoint\/design@(?:[0-9a-f]{40}|main)\/dist\/247420\.css"[^>]*>/,
  `<link rel="stylesheet" href="${designCss}" integrity="${cssHash}" crossorigin="anonymous">`,
);
const repin = (text) => text
  .replace(/design@(?:[0-9a-f]{40}|main)\//g, `design@${designSha}/`)
  .replace(/wireweave@[0-9a-f]{40}\//g, `wireweave@${wireweaveSha}/`);

const write = (rel, text) => writeFileSync(root + rel, text);

write('docs/nostr-chat/index.html', cssLink(repin(chat)).replace(/integrity: \{[\s\S]*?\n    \}/, () => integrityBlock));
write('docs/index.html', cssLink(repin(read('docs/index.html'))));
write('site/theme.mjs', repin(read('site/theme.mjs'))
  .replace(/const SDK_INTEGRITY = '[^']*';/, `const SDK_INTEGRITY = '${jsHash}';`));

const readme = read('README.md');
if (!PIN_LINE.test(readme)) throw new Error('README.md has no "Current pins" line');
write('README.md', readme.replace(PIN_LINE, () => pinLine(wireweaveSha, designSha)));

console.log(`PIN_OK design=${designSha} wireweave=${wireweaveSha} integrity_entries=${Object.keys(integrity).length}`);
