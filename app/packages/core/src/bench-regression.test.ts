import { describe, expect, it } from 'vitest';
import { attentionItems } from './attention.ts';
import { itemEntry } from './attention-entries.ts';

const regression = {
  before: '20261201000000000',
  after: '20261202000000000',
  at: '2026-12-02T00:00:00.000Z',
  repo: 'acme/widget',
  suite: 'core',
  setup: 'claude/opus/high/full',
  risk: 'high',
  measure: 'solved',
  was: 1,
  now: 0,
} as const;

const reads = {
  overview: null,
  setup: null,
  health: null,
  tasks: null,
  steps: null,
  thresholds: null,
  usage: null,
  usageShows: 'used',
  runs: null,
  choices: null,
  kaizen: null,
  marks: null,
} as const;

describe('bench regressions in the Inbox', () => {
  it('are one entry each, which names the diff of the two runs', () => {
    const regressions = [regression, { ...regression, measure: 'usdPerSolved' } as const];
    const items = attentionItems({ ...reads, bench: { regressions } }, Date.parse(regression.at));
    expect(items.map(({ params }) => [params['before'], params['after']])).toEqual([
      ['20261201000000000', '20261202000000000'],
      ['20261201000000000', '20261202000000000'],
    ]);
    expect(items.map((item) => itemEntry(item, reads))).toEqual([
      { id: 'bench-regression:20261202000000000/claude/opus/high/full/high/solved', event: regression.at },
      { id: 'bench-regression:20261202000000000/claude/opus/high/full/high/usdPerSolved', event: regression.at },
    ]);
  });
});
