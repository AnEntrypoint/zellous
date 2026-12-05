import fs from 'node:fs';

// The processes carrying a run's mark in their environment, whatever became of their parents: each is stopped by its
// own id.
export const marked = (match) => fs.readdirSync('/proc').filter((n) => /^\d+$/.test(n) && Number(n) !== process.pid).flatMap((n) => {
  try {
    const mark = fs.readFileSync('/proc/' + n + '/environ', 'utf8').split('\0').find((v) => v.startsWith('ZL_RUN='));
    if (!mark || !match(mark.slice(7))) return [];
    return [{ pid: Number(n), command: fs.readFileSync('/proc/' + n + '/cmdline', 'utf8').split('\0').join(' ').trim() }];
  } catch { return []; }
});

const pause = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
const signal = (list, name) => { for (const { pid } of list) { try { process.kill(pid, name); } catch {} } };

export const stopMarked = (match) => {
  const found = marked(match).filter((p) => p.command);
  if (!found.length) return found;
  signal(found, 'SIGTERM');
  for (let i = 0; i < 30 && marked(match).some((p) => p.command); i += 1) pause(100);
  signal(marked(match), 'SIGKILL');
  return found;
};
