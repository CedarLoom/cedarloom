// What a run did beside its result, read once it ended: its tokens and list-price dollars per model, the time its tools ran and its
// repeated calls from the usage scan, and the size of its diff.
import { realpathSync } from 'node:fs';
import { git } from '@cedarloom/providers/session/worker';
import type { Run, Spend } from '@cedarloom/watcher/bench-lines';
import { scanRows } from './scanned.mts';
import { type Env, sumOf, usageOf } from './session.mts';

// The calls that start a subagent: its worker works while they run.
const SPAWNS = new Set(['Agent', 'Task', 'spawn_agent', 'wait_agent', 'invoke_subagent', 'task']);

// The facts of the sessions, on any agent, whose working folder is dir or below it, so a reviewer on another CLI counts too: started since
// since, in the run's environment env, priced by the ccusage script at ccusage ('' where none is installed). Throws where the scan
// fails, as with monitor.scripts off. repeats is absent while features.scores is off.
export async function factsOf(dir: string, since: string, wallMs: number, env: Env, ccusage: string): Promise<Pick<Run, 'spend' | 'waitMs' | 'repeats'>> {
  const folder = realpathSync(dir);
  const { usage, tokens } = await scanRows(['--since', since, '--worktree', folder, '--temp', folder, '--ccusage', ccusage, '--spans'], env);
  if (!tokens.length) return {};
  const spend = new Map<string, Spend>();
  for (const row of tokens) {
    const agent = String(row['agent']), model = String(row['model']), key = `${agent}\0${model}`;
    const usd = typeof row['cost_usd'] === 'number' ? row['cost_usd'] : null, was = spend.get(key);
    spend.set(key, was === undefined ? { agent, model, tokens: usageOf(row), usd } : { ...was, tokens: sumOf(was.tokens, usageOf(row)), usd: was.usd === null || usd === null ? null : was.usd + usd });
  }
  const tools = usage.filter((r) => r['kind'] === 'tool'), repeated = tools.filter((r) => typeof r['repeats'] === 'number');
  // Calls that ran side by side count once.
  let waited = 0, until = 0;
  for (const [from, to] of tools.flatMap((r) => (SPAWNS.has(String(r['name'])) ? [] : (r['spans'] ?? []) as [number, number][])).toSorted(([a], [b]) => a - b)) {
    waited += Math.max(0, to - Math.max(from, until));
    until = Math.max(until, to);
  }
  return { spend: [...spend.values()], waitMs: Math.min(wallMs, waited), ...(repeated.length || !tools.length ? { repeats: repeated.reduce((n, r) => n + Number(r['repeats']), 0) } : {}) };
}

// The files and lines the staged diff of clone since start changes; a binary file counts no line.
export function scopeOf(clone: string, start: string): NonNullable<Run['scope']> {
  const rows = git(clone, 'diff', '--cached', '--no-renames', '--numstat', start).split('\n').filter(Boolean).map((line) => line.split('\t'));
  const sum = (at: number) => rows.reduce((n, row) => n + (Number(row[at]) || 0), 0);
  return { files: rows.length, added: sum(0), removed: sum(1) };
}
