// bench diff: what changed between two suite runs, and how each configuration's measures moved.
import { diff } from '@cedarloom/monitor/inventory';
import { escaped } from '@cedarloom/shared/child';
import { labelOf, type Run } from '@cedarloom/watcher/bench-lines';
import { inventoryOf } from './factors.mts';
import { changeOf, PER_SOLVED } from './measures.mts';
import { idOf, recordedRun } from './records.mts';
import { shown, table } from './report.mts';
import type { Env } from './session.mts';

// before and after: what each run had, null for nothing.
type Change = { kind: 'inventory' | 'settings' | 'model' | 'rules' | 'plugin' | 'cli'; name: string; before: string | null; after: string | null };
type Measured = { key: string; unit: 'share' | 'tokens' | 'ms' | 'usd'; tasks: number; before: number; after: number; difference: number; low: number; high: number; separable: boolean };
// The document of bench diff --json. added and removed: the configurations of one run alone. setups: those of both, each with what
// changed of it, whether both runs recorded their settings, so those compare too, and its measures on the tasks both ran.
export type Diff = { before: { run: string; suite: string; started: string }; after: { run: string; suite: string; started: string }; added: string[]; removed: string[]; setups: { setup: string; changes: Change[]; settingsRead: boolean; measures: Measured[] }[] };

const joined = (values: (string | null | undefined)[]) => [...new Set(values.flatMap((v) => (v ? [v] : [])))].toSorted().join(', ') || null;

// What differs between the lines before and after of one configuration.
function changesOf(before: Run[], after: Run[], setupOf: ReturnType<typeof inventoryOf>): { changes: Change[]; settingsRead: boolean } {
  const out: Change[] = [];
  const add = (kind: Change['kind'], name: string, a: string | null, b: string | null) => { if (a !== b) out.push({ kind, name, before: a, after: b }); };
  const both = (kind: Change['kind'], name: string, of: (r: Run) => string | null | undefined) => add(kind, name, joined(before.map(of)), joined(after.map(of)));
  both('model', 'model', (r) => r.models?.join('+'));
  both('model', 'reviewers', (r) => r.reviewModels?.join('+'));
  both('rules', 'flow or rules file', (r) => r.texts);
  both('plugin', 'version', (r) => r.plugin.version);
  both('plugin', 'commit', (r) => r.plugin.commit);
  both('cli', 'version', (r) => r.agentVersion);
  // One user config serves all tries of a configuration in a run.
  const [a, b] = [before, after].map((runs) => runs.find((r) => r.userConfig !== undefined)?.userConfig), settingsRead = a !== undefined && b !== undefined;
  if (settingsRead) for (const path of [...new Set([...Object.keys(a), ...Object.keys(b)])].toSorted()) add('settings', path, JSON.stringify(a[path]) ?? null, JSON.stringify(b[path]) ?? null);
  // The newest inventory of each side.
  const [x, y] = [before, after].map((runs) => runs.findLast((r) => r.inventory !== undefined)?.inventory);
  if (x !== y) {
    const [from, to] = [x === undefined ? null : setupOf(x), y === undefined ? null : setupOf(y)];
    if (from === null || to === null) add('inventory', 'hash', x ?? null, y ?? null);
    else {
      const found = diff(from, to), named = (i: { kind: string; name: string; from: string }) => `${i.kind} ${i.name} (${i.from})`;
      for (const i of found.removed) add('inventory', named(i), 'active', null);
      for (const i of found.added) add('inventory', named(i), null, 'active');
      for (const c of found.changed) add('inventory', `${named(c)} ${c.field}`, String(c.before ?? 'none'), String(c.after ?? 'none'));
    }
  }
  return { changes: out, settingsRead };
}

export function diffOf(env: Env, a: string, b: string): Diff {
  // A run's id, or the time it started.
  const [x, y] = [recordedRun(env, idOf(a)), recordedRun(env, idOf(b))];
  const by = (lines: Run[]) => Map.groupBy(lines, (r) => labelOf(r.configuration));
  const [before, after] = [by(x.lines), by(y.lines)], setupOf = inventoryOf();
  const about = ({ summary: { run, suite, started } }: typeof x) => ({ run, suite, started });
  return {
    before: about(x), after: about(y),
    added: [...after.keys()].filter((label) => !before.has(label)), removed: [...before.keys()].filter((label) => !after.has(label)),
    setups: [...after].flatMap(([setup, own]) => {
      const old = before.get(setup);
      return old === undefined ? [] : [{ setup, ...changesOf(old, own, setupOf), measures: PER_SOLVED.flatMap((measure) => {
        const change = changeOf(measure, old, own);
        return change === null ? [] : [{ key: measure.key, unit: measure.unit as Measured['unit'], ...change }];
      }) }];
    }),
  };
}

export function diffLines({ before, after, added, removed, setups }: Diff): string[] {
  return [
    `${escaped(before.suite)} ${before.run} to ${escaped(after.suite)} ${after.run}`,
    ...added.map((s) => `+ configuration ${escaped(s)}`), ...removed.map((s) => `- configuration ${escaped(s)}`),
    ...setups.flatMap(({ setup, changes, settingsRead, measures }) => [
      '', `${escaped(setup)}:`,
      ...(changes.length ? changes.map((c) => `  ${c.kind} ${escaped(c.name)}: ${escaped(c.before ?? 'none')} -> ${escaped(c.after ?? 'none')}`) : settingsRead ? ['  nothing changed'] : []),
      ...(settingsRead ? [] : ['  settings not compared: not recorded in both runs']),
      ...(measures.length
        ? table([['MEASURE', 'BEFORE', 'AFTER', 'CHANGE (95%)', 'TASKS'], ...measures.map((m) => [m.key, shown(m.before, m.unit), shown(m.after, m.unit), `${shown(m.difference, m.unit)} (${shown(m.low, m.unit)} to ${shown(m.high, m.unit)})${m.separable ? '' : ', not separable'}`, String(m.tasks)])]).map((l) => `  ${l}`)
        : ['  no measure: fewer than 2 tasks both ran']),
    ]),
  ];
}
