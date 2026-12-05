import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';

// The size and traffic budget: the same run as measure.mjs, each number held under its ceiling in budget.json.
// A ceiling is raised only on purpose, in a commit that says why. BUDGET_FROM=<measure json> judges a run already made.
const root = new URL('../..', import.meta.url).pathname;
const ceilings = JSON.parse(readFileSync(new URL('./budget.json', import.meta.url), 'utf8'));
const red = process.argv.includes('--red');
const measure = (env) => {
  if (!red && process.env.BUDGET_FROM) return JSON.parse(readFileSync(process.env.BUDGET_FROM, 'utf8')).metrics;
  const out = root + '.ship/budget' + (red ? '-red' : '') + '.json';
  const run = spawnSync(process.execPath, [new URL('./measure.mjs', import.meta.url).pathname], { env: { ...process.env, PARTS: 'size,local', MEASURE_OUT: out, ...env }, encoding: 'utf8', timeout: 480000 });
  if (run.status !== 0) { console.log((run.stdout || '').split('\n').filter((l) => /FAIL/.test(l)).join('\n')); console.log('BUDGET_FAIL the measurement did not finish'); process.exit(1); }
  return JSON.parse(readFileSync(out, 'utf8')).metrics;
};
// The red run reads history the way it was read before comparing, which the joining ceiling has to catch.
const metrics = measure(red ? { MEASURE_NO_COMPARE: '1', WINDOW_MS: '3000' } : {});
const over = [];
for (const [name, most] of Object.entries(ceilings)) {
  if (red && name.startsWith('local.active')) continue;
  const now = metrics[name];
  const ok = typeof now === 'number' && now <= most;
  console.log((ok ? 'ok    ' : 'FAIL  ') + 'budget ' + name + '  ' + now + ' of ' + most);
  if (!ok) over.push(name);
}
if (red) {
  const caught = over.includes('local.join.in');
  console.log(caught ? 'BUDGET_RED_OK 1' : 'BUDGET_RED_FAIL the older way of reading passed the joining ceiling');
  process.exit(caught ? 0 : 1);
}
console.log(over.length ? 'BUDGET_FAIL ' + over.length : 'BUDGET_OK');
process.exit(over.length ? 1 : 0);
