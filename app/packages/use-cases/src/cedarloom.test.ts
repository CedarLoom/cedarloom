import { readFileSync } from 'node:fs';
import { type AttentionReads, attentionItems, issueUrl, TaskRecords, uptimeOf, usageMeters } from '@cedarloom/core';
import { describe, expect, it } from 'vitest';
import { agentRoleSet, agentSetup, configCompare } from './settings.ts';
import { benchAdd, benchCandidate, benchSuites } from './bench.ts';
import {
  choicesMade,
  cliCompatibility,
  cliUpdate,
  mishapLog,
  logLines,
  needsHumanNever,
  resourcesPast,
  runCliFix,
  setupChecks,
  usageReport,
} from './machine.ts';
import {
  capTask,
  needsOwner,
  ownerSteps,
  projectStates,
  holdIssue,
  queueMove,
  startQueue,
  taskList,
  watchedRepos,
  watcherCommand,
  watcherOverview,
  watcherRuns,
  watcherState,
} from './watcher-control.ts';
import { flowList } from './flows.ts';
import { costReport, flow, report } from './reports.ts';
import {
  extensionApprove,
  extensionCatalog,
  extensionInstallApproved,
  extensionInstallUrl,
  extensionRemove,
  extensionSettingSet,
  extensionUpdate,
  extensionView,
} from './extensions.ts';
import {
  improvements,
  rubricScores,
  scoreEstimate,
  scoreTasks,
  scoreUnscored,
  proposalDismiss,
  proposalFile,
  proposalList,
} from './kaizen.ts';
import { runList, taskRuns } from './runs.ts';
import type { Exec, Executed } from './command-runner.ts';

const recorded = (name: string): string => readFileSync(new URL(`fixtures/${name}`, import.meta.url), 'utf8');
const printed = (stdout: string, exitCode = 0): Executed => ({ exitCode, stdout, stderr: '' });

// A cedarloom and a gh that answer each command line from `answers`, and record the lines they ran.
const fake = (answers: Record<string, Executed | null>) => {
  const ran: string[] = [];
  const exec: Exec = async (command, args) => {
    const line = [command, ...args].join(' ');
    ran.push(line);
    const answer = answers[line];
    if (answer === undefined) throw new Error(`not recorded: ${line}`);
    return answer;
  };
  return { exec, ran };
};

const NEEDS_OWNER =
  'gh search prs --label needs-owner --state open --owner acme --owner beta --json repository,number,title,url --limit 100';

const agents = () => agentSetup(fake({ 'cedarloom config show --json': printed(recorded('config-show.json')) }).exec);

// The build role both recorded config shows set in the user config.
const USER_BUILD = [
  { agent: 'claude', model: 'opus', effort: 'high' },
  { agent: 'antigravity', model: 'gemini-4-neon-high', effort: null },
];
// The monitor roles of config-show.json at the default layer: judge on the fast grade, as light, the others on frontier.
const sonnet = { agent: 'claude', model: 'sonnet', effort: 'medium' };
const opus = { agent: 'claude', model: 'opus', effort: 'high' };
const MONITOR_ROLES = (
  [
    ['judge', sonnet],
    ['improve', opus],
    ['analyze', opus],
  ] as const
).map(([role, candidate]) => ({ role, reviewer: null, candidates: [candidate], command: null, layer: 'default' }));

describe('the agent setup of cedarloom config show', () => {
  it('agents roles with the scope names: a group per role with its ordered candidates and layer, a command reviewer by its command', async () => {
    const read = await agents();
    expect(read.ok && read.value.roles).toEqual([
      { role: 'build', reviewer: null, candidates: USER_BUILD, command: null, layer: 'user' },
      { role: 'light', reviewer: null, candidates: [sonnet], command: null, layer: 'default' },
      {
        role: 'review',
        reviewer: 0,
        candidates: [{ agent: 'codex', model: 'gpt-6', effort: 'xhigh' }],
        command: null,
        layer: 'local',
      },
      {
        role: 'review',
        reviewer: 1,
        candidates: [],
        command: 'review-bot --diff "$(cat)"',
        layer: 'project',
      },
      ...MONITOR_ROLES,
    ]);
    expect(read.ok && read.value.verifier).toEqual({ agent: 'claude', model: 'opus', effort: 'max' });
  });

  it('reads the whole output of cedarloom config show, its layers named user and project and the monitor roles', async () => {
    const { exec } = fake({ 'cedarloom config show --json': printed(recorded('config-show-full.json')) });
    const read = await agentSetup(exec);
    expect(read.ok && read.value.roles.map(({ role, layer, candidates }) => [role, layer, candidates.length])).toEqual([
      ['build', 'user', 2],
      ['light', 'user', 2],
      ['review', 'default', 1],
      ['judge', 'user', 2],
      ['improve', 'user', 2],
      ['analyze', 'user', 2],
    ]);
    expect(read.ok && read.value.verifier).toEqual({ agent: 'claude', model: 'opus', effort: 'high' });
  });
});

it('agents role edit: writes a role and preserves other review entries through cedarloom config set', async () => {
  const show = recorded('config-show.json');
  const buildValue = JSON.stringify([{ agent: 'codex', model: 'gpt-6.2-sol', effort: 'high' }]);
  const reviewValue = JSON.stringify([
    [{ agent: 'claude', model: 'opus', effort: 'xhigh' }],
    { command: 'review-bot --diff "$(cat)"' },
  ]);
  const { exec, ran } = fake({
    'cedarloom config show --json': printed(show),
    [`cedarloom config set --scope user models.build ${buildValue}`]: printed('written\n'),
    [`cedarloom config set --scope local models.review ${reviewValue}`]: printed('written\n'),
  });
  const edited = await agentRoleSet(exec, {
    role: 'build',
    scope: 'user',
    candidates: [{ agent: 'codex', model: 'gpt-6.2-sol', effort: 'high' }],
  });
  expect(edited.ok).toBe(true);
  const editedReview = await agentRoleSet(exec, {
    role: 'review',
    reviewer: 0,
    scope: 'local',
    candidates: [{ agent: 'claude', model: 'opus', effort: 'xhigh' }],
  });
  expect(editedReview.ok).toBe(true);
  expect(ran).toEqual([
    'cedarloom config show --json',
    `cedarloom config set --scope user models.build ${buildValue}`,
    'cedarloom config show --json',
    'cedarloom config show --json',
    `cedarloom config set --scope local models.review ${reviewValue}`,
    'cedarloom config show --json',
  ]);
});

it('agents role order: writes added, removed and reordered candidates in the chosen order', async () => {
  const show = recorded('config-show.json');
  const ordered = JSON.stringify([
    { agent: 'antigravity', model: 'gemini-4-neon-high' },
    { agent: 'codex', model: 'gpt-6.2-sol', effort: 'medium' },
    { agent: 'claude', model: 'opus', effort: 'high' },
  ]);
  const { exec, ran } = fake({
    'cedarloom config show --json': printed(show),
    [`cedarloom config set --scope user models.build ${ordered}`]: printed('written\n'),
  });
  const saved = await agentRoleSet(exec, {
    role: 'build',
    scope: 'user',
    candidates: [
      { agent: 'antigravity', model: 'gemini-4-neon-high', effort: null },
      { agent: 'codex', model: 'gpt-6.2-sol', effort: 'medium' },
      { agent: 'claude', model: 'opus', effort: 'high' },
    ],
  });
  expect(saved.ok).toBe(true);
  expect(ran[1]).toBe(`cedarloom config set --scope user models.build ${ordered}`);
});

it('agents layer pick: writes to user, local or project scope and refuses unavailable layers', async () => {
  const show = recorded('config-show.json');
  const noRepo = JSON.stringify({ ...JSON.parse(show), repo: null });
  const value = JSON.stringify([{ agent: 'claude', model: 'opus', effort: 'high' }]);
  const { exec, ran } = fake({
    'cedarloom config show --json': printed(show),
    [`cedarloom config set --scope project models.build ${value}`]: printed('written\n'),
  });
  const projectWrite = await agentRoleSet(exec, {
    role: 'build',
    scope: 'project',
    candidates: [{ agent: 'claude', model: 'opus', effort: 'high' }],
  });
  expect(projectWrite.ok).toBe(true);
  expect(ran[1]).toBe(`cedarloom config set --scope project models.build ${value}`);
  const localMissing = await agentRoleSet(fake({ 'cedarloom config show --json': printed(noRepo) }).exec, {
    role: 'build',
    scope: 'local',
    candidates: [{ agent: 'claude', model: 'opus', effort: 'high' }],
  });
  expect(localMissing).toEqual({
    ok: false,
    refusal: {
      code: 'config.scope',
      params: { key: 'models.build', scope: 'local', reason: 'no_repo', layer: null },
    },
  });
});

describe('the cedarloom reads', () => {
  it('gives the rows of cedarloom config compare', async () => {
    const { exec } = fake({ 'cedarloom config compare': printed(recorded('config-compare.json')) });
    const compared = await configCompare(exec);
    expect(compared.ok && compared.value.rows.map(({ key, state, fix }) => [key, state, fix])).toEqual([
      ['version', 'match', undefined],
      ['features.monitor', 'differs', 'cedarloom config set features.monitor false'],
      ['installed', 'missing', 'opencode plugin add cedarloom'],
    ]);
  });

  it('gives the steps of a todo that exits 1 after a warning, with a warning', async () => {
    const { exec } = fake({ 'cedarloom todo --json': printed(recorded('todo.json'), 1) });
    const steps = await ownerSteps(exec);
    expect(
      steps.ok && steps.value.steps.map((step) => [step.target, 'page' in step ? step.page : step.command[0]]),
    ).toEqual([
      ['acme/site#12', 'gh'],
      ['acme/docs#7', 'https://github.com/acme/docs/pull/7'],
    ]);
    expect(steps.ok && steps.value.findings).toEqual([
      { code: 'command.partial', severity: 'warning', params: { command: 'cedarloom todo --json', exitCode: 1 } },
    ]);
  });
});

describe('the watcher reads', () => {
  it('gives the repositories of cedarloom watch list and whether each is paused, and a warning when it could not list them all', async () => {
    const { exec } = fake({ 'cedarloom watch list --json': printed(recorded('watch-list.json'), 1) });
    expect(await watchedRepos(exec)).toEqual({
      ok: true,
      value: {
        repos: [
          { repo: 'acme/docs', paused: false, clone: '/home/sam/src/docs', cloned: true },
          { repo: 'acme/site', paused: true, clone: '/home/sam/src/site', cloned: false },
        ],
        findings: [
          {
            code: 'command.partial',
            severity: 'warning',
            params: { command: 'cedarloom watch list --json', exitCode: 1 },
          },
        ],
      },
    });
  });

  it('gives each watcher text on its own', async () => {
    const { exec } = fake({
      'cedarloom status': printed('watcher: running, process 4\n'),
      'cedarloom logs -n 20': printed('no watcher log yet: /state/watcher.log\n'),
      'cedarloom list': printed('no workers\n'),
    });
    expect(await watcherState(exec, 'status')).toEqual({
      ok: true,
      value: { output: 'watcher: running, process 4\n' },
    });
    expect(await watcherState(exec, 'logs')).toEqual({
      ok: true,
      value: { output: 'no watcher log yet: /state/watcher.log\n' },
    });
    expect(await watcherState(exec, 'list')).toEqual({ ok: true, value: { output: 'no workers\n' } });
  });
});

describe('the watcher status that warned', () => {
  it('watcher status warned: its lines with exit code 1 show with the warning; without lines, or with an error line, it fails', async () => {
    const warned = { exitCode: 1, stdout: 'watcher: running, process 4\n', stderr: 'warning: counts: gh failed\n' };
    expect(await watcherState(fake({ 'cedarloom status': warned }).exec, 'status')).toEqual({
      ok: true,
      value: { output: 'watcher: running, process 4\nwarning: counts: gh failed\n' },
    });
    const none = { exitCode: 1, stdout: '', stderr: 'warning: counts: gh failed\n' };
    expect((await watcherState(fake({ 'cedarloom status': none }).exec, 'status')).ok).toBe(false);
    const crashed = {
      exitCode: 1,
      stdout: 'watcher: running, process 4\n',
      stderr: 'cedarloom: plugin not readable\n',
    };
    expect((await watcherState(fake({ 'cedarloom status': crashed }).exec, 'status')).ok).toBe(false);
  });
});

