import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { brotliCompressSync, gzipSync } from 'node:zlib';
import * as esbuild from 'esbuild';
import { readImportmap } from './csp.mjs';
import { buildId } from './build-id.mjs';

const ROOT = new URL('../..', import.meta.url).pathname;
const DOCS = join(ROOT, 'docs');
const PAGE = join(DOCS, 'nostr-chat', 'index.html');
const source = readFileSync(PAGE, 'utf8');
const imports = readImportmap(source).map.imports;
const BRIDGE = 'js/wireweave-bridge.js';

const pinned = (name, url) => {
  const sha = new RegExp('/' + name + '@([0-9a-f]{40})/').exec(url)?.[1];
  if (!sha) throw new Error('the import map does not pin ' + name + ' to a commit');
  const into = join(ROOT, 'node_modules', '.cache', name + '-' + sha);
  if (!existsSync(join(into, 'package.json'))) {
    mkdirSync(into, { recursive: true });
    const git = (...args) => execFileSync('git', ['-C', into, ...args], { stdio: 'inherit' });
    git('init', '-q');
    git('fetch', '-q', '--depth', '1', 'https://github.com/AnEntrypoint/' + name, sha);
    git('checkout', '-q', 'FETCH_HEAD');
  }
  return { sha, dir: into };
};
const design = pinned('design', imports['anentrypoint-design']);
const wireweave = pinned('wireweave', imports.wireweave);

const read = (path) => readFileSync(path, 'utf8');
const docs = (path) => join(DOCS, path);
const inDocs = (path) => relative(DOCS, path).split('\\').join('/');

const ASSETS = {
  marked: { file: docs('vendor/marked-15.0.12.esm.js'), early: true },
  dompurify: { file: docs('vendor/dompurify-3.2.6.es.mjs'), early: true },
  bip39: { file: docs('vendor/bip39-english-2.4.0.mjs') },
  'xterm': { file: docs('vendor/xterm/xterm-6.0.0.mjs') },
  'xterm-fit': { file: docs('vendor/xterm/addon-fit-0.11.0.mjs') },
  'xterm-css': { file: docs('vendor/xterm/xterm-6.0.0.css'), type: 'text/css' },
  rnnoise: { file: docs('vendor/rnnoise/dist/generated/rnnoise-sync.js'), apart: 'noise-filter' },
  'rnnoise-env': { file: docs('js/features/rnnoise-worklet-env.js') },
  'rnnoise-worklet': { file: docs('js/features/rnnoise-worklet.js'), needs: { './rnnoise-worklet-env.js': 'rnnoise-env', '../../vendor/rnnoise/dist/generated/rnnoise-sync.js': 'rnnoise' } },
  'tap-worklet': { file: join(wireweave.dir, 'src/vad/tap-worklet.js'), bundle: true },
  'lane-tap-worklet': { file: join(wireweave.dir, 'src/vad/lane-tap-worklet.js'), bundle: true },
  'lane-worker': { file: join(wireweave.dir, 'src/lane-worker.js'), bundle: true },
};
const assetByFile = new Map(Object.entries(ASSETS).map(([name, asset]) => [asset.file, name]));

