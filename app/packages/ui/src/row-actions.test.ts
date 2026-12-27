import type { AttentionReads, Finding } from '@cedarloom/core';
import { describe, expect, it } from 'vitest';
import { githubPages } from './fixtures/pages.ts';
import { linksOf } from './github-page.ts';
import type { components } from './openapi.d.ts';
import {
  attentionFix as attentionFixOf,
  checkFix as checkFixOf,
  configRowFix,
  ownerStepFix as ownerStepFixOf,
  pullFix,
} from './row-actions.ts';

type Pull = components['schemas']['WatcherOverview']['pullRequests'][number];

const pullOf = (overrides: Partial<Pull> = {}): Pull => ({
  repo: 'acme/site',
  number: 12,
  title: 'Ship the change',
  url: 'https://github.com/acme/site/pull/12',
  checks: 'pending',
  botChecks: [],
  mergeState: 'blocked',
  review: null,
  watcher: null,
  followUps: 0,
  needsOwner: null,
  capped: false,
  ...overrides,
});

const emptyReads: Pick<AttentionReads, 'overview' | 'steps'> = { overview: null, steps: null };
const links = linksOf(githubPages('acme/site', 'acme/docs'));
const checkFix = (check: Parameters<typeof checkFixOf>[0]) => checkFixOf(check, links);
const ownerStepFix = (step: Parameters<typeof ownerStepFixOf>[0]) => ownerStepFixOf(step, links);
const attentionFix = (item: Finding, reads: Parameters<typeof attentionFixOf>[1]) => attentionFixOf(item, reads, links);

describe('actions cli fix', () => {
  it('maps CLI-fixable warnings and rows to allowlisted cedarloom CLI commands', () => {
    expect(checkFix({ id: 'plugin', status: 'warn', detail: 'cedarloom 0.40.0; 0.41.0 available' })).toEqual({
      kind: 'update',
    });
    expect(checkFix({ id: 'watcher', status: 'fail', detail: 'watcher stopped' })).toEqual({
      kind: 'cli',
      fix: { kind: 'watcher-start' },
      label: 'start',
    });
    expect(
      configRowFix({
        agent: 'claude-code',
        key: 'features.monitor',
        suggested: false,
        actual: true,
        state: 'differs',
        fix: 'cedarloom config set features.monitor false',
      }),
    ).toEqual({
      kind: 'cli',
      fix: { kind: 'config-set', key: 'features.monitor', value: 'false' },
      label: 'apply',
    });
    expect(pullFix(pullOf({ capped: true }))).toEqual({
      kind: 'cli',
      fix: { kind: 'cap-double', task: 'acme/site#12' },
      label: 'cap',
    });
    expect(
      attentionFix({ code: 'attention.poll-stale', severity: 'error', params: { minutes: 12, limit: 10 } }, emptyReads),
    ).toEqual({
      kind: 'cli',
      fix: { kind: 'watcher-poll' },
      label: 'poll',
    });
    expect(
      ownerStepFix({ kind: 'watcher', target: '', reason: 'watcher stopped', command: ['cedarloom', 'start'] }),
    ).toEqual({
      kind: 'cli',
      fix: { kind: 'watcher-start' },
      label: 'start',
    });
  });
});

describe('actions owner step', () => {
  it('opens GitHub for owner-only steps and shows guidance for manual hooks warnings without running commands', () => {
    expect(
      ownerStepFix({
        kind: 'merge',
        target: 'acme/site#12',
        reason: 'green and clean',
        command: ['gh', 'pr', 'merge', '12', '-R', 'acme/site', '--squash'],
      }),
    ).toEqual({
      kind: 'owner',
      url: 'https://github.com/acme/site/pull/12',
      label: 'merge',
    });
    expect(
      ownerStepFix({
        kind: 'needs-human',
        target: 'acme/docs#7',
        reason: 'labeled cl:plan-accepted',
        page: 'https://github.com/acme/docs/pull/7',
      }),
    ).toEqual({
      kind: 'owner',
      url: 'https://github.com/acme/docs/pull/7',
      label: 'open',
    });
    expect(pullFix(pullOf({ checks: 'success', mergeState: 'clean' }))).toEqual({
      kind: 'owner',
      url: 'https://github.com/acme/site/pull/12',
      label: 'merge',
    });
    expect(checkFix({ id: 'ruleset:acme/docs', status: 'fail', detail: 'acme/docs: no ruleset' })).toEqual({
      kind: 'owner',
      url: 'https://github.com/acme/docs/settings/rules',
      label: 'rulesets',
    });
    expect(
      checkFix({
        id: 'hooks:codex',
        status: 'fail',
        detail: 'codex hooks: hooks false: trust the CedarLoom hooks in Codex: /hooks',
      }),
    ).toEqual({
      kind: 'guide',
      text: 'codex hooks: hooks false: trust the CedarLoom hooks in Codex: /hooks',
      label: 'hooks',
    });
  });
});

describe('actions none', () => {
  it('returns null when a warning or row has no fix or owner action', () => {
    expect(checkFix({ id: 'plugin', status: 'pass', detail: 'cedarloom 0.41.0' })).toBeNull();
    expect(checkFix({ id: 'disk', status: 'fail', detail: 'free disk 12 GiB' })).toBeNull();
    expect(
      configRowFix({ agent: 'claude-code', key: 'version', suggested: '0.41.0', actual: '0.41.0', state: 'match' }),
    ).toBeNull();
    expect(
      configRowFix({
        agent: 'opencode',
        key: 'installed',
        suggested: true,
        actual: false,
        state: 'missing',
        fix: 'opencode plugin add cedarloom',
      }),
    ).toBeNull();
    expect(pullFix(pullOf())).toBeNull();
    const noFix: Finding = {
      code: 'attention.usage-near',
      severity: 'warning',
      params: { agent: 'claude', account: 1 },
    };
    expect(attentionFix(noFix, emptyReads)).toBeNull();
  });
});