const LOGS = 'cedarloom logs --json --since 24h --level info -n 5001';

// A warning `second` seconds into 2026-12-14.
const logLine = (second: number) => ({
  time: new Date(Date.UTC(2026, 11, 14) + second * 1000).toISOString(),
  level: 'warn',
  ref: null,
  text: `line ${String(second)}`,
});

describe('the log lines', () => {
  it('gives the lines of cedarloom logs with their time, level, reference and text, without the file and reason', async () => {
    const { exec, ran } = fake({ [LOGS]: printed(recorded('logs.json')) });
    const read = await logLines(exec, { since: '24h', level: 'info' });
    expect(ran).toEqual([LOGS]);
    expect(read.ok && read.value.cut).toBe(false);
    expect(read.ok && read.value.lines.slice(2, 5)).toEqual([
      {
        time: '2026-12-14T14:30:54.103Z',
        level: 'info',
        ref: 'acme/app#45',
        text: 'acme/app#45 worker 4e9145a5-f682-44e9-8014-e5ab8c5eb40b: merged, kept: uncommitted changes in 4 paths',
      },
      {
        time: '2026-12-14T14:31:29.822Z',
        level: 'info',
        ref: 'acme/app#89',
        text: 'acme/app#89: skip: it waits for the owner (needs-owner)',
      },
      {
        time: '2026-12-14T14:31:48.782Z',
        level: 'info',
        ref: 'acme/app',
        text: 'acme/app ready issues: held: host: claude opus: limit 4, full; load: load 20.5 at or above 18 cores',
      },
    ]);
  });

  it('keeps the newest 5000 lines of a window that holds more and says it left the older out', async () => {
    const lines = Array.from({ length: 5001 }, (_, second) => logLine(second));
    const { exec } = fake({ [LOGS]: printed(JSON.stringify({ lines })) });
    const read = await logLines(exec, { since: '24h', level: 'info' });
    expect(read.ok && read.value.cut).toBe(true);
    expect(read.ok && read.value.lines.length).toBe(5000);
    expect(read.ok && read.value.lines[0]).toEqual(logLine(1));
  });
});

describe('the needs-owner search', () => {
  it("gives the needs-owner pull requests of the owners' repositories", async () => {
    const { exec } = fake({ [NEEDS_OWNER]: printed(recorded('gh-needs-owner.json')) });
    expect(await needsOwner(exec, ['acme', 'beta'])).toEqual({
      ok: true,
      value: {
        pullRequests: [
          {
            repo: 'acme/docs',
            number: 7,
            title: 'feat: add the search page',
            url: 'https://github.com/acme/docs/pull/7',
          },
        ],
      },
    });
  });
});

// GitHub's answer of three repositories, the second one it did not find.
const release = {
  tagName: 'v1.2.0',
  publishedAt: '2026-12-01T10:00:00Z',
  url: 'https://github.com/acme/app/releases/1',
};
const answer = {
  data: {
    r0: {
      issues: { totalCount: 4 },
      latestRelease: release,
      defaultBranchRef: { name: 'main', target: { statusCheckRollup: { state: 'FAILURE' } } },
      pullRequests: {
        nodes: [
          {
            number: 7,
            title: 'older, updated later',
            url: 'https://github.com/acme/app/pull/7',
            mergedAt: '2026-12-02T08:00:00Z',
            baseRefName: 'main',
            author: null,
          },
          {
            number: 11,
            title: 'stacked, merged into a branch',
            url: 'https://github.com/acme/app/pull/11',
            mergedAt: '2026-12-04T08:00:00Z',
            baseRefName: 'feature',
            author: null,
          },
          {
            number: 9,
            title: 'fix: the cache',
            url: 'https://github.com/acme/app/pull/9',
            mergedAt: '2026-12-03T08:00:00Z',
            baseRefName: 'main',
            author: { login: 'ada' },
          },
        ],
      },
      refs: {
        nodes: [
          { name: 'v1.3.0-rc.1', compare: { aheadBy: 2 } },
          { name: 'v1.2.0', compare: { aheadBy: 5 } },
        ],
      },
    },
    r1: null,
    r2: {
      issues: { totalCount: 0 },
      latestRelease: null,
      defaultBranchRef: null,
      pullRequests: { nodes: [] },
      refs: { nodes: [{ name: 'v0.1.0', compare: { aheadBy: 3 } }] },
    },
  },
  errors: [{ type: 'NOT_FOUND' }],
};

describe('the projects read of other providers', () => {
  it('repo name azure: reads no repository of another provider from GitHub', async () => {
    const asked: string[][] = [];
    const exec: Exec = async (command, args) => {
      asked.push([command, ...args]);
      return printed(JSON.stringify(answer));
    };
    expect(await projectStates(exec, ['contoso/fabrikam/web'], new Map())).toEqual({
      ok: true,
      value: { projects: [], findings: [] },
    });
    expect(asked).toEqual([]);
  });
});

const APP_PROJECT = {
  repo: 'acme/app',
  openIssues: 4,
  release: { tag: 'v1.2.0', published: '2026-12-01T10:00:00Z', url: 'https://github.com/acme/app/releases/1' },
  checks: 'FAILURE',
  defaultBranch: 'main',
  latestMerged: {
    number: 9,
    title: 'fix: the cache',
    author: 'ada',
    merged: '2026-12-03T08:00:00Z',
    url: 'https://github.com/acme/app/pull/9',
  },
  unreleased: 5,
  clone: { branch: 'feature', behind: 2, ahead: 1, dirty: true },
};
const DOCS_PROJECT = {
  repo: 'beta/docs',
  openIssues: 0,
  release: null,
  checks: null,
  defaultBranch: null,
  latestMerged: null,
  unreleased: null,
  clone: null,
};

// A clone two commits behind and one ahead of its upstream, with a change not committed.
const cloneOn = (status: string, counts: Executed): Exec => {
  const answers: Record<string, Executed> = {
    status: printed(status),
    branch: printed('feature\n'),
    'rev-list': counts,
  };
  return async (_command, args) => answers[args.find((arg) => arg in answers) ?? ''] ?? printed('', 1);
};
const dirtyClone = cloneOn(' M a.txt\n', printed('2\t1\n'));

describe('the projects read', () => {
  it('reads every repository with the names as variables, and leaves out one GitHub did not find with a warning', async () => {
    const asked: string[][] = [];
    const exec: Exec = async (command, args) => {
      asked.push([command, ...args]);
      return printed(JSON.stringify(answer), 1);
    };
    expect(
      await projectStates(exec, ['acme/app', 'acme/gone', 'beta/docs'], new Map([['acme/app', dirtyClone]])),
    ).toEqual({
      ok: true,
      value: {
        projects: [APP_PROJECT, DOCS_PROJECT],
        findings: [
          { code: 'command.partial', severity: 'warning', params: { command: 'gh api graphql', exitCode: 1 } },
        ],
      },
    });
    const [[gh, api, graphql, flag, query, ...names] = []] = asked;
    expect([gh, api, graphql, flag]).toEqual(['gh', 'api', 'graphql', '-f']);
    expect(query).not.toMatch(/acme|beta|gone|docs/);
    expect(names).toEqual([
      '-f',
      'o0=acme',
      '-f',
      'n0=app',
      '-f',
      'o1=acme',
      '-f',
      'n1=gone',
      '-f',
      'o2=beta',
      '-f',
      'n2=docs',
    ]);
  });
});

const filtered: Exec = async (command, args) =>
  args.includes('config') ? printed('filter.x.clean cmd\n') : dirtyClone(command, args);
const withoutUpstream = cloneOn('', printed('', 128));

describe('the clone state of a project', () => {
  const only = { data: { r0: answer.data.r2 } };
  const read = (clone: Exec) =>
    projectStates(async () => printed(JSON.stringify(only)), ['acme/app'], new Map([['acme/app', clone]]));
  const cloneOf = async (clone: Exec) => {
    const done = await read(clone);
    return done.ok ? done.value.projects[0]?.clone : undefined;
  };

  it('shows no clone whose configuration runs a clean filter', async () => {
    expect(await cloneOf(filtered)).toBeNull();
  });

  it('shows no clone where git was stopped at its limit', async () => {
    expect(
      await cloneOf(async () => {
        throw Object.assign(new Error('timed out'), { signal: 'SIGTERM' });
      }),
    ).toBeNull();
  });

  it('shows no commits behind or ahead for a clone without an upstream, and a clean tree', async () => {
    expect(await cloneOf(withoutUpstream)).toEqual({ branch: 'feature', behind: null, ahead: null, dirty: false });
  });

  it('shows no clone where git is missing or the folder is no working tree', async () => {
    expect(await cloneOf(async () => null)).toBeNull();
    expect(await cloneOf(async () => printed('', 128))).toBeNull();
  });
});

describe('a document of another shape', () => {
  it('refuses a document of another shape with the first field it cannot read and the command version', async () => {
    const { exec } = fake({
      'cedarloom config compare': printed('{"rows": [{"agent": "codex"}]}'),
      'cedarloom capabilities --json': printed('{"version": "0.48.0"}'),
    });
    const params = {
      command: 'cedarloom config compare',
      program: 'cedarloom',
      field: '$.rows.0.key',
      expected: 'string',
      received: 'missing',
      version: '0.48.0',
    };
    expect(await configCompare(exec)).toEqual({ ok: false, refusal: { code: 'command.shape', params } });
  });

  it('links an issue that names the command, field, types and versions, and no value of the command line or its output', async () => {
    const line = 'cedarloom measures --json --since 30d --by week --repo acme/hidden';
    const { exec } = fake({
      [line]: printed('[{"tokensPerMerge": 1, "tokensPerMergeByAgent": {"acme/hidden": "/Users/octocat/hidden"}}]'),
      'cedarloom measures --json --since 30d --rows': printed('[]'),
      'cedarloom tasks --json': printed('[]'),
      'cedarloom capabilities --json': printed('{"version": "0.48.0"}'),
    });
    const read = await costReport(exec, { since: '30d', by: 'week' }, { repos: ['acme/hidden'], owners: [] });
    const params = read.ok ? {} : read.refusal.params;
    const url = issueUrl({ app: '0.48.0', cli: '0.48.0', os: 'macOS' }, { params, page: '/tasks/$taskId' });
    const command = 'cedarloom measures --json --since --by --repo';
    expect(Object.fromEntries(new URL(url).searchParams)).toEqual({
      template: 'bug.yml',
      title: `fix(app): the app cannot read $.0.tokensPerMergeByAgent.* of ${command}`,
      plain: `The app shows an error in place of data, since it cannot read what \`${command}\` printed.`,
      steps: `1. Open the page \`/tasks/$taskId\` of the app, which runs \`${command}\`.`,
      expected: '`$.0.tokensPerMergeByAgent.*`: number',
      actual: '`$.0.tokensPerMergeByAgent.*`: string',
      done: `- The app reads \`$.0.tokensPerMergeByAgent.*\` of \`${command}\`. Check: open \`/tasks/$taskId\` in the app`,
      version: '0.48.0',
      environment: '- App: 0.48.0\n- CedarLoom: 0.48.0\n- OS: macOS',
    });
    expect(url).not.toMatch(/hidden|octocat|Users/);
  });
});

describe('a union no shape of which fits', () => {
  it('says what each shape misses first', async () => {
    const { exec } = fake({
      'cedarloom flow list --json': printed('{"templates": [{"id": "hidden"}]}'),
      'cedarloom capabilities --json': printed('{"version": "0.48.0"}'),
    });
    const read = await flowList(exec);
    expect(!read.ok && read.refusal.params).toMatchObject({
      field: '$.templates.0',
      expected: 'name string or layer builtin | user | project',
      received: 'object',
    });
  });
});