const assetText = async (asset) => {
  let text = read(asset.file);
  if (asset.bundle) {
    const built = await esbuild.build({ entryPoints: [asset.file], bundle: true, define: { 'import.meta.url': JSON.stringify('https://held-in-page.invalid/') }, format: 'esm', target: 'es2022', minify: true, legalComments: 'none', write: false });
    text = built.outputFiles[0].text;
  }
  if (asset.needs) {
    for (const [specifier, name] of Object.entries(asset.needs)) {
      const quoted = "'" + specifier + "'";
      if (!text.includes(quoted)) throw new Error(inDocs(asset.file) + ' no longer imports ' + specifier);
      text = text.replace(quoted, () => "'__zb_dep_" + name + "__'");
    }
  } else if (!asset.type && /^\s*(import|export)\b[^\n]*\bfrom\s*['"]\./m.test(text)) {
    throw new Error(inDocs(asset.file) + ' imports a neighbour, which a file held in the page cannot resolve');
  }
  return text;
};

const inert = (id, text, extra = '') => {
  const safe = text.replace(/\r\n?/g, '\n').replace(/<\/script/gi, '<\\/script');
  if (safe.includes('\0') || (safe.includes('<!--') && /<script/i.test(safe))) throw new Error(id + ' cannot be held inside a script element');
  return '<script type="text/plain" id="' + id + '"' + extra + '>' + safe + '</script>';
};

const hashes = new Set();
const script = (text, attributes = '') => {
  if (/<\/script/i.test(text)) throw new Error('an inline script would close its own tag');
  hashes.add("'sha256-" + createHash('sha256').update(text).digest('base64') + "'");
  return '<script' + attributes + '>' + text + '</script>';
};
const classicText = async (code) => (await esbuild.transform(code, { minify: true, target: 'es2022', legalComments: 'none', charset: 'utf8' })).code.replace(/<\/script/gi, '<\\/script');

const apart = Object.entries(ASSETS).filter(([, asset]) => asset.apart).map(([name, asset]) => {
  const bytes = readFileSync(asset.file);
  return { name, bytes, file: asset.apart + '-' + createHash('sha256').update(bytes).digest('hex').slice(0, 12) + '.js' };
});
const served = JSON.stringify(Object.fromEntries(apart.map(({ name, file }) => [name, file])));

const loader = `(function(){var served=${served};var where=function(file){return new URL(file,location.href.split(/[?#]/)[0]).href;};
addEventListener('load',function(){Object.keys(served).forEach(function(name){var link=document.createElement('link');link.rel='modulepreload';link.href=where(served[name]);link.setAttribute('fetchpriority','low');document.head.appendChild(link);});},{once:true});
var urls={};var slot=function(id){var el=document.getElementById(id);if(!el)throw new Error('the page is still loading '+id);return el;};
window.__zbAsset=function(name){if(served[name])return where(served[name]);if(urls[name])return urls[name];var el=slot('zbAsset-'+name);var text=el.textContent.replace(/__zb_dep_([a-z0-9-]+)__/g,function(all,dep){return window.__zbAsset(dep);});urls[name]=URL.createObjectURL(new Blob([text],{type:el.getAttribute('data-type')||'text/javascript'}));return urls[name];};
window.__zbClassic=function(src){var code=slot('zbClassic-'+src).textContent;var s=document.createElement('script');s.textContent=code;document.head.appendChild(s);};})();`;

const mainFile = docs('js/page/main.js');
const main = read(mainFile);
const classicList = /const scripts = \[([\s\S]*?)\];/.exec(main)?.[1].match(/'[^']+'/g)?.map((entry) => entry.slice(1, -1));
if (!classicList || classicList[0] !== BRIDGE) throw new Error('main.js no longer lists its scripts with the bridge first');

const lazyImports = new Set();
const classics = [];
for (const src of classicList.slice(1)) {
  let code = read(docs(src));
  code = code.replace(/\bimport\('(\.[^']+)'\)/g, (all, specifier) => {
    const target = inDocs(resolve(dirname(docs(src)), specifier));
    lazyImports.add(target);
    return "window.__zbImport('" + target + "')";
  });
  if (/\bimport\s*\(/.test(code)) throw new Error(src + ' has an import this build cannot follow');
  classics.push({ src, text: await classicText(code) });
}

const rewriteAssets = (code, file) => {
  const named = [];
  let out = code.replace(/^const (\w+) = new URL\('([^']+)', import\.meta\.url\)\.href;$/gm, (all, name, specifier) => {
    const asset = assetByFile.get(resolve(dirname(file), specifier));
    if (!asset) throw new Error(file + ' loads ' + specifier + ', which this build does not hold');
    named.push([name, asset]);
    return '';
  });
  for (const [name, asset] of named) out = out.replace(new RegExp('\\b' + name + '\\b', 'g'), () => "globalThis.__zbAsset('" + asset + "')");
  out = out.replace(/new URL\('([^']+)', import\.meta\.url\)\.href/g, (all, specifier) => {
    const asset = assetByFile.get(resolve(dirname(file), specifier));
    if (!asset) throw new Error(file + ' loads ' + specifier + ', which this build does not hold');
    return "globalThis.__zbAsset('" + asset + "')";
  });
  if (out.includes('import.meta.url')) throw new Error(file + ' still depends on its own address');
  return out;
};

