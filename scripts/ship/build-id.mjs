import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';

const ZELLOUS = new URL('../..', import.meta.url).pathname;
const SOURCES = ['docs/nostr-chat', 'docs/js', 'docs/css', 'docs/vendor', 'scripts/ship/bundle.mjs', 'package-lock.json'];

export const buildId = (rev) => createHash('sha256').update(execFileSync('git', ['ls-tree', '-r', rev, '--', ...SOURCES], { cwd: ZELLOUS, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 })).digest('hex').slice(0, 12);

if (process.argv[1] && import.meta.url === new URL('file://' + process.argv[1]).href) console.log(buildId(process.argv[2] || 'HEAD'));
