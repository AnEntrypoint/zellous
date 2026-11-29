import { createHash } from 'node:crypto';
import { readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../../', import.meta.url));
const vendorDir = join(root, 'docs', 'vendor');
const manifestPath = join(root, 'scripts', 'ship', 'vendor.sha256');

const walk = (dir) => readdirSync(dir).flatMap((name) => {
  const full = join(dir, name);
  return statSync(full).isDirectory() ? walk(full) : [full];
});

const digest = (file) => createHash('sha256').update(readFileSync(file)).digest('hex');

export const computeManifest = () => walk(vendorDir)
  .map((file) => `${digest(file)}  ${relative(vendorDir, file)}`)
  .sort((a, b) => a.slice(66).localeCompare(b.slice(66)))
  .join('\n') + '\n';

export const writeManifest = () => writeFileSync(manifestPath, computeManifest());

export const checkManifest = () => {
  const recorded = new Map(readFileSync(manifestPath, 'utf8').trim().split('\n').map((line) => [line.slice(66), line.slice(0, 64)]));
  const actual = new Map(computeManifest().trim().split('\n').map((line) => [line.slice(66), line.slice(0, 64)]));
  const problems = [];
  for (const [name, sum] of actual) {
    if (!recorded.has(name)) problems.push(`not in manifest: ${name}`);
    else if (recorded.get(name) !== sum) problems.push(`hash mismatch: ${name}`);
  }
  for (const name of recorded.keys()) if (!actual.has(name)) problems.push(`missing from docs/vendor: ${name}`);
  return problems;
};

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  if (process.argv[2] === 'write') {
    writeManifest();
    console.log('VENDOR_MANIFEST_WRITTEN');
  } else {
    const problems = checkManifest();
    if (problems.length) {
      console.log(problems.join('\n'));
      process.exit(1);
    }
    console.log('VENDOR_OK');
  }
}