const rewriteMain = (code) => {
  const base = "const base = new URL('../../', import.meta.url).href;";
  const loadOne = /function loadOne\(src, onDone\) \{[\s\S]*?\n\}\n/;
  if (!code.includes(base) || !loadOne.test(code)) throw new Error('main.js no longer loads its scripts the way this build replaces');
  return code.replace(base, '').replace(loadOne, () => "function loadOne(src, onDone) {\n  const run = src === '" + BRIDGE + "' ? import('../wireweave-bridge.js') : Promise.resolve(window.__zbClassic(src));\n  return run.then(() => onDone && onDone(src));\n}\n");
};

const SDK = [
  "import { createElement, applyDiff } from '" + join(design.dir, 'vendor/webjsx/index.js') + "';",
  "import { mountCommunityApp } from '" + join(design.dir, 'src/community-app.js') + "';",
  "import '" + join(design.dir, 'src/motion-toggle.js') + "';",
  "export { applyTheme } from '" + join(design.dir, 'src/theme.js') + "';",
  "export { configureMarkdownCdn } from '" + join(design.dir, 'src/markdown.js') + "';",
  'export const h = createElement;',
  'export { applyDiff };',
  'export const components = { mountCommunityApp };',
].join('\n');

const plugin = {
  name: 'zellous',
  setup(build) {
    build.onResolve({ filter: /^zellous:/ }, (args) => ({ path: args.path, namespace: 'zellous' }));
    build.onResolve({ filter: /^anentrypoint-design$/ }, () => ({ path: 'zellous:sdk', namespace: 'zellous' }));
    build.onResolve({ filter: /^wireweave$/ }, () => ({ path: join(wireweave.dir, 'src/index.js') }));
    build.onResolve({ filter: /^[@a-z]/ }, (args) => (imports[args.path] ? { path: resolve(dirname(PAGE), imports[args.path]) } : undefined));
    build.onLoad({ filter: /.*/, namespace: 'zellous' }, (args) => {
      if (args.path === 'zellous:sdk') return { contents: SDK, loader: 'js', resolveDir: design.dir };
      if (args.path === 'zellous:lazy') {
        const table = [...lazyImports].map((target) => "'" + target + "': () => import('./" + target + "'),").join('\n');
        return { contents: 'const table = {\n' + table + '\n};\nwindow.__zbImport = (path) => table[path]();', loader: 'js', resolveDir: DOCS };
      }
      if (args.path === 'zellous:entry') return { contents: "import 'zellous:lazy';\nimport './js/page/main.js';", loader: 'js', resolveDir: DOCS };
      return undefined;
    });
    build.onLoad({ filter: /\.m?js$/, namespace: 'file' }, (args) => {
      let code = read(args.path);
      if (args.path === mainFile) code = rewriteMain(code);
      if (code.includes('import.meta.url') && (args.path.startsWith(DOCS + '/js/') || args.path.startsWith(wireweave.dir))) code = rewriteAssets(code, args.path);
      return { contents: code, loader: 'js' };
    });
  },
};

const built = await esbuild.build({ entryPoints: ['zellous:entry'], bundle: true, format: 'esm', target: 'es2022', minify: true, keepNames: true, legalComments: 'none', charset: 'utf8', write: false, plugins: [plugin], logLevel: 'warning' });
const core = built.outputFiles[0].text;

const sheets = [read(join(design.dir, 'dist/247420.css')), ...['css/base.css', 'css/modals.css', 'css/overlays.css'].map((path) => read(docs(path)))];
const css = (await esbuild.transform(sheets.join('\n'), { loader: 'css', minify: true, legalComments: 'none', charset: 'utf8' })).code;
if (/<\/style/i.test(css)) throw new Error('the styles would close their own tag');

const replaceOnce = (text, pattern, value) => {
  if (!pattern.test(text)) throw new Error('the page no longer matches ' + pattern);
  return text.replace(pattern, () => value);
};
const tag = (src) => new RegExp('<script[^>]*src="\\.\\./js/page/' + src + '\\.js"[^>]*></script>');
const inlinePage = async (name) => script(await classicText(read(docs('js/page/' + name + '.js'))));

