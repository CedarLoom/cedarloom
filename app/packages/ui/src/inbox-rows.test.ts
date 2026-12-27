import type { AttentionReads, Finding } from '@cedarloom/core';
import { expect, it } from 'vitest';
import { attentionLayout } from './attention-groups.ts';
import { byAge, inboxRows } from './inbox-rows.ts';

const EMPTY_READS: AttentionReads = {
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
  bench: null,
  marks: null,
};

const warn = (code: Finding['code'], params: Finding['params']): Finding => ({ code, severity: 'warning', params });
const issue = (ref: string): Finding =>
  warn('attention.owner-step', { step: `owner-issue ${ref}`, reason: `labeled needs-owner: Issue ${ref}` });

it('extracts repository, number and start time for capped jobs and places unnumbered rows after numbered ones', () => {
  const items: Finding[] = [
    warn('attention.owner-step', { step: 'rulesets acme/app', reason: 'enable rulesets' }),
    issue('acme/app#4'),
    warn('attention.job-capped', { job: 'job-2', at: 'acme/app #15 #16' }),
  ];
  const reads: AttentionReads = {
    ...EMPTY_READS,
    overview: {
      health: {
        running: true,
        pid: 1,
        polled: '2026-11-19T05:00:00.000Z',
        began: null,
        beat: null,
        ended: null,
        sessionProvider: 'claude',
        maxWorkers: 2,
      },
      pullRequests: [],
      inProgress: [
        {
          kind: 'issue',
          repo: 'acme/app',
          numbers: [15, 16],
          titles: ['a', 'b'],
          sessionProvider: 'claude',
          started: '2026-11-19T04:00:00.000Z',
          status: 'capped',
          job: 'job-2',
          metrics: {},
          lastOutput: null,
        },
      ],
    },
  };
  const rows = inboxRows(attentionLayout(items, reads), reads);
  expect(rows.toSorted(byAge('oldest')).map(({ number, time }) => ({ number, time }))).toEqual([
    { number: 15, time: '2026-11-19T04:00:00.000Z' },
    { number: 4, time: null },
    { number: null, time: null },
  ]);
});

it('extracts the repository from ruleset checks', () => {
  const items: Finding[] = [warn('attention.check-warned', { check: 'ruleset:acme/docs', detail: 'no ruleset' })];
  const rows = inboxRows(attentionLayout(items, EMPTY_READS), EMPTY_READS);
  expect(rows[0]).toMatchObject({ repo: 'acme/docs', number: null });
});

it('extracts the repository from the health checks of a repository', () => {
  const items = ['branch-red:acme/docs', 'release-pr:acme/app', 'cpu-busy'].map(
    (check): Finding => ({
      code: 'attention.health',
      severity: 'error',
      params: { check, value: '3', threshold: 'green' },
    }),
  );
  const rows = inboxRows(attentionLayout(items, EMPTY_READS), EMPTY_READS);
  expect(rows.map(({ repo }) => repo)).toEqual(['acme/docs', 'acme/app', null]);
});
