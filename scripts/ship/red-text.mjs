import fs from 'node:fs';
import path from 'node:path';

// A red check removes a safeguard by its text. When the line changes, the check stops testing anything until it is run.
const here = path.dirname(new URL(import.meta.url).pathname);
const zellous = path.resolve(here, '../..');
const roots = [path.join(zellous, 'docs/js'), process.env.WIREWEAVE_DIR || path.join(zellous, '../wireweave'), process.env.SHARESIES_HOST_DIR || path.join(zellous, '../sharesies')];
const PAIR = /\[\s*('\/?(?:src|features|adapter|bridge|modules|legacy|ui|page)\/[^'\n]*\.js')\s*,\s*('(?:[^'\\\n]|\\.)*'|"(?:[^"\\\n]|\\.)*")\s*,/g;
const literal = (quoted) => Function('return ' + quoted)();
let missing = 0;
let seen = 0;
for (const name of fs.readdirSync(here).filter((n) => n.endsWith('.mjs'))) {
  for (const [, file, from] of fs.readFileSync(path.join(here, name), 'utf8').matchAll(PAIR)) {
    const rel = literal(file).replace(/^\//, '');
    const found = roots.map((root) => path.join(root, rel)).filter((p) => fs.existsSync(p));
    if (!found.length || !literal(from)) continue;
    seen += 1;
    if (!found.some((p) => fs.readFileSync(p, 'utf8').includes(literal(from)))) { missing += 1; console.log(name + ': ' + rel + ' no longer holds: ' + literal(from).slice(0, 100)); }
  }
}
console.log(missing ? 'RED_TEXT_FAIL ' + missing : 'RED_TEXT_OK ' + seen);
process.exit(missing ? 1 : 0);
