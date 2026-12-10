// Runs every task under bench/tasks/ in every arm for each pass, skipping runs already in results.jsonl, so a stopped campaign resumes.
// Usage: node bench/campaign.mts --model <m> --passes <n> [--effort e] [--arms a,b] [--timeout-min n] [--out folder] [--max-runs n]
import { spawnSync } from 'node:child_process';
import { readdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { readUsage } from '../plugins/cedarloom/skills/coordinate/host-usage.mts';
import { BENCH, lineStop, options, parseArms, program, readResults, readTask, whole } from './lib.mts';

const HELP = `node bench/campaign.mts --model <m> --passes <n> [options]
  --effort       the effort of every arm (default high)
  --arms         comma list of vanilla, rules, minimal, full (default all four)
  --timeout-min  minutes each arm may run (default 45)
  --out          the results folder (default bench/runs)
  --max-runs     stop after this many runs (default 20)`;

// Why the campaign stops before the next run, or null to go on: the active cswap account at a usage line; without cswap, null.
function usageStop(): string | null {
  if (!program('cswap')) return null;
  const [usage] = readUsage(['claude']);
  if (!usage || usage.state === 'unknown') return `usage unknown: ${usage?.why ?? 'no reading'}`;
  const active = usage.accounts.find((a) => a.active);
  if (!active?.five || !active.seven || !active.lines) return 'usage unknown: no active account with both windows and its lines';
  return lineStop(active.id, active.five, active.seven, active.lines);
}

function main(argv: string[]) {
  const { values: v, set } = options(argv, { model: undefined, passes: undefined, effort: 'high', arms: undefined, 'timeout-min': '45', out: join(BENCH, 'runs'), 'max-runs': '20' }, ['help']);
  if (set.has('help')) return console.log(HELP);
  if (!v['model']) throw new Error('--model is required (--help)');
  const passes = whole('passes', v['passes']), maxRuns = whole('max-runs', v['max-runs']);
  whole('timeout-min', v['timeout-min']);
  const arms = parseArms(v['arms']), out = resolve(v['out'] as string);
  const tasks = readdirSync(join(BENCH, 'tasks'), { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => readTask(d.name)).sort((a, b) => (a.id < b.id ? -1 : 1));
  let runs = 0;
  for (let pass = 1; pass <= passes; pass++) {
    for (const task of tasks) {
      // A run whose transcript check could not run (invalid null) counts for nothing in the summary, so it runs again.
      const done = new Set(readResults(join(out, 'results.jsonl')).filter((r) => r.task === task.id && r.model === v['model'] && r.effort === v['effort'] && r.pass === pass && r.invalid !== null).map((r) => r.arm));
      let missing = arms.filter((a) => !done.has(a));
      if (!missing.length) continue;
      if (runs >= maxRuns) return console.log(`campaign stopped: ${runs} runs, --max-runs ${maxRuns}`);
      const stop = usageStop();
      if (stop) return console.log(`campaign stopped: ${stop}`);
      missing = missing.slice(0, maxRuns - runs);
      const r = spawnSync(process.execPath, [join(BENCH, 'run.mts'), task.dir, '--arms', missing.join(','), '--model', v['model'], '--effort', v['effort'] as string, '--pass', String(pass), '--timeout-min', v['timeout-min'] as string, '--out', out], { stdio: 'inherit', windowsHide: true });
      if (r.status !== 0) throw new Error(`run.mts ${task.id} pass ${pass} exited ${r.status ?? r.signal}`);
      runs += missing.length;
    }
  }
  console.log(`campaign done: ${runs} runs`);
}

try {
  main(process.argv.slice(2));
} catch (e) {
  console.error(`campaign: ${(e as Error).message}`);
  process.exitCode = 1;
}
