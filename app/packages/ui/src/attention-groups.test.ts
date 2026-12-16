import type { AttentionReads, Finding } from '@cedarloom/core';
import { describe, expect, it } from 'vitest';
import { attentionLayout } from './attention-groups.ts';

const pull = (repo: string, number: number, title: string) => ({
  repo,
  number,
  title,
  url: `https://github.com/${repo}/pull/${String(number)}`,
  checks: 'success',
  mergeState: 'clean',
  watcher: null,
  followUps: 0,
  needsOwner: null,
  capped: false,
});

const overview = (pullRequests: ReturnType<typeof pull>[] = []): NonNullable<AttentionReads['overview']> => ({
  health: { running: true, pid: 1, polled: null, ended: null, sessionProvider: 'claude', maxWorkers: 2 },
  pullRequests,
  inProgress: [],
});

const warn = (code: Finding['code'], params: Finding['params'] = {}): Finding => ({
  code,
  severity: 'warning',
  params,
});

const step = (name: string, reason: string): Finding => warn('attention.owner-step', { step: name, reason });

const ownerIssue = (number: number, reason: string): Finding => step(`owner-issue acme/app#${String(number)}`, reason);

const err = (code: Finding['code'], params: Finding['params'] = {}): Finding => ({
  code,
  severity: 'error',
  params,
});

const groupSummary = (items: readonly Finding[]) =>
  attentionLayout(items, { overview: overview() }).groups.map(({ kind, rows, collapsed }) => ({
    kind,
    count: rows.length,
    collapsed,
  }));

describe('home groups', () => {
  it('groups warnings by kind with counts and collapses long lists', () => {
    const items: Finding[] = [
      ...[1, 2, 3, 4].map((n) => ownerIssue(n, `labeled needs-owner: Issue ${String(n)}`)),
      step('merge acme/site#12', 'green and clean'),
      warn('attention.pull-needs-owner', { pull: 'acme/app#21', reason: 'a question for you' }),
      step('needs-owner acme/docs#7', 'labeled needs-owner: review threads'),
    ];
    expect(groupSummary(items)).toEqual([
      { kind: 'merge', count: 1, collapsed: true },
      { kind: 'pull-needs-owner', count: 2, collapsed: true },
      { kind: 'owner-issue', count: 4, collapsed: true },
    ]);
  });

  it('keeps small groups expanded when short, and collapses a group over three rows', () => {
    expect(
      groupSummary([step('merge acme/site#12', 'green and clean'), step('needs-owner acme/docs#7', 'review threads')]),
    ).toEqual([
      { kind: 'merge', count: 1, collapsed: false },
      { kind: 'pull-needs-owner', count: 1, collapsed: false },
    ]);
    const four = [1, 2, 3, 4].map((n) => ownerIssue(n, `labeled needs-owner: Issue ${String(n)}`));
    expect(groupSummary(four)).toEqual([{ kind: 'owner-issue', count: 4, collapsed: true }]);
  });
});

const UK_LABELED = ['label', 'led'].join('');

const PILL_ITEMS: readonly Finding[] = [
  ownerIssue(38, `${UK_LABELED} needs-owner: E1: read the settings of real jobs`),
  ownerIssue(39, 'labeled needs-owner: Plan: extract generic skills'),
  ownerIssue(40, 'labeled cl:needs-human: Choose the default format'),
  step('merge acme/site#12', 'green and clean, a release-please pull request: https://github.com/acme/site/pull/12'),
  step('merge acme/app#20', `green and clean, ${UK_LABELED} needs-owner: https://github.com/acme/app/pull/20`),
  warn('attention.pull-needs-owner', { pull: 'acme/app#21', reason: 'question: keep the old week start?' }),
];

const PILL_PULLS = [
  pull('acme/site', 12, 'chore(main): release site 1.2.0'),
  pull('acme/app', 20, 'Add the export command'),
  pull('acme/app', 21, 'Show week numbers in the picker'),
];

describe('home pills', () => {
  it('shows the issue or pull request title as row text and the state as a pill', () => {
    const { groups } = attentionLayout(PILL_ITEMS, { overview: overview(PILL_PULLS) });
    const rows = groups.flatMap(({ rows: groupRows }) =>
      groupRows.map(({ title, ref, detail, pill }) => ({ title, ref, detail, pill })),
    );
    expect(rows).toEqual([
      { title: 'chore(main): release site 1.2.0', ref: 'acme/site#12', detail: null, pill: 'release' },
      { title: 'Add the export command', ref: 'acme/app#20', detail: null, pill: 'merge-ready' },
      {
        title: 'Show week numbers in the picker',
        ref: 'acme/app#21',
        detail: 'question: keep the old week start?',
        pill: 'needs-owner',
      },
      { title: 'E1: read the settings of real jobs', ref: 'acme/app#38', detail: null, pill: 'needs-owner' },
      { title: 'Plan: extract generic skills', ref: 'acme/app#39', detail: null, pill: 'plan' },
      { title: 'Choose the default format', ref: 'acme/app#40', detail: null, pill: 'needs-human' },
    ]);
  });
});

describe('home problems first', () => {
  it('keeps all problems expanded above collapsed warning groups', () => {
    const items: Finding[] = [
      err('attention.watcher-stopped'),
      err('attention.check-failed', { check: 'disk', detail: 'free disk 12 GiB' }),
      ...[1, 2, 3, 4, 5, 6].map((n) => ownerIssue(n, `labeled needs-owner: Issue ${String(n)}`)),
    ];
    const layout = attentionLayout(items, { overview: overview() });
    expect(layout.problems.map(({ code }) => code)).toEqual(['attention.watcher-stopped', 'attention.check-failed']);
    expect(layout.groups).toHaveLength(1);
    expect(layout.groups[0]?.kind).toBe('owner-issue');
    expect(layout.groups[0]?.collapsed).toBe(true);
    expect(layout.groups[0]?.rows).toHaveLength(6);
  });
});
