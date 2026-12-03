import { createHash } from 'node:crypto';

const IMPORTMAP = /<script type="importmap">([\s\S]*?)<\/script>/;
const POLICY = /(<meta http-equiv="Content-Security-Policy" content=")[^"]*(">)/;

export const policyFor = (importmap) => [
  "script-src 'self' https://cdn.jsdelivr.net/gh/AnEntrypoint/ 'sha256-" + createHash('sha256').update(importmap).digest('base64') + "' 'wasm-unsafe-eval'",
  "worker-src 'self' blob:",
  "object-src 'none'",
  "base-uri 'self'",
].join('; ');

export const readImportmap = (html) => {
  const found = html.match(IMPORTMAP);
  if (!found) throw new Error('the page has no import map');
  return { text: found[1], map: JSON.parse(found[1]) };
};

export const writeImportmap = (html, change) => {
  const { map } = readImportmap(html);
  const text = '\n' + JSON.stringify(change(map) || map, null, 2) + '\n';
  if (!POLICY.test(html)) throw new Error('the page has no content security policy');
  return html.replace(IMPORTMAP, () => '<script type="importmap">' + text + '</script>').replace(POLICY, (all, open, close) => open + policyFor(text) + close);
};

export const policyMatches = (html) => (html.match(POLICY) || [''])[0].includes('content="' + policyFor(readImportmap(html).text) + '"');
