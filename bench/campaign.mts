// Runs every task under bench/tasks/ in every arm for each pass, skipping runs already in results.jsonl, so a stopped campaign resumes.
// Usage: node bench/campaign.mts --model <m> --passes <n> [--effort e] [--arms a,b] [--timeout-min n] [--out folder] [--stop-at pct] [--max-runs n]
import { execFileSync, spawnSync } from 'node:child_process';
import { readdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { usageOf } from '../plugins/cedarloom/skills/coordinate/account-usage.mts';
import { BENCH, childEnv, options, parseArms, program, readResults, readTask, whole } from './lib.mts';

const HELP = `node bench/campaign.mts --model <m> --passes <n> [options]
  --effort       the effort of every arm (default high)
  --arms         comma list of vanilla, rules, minimal, full (default all four)
  --timeout-min  minutes each arm may run (default 45)
  --out          the results folder (default bench/runs)
  --stop-at      stop before the next run when the active cswap account is at or above this percentage (default 80)
  --max-runs     without cswap, stop after this many runs (default 20)`;

// Why the campaign stops before the next run, or null to go on: the active account's 5-hour or 7-day window, whichever is higher.
function usageStop(stopAt: number): { stop: string | null; metered: boolean } {
  const cswap = program('cswap');
  // The stop reads the windows alone, so cswap's switch lines (its config) do not matter here.
  const usage = usageOf('auto', () => (cswap ? { list: execFileSync(cswap, ['list', '--json'], { encoding: 'utf8', timeout: 5_000, killSignal: 'SIGKILL', env: childEnv(), windowsHide: true }), config: null } : null));
  if (usage.state === 'off') return { stop: null, metered: false };
  if (usage.state === 'unknown') return { stop: `usage unknown: ${usage.why}`, metered: true };
  const active = usage.accounts.find((a) => a.active);
  if (!active?.five || !active.seven) return { stop: 'usage unknown: no active account with both windows', metered: true };
  const pct = Math.max(active.five.pct, active.seven.pct);
  return { stop: pct >= stopAt ? `account ${active.number} is at ${pct}%, at or above --stop-at ${stopAt}` : null, metered: true };
}

function main(argv: string[]) {
  const { values: v, set } = options(argv, { model: undefined, passes: undefined, effort: 'high', arms: undefined, 'timeout-min': '45', out: join(BENCH, 'runs'), 'stop-at': '80', 'max-runs': '20' }, ['help']);
  if (set.has('help')) return console.log(HELP);
  if (!v['model']) throw new Error('--model is required (--help)');
  const passes = whole('passes', v['passes']), stopAt = whole('stop-at', v['stop-at']), maxRuns = whole('max-runs', v['max-runs']);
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
      const { stop, metered } = usageStop(stopAt);
      if (stop) return console.log(`campaign stopped: ${stop}`);
      if (!metered) {
        if (runs >= maxRuns) return console.log(`campaign stopped: ${runs} runs, --max-runs ${maxRuns} (no cswap)`);
        missing = missing.slice(0, maxRuns - runs);
      }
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
