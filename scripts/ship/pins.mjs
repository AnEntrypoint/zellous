import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../../', import.meta.url));
export const PIN_LINE = /^Current pins .*$/m;

export function pagePin(repo) {
  const found = [...new Set([...readFileSync(root + 'docs/nostr-chat/index.html', 'utf8').matchAll(new RegExp(repo + '@([0-9a-f]{40})', 'g'))].map((m) => m[1]))];
  if (found.length !== 1) throw new Error(repo + ': docs/nostr-chat/index.html has ' + found.length + ' distinct pins');
  return found[0];
}

export const pinLine = (wireweave, design) => `Current pins (written by \`scripts/ship/pin.mjs\` from the app page): wireweave \`${wireweave}\`, design \`${design}\`.`;
