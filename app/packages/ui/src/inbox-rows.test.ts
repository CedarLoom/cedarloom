import type { AttentionReads, Finding } from '@cedarloom/core';
import { expect, it } from 'vitest';
import { attentionLayout } from './attention-groups.ts';
import { byOwner, inboxRows } from './inbox-rows.ts';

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
  marks: null,
};

const warn = (code: Finding['code'], params: Finding['params']): Finding => ({ code, severity: 'warning', params });
const issue = (ref: string): Finding =>
  warn('attention.owner-step', { step: `owner-issue ${ref}`, reason: `labeled needs-owner: Issue ${ref}` });

it('groups the rows by owner and repository, oldest first, and keeps a problem of no repository apart', () => {
  const items: Finding[] = [
    { code: 'attention.watcher-stopped', severity: 'error', params: {} },
    issue('zeta/app#9'),
    issue('acme/site#3'),
    issue('acme/app#12'),
    issue('acme/app#4'),
    warn('attention.pull-needs-owner', { pull: 'acme/app#20', reason: 'a question' }),
  ];
  const rows = inboxRows(attentionLayout(items, { overview: null }), EMPTY_READS);
  expect(rows.filter(({ repo }) => repo === null).map(({ group }) => group)).toEqual(['problems']);
  expect(
    byOwner(rows, 'oldest').map(({ owner, count, repos }) => ({
      owner,
      count,
      repos: repos.map(({ repo, rows: kept }) => [repo, ...kept.map(({ number }) => number)]),
    })),
  ).toEqual([
    {
      owner: 'acme',
      count: 4,
      repos: [
        ['acme/app', 4, 12, 20],
        ['acme/site', 3],
      ],
    },
    { owner: 'zeta', count: 1, repos: [['zeta/app', 9]] },
  ]);
  expect(byOwner(rows, 'newest')[0]?.repos[0]?.rows.map(({ number }) => number)).toEqual([20, 12, 4]);
});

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
  const kept = byOwner(rows, 'oldest')[0]?.repos[0]?.rows ?? [];
  expect(kept.map(({ number, time }) => ({ number, time }))).toEqual([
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
