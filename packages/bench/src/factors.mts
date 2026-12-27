// bench report --by: the runs split by what was active in them, or by their model, account or inventory.
import { load } from '@cedarloom/monitor/inventory';
import { escaped } from '@cedarloom/shared/child';
import { counts, type Run } from '@cedarloom/watcher/bench-lines';
import { PER_SOLVED, valueOf } from './measures.mts';
import { shown, table } from './report.mts';

export const BY = ['plugin', 'skill', 'mcp', 'model', 'account', 'inventory'] as const;
export type By = (typeof BY)[number];

// The names of by that run r falls under: a plugin, skill or MCP server by being active in its inventory. None where it was not read.
function namesOf(by: By, r: Run, setupOf: (hash: string) => ReturnType<typeof load> | null): string[] {
  if (by === 'model') return r.models ?? [];
  if (by === 'account') return r.account === null ? [] : [r.account];
  if (by === 'inventory') return r.inventory === undefined ? [] : [r.inventory];
  const setup = r.inventory === undefined ? null : setupOf(r.inventory);
  if (setup === null) return [];
  if (by === 'plugin') return setup.plugins.filter((p) => p.enabled !== false).map((p) => p.name);
  return (by === 'skill' ? setup.skills : setup.mcp_servers).map((i) => i.name);
}

// Per name of by, over all configurations: its tasks and tries that count, then PER_SOLVED with their ranges. A run with several
// names counts under each; (none) holds those under none.
export function factorLines(by: By, runs: Run[], setupOf: (hash: string) => ReturnType<typeof load> | null = inventoryOf()): string[] {
  const groups = new Map<string, Run[]>();
  for (const r of runs.filter(counts)) {
    const names = [...new Set(namesOf(by, r, setupOf))];
    for (const name of names.length ? names : ['(none)']) groups.set(name, [...(groups.get(name) ?? []), r]);
  }
  if (!groups.size) return [];
  const rows = [...groups].toSorted(([a], [b]) => a.localeCompare(b)).map(([name, own]) => [escaped(name), String(new Set(own.map((r) => r.task)).size), String(own.length), ...PER_SOLVED.map((measure) => {
    const v = valueOf(measure, own);
    return v === null ? shown(null, measure.unit) : `${shown(v.value, measure.unit)}${v.low === null ? '' : ` (${shown(v.low, measure.unit)} to ${shown(v.high, measure.unit)})`}`;
  })]);
  return table([[by.toUpperCase(), 'TASKS', 'TRIES', 'SOLVED', 'TOKENS/SOLVED', 'TIME/SOLVED', 'COST/SOLVED'], ...rows]);
}

// Each inventory read once; one that is gone or damaged reads null.
export function inventoryOf(): (hash: string) => ReturnType<typeof load> | null {
  const read = new Map<string, ReturnType<typeof load> | null>();
  return (hash) => {
    if (!read.has(hash)) try { read.set(hash, load(hash)); } catch { read.set(hash, null); }
    return read.get(hash)!;
  };
}
