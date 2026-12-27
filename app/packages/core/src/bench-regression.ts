import type { BenchRunList } from './bench-records.ts';
import type { Finding } from './finding.ts';

/** One attention item per bench regression, naming the two runs `cedarloom bench diff` takes. */
export const benchRegressionItems = (bench: Pick<BenchRunList, 'regressions'> | null): Finding[] =>
  (bench?.regressions ?? []).map(({ before, after, at, repo, suite, setup, risk, measure }) => ({
    code: 'attention.bench-regression',
    severity: 'warning',
    params: { repo, suite, setup, risk, measure, before, after, at },
  }));
