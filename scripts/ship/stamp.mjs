import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { readImportmap, writeImportmap } from './csp.mjs';

const ZELLOUS = new URL('../..', import.meta.url).pathname;
const PARTS = ['js', 'css', 'vendor'];
const KEPT_AT_LEAST = 6;
const KEPT_AT_MOST = 20;
const KEPT_SECONDS = 24 * 3600;

const git = (...args) => execFileSync('git', args, { cwd: ZELLOUS, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });

export const buildId = (rev) => createHash('sha256').update(git('ls-tree', '-r', rev, '--', ...PARTS.map((p) => 'docs/' + p))).digest('hex').slice(0, 12);

export const recentBuilds = (rev) => {
  const lines = git('log', '--first-parent', '-n', '300', '--format=%H %ct', rev).trim().split('\n').map((l) => l.split(' '));
  const newest = Number(lines[0][1]);
  const kept = new Map();
  for (const [sha, at] of lines) {
    if (kept.size >= KEPT_AT_MOST || (kept.size >= KEPT_AT_LEAST && newest - Number(at) > KEPT_SECONDS)) break;
    const id = buildId(sha);
    if (!kept.has(id)) kept.set(id, sha);
  }
  return kept;
};

const extract = (rev, into) => {
  mkdirSync(into, { recursive: true });
  const tar = execFileSync('git', ['archive', rev, '--', ...PARTS.map((p) => 'docs/' + p)], { cwd: ZELLOUS, maxBuffer: 256 * 1024 * 1024 });
  execFileSync('tar', ['-x', '-C', into, '--strip-components=1'], { input: tar });
};

// A hint for every script a first visit needs, so they are fetched at once instead of one import after another. They
// wait in a template until the page has painted once (js/page/boot.js): sent with the page they share a slow line
// with the styles and nothing is shown for seconds.
export const preloads = (html, list, id, has) => {
  const { map } = readImportmap(html);
  const library = map.imports.wireweave.replace(/index\.js$/, '');
  const hint = (attributes) => '    <link ' + attributes + ' fetchpriority="low">';
  const remote = [map.imports['anentrypoint-design'], ...list.wireweave.map((p) => library + p)]
    .filter((url) => map.integrity?.[url])
    .map((url) => hint('rel="modulepreload" href="' + url + '" integrity="' + map.integrity[url] + '"'));
  const own = (paths, attributes) => paths.filter(has).map((p) => hint(attributes + ' href="../b/' + id + '/' + p + '"'));
  const links = [...own(list.module, 'rel="modulepreload"'), ...own(list.classic, 'rel="preload" as="script"'), ...remote];
  if (!html.includes('<body>')) throw new Error('the page has no body to keep the hints in');
  return { html: html.replace('<body>', () => '<body>\n  <template id="zbHints">\n' + links.join('\n') + '\n  </template>'), count: links.length };
};

const pointAt = (text, id) => text.replace(/(["'])\.\.\/(js|css|vendor)\//g, (all, quote, part) => quote + '../b/' + id + '/' + part + '/');

// GitHub Pages lets every file be cached for ten minutes on its own, so each build's page names its own folder of
// scripts and the folders of recent builds stay deployed: a page of any recent age loads the set it was built with.
export const stamp = (dist, rev) => {
  const builds = recentBuilds(rev);
  const id = buildId(rev);
  rmSync(join(dist, 'b'), { recursive: true, force: true });
  for (const [other, sha] of builds) if (other !== id) extract(sha, join(dist, 'b', other));
  for (const part of PARTS) cpSync(join(dist, part), join(dist, 'b', id, part), { recursive: true });
  const page = join(dist, 'nostr-chat', 'index.html');
  const html = readFileSync(page, 'utf8');
  const moved = writeImportmap(pointAt(html, id), () => JSON.parse(pointAt(JSON.stringify(readImportmap(html).map), id)));
  if (!moved.includes('../b/' + id + '/js/page/main.js')) throw new Error('the page was not pointed at its build');
  const list = JSON.parse(readFileSync(join(ZELLOUS, 'scripts/ship/preload.json'), 'utf8'));
  const hinted = preloads(moved, list, id, (p) => existsSync(join(dist, 'b', id, p)));
  if (hinted.count < 100) throw new Error('only ' + hinted.count + ' scripts could be hinted: run scripts/ship/preload-list.mjs');
  writeFileSync(page, hinted.html);
  return { id, kept: builds.size, hinted: hinted.count };
};

if (process.argv[1] && import.meta.url === new URL('file://' + process.argv[1]).href) {
  const [command = 'dist', rev = 'HEAD'] = process.argv.slice(2);
  if (command === 'id') console.log(buildId(rev));
  else {
    if (!existsSync(join(command, 'nostr-chat', 'index.html'))) throw new Error('no built page in ' + command);
    const done = stamp(command, rev);
    console.log('STAMPED build=' + done.id + ' kept=' + done.kept + ' hinted=' + done.hinted);
  }
}