describe('the refusals', () => {
  it('names a command that is not installed', async () => {
    const { exec } = fake({ 'cedarloom config compare': null });
    expect(await configCompare(exec)).toEqual({
      ok: false,
      refusal: { code: 'command.missing', params: { command: 'cedarloom' } },
    });
  });

  it('names the exit code of a command that printed no document', async () => {
    const { exec } = fake({ 'cedarloom todo --json': printed('', 1) });
    expect(await ownerSteps(exec)).toEqual({
      ok: false,
      refusal: { code: 'command.failed', params: { command: 'cedarloom todo --json', exitCode: 1, message: null } },
    });
  });

  it('refuses output that is no JSON', async () => {
    const { exec } = fake({ 'cedarloom config compare': printed('Usage: cedarloom config\n') });
    expect(await configCompare(exec)).toEqual({
      ok: false,
      refusal: { code: 'command.unreadable', params: { command: 'cedarloom config compare' } },
    });
  });

  it('refuses the needs-owner pull requests when gh is not installed', async () => {
    const { exec } = fake({ [NEEDS_OWNER]: null });
    expect(await needsOwner(exec, ['acme', 'beta'])).toEqual({
      ok: false,
      refusal: { code: 'command.missing', params: { command: 'gh' } },
    });
  });

  it('refuses a config compare that exits 1, also with a document', async () => {
    const { exec } = fake({ 'cedarloom config compare': printed(recorded('config-compare.json'), 1) });
    expect(await configCompare(exec)).toEqual({
      ok: false,
      refusal: { code: 'command.failed', params: { command: 'cedarloom config compare', exitCode: 1, message: null } },
    });
  });
});

const EXPECTED_REPORT = {
  sessions: [
    { repo: 'acme/site', sessions: 2 },
    { repo: null, sessions: 1 },
  ],
  tokens: [
    { repo: 'acme/site', day: '2026-12-08', model: 'opus', tokens: 137 },
    { repo: null, day: '2026-12-09', model: 'gpt-6', tokens: 55 },
  ],
  calls: [
    {
      repo: 'acme/site',
      kind: 'tool',
      name: 'Bash',
      agent: 'claude',
      count: 8,
      errors: 1,
      sessions: 2,
      repeats: 1,
      days: [
        { day: '2026-12-08', count: 5, errors: 1 },
        { day: '2026-12-09', count: 3, errors: 0 },
      ],
      tokens: null,
      lastUsed: null,
    },
    {
      repo: 'acme/site',
      kind: 'skill',
      name: 'daily',
      agent: 'claude',
      count: 1,
      errors: 0,
      sessions: 1,
      repeats: 0,
      days: [{ day: '2026-12-08', count: 1, errors: 0 }],
      tokens: null,
      lastUsed: null,
    },
    {
      repo: null,
      kind: 'tool',
      name: 'Read',
      agent: 'codex',
      count: 2,
      errors: 0,
      sessions: 1,
      repeats: 0,
      days: [{ day: '2026-12-09', count: 2, errors: 0 }],
      tokens: null,
      lastUsed: null,
    },
  ],
  tasks: [
    {
      repo: 'acme/site',
      day: '2026-12-08',
      outcome: 'merged',
      score: 64.5,
      issue: 7,
      pr: 9,
      hours: 5.5,
      rounds: 1,
      agent: 'claude',
      model: 'opus',
    },
  ],
  held: [{ reason: 'cap', count: 2 }],
  mishaps: [{ cause: 'flaky-test', kind: 'failure', status: 'accepted', seen: 2 }],
};

describe('the usage report of cedarloom report --json', () => {
  it('sums sessions, tokens and calls per repository, keeps the tasks of the window and counts the mishaps seen in it', async () => {
    const { exec, ran } = fake({ 'cedarloom report --json --since 7d': printed(recorded('report.json')) });
    expect(await report(exec, '7d')).toEqual({ ok: true, value: EXPECTED_REPORT });
    expect(ran).toEqual(['cedarloom report --json --since 7d']);
  });
});

it('usage report reads attributed tokens, session counts and last use times from scan.calls when present', async () => {
  const doc = {
    scan: {
      since: '2026-12-07T08:00:00.000Z',
      usage: [],
      calls: [
        {
          repo: 'acme/site',
          kind: 'tool',
          name: 'Bash',
          agent: 'claude',
          count: 8,
          errors: 1,
          sessions: 2,
          last_used: '2026-12-09T11:20:00.000Z',
          input_tokens: 100,
          output_tokens: 20,
          cache_creation_input_tokens: 5,
          cache_read_input_tokens: 1000,
        },
      ],
      tokens: [],
    },
    mishaps: { causes: [] },
    tasks: [],
    held: [],
  };
  const { exec } = fake({ 'cedarloom report --json --since 7d': printed(JSON.stringify(doc)) });
  const result = await report(exec, '7d');
  expect(result.ok && result.value.calls).toEqual([
    {
      repo: 'acme/site',
      kind: 'tool',
      name: 'Bash',
      agent: 'claude',
      count: 8,
      errors: 1,
      sessions: 2,
      repeats: 0,
      days: [],
      tokens: 125,
      lastUsed: '2026-12-09T11:20:00.000Z',
    },
  ]);
});

describe('the watcher commands', () => {
  it('pauses a repository and gives what the command printed', async () => {
    const { exec, ran } = fake({ 'cedarloom pause acme/site': printed('paused acme/site\n') });
    expect(await watcherCommand(exec, ['pause', 'acme/site'])).toEqual({ ok: true, value: 'paused acme/site\n' });
    expect(ran).toEqual(['cedarloom pause acme/site']);
  });

  it('refuses a poll that fails', async () => {
    const { exec } = fake({ 'cedarloom poll': printed('', 1) });
    expect(await watcherCommand(exec, ['poll'])).toEqual({
      ok: false,
      refusal: { code: 'command.failed', params: { command: 'cedarloom poll', exitCode: 1, message: null } },
    });
  });
});

describe('the cap command', () => {
  it('job cap change: runs cedarloom cap with the task and value, and refuses with what the command said', async () => {
    const said = 'acme/site#12: usage cap of tokens 4000000, 1250000 used by job c1 at the last poll\n';
    const { exec, ran } = fake({
      'cedarloom cap acme/site#12 4000000': printed(said),
      'cedarloom cap acme/site#20 unlimited': printed('acme/site#20: usage cap of tokens unlimited\n'),
      'cedarloom cap acme/site#12 x2': {
        exitCode: 1,
        stdout: '',
        stderr: 'watcher: cap\nacme/site#12: no cap to double\n',
      },
      'cedarloom cap acme/site#12 1': { exitCode: 1, stdout: '', stderr: `${'a'.repeat(600)}\n` },
    });
    expect(await capTask(exec, { task: 'acme/site#12', value: 4_000_000 })).toEqual({ ok: true, value: said });
    expect(await capTask(exec, { task: 'acme/site#20', value: 'unlimited' })).toMatchObject({ ok: true });
    expect(await capTask(exec, { task: 'acme/site#12', value: 'x2' })).toEqual({
      ok: false,
      refusal: {
        code: 'command.failed',
        params: {
          command: 'cedarloom cap acme/site#12 x2',
          exitCode: 1,
          message: 'watcher: cap acme/site#12: no cap to double',
        },
      },
    });
    const long = await capTask(exec, { task: 'acme/site#12', value: 1 });
    expect(!long.ok && long.refusal.params['message']).toBe(`${'a'.repeat(500)}…`);
    expect(ran).toEqual([
      'cedarloom cap acme/site#12 4000000',
      'cedarloom cap acme/site#20 unlimited',
      'cedarloom cap acme/site#12 x2',
      'cedarloom cap acme/site#12 1',
    ]);
  });
});

// The suites of bench-list.json and a renamed suite file, by file name, each with its task titles and configurations.
const LISTED_SUITES = [
  { name: 'nightly', scope: 'user', tasks: [], configurations: [] },
  {
    name: 'default',
    scope: 'user',
    tasks: ['acme/site#3'],
    configurations: [{ agent: 'claude', model: 'opus', effort: 'high', variant: 'full' }],
  },
  {
    name: 'smoke',
    scope: 'user',
    tasks: ['acme/site#5'],
    configurations: [{ agent: 'claude', model: 'sonnet', variant: 'full' }],
  },
  {
    name: 'ui',
    scope: 'project',
    tasks: ['acme/site#4'],
    configurations: [{ agent: 'claude', model: 'opus', variant: 'no-review' }],
  },
];

describe('the bench commands', () => {
  const ADD = 'cedarloom bench add acme/site#7 --suite smoke --scope project';

  it('bench add with a suite and scope: runs cedarloom bench add with them, and its dry run gives what the task would add', async () => {
    const { exec, ran } = fake({
      [ADD]: printed('added acme/site#7 to /home/owner/src/site/.cedarloom/bench/smoke.json\n'),
      [`${ADD} --dry-run --json`]: printed(recorded('bench-add.json')),
    });
    const add = { issue: 'acme/site#7', suite: 'smoke', scope: 'project' } as const;
    expect(await benchCandidate(exec, add)).toEqual({
      ok: true,
      value: {
        file: '/home/owner/.config/cedarloom/bench/default.json',
        kind: 'feat',
        size: 'M',
        checks: ['pnpm exec vitest run src/footer.test.ts', 'pnpm run build'],
        reason: 'first try, score 0.92, merged 2026-12-10',
      },
    });
    expect(await benchAdd(exec, add)).toEqual({
      ok: true,
      value: 'added acme/site#7 to /home/owner/src/site/.cedarloom/bench/smoke.json\n',
    });
    expect(ran).toEqual([`${ADD} --dry-run --json`, ADD]);
  });

  it('bench suites: the suites of both scopes by their file name, and a warning for the suite file the command refused', async () => {
    const refused = { scope: 'project', file: '/home/owner/src/site/.cedarloom/bench/old.json', error: 'no tasks' };
    // bench add --suite nightly writes nightly.json, whatever name the file holds.
    const renamed = { scope: 'user', file: '/home/owner/.config/cedarloom/bench/nightly.json', name: 'Nightly checks' };
    const listed = `[${JSON.stringify(refused)}, ${JSON.stringify(renamed)}, ${recorded('bench-list.json').trim().slice(1)}`;
    const { exec } = fake({ 'cedarloom bench list --json': printed(listed, 1) });
    expect(await benchSuites(exec)).toEqual({
      ok: true,
      value: {
        suites: LISTED_SUITES,
        findings: [
          {
            code: 'command.partial',
            severity: 'warning',
            params: { command: 'cedarloom bench list --json', exitCode: 1 },
          },
        ],
      },
    });
  });
});

describe('the watcher overview', () => {
  it('gives the overview without its log path, and a warning when it exits 1 after GitHub was not read', async () => {
    const { exec } = fake({
      'cedarloom overview --json': printed(recorded('overview.json'), 1),
      'cedarloom list --json': printed(recorded('list.json')),
    });
    const read = await watcherOverview(exec);
    expect(read.ok && [read.value.health, read.value.findings]).toEqual([
      {
        running: true,
        pid: 4242,
        polled: '2026-11-19T05:58:00.000Z',
        ended: null,
        sessionProvider: 'plain',
        maxWorkers: 'auto',
      },
      [
        {
          code: 'command.partial',
          severity: 'warning',
          params: { command: 'cedarloom overview --json', exitCode: 1 },
        },
      ],
    ]);
  });

  it('adds the set-aside job that only cedarloom list names to the work in progress', async () => {
    const { exec } = fake({
      'cedarloom overview --json': printed(recorded('overview.json')),
      'cedarloom list --json': printed(recorded('list.json')),
    });
    const read = await watcherOverview(exec);
    expect(
      read.ok &&
        read.value.inProgress.map(({ job, kind, repo, numbers, status }) => [job, kind, repo, numbers, status]),
    ).toEqual([
      ['1d3c2b9e-6a7f-4f6e-9c1d-2b8a7e5f4c3d', 'coordinator', 'acme/site', [12, 13], 'running'],
      ['7e2a9c41-3b5d-4c8e-a1f6-9d0b2c4e6f18', 'worker', 'acme/docs', [9], 'waited out'],
    ]);
  });
});

