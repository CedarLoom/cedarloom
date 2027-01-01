import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { choiceOf, issueUrl, type JsonValue, type ModelRole, valueOf } from '@cedarloom/core';
import { describe, expect, it, onTestFinished, vi } from 'vitest';
import { type Exec, type Executed, execIn } from './command-runner.ts';
import { configSchemaText } from './fixtures/config-schema.js';
import { configCompare, settingSet } from './settings.ts';
import { cliCompatibility, cliUpdate, autonomyFull, runCliFix } from './machine.ts';
import { projectStates, holdIssue } from './watcher-control.ts';
import { flow } from './reports.ts';
import {
  extensionApprove,
  extensionInstallUrl,
  extensionRemove,
  extensionSettingSet,
  extensionUpdate,
  extensionView,
} from './extensions.ts';
import { rubricScores, scoreEstimate, scoreTasks, scoreUnscored, proposalFile } from './kaizen.ts';
import { taskRuns } from './runs.ts';

const recorded = (name: string): string => readFileSync(new URL(`fixtures/${name}`, import.meta.url), 'utf8');
const printed = (stdout: string, exitCode = 0): Executed => ({ exitCode, stdout, stderr: '' });

// A cedarloom and a gh that answer each command line from `answers`, and record the lines they ran.
const fake = (answers: Record<string, Executed | null>) => {
  const ran: string[] = [];
  const exec: Exec = async (command, args) => {
    // The fields a read of the tasks names follow from its schema.
    const line = [command, ...args].join(' ').replace(/ --fields \S+$/, '');
    ran.push(line);
    const answer = answers[line];
    if (answer === undefined) throw new Error(`not recorded: ${line}`);
    return answer;
  };
  return { exec, ran };
};

// A user config whose build the editor cannot show in full: a candidate for one issue size, and an effort range.
const BUILD = {
  medium: { grade: 'standard', effort: ['medium', 'high'] },
  critical: [
    { agent: 'claude', model: 'opus', effort: 'high' },
    { agent: 'claude', model: 'sonnet', effort: 'high', size: 'S', bench: 'run 12' },
  ],
};
const REVIEW = [[{ agent: 'codex', model: 'gpt-6', effort: 'xhigh' }], { command: 'review-bot' }];
const userConfig = async () => ({ ok: true as const, value: { models: { build: BUILD, review: REVIEW } } });
const write = async (role: ModelRole, value: JsonValue) => {
  const set = `cedarloom config set --scope user models.${role} ${JSON.stringify(value)}`;
  const { exec, ran } = fake({
    'cedarloom config schema --json': printed(configSchemaText()),
    'cedarloom config show --json --local': printed(recorded('config-show.json')),
    [set]: printed('written\n'),
  });
  const saved = await settingSet(exec, userConfig, {}, { path: ['models', role], scope: 'user', value });
  expect(saved.ok).toBe(true);
  return ran.filter((line) => line.startsWith('cedarloom config set '));
};

describe('a model role write through the settings', () => {
  const SET = 'cedarloom config set --scope user';

  it('writes one model with its effort, a grade, a choice per risk class and a removal', async () => {
    const single = valueOf('light', {
      form: 'models',
      candidates: [{ agent: 'claude', model: ' opus ', effort: 'high' }],
    });
    expect(await write('light', single)).toEqual([
      `${SET} models.light [{"agent":"claude","model":"opus","effort":"high"}]`,
    ]);
    const grade = valueOf('light', { form: 'grade', grade: 'frontier', effort: 'xhigh' });
    expect(await write('light', grade)).toEqual([`${SET} models.light {"grade":"frontier","effort":"xhigh"}`]);
    const classes = valueOf('verify', {
      form: 'classes',
      classes: {
        low: { form: 'grade', grade: 'fast', effort: null },
        medium: { form: 'grade', grade: 'fast', effort: null },
        high: { form: 'unset' },
        critical: { form: 'models', candidates: [{ agent: 'antigravity', model: 'gemini-4-neon-high', effort: null }] },
      },
    });
    expect(await write('verify', classes)).toEqual([
      `${SET} models.verify {"low":"fast","medium":"fast","critical":[{"agent":"antigravity","model":"gemini-4-neon-high"}]}`,
    ]);
    expect(await write('light', null)).toEqual([`${SET} models.light null`]);
  });

  it('offers no form for a value it cannot show, and a save of another role leaves that value alone', async () => {
    expect(choiceOf('build', BUILD)).toBeNull();
    const classes = { medium: 'fast', critical: { grade: 'frontier', effort: 'max' } };
    const shown = choiceOf('verify', classes);
    expect(shown === null ? null : valueOf('verify', shown)).toEqual(classes);
    const review = choiceOf('review', REVIEW);
    expect(review?.form).toBe('reviewers');
    expect(review === null ? null : await write('review', valueOf('review', review))).toEqual([
      `${SET} models.review [[{"agent":"codex","model":"gpt-6","effort":"xhigh"}],{"command":"review-bot"}]`,
    ]);
  });
});

