import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  agentSetup,
  capTask,
  configCompare,
  costReport,
  flow,
  needsOwner,
  ownerSteps,
  queueMove,
  setupChecks,
  startQueue,
  taskList,
  watchedRepos,
  watcherCommand,
  watcherOverview,
  watcherState,
} from './cedarloom.ts';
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

describe('the agent setup of cedarloom config show', () => {
  it('agents roles: a row per candidate with its host, model, effort and layer, a command reviewer by its command', async () => {
    const roles = await agents();
    expect(roles.ok && roles.value.roles).toEqual([
      { role: 'build', host: 'claude', model: 'opus', command: null, effort: 'high', layer: 'machine' },
      {
        role: 'build',
        host: 'antigravity',
        model: 'gemini-4-neon-high',
        command: null,
        effort: null,
        layer: 'machine',
      },
      { role: 'light', host: 'claude', model: 'sonnet', command: null, effort: 'medium', layer: 'default' },
      { role: 'review', host: 'codex', model: 'gpt-6', command: null, effort: 'xhigh', layer: 'local' },
      {
        role: 'review',
        host: null,
        model: null,
        command: 'review-bot --diff "$(cat)"',
        effort: null,
        layer: 'committed',
      },
      { role: 'verifier', host: 'claude', model: 'opus', command: null, effort: 'max', layer: null },
    ]);
  });

  it('reads the output of cedarloom 0.36.0, its layers named user and project and its keys this app does not use', async () => {
    const { exec } = fake({ 'cedarloom config show --json': printed(recorded('config-show-0.36.0.json')) });
    const read = await agentSetup(exec);
    expect(read.ok && read.value.roles).toEqual([
      { role: 'build', host: 'claude', model: 'opus', command: null, effort: 'high', layer: 'user' },
      { role: 'build', host: 'antigravity', model: 'gemini-4-neon-high', command: null, effort: null, layer: 'user' },
      { role: 'light', host: 'claude', model: 'sonnet', command: null, effort: 'medium', layer: 'user' },
      { role: 'light', host: 'antigravity', model: 'gemini-4-neon-medium', command: null, effort: null, layer: 'user' },
      { role: 'review', host: 'claude', model: 'opus', command: null, effort: 'high', layer: 'default' },
      { role: 'verifier', host: 'claude', model: 'opus', command: null, effort: 'high', layer: null },
    ]);
  });

  it('agents automations: a row per scheduled run with its state, time and merge count', async () => {
    const automations = await agents();
    expect(automations.ok && automations.value.automations).toEqual([
      { run: 'maintain', on: true, time: 'Tue 05:30', merges: null },
      { run: 'backlog', on: false, time: null, merges: 40 },
    ]);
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
          { repo: 'acme/docs', paused: false },
          { repo: 'acme/site', paused: true },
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

  it('refuses a document of another shape with the first field it cannot read and the command version', async () => {
    const { exec } = fake({
      'cedarloom config compare': printed('{"rows": [{"host": "codex"}]}'),
      'cedarloom --version': printed('0.36.0\n'),
    });
    const params = {
      command: 'cedarloom config compare',
      program: 'cedarloom',
      field: '$.rows.0.key',
      version: '0.36.0',
    };
    expect(await configCompare(exec)).toEqual({ ok: false, refusal: { code: 'command.shape', params } });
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

describe('the watcher dashboards', () => {
  it('gives the overview without its log path, and a warning when it exits 1 after GitHub was not read', async () => {
    const { exec } = fake({ 'cedarloom overview --json': printed(recorded('overview.json'), 1) });
    const read = await watcherOverview(exec);
    expect(read.ok && [read.value.health, read.value.findings]).toEqual([
      {
        running: true,
        pid: 4242,
        polled: '2026-11-19T05:58:00.000Z',
        ended: null,
        runtime: 'plain',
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
  tokensPerMergeByHost: { codex: 2 },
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
    // A job that ended before cedarloom counted tool calls: its row has no calls key.
    const job = {
      repo: 'acme/app',
      issue: 3,
      pr: 4,
      job: 'build-acme-app-3',
      kind: 'build',
      host: 'codex',
      start: '2026-11-12T09:00:00.000Z',
      end: '2026-11-12T10:00:00.000Z',
      outcome: null,
      tokens: 2,
      taskOutcome: 'merged',
      taskScore: 100,
    };
    const answers = { [PERIODS]: printed(JSON.stringify(weeks)), [ROWS]: printed(JSON.stringify([job])) };
    const read = await cost({ ...answers, [TASKS]: printed(recorded('tasks.json')) });
    expect(read.ok && [read.value.periods, read.value.rows, read.value.tasks.map(({ issue }) => issue)]).toEqual([
      weeks,
      [{ ...job, calls: null }],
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

describe('the cost report of a scope', () => {
  it('narrows the periods with the flags of the scope, and the jobs and tasks to it in any case, but names every job repository once', async () => {
    const other = { repo: 'beta/api', job: 'build-beta-api-1', kind: 'build', start: '2026-11-12T09:00:00.000Z' };
    const site = { ...other, repo: 'acme/site', job: 'build-acme-site-2' };
    const row = { issue: 1, pr: null, host: null, end: '2026-11-12T10:00:00.000Z', outcome: null, tokens: 1 };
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
// a day without a merge, the medians of acme/site#7 on 1 December.
const quiet = {
  merges: 0,
  firstTryRate: 0,
  ownerStops: 0,
  heldStarts: 0,
  heldByReason: {},
  medianHours: { claimToPr: 0, prToOwner: 0, ownerToMerge: 0, claimToMerge: 0 },
  ownerTouchesPerMerge: 0,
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

const flowOf = (total = recorded('measures.json'), scope: { repos: string[]; owners: string[] } = EVERY) => {
  const since = 'cedarloom measures --json --since 7d';
  const flags = scope.repos.map((repo) => ` --repo ${repo}`).join('');
  const { exec } = fake({
    [`${since}${flags}`]: printed(total),
    [`${since} --by day${flags}`]: printed(JSON.stringify(byDay)),
    [`${since} --rows`]: printed(recorded('measures-rows.json')),
    'cedarloom tasks --json': printed(recorded('tasks.json')),
  });
  return flow(exec, '7d', scope);
};

describe('the flow of cedarloom measures and tasks', () => {
  it('flow tiles: the four median hours and the owner touches per merged change', async () => {
    const read = await flowOf();
    expect(read.ok && [read.value.medianHours, read.value.ownerTouchesPerMerge]).toEqual([
      { claimToPr: 1.47, prToOwner: 23.53, ownerToMerge: 6, claimToMerge: 31 },
      2,
    ]);
  });

  it('flow tiles: none for a measure without a merged change it rests on, where cedarloom prints 0', async () => {
    const read = await flowOf(JSON.stringify(dayOf(BOUNDS[0] ?? '', BOUNDS[8] ?? '')));
    expect(read.ok && [read.value.medianHours, read.value.ownerTouchesPerMerge]).toEqual([
      { claimToPr: null, prToOwner: null, ownerToMerge: null, claimToMerge: null },
      null,
    ]);
  });

  it('flow charts: per UTC day the pull requests opened and merged and the jobs that ended by kind', async () => {
    const read = await flowOf();
    const none = { build: 0, fix: 0, 'follow-up': 0, conflict: 0 };
    expect(read.ok && read.value.days).toEqual([
      { day: '2026-11-26', opened: 0, merged: 0, jobs: none },
      { day: '2026-11-27', opened: 0, merged: 0, jobs: none },
      { day: '2026-11-28', opened: 0, merged: 0, jobs: none },
      { day: '2026-11-29', opened: 0, merged: 0, jobs: none },
      { day: '2026-11-30', opened: 1, merged: 0, jobs: { ...none, build: 1 } },
      { day: '2026-12-01', opened: 0, merged: 1, jobs: { ...none, 'follow-up': 1 } },
      { day: '2026-12-02', opened: 0, merged: 0, jobs: { ...none, build: 1 } },
      { day: '2026-12-03', opened: 0, merged: 0, jobs: none },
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