describe('the watcher overview without the job list', () => {
  it('gives the overview with a warning when cedarloom list fails', async () => {
    const { exec } = fake({
      'cedarloom overview --json': printed(recorded('overview.json')),
      'cedarloom list --json': { exitCode: 1, stdout: '', stderr: 'jobs.json: not read\n' },
    });
    const read = await watcherOverview(exec);
    expect(read.ok && [read.value.inProgress.length, read.value.findings]).toEqual([
      1,
      [
        {
          code: 'command.failed',
          severity: 'warning',
          params: { command: 'cedarloom list --json', exitCode: 1, message: 'jobs.json: not read' },
        },
      ],
    ]);
  });

  it('gives the overview with a warning when cedarloom list is stopped', async () => {
    const overview = printed(recorded('overview.json'));
    const exec: Exec = async (_command, args) => {
      if (args[0] === 'overview') return overview;
      throw Object.assign(new Error('killed'), { signal: 'SIGTERM' });
    };
    const read = await watcherOverview(exec);
    expect(read.ok && read.value.findings).toEqual([
      { code: 'command.stopped', severity: 'warning', params: { command: 'cedarloom list --json' } },
    ]);
  });
});

describe('the watcher dashboards', () => {
  it('gives the start order and the unreached queue entries', async () => {
    const { exec } = fake({ 'cedarloom queue --json': printed(recorded('queue.json')) });
    const read = await startQueue(exec);
    expect(
      read.ok && [read.value.starts.map(({ number }) => number), read.value.unreached, read.value.findings],
    ).toEqual([[14], ['acme/docs#3'], []]);
  });

  it('gives every check of a doctor that exits 1 for a failed one', async () => {
    const { exec } = fake({ 'cedarloom doctor --json': printed(recorded('doctor.json'), 1) });
    const read = await setupChecks(exec);
    expect(read.ok && read.value.checks.map(({ id, status }) => `${id} ${status}`)).toEqual([
      'plugin pass',
      'ruleset:acme/site pass',
      'ruleset:acme/docs fail',
      'watcher pass',
    ]);
  });

  it('moves a queue entry to the top as position 1 and to the bottom past the end', async () => {
    const { exec, ran } = fake({
      'cedarloom queue move acme/docs#3 1': printed('1. acme/docs#3\n'),
      'cedarloom queue move acme/site#14 999999': printed('1. acme/docs#3\n2. acme/site#14\n'),
    });
    await queueMove(exec, { issue: 'acme/docs#3', to: 'top' });
    await queueMove(exec, { issue: 'acme/site#14', to: 'bottom' });
    expect(ran).toEqual(['cedarloom queue move acme/docs#3 1', 'cedarloom queue move acme/site#14 999999']);
  });
});

describe('the hold of a start', () => {
  it('holds an issue with cedarloom hold and lifts the hold with cedarloom release', async () => {
    const { exec, ran } = fake({
      'cedarloom hold acme/docs#3': printed('acme/docs#3: held\n'),
      'cedarloom release acme/docs#3': printed('acme/docs#3: released\n'),
    });
    await holdIssue(exec, { issue: 'acme/docs#3', hold: true });
    await holdIssue(exec, { issue: 'acme/docs#3', hold: false });
    expect(ran).toEqual(['cedarloom hold acme/docs#3', 'cedarloom release acme/docs#3']);
  });
});

describe('the task records', () => {
  it('gives the task records with their scores, and refuses a tasks that exits 1', async () => {
    const { exec } = fake({ 'cedarloom tasks --json': printed(recorded('tasks.json')) });
    const read = await taskList(exec);
    expect(read.ok && read.value.tasks.map(({ repo, issue, outcome, score }) => [repo, issue, outcome, score])).toEqual(
      [
        ['acme/app', 12, 'merged', 98],
        ['acme/site', 7, 'merged', 57],
        ['acme/app', 15, 'failed', 33],
        ['acme/site', 11, 'merged', 99],
        ['acme/app', 18, null, null],
      ],
    );
    const failing = fake({ 'cedarloom tasks --json': printed('', 1) });
    expect(await taskList(failing.exec)).toEqual({
      ok: false,
      refusal: { code: 'command.failed', params: { command: 'cedarloom tasks --json', exitCode: 1, message: null } },
    });
  });
});

const PERIODS = 'cedarloom measures --json --since 30d --by week';
const ROWS = 'cedarloom measures --json --since 30d --rows';
const TASKS = 'cedarloom tasks --json';
const EVERY = { repos: [], owners: [] };
const cost = (answers: Record<string, Executed | null>) =>
  costReport(fake(answers).exec, { since: '30d', by: 'week' }, EVERY);
// A period of `cedarloom measures --json --by week` from `since` to `until`.
const weekOf = (since: string, until: string) => ({
  tokensPerMerge: 2,
  tokensPerMergeByAgent: { codex: 2 },
  merges: 1,
  firstTryRate: 1,
  runs: { tasks: 1 },
  window: { since, until },
});

describe('the cost report', () => {
  it('gives the measures of the window per period and per job, a job without counted calls with none, and the tasks that ended in it', async () => {
    // The window from 23 November 11:30 to 2 December 14:00, cut at the Monday between: acme/app#12 ends at its start,
    // acme/app#15 at its end.
    const weeks = [
      weekOf('2026-11-23T11:30:00.000Z', '2026-11-30T00:00:00.000Z'),
      weekOf('2026-11-30T00:00:00.000Z', '2026-12-02T14:00:00.000Z'),
    ];
    // A job of a watcher with features.scores off counted no calls.
    const job = {
      repo: 'acme/app',
      issue: 3,
      pr: 4,
      job: 'build-acme-app-3',
      kind: 'build',
      agent: 'codex',
      start: '2026-11-12T09:00:00.000Z',
      end: '2026-11-12T10:00:00.000Z',
      outcome: null,
      tokens: 2,
      calls: null,
      taskOutcome: 'merged',
      taskScore: 100,
    };
    const answers = { [PERIODS]: printed(JSON.stringify(weeks)), [ROWS]: printed(JSON.stringify([job])) };
    const read = await cost({ ...answers, [TASKS]: printed(recorded('tasks.json')) });
    expect(read.ok && [read.value.periods, read.value.rows, read.value.tasks.map(({ issue }) => issue)]).toEqual([
      weeks,
      [job],
      [12, 7],
    ]);
  });

  it('cost view refusal: a missing, failed or unreadable command refuses with its code', async () => {
    expect(await cost({ [PERIODS]: null, [ROWS]: null, [TASKS]: null })).toEqual({
      ok: false,
      refusal: { code: 'command.missing', params: { command: 'cedarloom' } },
    });
    // cedarloom before 0.31.0 has no measures command and exits 1.
    expect(await cost({ [PERIODS]: printed('[]'), [ROWS]: printed('', 1), [TASKS]: printed('[]') })).toEqual({
      ok: false,
      refusal: { code: 'command.failed', params: { command: ROWS, exitCode: 1, message: null } },
    });
    expect(await cost({ [PERIODS]: printed('[]'), [ROWS]: printed('[]'), [TASKS]: printed('tasks: none') })).toEqual({
      ok: false,
      refusal: { code: 'command.unreadable', params: { command: TASKS } },
    });
  });
});

describe('the repo filter of the cost report', () => {
  it('narrows the periods with the flags of the scope, and the jobs and tasks to it in any case, but names every job repository once', async () => {
    const other = { repo: 'beta/api', job: 'build-beta-api-1', kind: 'build', start: '2026-11-12T09:00:00.000Z' };
    const site = { ...other, repo: 'acme/site', job: 'build-acme-site-2' };
    const row = { issue: 1, pr: null, agent: null, end: '2026-11-12T10:00:00.000Z', outcome: null, tokens: 1 };
    const job = { calls: null, taskOutcome: null, taskScore: null, ...row };
    const { exec } = fake({
      [`${PERIODS} --repo ACME/site --owner Beta`]: printed(
        JSON.stringify([weekOf('2026-11-12T00:00:00.000Z', '2026-12-12T00:00:00.000Z')]),
      ),
      [ROWS]: printed(
        JSON.stringify([
          { ...job, ...other },
          { ...job, ...site },
          { ...job, ...site, repo: 'acme/app' },
          { ...job, ...site, repo: 'acme/app' },
        ]),
      ),
      [TASKS]: printed(recorded('tasks.json')),
    });
    const read = await costReport(exec, { since: '30d', by: 'week' }, { repos: ['ACME/site'], owners: ['Beta'] });
    expect(
      read.ok && [
        read.value.rows.map(({ repo }) => repo),
        read.value.tasks.map(({ issue }) => issue),
        read.value.repos,
      ],
    ).toEqual([
      ['beta/api', 'acme/site'],
      [7, 11],
      ['beta/api', 'acme/site', 'acme/app'],
    ]);
  });
});

describe('the cost report refusal order', () => {
  it('gives the measures refusal when a later read rejects', async () => {
    // The tasks read has no answer, so it rejects after the measures read refused.
    expect(await cost({ [PERIODS]: printed('', 1), [ROWS]: printed('[]') })).toEqual({
      ok: false,
      refusal: { code: 'command.failed', params: { command: PERIODS, exitCode: 1, message: null } },
    });
  });
});

// The flow of the 7 days to 2026-12-03 12:00 UTC: acme/site#7 opened on 30 November and merged on 1 December after an owner phase.
// `--by day` prints the measures of each UTC day the window touches, the first and last cut to it: 0 for each measure of
// a day without a merge, the medians of acme/site#7 on 1 December, which a commit reverted.
const quiet = {
  merges: 0,
  firstTryRate: 0,
  ownerStops: 0,
  heldStarts: 0,
  heldByReason: {},
  medianHours: { claimToPr: 0, prToOwner: 0, ownerToMerge: 0, claimToMerge: 0 },
  ownerTouchesPerMerge: 0,
  reverts: 0,
  fixedAfterRate: 0,
  footprintThreshold: null,
  addressedRate: {},
  roundGate: { threads: 0, wouldSkip: 0, wouldSkipShare: 0 },
  runs: { tasks: 0, jobs: 0, tokensUnread: 0, withOwner: 0 },
};
const merging = {
  merges: 1,
  firstTryRate: 1,
  ownerStops: 0,
  heldStarts: 0,
  heldByReason: {},
  medianHours: { claimToPr: 1.47, prToOwner: 23.53, ownerToMerge: 6, claimToMerge: 31 },
  ownerTouchesPerMerge: 2,
  reverts: 1,
  fixedAfterRate: 0.5,
  footprintThreshold: null,
  addressedRate: { 'review-bot[bot]': { threads: 4, addressed: 3, rate: 0.75 } },
  roundGate: { threads: 5, wouldSkip: 2, wouldSkipShare: 0.4 },
  runs: { tasks: 1, jobs: 1, tokensUnread: 0, withOwner: 1 },
};
// The window's bounds, each UTC midnight it touches between them.
const BOUNDS = [
  '2026-11-26T12:00:00.000Z',
  '2026-11-27T00:00:00.000Z',
  '2026-11-28T00:00:00.000Z',
  '2026-11-29T00:00:00.000Z',
  '2026-11-30T00:00:00.000Z',
  '2026-12-01T00:00:00.000Z',
  '2026-12-02T00:00:00.000Z',
  '2026-12-03T00:00:00.000Z',
  '2026-12-03T12:00:00.000Z',
];
const dayOf = (since: string, until: string) => ({
  ...(since === '2026-12-01T00:00:00.000Z' ? merging : quiet),
  window: { since, until },
});
const byDay = BOUNDS.slice(1).map((until, index) => dayOf(BOUNDS[index] ?? '', until));

const flowOf = (
  total = recorded('measures.json'),
  scope: { repos: string[]; owners: string[] } = EVERY,
  tasks = recorded('tasks.json'),
) => {
  const since = 'cedarloom measures --json --since 7d';
  const flags = scope.repos.map((repo) => ` --repo ${repo}`).join('');
  const { exec } = fake({
    [`${since}${flags}`]: printed(total),
    [`${since} --by day${flags}`]: printed(JSON.stringify(byDay)),
    [`${since} --rows`]: printed(recorded('measures-rows.json')),
    'cedarloom tasks --json': printed(tasks),
  });
  return flow(exec, '7d', scope);
};