const ruleConfig = async () => ({
  ok: true as const,
  value: { guard: { rules: { 'git-tag-push': { enabled: false } } } },
});
// What the write of `value` at `path` ran and answered, over a user config that holds an entry of git-tag-push alone.
const ruleWrite = async (path: string[], value: JsonValue) => {
  const reads = ['cedarloom config schema --json', 'cedarloom config show --json --local'];
  const ran: string[] = [];
  const exec: Exec = async (command, args) => {
    const line = [command, ...args].join(' ');
    if (!reads.includes(line)) ran.push(line);
    if (line === reads[0]) return printed(configSchemaText());
    return line === reads[1] ? printed(recorded('config-show.json')) : printed('written\n');
  };
  const saved = await settingSet(exec, ruleConfig, {}, { path: ['guard', 'rules', ...path], scope: 'user', value });
  return { ran, refusal: saved.ok ? null : saved.refusal };
};

describe('a guard rule switched through the settings', () => {
  const SET = 'cedarloom config set --scope user';

  it('writes a new entry whole, a held one by its key and a reset as a removal', async () => {
    expect(await ruleWrite(['github-merge'], { enabled: false })).toEqual({
      ran: [`${SET} guard.rules.github-merge {"enabled":false}`],
      refusal: null,
    });
    expect(await ruleWrite(['git-tag-push', 'enabled'], true)).toEqual({
      ran: [`${SET} guard.rules.git-tag-push.enabled true`],
      refusal: null,
    });
    expect(await ruleWrite(['git-tag-push'], null)).toEqual({
      ran: [`${SET} guard.rules.git-tag-push null`],
      refusal: null,
    });
  });
});

// A clone two commits behind and one ahead of its upstream, with a change not committed.
const cloneOn = (status: string, counts: Executed): Exec => {
  const answers: Record<string, Executed> = {
    status: printed(status),
    branch: printed('feature\n'),
    'rev-list': counts,
  };
  return async (_command, args) => answers[args.find((arg) => arg in answers) ?? ''] ?? printed('', 1);
};

const PROJECTS = 'cedarloom project --json';

// A real clone under a user config of its own, which names a filter as `git lfs install` does.
const realClone = async (arrange: (git: (...args: string[]) => Promise<unknown>, dir: string) => Promise<unknown>) => {
  const dir = mkdtempSync(join(tmpdir(), 'clone-'));
  onTestFinished(() => {
    vi.unstubAllEnvs();
    rmSync(dir, { recursive: true, force: true });
  });
  vi.stubEnv('GIT_CONFIG_GLOBAL', join(dir, '.git', 'user-config'));
  vi.stubEnv('GIT_CONFIG_NOSYSTEM', '1');
  const exec = execIn(dir);
  const git = (...args: string[]) => exec('git', args);
  await git('init', '-q', '-b', 'main');
  await git('config', '--global', 'filter.lfs.clean', 'cat');
  await arrange(git, dir);
  return cloneOf(exec);
};
const withoutUpstream = cloneOn('', printed('', 128));

const cloneOf = async (clone: Exec) => {
  const { exec } = fake({ [PROJECTS]: printed(recorded('project-list.json')) });
  const done = await projectStates(exec, new Map([['acme/docs', clone]]));
  return done.ok ? done.value.projects[0]?.clone : undefined;
};

