import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

// The release the page names, as a tree of its own with the dependencies that release pins: the sibling checkout is
// edited in place while its owner's checks run, so only its git objects are read. Made once a tag and kept.
export const sharesiesAt = (tag, checkout, cache = process.env.SHARESIES_CACHE || path.join(os.homedir(), '.cache', 'zellous-sharesies')) => {
  const commit = execFileSync('git', ['-C', checkout, 'rev-parse', '--verify', tag + '^{commit}'], { encoding: 'utf8' }).trim();
  const dir = path.join(cache, tag + '-' + commit.slice(0, 12));
  if (fs.existsSync(path.join(dir, 'node_modules', '.zellous-ready'))) return dir;
  const made = dir + '.making-' + process.pid;
  fs.rmSync(made, { recursive: true, force: true });
  fs.mkdirSync(made, { recursive: true });
  execFileSync('tar', ['-x', '-C', made], { input: execFileSync('git', ['-C', checkout, 'archive', commit], { maxBuffer: 1 << 28 }) });
  const env = { ...process.env };
  delete env.NPM_CONFIG_PREFIX;
  execFileSync('npm', ['ci', '--no-audit', '--no-fund'], { cwd: made, env, stdio: ['ignore', 'ignore', 'inherit'], timeout: 600000 });
  // A repository of one empty commit, so a witness that prints the revision under test prints the tag.
  execFileSync('git', ['-C', made, 'init', '-q']);
  execFileSync('git', ['-C', made, '-c', 'user.name=witness', '-c', 'user.email=witness@invalid', 'commit', '-q', '--allow-empty', '-m', tag + ' ' + commit]);
  fs.writeFileSync(path.join(made, 'node_modules', '.zellous-ready'), commit + '\n');
  fs.rmSync(dir, { recursive: true, force: true });
  fs.renameSync(made, dir);
  return dir;
};