describe('the flow of cedarloom measures and tasks', () => {
  it('flow tiles: the four median hours, the owner touches and the fixed-after rate per merged change', async () => {
    const read = await flowOf();
    expect(read.ok && [read.value.medianHours, read.value.ownerTouchesPerMerge, read.value.fixedAfterRate]).toEqual([
      { claimToPr: 1.47, prToOwner: 23.53, ownerToMerge: 6, claimToMerge: 31 },
      2,
      0.5,
    ]);
  });

  it('flow tiles: none for a measure without a merged change it rests on, where cedarloom prints 0', async () => {
    const read = await flowOf(JSON.stringify(dayOf(BOUNDS[0] ?? '', BOUNDS[8] ?? '')));
    expect(read.ok && [read.value.medianHours, read.value.ownerTouchesPerMerge, read.value.fixedAfterRate]).toEqual([
      { claimToPr: null, prToOwner: null, ownerToMerge: null, claimToMerge: null },
      null,
      null,
    ]);
  });

  it('flow charts: per UTC day the pull requests opened and merged and the jobs that ended by kind', async () => {
    const read = await flowOf();
    const none = { build: 0, fix: 0, 'follow-up': 0, conflict: 0 };
    expect(read.ok && read.value.days).toEqual([
      { day: '2026-11-26', opened: 0, merged: 0, reverted: 0, jobs: none },
      { day: '2026-11-27', opened: 0, merged: 0, reverted: 0, jobs: none },
      { day: '2026-11-28', opened: 0, merged: 0, reverted: 0, jobs: none },
      { day: '2026-11-29', opened: 0, merged: 0, reverted: 0, jobs: none },
      { day: '2026-11-30', opened: 1, merged: 0, reverted: 0, jobs: { ...none, build: 1 } },
      { day: '2026-12-01', opened: 0, merged: 1, reverted: 1, jobs: { ...none, 'follow-up': 1 } },
      { day: '2026-12-02', opened: 0, merged: 0, reverted: 0, jobs: { ...none, build: 1 } },
      { day: '2026-12-03', opened: 0, merged: 0, reverted: 0, jobs: none },
    ]);
    expect(read.ok && read.value.repos).toEqual(['acme/site', 'acme/app']);
  });

  it('flow of a scope: the measures with its flags, the jobs and opened pull requests of its repositories', async () => {
    const read = await flowOf(recorded('measures.json'), { repos: ['acme/app'], owners: [] });
    expect(read.ok && read.value.days.map(({ opened, jobs }) => [opened, jobs.build, jobs['follow-up']])).toEqual([
      [0, 0, 0],
      [0, 0, 0],
      [0, 0, 0],
      [0, 0, 0],
      [0, 0, 0],
      [0, 0, 0],
      [0, 1, 0],
      [0, 0, 0],
    ]);
    expect(read.ok && read.value.repos).toEqual(['acme/site', 'acme/app']);
  });
});

const parsedTasks = (): TaskRecords => TaskRecords.parse(JSON.parse(recorded('tasks.json')));

const waitedTasks = (): TaskRecords => {
  const [base] = parsedTasks();
  if (base === undefined) throw new Error('missing fixture task');
  const waited = (
    issue: number,
    start: string,
    end: string,
    waits: { queue: number; owner: number; ci: number; limit: number },
  ) => ({ ...base, repo: 'acme/app', issue, pr: issue + 100, outcome: 'merged', start, end, waits });
  return [
    waited(1, '2026-11-30T08:00:00.000Z', '2026-11-30T10:00:00.000Z', { queue: 0.5, owner: 0, ci: 0.25, limit: 0 }),
    waited(2, '2026-11-30T08:00:00.000Z', '2026-11-30T16:00:00.000Z', { queue: 2, owner: 3, ci: 0.5, limit: 1 }),
    waited(3, '2026-12-01T08:00:00.000Z', '2026-12-01T10:00:00.000Z', { queue: 1, owner: 1.5, ci: 0.5, limit: 0 }),
    waited(4, '2026-12-01T08:00:00.000Z', '2026-12-01T14:00:00.000Z', { queue: 0, owner: 4, ci: 0.5, limit: 0 }),
    waited(5, '2026-12-02T08:00:00.000Z', '2026-12-02T11:00:00.000Z', { queue: 1.25, owner: 0, ci: 0.25, limit: 0.5 }),
    waited(6, '2026-12-02T08:00:00.000Z', '2026-12-02T20:00:00.000Z', { queue: 6, owner: 2, ci: 1, limit: 0 }),
  ];
};

describe('the waits of flow', () => {
  it('flow waits: fixture tasks give the hardcoded hours per cause, per day and longest waits', async () => {
    const read = await flowOf();
    const zero = { active: 0, queue: 0, owner: 0, ci: 0, limit: 0 };
    expect(read.ok && read.value.waits).toEqual({
      totals: { active: 26.25, queue: 0, owner: 5, ci: 0.75, limit: 0 },
      days: [
        { day: '2026-11-26', hours: zero },
        { day: '2026-11-27', hours: zero },
        { day: '2026-11-28', hours: zero },
        { day: '2026-11-29', hours: zero },
        { day: '2026-11-30', hours: zero },
        { day: '2026-12-01', hours: { active: 25.25, queue: 0, owner: 5, ci: 0.75, limit: 0 } },
        { day: '2026-12-02', hours: { active: 1, queue: 0, owner: 0, ci: 0, limit: 0 } },
        { day: '2026-12-03', hours: zero },
      ],
      longest: [{ repo: 'acme/site', issue: 7, pr: 9, wait: 5.75, waits: { queue: 0, owner: 5, ci: 0.75, limit: 0 } }],
    });
  });

  it('flow waits: keeps only the five longest waits and clamps active hours at zero when waits overlap', async () => {
    const ranked = await flowOf(recorded('measures.json'), EVERY, JSON.stringify(waitedTasks()));
    expect(ranked.ok && ranked.value.waits?.totals).toEqual({
      active: 8.25,
      queue: 10.75,
      owner: 10.5,
      ci: 3,
      limit: 1.5,
    });
    expect(ranked.ok && ranked.value.waits?.longest.map(({ issue, wait }) => [issue, wait])).toEqual([
      [6, 9],
      [2, 6.5],
      [4, 4.5],
      [3, 3],
      [5, 2],
    ]);
  });
});

describe('the kaizen reads', () => {
  it('kaizen scores: the graded and passed runs per scorer and day, the failed runs, and the ranked causes with their issue counts', async () => {
    const { exec, ran } = fake({
      'cedarloom scores --json --since 30d': printed(recorded('scores.json')),
      'cedarloom improvements --json --since 30d': printed(recorded('improvements.json')),
    });
    const scores = await rubricScores(exec, '30d', EVERY);
    expect(scores.ok && scores.value.scorers.map(({ scorer, days }) => [scorer, days.length])).toEqual([
      ['efficiency', 3],
      ['procedure-compliance', 2],
    ]);
    expect(scores.ok && scores.value.failed.map(({ scorer, repo, issue }) => [scorer, repo, issue])).toEqual([
      ['efficiency', 'acme/app', 42],
      ['procedure-compliance', 'acme/site', 7],
      ['procedure-compliance', null, null],
      ['efficiency', 'acme/app', 40],
    ]);
    const ranked = await improvements(exec, '30d');
    expect(
      ranked.ok && ranked.value.causes.map(({ cause, score, issue }) => [cause, score, issue?.state ?? null]),
    ).toEqual([
      ['gate skipped before push', 9, 'open'],
      ['repeated failing command', 6, 'closed'],
      ['unchanged files reread', 1, null],
    ]);
    expect(ranked.ok && ranked.value.counts).toEqual({ open: 1, closed: 1 });
    expect(ran).toEqual(['cedarloom scores --json --since 30d', 'cedarloom improvements --json --since 30d']);
  });

  it('repo filter of the scores: passes --repo and --owner for the scope to cedarloom scores', async () => {
    const command = 'cedarloom scores --json --since 30d --repo acme/app --repo acme/site --owner beta';
    const { exec, ran } = fake({ [command]: printed(recorded('scores.json')) });
    const scores = await rubricScores(exec, '30d', { repos: ['acme/app', 'acme/site'], owners: ['beta'] });
    expect(scores.ok).toBe(true);
    expect(ran).toEqual([command]);
  });
});

describe('score tokens and confirmation', () => {
  it('score tokens: reads judge and kaizen run tokens from cedarloom scores', async () => {
    const { exec } = fake({ 'cedarloom scores --json --since 7d': printed(recorded('scores.json')) });
    const current = await rubricScores(exec, '7d', EVERY);
    expect(current.ok && current.value.tokens).toEqual({
      judge: { input: 48_200, output: 1_350, cacheWrite: 6_400, unread: 1 },
      kaizen: { input: 19_500, output: 2_100, cacheWrite: 1_800, unread: 0 },
    });
  });

  it('score confirmation: estimates a task with --dry-run --json without grading, and grades only when scored', async () => {
    const { exec, ran } = fake({
      'cedarloom score acme/site#7 --dry-run --json': printed(recorded('score-estimate.json')),
      'cedarloom score acme/site#7': printed('acme-site-7-1: efficiency efficient (1, passed): Clean.\n'),
    });
    const estimate = await scoreEstimate(exec, { task: 'acme/site#7' });
    expect(estimate).toEqual({
      ok: true,
      value: {
        task: 'acme/site#7',
        jobs: [
          { job: 'acme-site-7-1', scorers: ['efficiency', 'procedure-compliance'], tokens: 14_200 },
          { job: 'acme-site-7-2', scorers: ['efficiency'], tokens: 6_800 },
        ],
        tokens: 21_000,
      },
    });
    expect(ran).toEqual(['cedarloom score acme/site#7 --dry-run --json']);
    const graded = await scoreTasks(exec, { tasks: ['acme/site#7'] });
    expect(graded).toEqual({ ok: true, value: 'acme-site-7-1: efficiency efficient (1, passed): Clean.\n' });
    expect(ran).toEqual(['cedarloom score acme/site#7 --dry-run --json', 'cedarloom score acme/site#7']);
  });

  it('score many: reads the unscored tasks with --dry-run, and grades several picked tasks in one command', async () => {
    const { exec, ran } = fake({
      'cedarloom score --unscored --dry-run --json': printed(recorded('score-unscored.json')),
      'cedarloom score acme/site#7 acme/site#9': printed('acme/site#7: a: efficiency efficient (1, passed): Clean.\n'),
    });
    const unscored = await scoreUnscored(exec);
    expect(unscored.ok && unscored.value.tasks.map(({ task, tokens }) => [task, tokens])).toEqual([
      ['acme/site#7', 14_200],
      ['acme/site#9', 6_800],
    ]);
    expect((await scoreTasks(exec, { tasks: ['acme/site#7', 'acme/site#9'] })).ok).toBe(true);
    expect(ran).toEqual(['cedarloom score --unscored --dry-run --json', 'cedarloom score acme/site#7 acme/site#9']);
  });
});

describe('the mishap log', () => {
  it('kaizen mishaps: each cause with its kind, status and status date and the date and repository of each Seen line', async () => {
    const { exec } = fake({ 'cedarloom mishaps --json': printed(recorded('mishaps.json')) });
    const read = await mishapLog(exec);
    expect(
      read.ok &&
        read.value.causes.map(({ slug, kind, status, status_date, places }) => [
          slug,
          kind,
          status,
          status_date,
          places.length,
        ]),
    ).toEqual([
      ['ci-job-red-on-three-pull-requests', 'failure', 'new', null, 19],
      ['test-timeouts-under-host-load', 'failure', 'done', '2026-11-01', 7],
      ['background-timeout-default', 'waste', 'proposed', '2026-12-12', 4],
      ['issue-started-before-precondition-met', 'failure', 'accepted', '2026-12-05', 3],
      ['spec-allows-stopgap-over-native', 'correction', 'declined', '2026-12-01', 2],
    ]);
    expect(read.ok && read.value.causes[4]?.places).toEqual([
      { date: '2026-11-28', repo: null },
      { date: '2026-11-30', repo: null },
    ]);
  });
});