describe('the clone state of a project', () => {
  it('shows a clone under a filter of the user config', async () => {
    expect(await realClone(async () => {})).toEqual({ branch: 'main', behind: null, ahead: null, dirty: false });
  });

  it.each([
    ['local', async (git) => git('config', 'filter.x.clean', 'cat')],
    [
      'included',
      async (git, dir) => {
        writeFileSync(join(dir, '.git', 'more'), '[filter "x"]\n\tprocess = cat\n');
        await git('config', 'include.path', 'more');
      },
    ],
    [
      'worktree',
      async (git) => {
        await git('config', 'extensions.worktreeConfig', 'true');
        await git('config', '--worktree', 'filter.x.clean', 'cat');
      },
    ],
  ] satisfies [string, Parameters<typeof realClone>[0]][])(
    'shows no clone whose own configuration names a filter: %s',
    async (_scope, arrange) => {
      expect(await realClone(arrange)).toBeNull();
    },
  );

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
      field: '$.rows.0.key',
      expected: 'string',
      received: 'missing',
      version: '0.48.0',
    };
    expect(await configCompare(exec)).toEqual({ ok: false, refusal: { code: 'command.shape', params } });
  });

  it('links an issue that names the command, field, types and versions, and no value of the command line or its output', async () => {
    const measured = {
      ...JSON.parse(recorded('measures.json')),
      heldByReason: { 'acme/hidden': '/Users/octocat/hidden' },
    };
    const { exec } = fake({
      'cedarloom measures --json --since 30d --repo acme/hidden': printed(JSON.stringify(measured)),
      'cedarloom measures --json --since 30d --by day --repo acme/hidden': printed('[]'),
      'cedarloom measures --json --since 30d --rows': printed('[]'),
      'cedarloom tasks --json --local --since 30d': printed('[]'),
      'cedarloom capabilities --json': printed('{"version": "0.48.0"}'),
    });
    const read = await flow(exec, '30d', { repos: ['acme/hidden'], owners: [] });
    const params = read.ok ? {} : read.refusal.params;
    const url = issueUrl({ app: '0.48.0', cli: '0.48.0', os: 'macOS' }, { params, page: '/tasks/$taskId' });
    const command = 'cedarloom measures --json --since --repo';
    expect(Object.fromEntries(new URL(url).searchParams)).toEqual({
      template: 'bug.yml',
      title: `fix(app): the app cannot read $.heldByReason.* of ${command}`,
      plain: `The app shows an error in place of data, since it cannot read what \`${command}\` printed.`,
      steps: `1. Open the page \`/tasks/$taskId\` of the app, which runs \`${command}\`.`,
      expected: '`$.heldByReason.*`: number',
      actual: '`$.heldByReason.*`: string',
      done: `- The app reads \`$.heldByReason.*\` of \`${command}\`. Check: open \`/tasks/$taskId\` in the app`,
      version: '0.48.0',
      environment: '- App: 0.48.0\n- CedarLoom: 0.48.0\n- OS: macOS',
    });
    expect(url).not.toMatch(/hidden|octocat|Users/);
  });
});

describe('the hold of a start', () => {
  it('holds an issue with cedarloom hold and lifts the hold with cedarloom release', async () => {
    const { exec, ran } = fake({
      'cedarloom hold acme/docs#3 --json': printed('{"changed":true,"output":"held"}'),
      'cedarloom release acme/docs#3 --json': printed('{"changed":true,"output":"released"}'),
    });
    await holdIssue(exec, { issue: 'acme/docs#3', hold: true });
    await holdIssue(exec, { issue: 'acme/docs#3', hold: false });
    expect(ran).toEqual(['cedarloom hold acme/docs#3 --json', 'cedarloom release acme/docs#3 --json']);
  });
});

describe('the kaizen reads', () => {
  it('repo filter of the scores: passes --repo and --owner for the scope to cedarloom scores', async () => {
    const command = 'cedarloom scores --json --since 30d --repo acme/app --repo acme/site --owner beta';
    const { exec, ran } = fake({ [command]: printed(recorded('scores.json')) });
    const scores = await rubricScores(exec, '30d', { repos: ['acme/app', 'acme/site'], owners: ['beta'] });
    expect(scores.ok).toBe(true);
    expect(ran).toEqual([command]);
  });
});