const held = { early: [], late: [] };
for (const [name, asset] of Object.entries(ASSETS)) if (!asset.apart) held[asset.early ? 'early' : 'late'].push(inert('zbAsset-' + name, await assetText(asset), asset.type ? ' data-type="' + asset.type + '"' : ''));

let page = source;
page = replaceOnce(page, /<script type="importmap">[\s\S]*?<\/script>\s*/, '');
page = replaceOnce(page, tag('theme'), await inlinePage('theme'));
page = replaceOnce(page, tag('globals'), await inlinePage('globals'));
page = replaceOnce(page, /<link rel="stylesheet" href="https:\/\/cdn\.jsdelivr\.net[^>]*>/, '<style>' + css + '</style>');
page = page.replace(/\s*<link rel="stylesheet" href="\.\.\/css\/[^"]+">/g, '');
page = replaceOnce(page, tag('boot'), await inlinePage('boot'));
page = replaceOnce(page, tag('main') , '');
page = replaceOnce(page, tag('start'), '');
const start = await inlinePage('start');
const tail = [script(loader), ...classics.map(({ src, text }) => { hashes.add("'sha256-" + createHash('sha256').update(text).digest('base64') + "'"); return inert('zbClassic-' + src, text); }), ...held.early, script(core, ' type="module" async'), start, ...held.late];
page = replaceOnce(page, /<\/body>/, tail.join('\n') + '\n</body>');

const policy = ["script-src 'self' blob: " + [...hashes].join(' ') + " 'wasm-unsafe-eval'", "worker-src 'self' blob:", "object-src 'none'", "base-uri 'self'"].join('; ');
page = replaceOnce(page, /(<meta http-equiv="Content-Security-Policy" content=")[^"]*(">)/, '<meta http-equiv="Content-Security-Policy" content="' + policy + '">\n  <meta name="zellous-build" content="' + buildId('HEAD') + '">\n  <meta name="zellous-pins" content="design@' + design.sha + ' wireweave@' + wireweave.sha + '">');

const out = join(process.argv[2] || join(ROOT, 'dist'), 'nostr-chat', 'index.html');
mkdirSync(dirname(out), { recursive: true });
writeFileSync(out, page);
for (const { file, bytes } of apart) writeFileSync(join(dirname(out), file), bytes);
const kb = (n) => (n / 1024).toFixed(0) + 'KB';
const late = held.late.join('\n');
console.log('BUNDLED ' + out + ' total=' + kb(Buffer.byteLength(page)) + ' gzip=' + kb(gzipSync(page, { level: 9 }).length) + ' br=' + kb(brotliCompressSync(page).length)
  + ' held_for_later_gzip=' + kb(gzipSync(late, { level: 9 }).length) + apart.map(({ file, bytes }) => ' ' + file + '_gzip=' + kb(gzipSync(bytes, { level: 9 }).length)).join('') + ' core=' + kb(Buffer.byteLength(core)) + ' css=' + kb(Buffer.byteLength(css)) + ' hashes=' + hashes.size);

const landingFile = join(dirname(dirname(out)), 'index.html');
if (existsSync(landingFile)) {
  const landing = read(landingFile);
  const client = /<script type="module">([\s\S]*?)<\/script>/.exec(landing)?.[1];
  if (!client) throw new Error('the landing page no longer has its module script');
  const inlined = await esbuild.build({
    stdin: { contents: client, loader: 'js', resolveDir: design.dir }, bundle: true, format: 'esm', target: 'es2022', minify: true, keepNames: true, legalComments: 'none', charset: 'utf8', write: false,
    plugins: [{ name: 'landing', setup: (build) => build.onResolve({ filter: /^anentrypoint-design$/ }, () => ({ path: join(design.dir, 'dist/247420.js') })) }],
  });
  const code = inlined.outputFiles[0].text.replace(/<\/script/gi, '<\\/script');
  let single = replaceOnce(landing, /<script type="importmap">[\s\S]*?<\/script>\s*/, '');
  single = replaceOnce(single, /<script type="module">[\s\S]*?<\/script>/, '<script type="module">' + code + '</script>');
  writeFileSync(landingFile, single);
  console.log('BUNDLED ' + landingFile + ' total=' + (Buffer.byteLength(single) / 1024).toFixed(0) + 'KB gzip=' + (gzipSync(single, { level: 9 }).length / 1024).toFixed(0) + 'KB');
}