// Home's reads with the default thresholds and only the read under test answered.
const unread: AttentionReads = {
  overview: null,
  setup: null,
  health: null,
  tasks: null,
  steps: null,
  thresholds: { stalePollMinutes: 10, failedTaskHours: 24, usageNearPoints: 5 },
  usage: null,
  usageShows: 'used',
  runs: null,
  choices: null,
  marks: null,
};

// An account of the recorded usage as usageMeters gives it, its lines at 95 and calm unless `near` says so.
const account = (number: number, fiveHour: object, sevenDay: object) => ({
  agent: 'claude',
  account: number,
  fiveHour: { line: 95, near: false, ...fiveHour },
  sevenDay: { line: 95, near: false, ...sevenDay },
});

// The warning of account 2's 5-hour window at 93 of its line at 95.
const nearOfAccount2 = {
  code: 'attention.usage-near',
  severity: 'warning',
  params: {
    agent: 'claude',
    account: 2,
    window: 'fiveHour',
    used: 93,
    usedLine: 95,
    over: false,
    pct: 93,
    line: 95,
    shows: 'used',
  },
};

describe('the usage and runs of the watcher', () => {
  it('usage meters: each account against its lines, the one within 5 points of its 5-hour line near', async () => {
    const read = await usageReport(fake({ 'cedarloom usage --json': printed(recorded('usage.json')) }).exec);
    if (!read.ok) throw new Error('usage not read');
    const now = Date.parse('2026-12-14T15:10:00.000Z');
    expect(usageMeters(read.value, 5, now)).toEqual([
      account(
        2,
        { pct: 93, resetsAt: '2026-12-14T18:09:59.967Z', near: true },
        { pct: 68, resetsAt: '2026-12-18T17:59:59.967Z' },
      ),
      account(3, { pct: 0, resetsAt: null }, { pct: 83, resetsAt: '2026-12-17T12:00:00.234Z' }),
      account(6, { pct: 22, resetsAt: '2026-12-14T18:10:00.048Z' }, { pct: 85, resetsAt: '2026-12-19T09:00:00.048Z' }),
    ]);
    expect(attentionItems({ ...unread, usage: read.value }, now)).toEqual([nearOfAccount2]);
  });

  it('watcher runs warned: status --json with exit code 1 gives its runs and a partial warning', async () => {
    const read = await watcherRuns(fake({ 'cedarloom status --json': printed(recorded('status.json'), 1) }).exec);
    expect(read.ok && read.value.findings).toEqual([
      { code: 'command.partial', severity: 'warning', params: { command: 'cedarloom status --json', exitCode: 1 } },
    ]);
    expect(read.ok && read.value.runs).toHaveLength(2);
  });

  it('watcher runs: two runs give their band, the 48 seconds down between them and a restart row', async () => {
    const read = await watcherRuns(fake({ 'cedarloom status --json': printed(recorded('status.json')) }).exec);
    if (!read.ok) throw new Error('status not read');
    const now = Date.parse('2026-12-14T15:10:00.000Z');
    expect(uptimeOf(read.value, now)).toEqual({
      since: Date.parse('2026-12-07T15:10:00.000Z'),
      stretches: [
        { state: 'running', from: Date.parse('2026-12-14T14:16:19.544Z'), to: Date.parse('2026-12-14T14:29:15.075Z') },
        { state: 'down', from: Date.parse('2026-12-14T14:29:15.075Z'), to: Date.parse('2026-12-14T14:30:03.183Z') },
        { state: 'running', from: Date.parse('2026-12-14T14:30:03.183Z'), to: now },
      ],
      restarts: [Date.parse('2026-12-14T14:30:03.183Z')],
      down: 48_108,
    });
    expect(read.value.started).toBe('2026-12-14T14:30:03.181Z');
    expect(attentionItems({ ...unread, runs: read.value }, now)).toEqual([
      { code: 'attention.watcher-restarted', severity: 'warning', params: { count: 1, cause: 'signal SIGTERM' } },
    ]);
    // A day after the restart, no row.
    expect(attentionItems({ ...unread, runs: read.value }, now + 24 * 60 * 60 * 1000)).toEqual([]);
  });
});

it('resources past: the reading now and the watcher readings of the day, oldest first, from resources --since 24h', async () => {
  const printedPast = JSON.stringify(
    Object.assign({}, JSON.parse(recorded('resources.json')), JSON.parse(recorded('resources-past.json'))),
  );
  const read = await resourcesPast(fake({ 'cedarloom resources --json --since 24h': printed(printedPast) }).exec);
  if (!read.ok) throw new Error('resources not read');
  expect(read.value.at).toBe('2026-12-15T19:42:00.300Z');
  expect(read.value.machine.freeBytes).toBe(1610612736);
  expect(read.value.holds).toEqual({ compressedBytes: 9663676416, freeBytes: 67108864 });
  expect(read.value.past).toHaveLength(66);
  expect(read.value.past[0]).toEqual({
    at: '2026-12-14T19:30:00.000Z',
    machine: {
      usedBytes: 21334479423,
      compressedBytes: 5022164858,
      freeBytes: 2668809447,
      pressure: 'normal',
    },
    components: {
      workers: { rssBytes: 1817362554, cpuPercent: 24.9 },
      watcher: { rssBytes: 516099364, cpuPercent: 2 },
    },
  });
});

const CHOICES = 'cedarloom choices --json --since 7d';
const neverOf = (config: string) => needsHumanNever(fake({ 'cedarloom config show --json': printed(config) }).exec);
const choices = async () => {
  const read = await choicesMade(fake({ [CHOICES]: printed(recorded('choices.json')) }).exec, { since: '7d' });
  if (!read.ok) throw new Error('choices not read');
  return read.value.choices;
};