describe('score tokens and confirmation', () => {
  it('score confirmation: estimates a task with --dry-run --json without grading, and grades only when scored', async () => {
    const { exec, ran } = fake({
      'cedarloom score acme/site#7 --dry-run --json': printed(recorded('score-estimate.json')),
      'cedarloom score acme/site#7': printed('acme-site-7-1: tests-run passed (1, passed): Clean.\n'),
    });
    const estimate = await scoreEstimate(exec, { task: 'acme/site#7' });
    expect(estimate).toEqual({
      ok: true,
      value: {
        task: 'acme/site#7',
        jobs: [
          { job: 'acme-site-7-1', scorers: ['tests-run', 'procedure-compliance'], tokens: 14_200 },
          { job: 'acme-site-7-2', scorers: ['tests-run'], tokens: 6_800 },
        ],
        unreadable: [],
        tokens: 21_000,
      },
    });
    expect(ran).toEqual(['cedarloom score acme/site#7 --dry-run --json']);
    const graded = await scoreTasks(exec, { tasks: ['acme/site#7'] });
    expect(graded).toEqual({ ok: true, value: 'acme-site-7-1: tests-run passed (1, passed): Clean.\n' });
    expect(ran).toEqual(['cedarloom score acme/site#7 --dry-run --json', 'cedarloom score acme/site#7']);
  });

  it('score many: reads the unscored tasks with --dry-run, and grades several picked tasks in one command', async () => {
    const { exec, ran } = fake({
      'cedarloom score --unscored --dry-run --json': printed(recorded('score-unscored.json')),
      'cedarloom score acme/site#7 acme/site#9': printed('acme/site#7: a: tests-run passed (1, passed): Clean.\n'),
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

const fullOf = (config: string) => autonomyFull(fake({ 'cedarloom config show --json --local': printed(config) }).exec);

describe('the choices made for the owner', () => {
  it('full banner: on with autonomy full in the config, off without it', async () => {
    const show = recorded('config-show.json');
    expect(await fullOf(show.replace(/^\{/, '{"autonomy":{"level":"full"},'))).toEqual({
      ok: true,
      value: { full: true },
    });
    expect(await fullOf(show)).toEqual({ ok: true, value: { full: false } });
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
    [{ kind: 'watcher-restart' as const }, 'cedarloom restart'],
    [{ kind: 'clean' as const }, 'cedarloom clean'],
    [
      { kind: 'config-set' as const, key: 'features.monitor', value: 'false' },
      'cedarloom config set features.monitor false',
    ],
    [{ kind: 'cap-double' as const, task: 'acme/site#12' }, 'cedarloom cap acme/site#12 x2'],
  ])('runs %j through cedarloom and returns its output', async (fix, command) => {
    const { exec, ran } = fake({ [command]: printed('done\n') });
    expect(await runCliFix(exec, fix)).toEqual({ ok: true, value: 'done\n' });
    expect(ran).toEqual([command]);
  });
});

const EXT_LIST = 'cedarloom ext list --json';
// cedarloom ext list prints `listed` and ext view of the cswap view `view` prints `out`.
const extensionOf = (listed: string, view: string, out: string) =>
  fake({ [EXT_LIST]: printed(listed), [`cedarloom ext view cswap ${view} --json`]: printed(out) });
const cswapViews = (views: object[]) =>
  JSON.stringify([{ id: 'cswap', version: '1.0.0', approved: true, views, actions: [], settings: [], themes: [] }]);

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
    expect(ran).toEqual([EXT_LIST, `cedarloom ext view cswap ${view} --json`]);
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
    const listed = JSON.stringify([
      { id: 'cswap', version: '1.0.0', approved: true, views, actions, settings: [], themes: [] },
    ]);
    const { exec, ran } = extensionOf(listed, 'accounts', '{}');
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

const extStub = (id: string, approved: boolean, source: string) => ({
  id,
  version: '0.1.0',
  source,
  commit: '1a2b3c4d5e6f7a8b9c0d1e2f3a4b5c6d7e8f9a0b',
  approved,
  views: [],
  actions: [],
  settings: [],
  themes: [],
});

describe('plugins page add from url use-cases', () => {
  const url = 'https://github.com/acme/cedarloom-notes.git';

  const add = `cedarloom ext add ${url} --id notes --json`;

  it('adds with the typed id and approves nothing', async () => {
    const { exec, ran } = fake({
      [EXT_LIST]: printed(JSON.stringify([extStub('notes', false, url)])),
      [add]: printed('{"id":"notes","version":"0.1.0","commit":"1a2b3c4d5e6f7a8b9c0d1e2f3a4b5c6d7e8f9a0b"}\n'),
    });
    expect((await extensionInstallUrl(exec, { url, id: 'notes' })).ok).toBe(true);
    expect(ran).toEqual([add, EXT_LIST]);
  });

  it('answers the refusal of another id and approves nothing', async () => {
    const error = '{"error":{"code":"extension.id-mismatch","params":{"expected":"notes","actual":"other-ext"}}}\n';
    const { exec, ran } = fake({ [add]: printed(error, 1) });
    expect(await extensionInstallUrl(exec, { url, id: 'notes' })).toEqual({
      ok: false,
      refusal: { code: 'extension.id-mismatch', params: { expected: 'notes', actual: 'other-ext' } },
    });
    expect(ran).toEqual([add]);
  });
});

describe('plugins page fetched update', () => {
  const used = 'a'.repeat(40);
  it('approves the fetched update of an approved extension, never the commit in use', async () => {
    const next = 'b'.repeat(40);
    const row = {
      id: 'notes',
      version: '1.0.0',
      commit: used,
      approved: true,
      views: [],
      actions: [],
      settings: [],
      themes: [],
    };
    const { exec } = fake({
      [EXT_LIST]: printed(JSON.stringify([{ ...row, update: { version: '2.0.0', commit: next } }])),
      [`cedarloom ext approve notes --commit ${next} --confirm notes`]: printed('Approved notes.\n'),
    });
    expect((await extensionApprove(exec, { id: 'notes' }, { confirm: 'notes', commit: next })).ok).toBe(true);
    expect(await extensionApprove(exec, { id: 'notes' }, { confirm: 'notes', commit: used })).toEqual({
      ok: false,
      refusal: { code: 'extension.commit-changed', params: { id: 'notes' } },
    });
  });
});

describe('plugins page installed lifecycle', () => {
  const standup = '9a8b7c6d5e4f3a2b1c0d9e8f7a6b5c4d3e2f1a0b';
  it('approves the reviewed commit with --confirm <id>, and updates or removes through ext', async () => {
    const unlisted = fake({
      [EXT_LIST]: printed(recorded('ext-list.json')),
      [`cedarloom ext approve standup --commit ${standup} --confirm standup`]: printed('Approved standup.\n'),
      'cedarloom ext update cswap': printed('cswap updated\n'),
      'cedarloom ext remove standup': printed('Removed standup.\n'),
    });
    expect(await extensionApprove(unlisted.exec, { id: 'standup' }, { confirm: 'other', commit: standup })).toEqual({
      ok: false,
      refusal: { code: 'extension.confirm-id', params: { id: 'standup' } },
    });
    const stale = { confirm: 'standup', commit: '0'.repeat(40) };
    expect(await extensionApprove(unlisted.exec, { id: 'standup' }, stale)).toEqual({
      ok: false,
      refusal: { code: 'extension.commit-changed', params: { id: 'standup' } },
    });
    const reviewed = { confirm: 'standup', commit: standup };
    expect((await extensionApprove(unlisted.exec, { id: 'standup' }, reviewed)).ok).toBe(true);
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
    expect(await extensionApprove(unlisted.exec, { id: 'missing' }, { confirm: 'missing', commit: standup })).toEqual({
      ok: false,
      refusal: { code: 'extension.not-installed', params: { id: 'missing' } },
    });
  });
});

const START = '2026-12-11T09:00:00.000Z';
const LIST = `cedarloom run list --since ${START} --json`;
const task = { repo: 'acme/site', tracker: null, issue: 70, pr: 71, start: START, end: null };
const listed = (runId: string, numbers: { issue?: number; pr?: number }, tracker: string | null = null) => ({
  runId,
  repo: 'acme/site',
  tracker,
  issue: numbers.issue ?? null,
  pr: numbers.pr ?? null,
  risk: 'high',
  step: null,
  gates: {},
});

describe('the runs of a task that the CLI cannot show', () => {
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

  it('proposal file: an issue URL that is not https is refused', async () => {
    const { exec } = fake({
      [FILE]: printed(filed('javascript:alert(1)')),
      'cedarloom capabilities --json': printed('{"version": "0.47.0"}'),
    });
    const done = await proposalFile(exec, ID);
    expect(!done.ok && done.refusal.code).toBe('command.shape');
  });
});
