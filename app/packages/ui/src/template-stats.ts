import { JOB_TEMPLATE } from '@cedarloom/shared/run-files';
import type { components } from './openapi.d.ts';

type Run = components['schemas']['RunList']['runs'][number];

/** A flow template's ended runs: how many, how many failed, and their mean run time. */
export interface TemplateRow {
  template: string;
  runs: number;
  failureRate: number;
  averageMs: number;
}

/** The ended runs of each flow template, grouped by template name; a run of no flow counts for none. */
export const templateRows = (runs: readonly Run[]): TemplateRow[] => {
  const groups = new Map<string, { failed: boolean; ms: number }[]>();
  for (const { template, startedAt, endedAt, outcome } of runs) {
    if (template == null || template === JOB_TEMPLATE || startedAt === undefined || endedAt == null) continue;
    const ms = Date.parse(endedAt) - Date.parse(startedAt);
    groups.set(template, [...(groups.get(template) ?? []), { failed: outcome === 'failed', ms }]);
  }
  return [...groups].map(([template, ended]) => ({
    template,
    runs: ended.length,
    failureRate: ended.filter(({ failed }) => failed).length / ended.length,
    averageMs: ended.reduce((sum, { ms }) => sum + ms, 0) / ended.length,
  }));
};

export type TemplateColumn = 'template' | 'failure_rate' | 'average' | 'runs';
export type TemplateSort = { column: TemplateColumn; direction: 'asc' | 'desc' };

const KEYS: Record<TemplateColumn, (row: TemplateRow) => string | number> = {
  template: (row) => row.template,
  failure_rate: (row) => row.failureRate,
  average: (row) => row.averageMs,
  runs: (row) => row.runs,
};

/** The rows in the order of the sort column, the template name breaking a tie. */
export const sortedTemplates = (rows: readonly TemplateRow[], { column, direction }: TemplateSort): TemplateRow[] => {
  const key = KEYS[column];
  const sign = direction === 'asc' ? 1 : -1;
  return rows.toSorted((a, b) => {
    const [x, y] = [key(a), key(b)];
    const order = typeof x === 'string' ? x.localeCompare(String(y)) : x - Number(y);
    return sign * order || a.template.localeCompare(b.template);
  });
};