describe('the choices made for the owner', () => {
  it('choices made: the recorded lines in their order, newest first, with their level, risk and link', async () => {
    expect((await choices()).map(({ at, task, ask, risk, url }) => [at, task, ask, risk, url])).toEqual([
      [
        '2026-12-14T14:52:07.311Z',
        'acme/app#45',
        'elevated',
        'routine',
        'https://github.com/acme/app/pull/46#issuecomment-3301',
      ],
      [
        '2026-12-14T11:20:43.090Z',
        'acme/site#7',
        'never',
        'critical',
        'https://github.com/acme/site/pull/9#issuecomment-3288',
      ],
      ['2026-12-14T09:03:55.402Z', 'acme/app#89', 'critical', 'elevated', null],
      [
        '2026-12-12T17:41:12.775Z',
        'beta/api#12',
        'never',
        'critical',
        'https://github.com/beta/api/pull/13#issuecomment-3170',
      ],
    ]);
  });

  it('choices made: Home counts the last day, the critical one as a red row, the other two as an amber row', async () => {
    const now = Date.parse('2026-12-14T15:10:00.000Z');
    expect(attentionItems({ ...unread, choices: await choices() }, now)).toEqual([
      { code: 'attention.choices-critical', severity: 'error', params: { count: 1 } },
      { code: 'attention.choices-made', severity: 'warning', params: { count: 2 } },
    ]);
  });

  it('never banner: on with needsHuman never in the config, off without it', async () => {
    const show = recorded('config-show.json');
    expect(await neverOf(show.replace(/^\{/, '{"needsHuman":"never",'))).toEqual({ ok: true, value: { never: true } });
    expect(await neverOf(show)).toEqual({ ok: true, value: { never: false } });
  });
});

// A command the runner stopped at its timeout.
const stoppedRun: Exec = async () => {
  throw Object.assign(new Error('killed'), { signal: 'SIGTERM' });
};

// The compatibility the app finds when `cedarloom capabilities --json` gives `said`, and `--version` gives `told`.
const compatOf = (said: Executed | null, told?: Executed) =>
  cliCompatibility(
    fake({ 'cedarloom capabilities --json': said, 'cedarloom --version': told ?? printed('', 1) }).exec,
    '0.12.0',
  );

describe('cli compatibility use cases', () => {
  it('cli compat mismatch: reads capabilities --json and runs cedarloom update', async () => {
    const { exec, ran } = fake({
      'cedarloom capabilities --json': printed('{"version": "0.11.0", "features": {}}'),
      'cedarloom update': printed('updated to 0.12.0\n'),
    });
    expect(await cliCompatibility(exec, '0.12.0')).toEqual({ status: 'mismatch', version: '0.11.0', app: '0.12.0' });
    expect(await cliUpdate(exec)).toEqual({ ok: true, value: 'updated to 0.12.0\n' });
    expect(ran).toEqual(['cedarloom capabilities --json', 'cedarloom update']);
  });

  it('cli compat status: reports missing, unknown, the --version of a command that refuses capabilities, and an equal version', async () => {
    expect(await compatOf(null)).toEqual({ status: 'missing', version: null, app: '0.12.0' });
    expect(await compatOf(printed('', 1))).toEqual({ status: 'unknown', version: null, app: '0.12.0' });
    expect(await compatOf(printed('', 2), printed('0.41.0\n'))).toEqual({
      status: 'mismatch',
      version: '0.41.0',
      app: '0.12.0',
    });
    expect(await compatOf(printed('not json'))).toEqual({ status: 'unknown', version: null, app: '0.12.0' });
    expect(await cliCompatibility(stoppedRun, '0.12.0')).toEqual({ status: 'unknown', version: null, app: '0.12.0' });
    expect(await compatOf(printed('{"version": "0.12.0"}'))).toEqual({
      status: 'ok',
      version: '0.12.0',
      app: '0.12.0',
    });
  });
});

describe('allowlisted CLI fix commands', () => {
  it.each([
    [{ kind: 'watcher-start' as const }, 'cedarloom start'],
    [{ kind: 'watcher-stop' as const }, 'cedarloom stop'],
    [{ kind: 'watcher-poll' as const }, 'cedarloom poll'],
    [
      { kind: 'config-set' as const, key: 'features.monitor', value: 'false' },
      'cedarloom config set features.monitor false',
    ],
    [{ kind: 'repo-resume' as const, repo: 'acme/site' }, 'cedarloom resume acme/site'],
    [{ kind: 'cap-double' as const, task: 'acme/site#12' }, 'cedarloom cap acme/site#12 x2'],
  ])('runs %j through cedarloom and returns its output', async (fix, command) => {
    const { exec, ran } = fake({ [command]: printed('done\n') });
    expect(await runCliFix(exec, fix)).toEqual({ ok: true, value: 'done\n' });
    expect(ran).toEqual([command]);
  });
});

const EXT_LIST = 'cedarloom ext list --json';
// cedarloom ext list prints `listed` and ext run of the cswap command `command` prints `out`.
const extensionOf = (listed: string, command: string, out: string) =>
  fake({ [EXT_LIST]: printed(listed), [`cedarloom ext run cswap ${command} --json`]: printed(out) });
const cswapViews = (views: object[]) =>
  JSON.stringify([{ id: 'cswap', version: '1.0.0', approved: true, views, actions: [], settings: [] }]);

describe('extension view kinds', () => {
  it.each([
    ['accounts', 'table'],
    ['usage', 'stat'],
    ['switches', 'list'],
    ['usage-trend', 'chart'],
  ])('draws the %s view as a %s from the output of the command it names', async (view, kind) => {
    const out = recorded(`ext-run-${view}.json`);
    const { exec, ran } = extensionOf(recorded('ext-list.json'), view, out);
    expect(await extensionView(exec, { id: 'cswap', view })).toEqual({
      ok: true,
      value: { kind, data: JSON.parse(out) },
    });
    expect(ran).toEqual([EXT_LIST, `cedarloom ext run cswap ${view} --json`]);
  });
});

describe('extension view refuses', () => {
  it('a kind the app does not draw, without running its command', async () => {
    const { exec, ran } = extensionOf(cswapViews([{ name: 'map', kind: 'map', command: 'map' }]), 'map', '{}');
    expect(await extensionView(exec, { id: 'cswap', view: 'map' })).toEqual({
      ok: false,
      refusal: { code: 'extension.kind', params: { id: 'cswap', view: 'map', kind: 'map' } },
    });
    expect(ran).toEqual([EXT_LIST]);
  });

  it('data that fails its kind, naming the first field it refuses', async () => {
    const views = [{ name: 'accounts', kind: 'table', command: 'accounts' }];
    const out = JSON.stringify({ columns: ['Account', 'Usage'], rows: [['1', '62%'], ['2']] });
    const { exec } = extensionOf(cswapViews(views), 'accounts', out);
    expect(await extensionView(exec, { id: 'cswap', view: 'accounts' })).toEqual({
      ok: false,
      refusal: { code: 'extension.data', params: { id: 'cswap', view: 'accounts', kind: 'table', field: '$.rows' } },
    });
  });

  it('an extension not approved at its pinned commit, without running its command', async () => {
    const { exec, ran } = extensionOf(recorded('ext-list.json'), 'notes', '{}');
    expect(await extensionView(exec, { id: 'standup', view: 'notes' })).toEqual({
      ok: false,
      refusal: { code: 'extension.unapproved', params: { id: 'standup' } },
    });
    expect(ran).toEqual([EXT_LIST]);
  });

  it('a view whose command an action shares its name with, without running it', async () => {
    const views = [{ name: 'accounts', kind: 'table', command: 'switch' }];
    const actions = [{ name: 'switch', description: 'Switch accounts.', view: 'accounts' }];
    const listed = JSON.stringify([{ id: 'cswap', version: '1.0.0', approved: true, views, actions, settings: [] }]);
    const { exec, ran } = extensionOf(listed, 'switch', '{}');
    expect(await extensionView(exec, { id: 'cswap', view: 'accounts' })).toEqual({
      ok: false,
      refusal: { code: 'extension.ambiguous', params: { id: 'cswap', view: 'accounts', command: 'switch' } },
    });
    expect(ran).toEqual([EXT_LIST]);
  });

  it('a view the list does not name', async () => {
    const { exec } = extensionOf(recorded('ext-list.json'), 'other', '{}');
    expect(await extensionView(exec, { id: 'cswap', view: 'other' })).toEqual({
      ok: false,
      refusal: { code: 'extension.unknown', params: { id: 'cswap', view: 'other' } },
    });
  });
});

describe('extension settings form', () => {
  it('refuses a setting the extension does not declare without running ext set', async () => {
    const { exec, ran } = fake({ [EXT_LIST]: printed(recorded('ext-list.json')) });
    expect(await extensionSettingSet(exec, { id: 'cswap', setting: 'other' }, { value: 1 })).toEqual({
      ok: false,
      refusal: { code: 'extension.setting-unknown', params: { id: 'cswap', setting: 'other' } },
    });
    expect(ran).toEqual([EXT_LIST]);
  });
});

const queued = (answers: Record<string, Executed | Executed[]>) => {
  const ran: string[] = [];
  const queues = new Map(Object.entries(answers).map(([k, v]) => [k, Array.isArray(v) ? [...v] : [v]]));
  const exec: Exec = async (command, args) => {
    const line = [command, ...args].join(' ');
    ran.push(line);
    const list = queues.get(line);
    if (list === undefined || list.length === 0) return { exitCode: 1, stdout: '', stderr: `unexpected: ${line}` };
    const next = list.length === 1 ? list[0] : list.shift();
    return next ?? { exitCode: 1, stdout: '', stderr: `unexpected: ${line}` };
  };
  return { exec, ran };
};

const EXT_CATALOG = 'cedarloom ext list --catalog --json';
const extStub = (
  id: string,
  approved: boolean,
  catalog: 'match' | 'different-commit' | 'unlisted',
  source: string,
) => ({
  id,
  version: '0.1.0',
  source,
  commit: '1a2b3c4d5e6f7a8b9c0d1e2f3a4b5c6d7e8f9a0b',
  approved,
  catalog,
  views: [],
  actions: [],
  settings: [],
});

describe('plugins page approved use-cases', () => {
  it('reads the catalog from ext list --catalog --json', async () => {
    const { exec, ran } = fake({ [EXT_CATALOG]: printed(recorded('ext-catalog.json')) });
    const result = await extensionCatalog(exec);
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.value.map((e) => e.id)).toEqual(['cswap', 'changelog']);
    expect(ran).toEqual([EXT_CATALOG]);
  });

  it('installs and approves a catalog entry with ext add and ext approve --yes', async () => {
    const added = [
      ...JSON.parse(recorded('ext-list.json')),
      extStub('changelog', false, 'match', 'https://github.com/CedarLoom/cedarloom-changelog.git'),
    ];
    const after = [
      ...JSON.parse(recorded('ext-list.json')),
      extStub('changelog', true, 'match', 'https://github.com/CedarLoom/cedarloom-changelog.git'),
    ];
    const { exec, ran } = queued({
      [EXT_CATALOG]: printed(recorded('ext-catalog.json')),
      [EXT_LIST]: [printed(recorded('ext-list.json')), printed(JSON.stringify(added)), printed(JSON.stringify(after))],
      'cedarloom ext add changelog': printed('changelog 0.1.0 added\n'),
      'cedarloom ext approve changelog --yes': printed('Approved changelog.\n'),
    });
    expect((await extensionInstallApproved(exec, { id: 'changelog', confirm: true })).ok).toBe(true);
    expect(ran).toEqual([
      EXT_CATALOG,
      EXT_LIST,
      'cedarloom ext add changelog',
      EXT_LIST,
      'cedarloom ext approve changelog --yes',
      EXT_LIST,
    ]);
  });

  it('refuses installing an unknown catalog id or an already installed extension', async () => {
    const { exec, ran } = fake({
      [EXT_CATALOG]: printed(recorded('ext-catalog.json')),
      [EXT_LIST]: printed(recorded('ext-list.json')),
    });
    expect(await extensionInstallApproved(exec, { id: 'missing', confirm: true })).toEqual({
      ok: false,
      refusal: { code: 'extension.catalog-unknown', params: { id: 'missing' } },
    });
    expect(await extensionInstallApproved(exec, { id: 'cswap', confirm: true })).toEqual({
      ok: false,
      refusal: { code: 'extension.installed', params: { id: 'cswap' } },
    });
    expect(ran).toEqual([EXT_CATALOG, EXT_CATALOG, EXT_LIST]);
  });
});

describe('plugins page add from url use-cases', () => {
  const url = 'https://github.com/acme/cedarloom-notes.git';

  it('verifies the added manifest id before approving with --confirm <id>', async () => {
    const base = JSON.parse(recorded('ext-list.json'));
    const addedOk = [...base, extStub('notes', false, 'unlisted', url)];
    const approvedOk = [...base, extStub('notes', true, 'unlisted', url)];
    const { exec, ran } = queued({
      [EXT_LIST]: [
        printed(JSON.stringify(base)),
        printed(JSON.stringify(addedOk)),
        printed(JSON.stringify(approvedOk)),
      ],
      [`cedarloom ext add ${url}`]: printed('notes 0.1.0 added\n'),
      'cedarloom ext approve notes --confirm notes': printed('Approved notes.\n'),
    });
    expect((await extensionInstallUrl(exec, { url, id: 'notes' })).ok).toBe(true);
    expect(ran).toEqual([
      EXT_LIST,
      `cedarloom ext add ${url}`,
      EXT_LIST,
      'cedarloom ext approve notes --confirm notes',
      EXT_LIST,
    ]);
  });

  it('removes any extension added with a mismatched id without approving it', async () => {
    const base = JSON.parse(recorded('ext-list.json'));
    const mismatch = [...base, extStub('other-ext', false, 'unlisted', url)];
    const bad = queued({
      [EXT_LIST]: [printed(JSON.stringify(base)), printed(JSON.stringify(mismatch))],
      [`cedarloom ext add ${url}`]: printed('other-ext 0.1.0 added\n'),
      'cedarloom ext remove other-ext': printed('Removed other-ext.\n'),
    });
    expect(await extensionInstallUrl(bad.exec, { url, id: 'notes' })).toEqual({
      ok: false,
      refusal: { code: 'extension.id-mismatch', params: { expected: 'notes', actual: 'other-ext' } },
    });
    expect(bad.ran).toEqual([EXT_LIST, `cedarloom ext add ${url}`, EXT_LIST, 'cedarloom ext remove other-ext']);
  });
});

describe('plugins page add from url concurrent cleanup', () => {
  it('leaves unrelated concurrent extensions intact when removing a mismatched url install', async () => {
    const url = 'https://github.com/acme/cedarloom-notes.git';
    const base = JSON.parse(recorded('ext-list.json'));
    const concurrent = [
      ...base,
      extStub('other-ext', false, 'unlisted', url),
      extStub('unrelated-ext', false, 'unlisted', 'https://github.com/someone/unrelated.git'),
    ];
    const mixed = queued({
      [EXT_LIST]: [printed(JSON.stringify(base)), printed(JSON.stringify(concurrent))],
      [`cedarloom ext add ${url}`]: printed('other-ext 0.1.0 added\n'),
      'cedarloom ext remove other-ext': printed('Removed other-ext.\n'),
    });
    expect(await extensionInstallUrl(mixed.exec, { url, id: 'notes' })).toEqual({
      ok: false,
      refusal: { code: 'extension.id-mismatch', params: { expected: 'notes', actual: 'other-ext' } },
    });
    expect(mixed.ran).toEqual([EXT_LIST, `cedarloom ext add ${url}`, EXT_LIST, 'cedarloom ext remove other-ext']);
  });
});

describe('plugins page add from url mismatch recovery', () => {
  it('reports kept extensions when rollback removal fails', async () => {
    const url = 'https://github.com/acme/cedarloom-notes.git';
    const base = JSON.parse(recorded('ext-list.json'));
    const mismatch = [...base, extStub('other-ext', false, 'unlisted', url)];
    const stuck = queued({
      [EXT_LIST]: [printed(JSON.stringify(base)), printed(JSON.stringify(mismatch))],
      [`cedarloom ext add ${url}`]: printed('other-ext 0.1.0 added\n'),
      'cedarloom ext remove other-ext': printed('', 1),
    });
    expect(await extensionInstallUrl(stuck.exec, { url, id: 'notes' })).toEqual({
      ok: false,
      refusal: {
        code: 'extension.id-mismatch-kept',
        params: { expected: 'notes', actual: 'other-ext', kept: 'other-ext' },
      },
    });
  });
});

describe('plugins page installed use-cases', () => {
  it('requires --confirm <id> for unlisted and different-commit extensions', async () => {
    const diff = [extStub('cswap', false, 'different-commit', 'https://github.com/CedarLoom/cedarloom-cswap.git')];
    const { exec } = fake({
      [EXT_LIST]: printed(JSON.stringify(diff)),
      'cedarloom ext approve cswap --confirm cswap': printed('Approved cswap.\n'),
    });
    expect(await extensionApprove(exec, { id: 'cswap' }, { confirm: true })).toEqual({
      ok: false,
      refusal: { code: 'extension.confirm-id', params: { id: 'cswap' } },
    });
    expect(await extensionApprove(exec, { id: 'cswap' }, { confirm: 'cswap', commit: '0'.repeat(40) })).toEqual({
      ok: false,
      refusal: { code: 'extension.commit-changed', params: { id: 'cswap' } },
    });
    expect((await extensionApprove(exec, { id: 'cswap' }, { confirm: 'cswap' })).ok).toBe(true);
  });
});

