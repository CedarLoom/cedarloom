// A regression: a configuration's newest suite run against its previous one of the same repository and suite, per risk class on the
// tasks that did not change.
import { escaped } from '@cedarloom/shared/child';
import type { Risk } from '@cedarloom/shared/ranks';
import { labelOf, type Run } from '@cedarloom/watcher/bench-lines';
import { changeOf, PER_SOLVED, shared, valueOf } from './measures.mts';
import { shown } from './report.mts';

// The percent of bench.regression where no config can be read.
export const REGRESSION = 20;
// before and after: the runs' ids. at: when the newer one started. was and now: the measure in each.
export type Regression = { before: string; after: string; at: string; repo: string | null; suite: string; setup: string; risk: Risk | 'unknown'; measure: 'solved' | 'tokensPerSolved' | 'usdPerSolved'; was: number; now: number };

const [SOLVED, TOKENS, , USD] = PER_SOLVED;

// The tries of before and after whose own task content the other side ran too; one without its content is left out.
function unchanged(before: Run[], after: Run[]): [Run[], Run[]] {
  const key = (r: Run) => JSON.stringify([r.task, r.content]), a = new Set(before.map(key)), b = new Set(after.map(key));
  const same = (r: Run) => r.content !== undefined && a.has(key(r)) && b.has(key(r));
  return [before.filter(same), after.filter(same)];
}

export function regressionsOf(all: Run[], percentOf: (repo: string | null) => number): Regression[] {
  const groups = Map.groupBy(all.filter((r) => typeof r.started === 'string'), (r) => JSON.stringify([r.repo?.toLowerCase() ?? null, r.suite, labelOf(r.configuration)]));
  return [...groups.values()].flatMap((lines) => {
    const runs = [...Map.groupBy(lines, (r) => r.started)].toSorted(([x], [y]) => x.localeCompare(y));
    if (runs.length < 2) return [];
    const [[was, older], [at, newer]] = runs.slice(-2) as [[string, Run[]], [string, Run[]]];
    const [before, after] = unchanged(older, newer);
    const { repo, suite, configuration } = newer[0]!, percent = percentOf(repo);
    return [...Map.groupBy(after, (r) => r.risk ?? 'unknown')].flatMap(([risk, tries]) => {
      const [old, own] = shared(before, tries);
      const found = (measure: Regression['measure'], a: number, b: number): Regression => ({ before: was.replace(/\D/g, ''), after: at.replace(/\D/g, ''), at, repo, suite, setup: labelOf(configuration), risk, measure, was: a, now: b });
      const solved = changeOf(SOLVED!, old, own);
      return [
        ...(solved?.separable && solved.difference < 0 ? [found('solved', solved.before, solved.after)] : []),
        ...([['tokensPerSolved', TOKENS!], ['usdPerSolved', USD!]] as const).flatMap(([key, measure]) => {
          const a = valueOf(measure, old)?.value, b = valueOf(measure, own)?.value;
          return a !== undefined && b !== undefined && b > a * (1 + percent / 100) ? [found(key, a, b)] : [];
        }),
      ];
    });
  });
}

const UNITS = { solved: ['solve rate', 'share'], tokensPerSolved: ['tokens per solved task', 'tokens'], usdPerSolved: ['cost per solved task', 'usd'] } as const;
export const regressionLine = (r: Regression): string => {
  const [name, unit] = UNITS[r.measure];
  return `regression: ${escaped(r.suite)} ${escaped(r.setup)}, ${r.risk} risk, on its unchanged tasks: ${name} ${shown(r.was, unit)} to ${shown(r.now, unit)}; all tasks both ran: cedarloom bench diff ${r.before} ${r.after}`;
};