describe('plugins page installed lifecycle', () => {
  it('approves catalog matches with --yes, requires --confirm <id> for unlisted, and updates or removes through ext', async () => {
    const unlisted = fake({
      [EXT_LIST]: printed(recorded('ext-list.json')),
      'cedarloom ext approve standup --confirm standup': printed('Approved standup.\n'),
      'cedarloom ext update cswap': printed('cswap updated\n'),
      'cedarloom ext remove standup': printed('Removed standup.\n'),
    });
    expect(await extensionApprove(unlisted.exec, { id: 'standup' }, { confirm: true })).toEqual({
      ok: false,
      refusal: { code: 'extension.confirm-id', params: { id: 'standup' } },
    });
    expect((await extensionApprove(unlisted.exec, { id: 'standup' }, { confirm: 'standup' })).ok).toBe(true);
    expect((await extensionUpdate(unlisted.exec, { id: 'cswap' })).ok).toBe(true);
    expect((await extensionRemove(unlisted.exec, { id: 'standup' })).ok).toBe(true);
    expect(await extensionUpdate(unlisted.exec, { id: 'missing' })).toEqual({
      ok: false,
      refusal: { code: 'extension.not-installed', params: { id: 'missing' } },
    });
    expect(await extensionRemove(unlisted.exec, { id: 'missing' })).toEqual({
      ok: false,
      refusal: { code: 'extension.not-installed', params: { id: 'missing' } },
    });
    expect(await extensionApprove(unlisted.exec, { id: 'missing' }, { confirm: true })).toEqual({
      ok: false,
      refusal: { code: 'extension.not-installed', params: { id: 'missing' } },
    });

    const match = fake({
      [EXT_LIST]: printed(recorded('ext-list.json')),
      'cedarloom ext approve cswap --yes': printed('Approved cswap.\n'),
    });
    expect((await extensionApprove(match.exec, { id: 'cswap' }, { confirm: true })).ok).toBe(true);
    expect(match.ran).toEqual([EXT_LIST, 'cedarloom ext approve cswap --yes', EXT_LIST]);
  });
});

const OPEN_RUNS = [
  {
    runId: '1c968edc-c2d6-4511-a2ff-6b5f32c70743',
    repo: 'acme/site',
    tracker: null,
    issue: null,
    pr: 71,
    template: 'builtin/build',
    risk: 'elevated',
    step: 'follow-up',
    status: 'open',
    outcome: null,
    startedAt: '2026-12-11T09:02:00.000Z',
    endedAt: null,
    trigger: 'build',
    agent: 'claude-code',
    headSha: '7a3c1d9e5b2f48061c7d0e9a3b5f2c4d6e8a1b0c',
    steps: [
      { step: 'build', status: 'ok', startedAt: '2026-12-11T09:02:00.000Z', endedAt: '2026-12-11T09:48:00.000Z' },
      { step: 'follow-up', status: 'running', startedAt: '2026-12-11T10:15:00.000Z', endedAt: null },
    ],
    gates: {},
  },
  {
    runId: 'flow-acme-app-12',
    repo: 'acme/app',
    tracker: null,
    issue: 12,
    pr: 14,
    template: 'builtin/build',
    risk: 'routine',
    step: null,
    status: 'open',
    outcome: null,
    startedAt: '2026-12-17T08:10:00.000Z',
    endedAt: null,
    trigger: null,
    agent: null,
    headSha: null,
    steps: [],
    gates: {
      'owner-0c1d2e3f4a5b6c7d8e9f0a1b2c3d4e5f6a7b8c9d': {
        kind: 'owner',
        status: 'open',
        headSha: '0c1d2e3f4a5b6c7d8e9f0a1b2c3d4e5f6a7b8c9d',
        openedAt: '2026-12-17T08:19:00.000Z',
      },
    },
  },
];

it('run list: the task and running step of each open run, and a warning that counts the runs it cannot read', async () => {
  const { exec } = fake({ 'cedarloom run list --json': printed(recorded('run-list.json')) });
  expect(await runList(exec)).toEqual({
    ok: true,
    value: {
      runs: OPEN_RUNS,
      findings: [{ code: 'journal.unreadable', severity: 'warning', params: { count: 1 } }],
    },
  });
});

it('task runs: shows each run of the task that started in its span, in the order they started', async () => {
  const list = 'cedarloom run list --since 2026-12-11T09:00:00.000Z --json';
  const show = 'cedarloom run show 1c968edc-c2d6-4511-a2ff-6b5f32c70743 --json';
  const { exec, ran } = fake({
    [list]: printed(recorded('run-list.json')),
    [show]: printed(recorded('run-show.json')),
  });
  const task = { repo: 'acme/site', issue: null, pr: 71, start: '2026-12-11T09:00:00.000Z', end: null };
  const read = await taskRuns(exec, task);
  expect(ran).toEqual([list, show]);
  expect(
    read.ok &&
      read.value.runs.map(({ runId, steps, verdicts }) => [
        runId,
        steps.map(({ step }) => step),
        verdicts.map(({ current }) => current),
      ]),
  ).toEqual([['1c968edc-c2d6-4511-a2ff-6b5f32c70743', ['build', 'follow-up'], [true, false]]]);
  expect(read.ok && read.value.findings).toEqual([
    { code: 'journal.unreadable', severity: 'warning', params: { count: 1 } },
  ]);
  const ended = await taskRuns(exec, { ...task, end: '2026-12-11T09:01:00.000Z' });
  expect(ended.ok && ended.value.runs).toEqual([]);
});

const START = '2026-12-11T09:00:00.000Z';
const LIST = `cedarloom run list --since ${START} --json`;
const task = { repo: 'acme/site', issue: 70, pr: 71, start: START, end: null };
const listed = (runId: string, numbers: { issue?: number; pr?: number }, tracker: string | null = null) => ({
  runId,
  repo: 'acme/site',
  tracker,
  issue: numbers.issue ?? null,
  pr: numbers.pr ?? null,
  risk: 'elevated',
  step: null,
  gates: {},
});
const shown = (runId: string, startedAt: string) =>
  printed(
    JSON.stringify({
      state: {
        runId,
        repo: null,
        outcome: null,
        startedAt,
        endedAt: null,
        trigger: null,
        agent: null,
        headSha: null,
        models: null,
        steps: [],
        verdicts: [],
        artifacts: [],
      },
      events: [],
    }),
  );
const show = (runId: string) => `cedarloom run show ${runId} --json`;

// What a run reads as where its journal records none of these.
const UNRECORDED = {
  repo: null,
  outcome: null,
  endedAt: null,
  trigger: null,
  agent: null,
  headSha: null,
  models: null,
};

describe('the runs of a task', () => {
  it("task runs: orders the runs of its issue and its pull request by start, not by name, and leaves out earlier ones and an outside tracker's issue of the same number", async () => {
    const runs = [
      listed('a-fix', { pr: 71 }),
      listed('b-build', { issue: 70 }),
      listed('c-old', { issue: 70 }),
      listed('d', { pr: 72 }),
      listed('e-outside', { issue: 70 }, 'acme/tracker'),
    ];
    const { exec, ran } = fake({
      [LIST]: printed(JSON.stringify({ runs, unreadable: [] })),
      [show('a-fix')]: shown('a-fix', '2026-12-11T11:00:00.000Z'),
      [show('b-build')]: shown('b-build', '2026-12-11T09:30:00.000Z'),
      [show('c-old')]: shown('c-old', '2026-12-10T09:30:00.000Z'),
    });
    const read = await taskRuns(exec, task);
    expect(read).toEqual({
      ok: true,
      value: {
        runs: [
          {
            ...UNRECORDED,
            runId: 'b-build',
            startedAt: '2026-12-11T09:30:00.000Z',
            steps: [],
            verdicts: [],
            artifacts: [],
          },
          {
            ...UNRECORDED,
            runId: 'a-fix',
            startedAt: '2026-12-11T11:00:00.000Z',
            steps: [],
            verdicts: [],
            artifacts: [],
          },
        ],
        findings: [],
      },
    });
    expect(ran).not.toContain(show('d'));
    expect(ran).not.toContain(show('e-outside'));
  });
});

describe('the runs of a task that the CLI cannot show', () => {
  it('task runs: counts a run that run show cannot read, and keeps the others', async () => {
    const { exec } = fake({
      [LIST]: printed(
        JSON.stringify({ runs: [listed('gone', { pr: 71 }), listed('kept', { pr: 71 })], unreadable: [] }),
      ),
      [show('gone')]: { exitCode: 1, stdout: '', stderr: 'no such run\n' },
      [show('kept')]: shown('kept', '2026-12-11T10:00:00.000Z'),
    });
    const read = await taskRuns(exec, task);
    expect(read.ok && [read.value.runs.map(({ runId }) => runId), read.value.findings]).toEqual([
      ['kept'],
      [{ code: 'journal.unreadable', severity: 'warning', params: { count: 1 } }],
    ]);
  });

  it('task runs: answers a run show that failed for another reason than an unreadable run', async () => {
    const { exec } = fake({
      [LIST]: printed(JSON.stringify({ runs: [listed('kept', { pr: 71 })], unreadable: [] })),
      [show('kept')]: { exitCode: 2, stdout: '', stderr: 'usage: cedarloom run show <runId> [--json]\n' },
    });
    expect(await taskRuns(exec, task)).toEqual({
      ok: false,
      refusal: {
        code: 'command.failed',
        params: { command: show('kept'), exitCode: 2, message: 'usage: cedarloom run show <runId> [--json]' },
      },
    });
  });

  it('task runs: runs no run show for a run id the list printed that a command could take for a flag', async () => {
    const { exec, ran } = fake({
      [LIST]: printed(JSON.stringify({ runs: [listed('--help', { pr: 71 })], unreadable: [] })),
      'cedarloom capabilities --json': printed('{"version": "0.47.0"}'),
    });
    expect((await taskRuns(exec, task)).ok).toBe(false);
    expect(ran.filter((line) => line.startsWith('cedarloom run show'))).toEqual([]);
  });
});

describe('the local proposals', () => {
  const ID = '3f9a1c0b7d2e';
  const FILE = `cedarloom proposals file ${ID} --json`;
  const filed = (url: string) => JSON.stringify({ id: ID, repo: 'acme/site', issue: 90, url, status: 'filed' });

  it('proposal list: the proposals of cedarloom proposals list --status all --json', async () => {
    const { exec } = fake({ 'cedarloom proposals list --status all --json': printed(recorded('proposals.json')) });
    const read = await proposalList(exec);
    expect(read.ok && read.value.proposals.map(({ id, repo, removal }) => [id, repo, removal])).toEqual([
      ['3f9a1c0b7d2e', 'acme/site', false],
      ['8c41e2a95b07', 'acme/app', true],
    ]);
  });

  it('proposal file: runs cedarloom proposals file <id> --json and answers the issue it opened', async () => {
    const { exec, ran } = fake({ [FILE]: printed(filed('https://github.com/acme/site/issues/90')) });
    const done = await proposalFile(exec, ID);
    expect([ran, done]).toEqual([
      [FILE],
      { ok: true, value: { id: ID, repo: 'acme/site', issue: 90, url: 'https://github.com/acme/site/issues/90' } },
    ]);
  });

  it('proposal file: an issue URL that is not https is refused', async () => {
    const { exec } = fake({
      [FILE]: printed(filed('javascript:alert(1)')),
      'cedarloom capabilities --json': printed('{"version": "0.47.0"}'),
    });
    const done = await proposalFile(exec, ID);
    expect(!done.ok && done.refusal.code).toBe('command.shape');
  });

  it('proposal file: a refusal carries what cedarloom said', async () => {
    const { exec } = fake({
      [FILE]: {
        exitCode: 1,
        stdout: '',
        stderr: `proposal ${ID} is already filed: https://github.com/acme/site/issues/90\n`,
      },
    });
    const done = await proposalFile(exec, ID);
    expect(!done.ok && done.refusal.params['message']).toBe(
      `proposal ${ID} is already filed: https://github.com/acme/site/issues/90`,
    );
  });

  it('proposal dismiss: runs cedarloom proposals dismiss <id> --type <type> --json and answers the dismissed proposal', async () => {
    const line = `cedarloom proposals dismiss ${ID} --type fixed --json`;
    const { exec, ran } = fake({
      [line]: printed(JSON.stringify({ id: ID, status: 'dismissed', type: 'fixed', at: '2026-12-03T10:00:00.000Z' })),
    });
    const done = await proposalDismiss(exec, ID, 'fixed');
    expect([ran, done]).toEqual([[line], { ok: true, value: { id: ID, status: 'dismissed', type: 'fixed' } }]);
  });
});
