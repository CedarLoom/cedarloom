import type { Exec } from '@cedarloom/use-cases';
import { describe, expect, it, onTestFinished } from 'vitest';
import { buildServer } from './server.ts';
import { Session } from './session.ts';
import type { Machine } from './watcher-api.ts';

const HOST = '127.0.0.1:0';
const REPORT = '/state/cedarloom/report.html';
const BENCH = '/state/cedarloom/bench.jsonl';

// A server on `machine` with an exchanged session: cookie secret-1, CSRF value secret-2, which `headers` carry.
const withSession = async (machine: Machine) => {
  let count = 0;
  const session = new Session({ now: () => 0, secret: () => `secret-${count++}` });
  const clock = { now: () => new Date(0), newChangeId: () => 'r1' };
  const project = { tree: null, clock, node: '26.13.0', required: '>=26', cwd: '' };
  const app = await buildServer({ session, log: () => undefined, project, machine, ui: '' });
  onTestFinished(() => app.close());
  await app.inject({ method: 'POST', url: '/api/session', headers: { host: HOST }, payload: { token: 'secret-0' } });
  return { app, headers: { host: HOST, cookie: 'cedarloom_session_0=secret-1', 'x-cedarloom-csrf': 'secret-2' } };
};

// A server whose cedarloom answers each command line from `answers` (null: not installed; a promise: once it settles) and whose
// files hold `files`. `ran` and `opened` record the command lines run and the files opened; `later` moves its clock on.
const served = async (
  answers: Record<string, string | Promise<string> | null>,
  report = false,
  files: Record<string, string> = {},
) => {
  const ran: string[] = [];
  const opened: string[] = [];
  const exec: Exec = async (command, args) => {
    const line = [command, ...args].join(' ');
    ran.push(line);
    const stdout = (await answers[line]) ?? null;
    return stdout === null ? null : { exitCode: stdout === '' ? 1 : 0, stdout, stderr: '' };
  };
  const read = async (path: string) => {
    const text = files[path];
    if (text === undefined) throw Object.assign(new Error(`no ${path}`), { code: 'ENOENT' });
    return text;
  };
  const open = (path: string) => void opened.push(path);
  let time = 0;
  const machine = {
    exec,
    report: REPORT,
    bench: BENCH,
    exists: () => report,
    read,
    open,
    now: () => time,
    version: '0.9.0',
  };
  const { app, headers } = await withSession(machine);
  const send = async (method: 'GET' | 'POST', url: string, payload?: object) => {
    const reply = await app.inject({ method, url, headers, ...(payload === undefined ? {} : { payload }) });
    return [reply.statusCode, reply.json()];
  };
  // A POST with only `sent` as its headers.
  const post = async (url: string, payload: object, sent: Record<string, string>) => {
    const reply = await app.inject({ method: 'POST', url, headers: sent, payload });
    return [reply.statusCode, reply.json()];
  };
  // A GET's status, body, age and failure header.
  const get = async (url: string) => {
    const reply = await app.inject({ method: 'GET', url, headers });
    return [reply.statusCode, reply.json(), reply.headers['age'], reply.headers['cedarloom-failure']];
  };
  const later = (ms: number) => {
    time += ms;
  };
  return { send, post, get, ran, opened, later };
};

const DOCTOR = 'cedarloom doctor --json';
const checks = (status: string) => ({ checks: [{ id: 'watcher', status, text: 'watcher running' }] });

describe('the last answer of a slow read', () => {
  it('answers a slow read at once with its last answer and its age while a fresh read runs', async () => {
    const answers: Record<string, string | Promise<string>> = { [DOCTOR]: JSON.stringify(checks('pass')) };
    const { get, later } = await served(answers);
    expect(await get('/api/setup')).toEqual([200, checks('pass'), undefined, undefined]);
    answers[DOCTOR] = new Promise<string>(() => undefined);
    later(61_500);
    expect(await get('/api/setup')).toEqual([200, checks('pass'), '61', undefined]);
    later(1000);
    expect(await get('/api/setup')).toEqual([200, checks('pass'), '62', undefined]);
  });

  it('answers with its last answer after a failed read, and the failure', async () => {
    const answers: Record<string, string | Promise<string>> = { [DOCTOR]: JSON.stringify(checks('pass')) };
    const { get, later } = await served(answers);
    await get('/api/setup');
    const failing = Promise.withResolvers<string>();
    answers[DOCTOR] = failing.promise;
    later(5000);
    await get('/api/setup');
    failing.resolve('');
    answers[DOCTOR] = new Promise<string>(() => undefined);
    const failure = encodeURIComponent(
      JSON.stringify({ code: 'command.failed', params: { command: DOCTOR, exitCode: 1, message: null } }),
    );
    await expect.poll(() => get('/api/setup')).toEqual([200, checks('pass'), '5', failure]);
  });

  it('throws the error of a read that threw once, then answers with its last answer and the failure', async () => {
    const answers: Record<string, string | Promise<string>> = { [DOCTOR]: JSON.stringify(checks('pass')) };
    const { get, later } = await served(answers);
    await get('/api/setup');
    const throwing = Promise.withResolvers<string>();
    answers[DOCTOR] = throwing.promise;
    later(5000);
    await get('/api/setup');
    throwing.reject(new Error('killed by its timeout'));
    answers[DOCTOR] = new Promise<string>(() => undefined);
    await expect.poll(async () => (await get('/api/setup'))[0]).toBe(500);
    const failure = encodeURIComponent(JSON.stringify({ code: 'api.internal', params: {} }));
    expect(await get('/api/setup')).toEqual([200, checks('pass'), '5', failure]);
  });
});

describe('a command output of another shape', () => {
  it('answers 502 naming the field and both versions when cedarloom prints a document of another shape', async () => {
    const { send } = await served({
      'cedarloom config show --json': JSON.stringify({ models: { build: { layer: 'user' } } }),
      'cedarloom --version': '0.37.0\n',
    });
    const command = 'cedarloom config show --json';
    const params = {
      command,
      program: 'cedarloom',
      field: '$.models.build.candidates',
      version: '0.37.0',
      app: '0.9.0',
    };
    expect(await send('GET', '/api/agents')).toEqual([502, { code: 'command.shape', params }]);
  });
});

describe('the watcher routes', () => {
  it('answers GET /api/config with the rows cedarloom printed', async () => {
    const row = { host: 'codex', key: 'hooks', suggested: true, actual: false, state: 'differs', fix: 'trust' };
    const { send } = await served({ 'cedarloom config compare': JSON.stringify({ rows: [row] }) });
    expect(await send('GET', '/api/config')).toEqual([200, { rows: [row] }]);
  });

  it("answers GET /api/thresholds with Home's thresholds of config show, the default of each it does not print", async () => {
    const shown = { models: {}, app: { stalePollMinutes: 30, usageNearPoints: 5 } };
    const { send } = await served({ 'cedarloom config show --json': JSON.stringify(shown) });
    expect(await send('GET', '/api/thresholds')).toEqual([200, { stalePollMinutes: 30, failedTaskHours: 24 }]);
  });

  it('answers 503 while cedarloom is not installed', async () => {
    const { send } = await served({});
    expect(await send('GET', '/api/todo')).toEqual([
      503,
      { code: 'command.missing', params: { command: 'cedarloom' } },
    ]);
  });

  it('answers 502 when a command fails', async () => {
    const { send } = await served({ 'cedarloom poll': '' });
    expect(await send('POST', '/api/watcher/poll')).toEqual([
      502,
      { code: 'command.failed', params: { command: 'cedarloom poll', exitCode: 1, message: null } },
    ]);
  });

  it('pauses a repository and answers with what cedarloom printed', async () => {
    const { send, ran } = await served({ 'cedarloom pause acme/site': 'paused acme/site\n' });
    expect(await send('POST', '/api/watcher/pause', { repo: 'acme/site' })).toEqual([
      200,
      { output: 'paused acme/site\n' },
    ]);
    expect(ran).toEqual(['cedarloom pause acme/site']);
  });

  it('searches the needs-owner pull requests of each owner the query names', async () => {
    const search =
      'gh search prs --label needs-owner --state open --owner acme --json repository,number,title,url --limit 100';
    const { send } = await served({ [search]: '[]' });
    expect(await send('GET', '/api/needs-owner?owner=acme')).toEqual([200, { pullRequests: [] }]);
  });

  it('runs nothing for a repository name a command could take for a flag', async () => {
    const { send, ran } = await served({});
    expect(await send('POST', '/api/watcher/resume', { repo: '--help/x' })).toEqual([
      400,
      { code: 'api.bad-fields', params: { issues: ['repo'] } },
    ]);
    expect(ran).toEqual([]);
  });
});

describe('the job cap route', () => {
  it('job cap route: runs cedarloom cap only with the session token, a task and a number, x2 or unlimited', async () => {
    const { send, ran, post } = await served({
      'cedarloom cap acme/site#12 x2': 'acme/site#12: usage cap of tokens 4000000\n',
    });
    expect(await send('POST', '/api/watcher/cap', { task: 'acme/site#12', value: 'x2' })).toEqual([
      200,
      { output: 'acme/site#12: usage cap of tokens 4000000\n' },
    ]);
    const body = { task: 'acme/site#12', value: 'x2' };
    expect(await post('/api/watcher/cap', body, { host: HOST })).toEqual([401, { code: 'session.cookie', params: {} }]);
    expect(await post('/api/watcher/cap', body, { host: HOST, cookie: 'cedarloom_session_0=secret-1' })).toEqual([
      403,
      { code: 'session.csrf', params: {} },
    ]);
    const values = [0, -1, 1.5, 1e12, '4000000', 'x3', '--help', null];
    expect(
      await Promise.all(values.map((value) => send('POST', '/api/watcher/cap', { task: 'acme/site#12', value }))),
    ).toEqual(values.map(() => [400, { code: 'api.bad-fields', params: { issues: ['value'] } }]));
    const tasks = ['acme/site', '--help/x#1', 'acme/site#0', 'acme/site#12 x2'];
    expect(await Promise.all(tasks.map((task) => send('POST', '/api/watcher/cap', { task, value: 'x2' })))).toEqual(
      tasks.map(() => [400, { code: 'api.bad-fields', params: { issues: ['task'] } }]),
    );
    expect(ran).toEqual(['cedarloom cap acme/site#12 x2']);
  });
});

describe('the cost route', () => {
  it('reads the cost of the window the query names, and runs nothing for another window', async () => {
    const { send, ran } = await served({
      'cedarloom measures --json --since 7d --by day': '[]',
      'cedarloom measures --json --since 7d --rows': '[]',
      'cedarloom tasks --json': '[]',
    });
    expect(await send('GET', '/api/cost?since=7d&by=day')).toEqual([
      200,
      { periods: [], rows: [], tasks: [], repos: [] },
    ]);
    expect(await send('GET', '/api/cost?since=--help&by=day')).toEqual([
      400,
      { code: 'api.bad-fields', params: { issues: ['since'] } },
    ]);
    expect(ran).toEqual([
      'cedarloom measures --json --since 7d --by day',
      'cedarloom measures --json --since 7d --rows',
      'cedarloom tasks --json',
    ]);
  });
});

// The measures of a window as both `--by day` and the window alone print them, so Cost and Flow read the same lines.
const HOURS = { claimToPr: 1, prToOwner: 1, ownerToMerge: 1, claimToMerge: 1 };
const measuresOf = (since: string, until: string) => ({
  tokensPerMerge: 1,
  tokensPerMergeByHost: {},
  merges: 1,
  firstTryRate: 1,
  ownerStops: 0,
  heldStarts: 0,
  heldByReason: {},
  medianHours: HOURS,
  ownerTouchesPerMerge: 0,
  runs: { tasks: 1, withOwner: 0 },
  window: { since, until },
});
const PERIODS = [
  measuresOf('2026-12-07T00:00:00.000Z', '2026-12-08T00:00:00.000Z'),
  measuresOf('2026-12-08T00:00:00.000Z', '2026-12-09T00:00:00.000Z'),
];
const ROWS = ['acme/site', 'acme/app', 'acme/site'].map((repo) => ({
  repo,
  issue: 1,
  pr: null,
  job: 'build',
  kind: 'build',
  host: null,
  start: '2026-12-07T09:00:00.000Z',
  end: '2026-12-07T10:00:00.000Z',
  outcome: null,
  tokens: 1,
  taskOutcome: null,
  taskScore: null,
}));
const PHASES = {
  queued: null,
  claimed: null,
  build: null,
  push: null,
  ci: [],
  review: [],
  fix: [],
  owner: [],
  merge: null,
};
const taskOf = (issue: number, outcome: string | null, end: string | null) => ({
  repo: 'acme/site',
  issue,
  pr: null,
  outcome,
  start: '2026-12-01T00:00:00.000Z',
  end,
  phases: PHASES,
  counts: { followUps: 0, conflicts: 0 },
  jobs: [],
  score: null,
  shares: { time: {}, tokens: null },
});
// Before the window, at its start, inside it, at its end and running: the second and third ended in it.
const TASKS = [
  taskOf(1, 'merged', '2026-12-06T23:59:59.000Z'),
  taskOf(2, 'merged', '2026-12-07T00:00:00.000Z'),
  taskOf(3, 'failed', '2026-12-08T23:59:59.000Z'),
  taskOf(4, 'merged', '2026-12-09T00:00:00.000Z'),
  taskOf(5, null, null),
];

describe('the payload of the cost and flow routes', () => {
  it('Cost answers only the tasks that ended in its window and distinct repositories, and Flow distinct repositories', async () => {
    const { send } = await served({
      'cedarloom measures --json --since 7d --by day': JSON.stringify(PERIODS),
      'cedarloom measures --json --since 7d --rows': JSON.stringify(ROWS),
      'cedarloom measures --json --since 7d': JSON.stringify(
        measuresOf('2026-12-07T00:00:00.000Z', '2026-12-09T00:00:00.000Z'),
      ),
      'cedarloom tasks --json': JSON.stringify(TASKS),
    });
    const [, cost] = await send('GET', '/api/cost?since=7d&by=day');
    expect([cost.tasks.map(({ issue }: { issue: number }) => issue), cost.repos]).toEqual([
      [2, 3],
      ['acme/site', 'acme/app'],
    ]);
    const [, flow] = await send('GET', '/api/flow?since=7d');
    expect(flow.repos).toEqual(['acme/site', 'acme/app']);
  });
});

describe('the scope of the cost and flow routes', () => {
  it('passes one repository or several owners as flags, and runs nothing for a name a command could take for a flag', async () => {
    const { send, ran } = await served({
      'cedarloom measures --json --since 7d --by day --repo acme/site': '[]',
      'cedarloom measures --json --since 7d --by day --owner acme --owner beta': '[]',
      'cedarloom measures --json --since 7d --rows': '[]',
      'cedarloom tasks --json': '[]',
    });
    const empty = { periods: [], rows: [], tasks: [], repos: [] };
    expect(await send('GET', '/api/cost?since=7d&by=day&repo=acme/site')).toEqual([200, empty]);
    expect(await send('GET', '/api/cost?since=7d&by=day&owner=acme&owner=beta')).toEqual([200, empty]);
    expect(await send('GET', '/api/flow?since=7d&repo=--help/x')).toEqual([
      400,
      { code: 'api.bad-fields', params: { issues: ['repo'] } },
    ]);
    expect(ran.filter((line) => line.includes('--by day'))).toEqual([
      'cedarloom measures --json --since 7d --by day --repo acme/site',
      'cedarloom measures --json --since 7d --by day --owner acme --owner beta',
    ]);
  });
});

describe('the flow route', () => {
  it('passes a window of the flow to cedarloom as --since, and runs nothing for another', async () => {
    const { send, ran } = await served({});
    expect(await send('GET', '/api/flow?since=1y')).toEqual([
      400,
      { code: 'api.bad-fields', params: { issues: ['since'] } },
    ]);
    expect(ran).toEqual([]);
    expect(await send('GET', '/api/flow?since=30d')).toEqual([
      503,
      { code: 'command.missing', params: { command: 'cedarloom' } },
    ]);
    expect(ran).toContain('cedarloom measures --json --since 30d');
  });
});

describe('the queue move', () => {
  it('moves an entry to the bottom with cedarloom queue move, then answers the queue', async () => {
    const queue = { starts: [], unreached: ['acme/docs#3', 'acme/site#14'] };
    const { send, ran } = await served({
      'cedarloom queue move acme/docs#3 999999': '1. acme/site#14\n2. acme/docs#3\n',
      'cedarloom queue --json': JSON.stringify(queue),
    });
    expect(await send('POST', '/api/queue/move', { issue: 'acme/docs#3', to: 'bottom' })).toEqual([
      200,
      { ...queue, findings: [] },
    ]);
    expect(ran).toEqual(['cedarloom queue move acme/docs#3 999999', 'cedarloom queue --json']);
  });

  it.each([
    [{ issue: '--help', to: 'top' }, 'issue'],
    [{ issue: 'acme/site#0', to: 'top' }, 'issue'],
    [{ issue: 'acme/site#1 & calc', to: 'top' }, 'issue'],
    [{ issue: 'acme/site#1', to: 'up' }, 'to'],
  ])('runs nothing for the move %j', async (payload, field) => {
    const { send, ran } = await served({});
    expect(await send('POST', '/api/queue/move', payload)).toEqual([
      400,
      { code: 'api.bad-fields', params: { issues: [field] } },
    ]);
    expect(ran).toEqual([]);
  });
});

describe('the usage report', () => {
  it('opens the report', async () => {
    const { send, opened } = await served({}, true);
    expect(await send('POST', '/api/report')).toEqual([200, { path: REPORT }]);
    expect(opened).toEqual([REPORT]);
  });

  it('answers 404 while there is no report', async () => {
    const { send, opened } = await served({});
    expect(await send('POST', '/api/report')).toEqual([404, { code: 'report.missing', params: { path: REPORT } }]);
    expect(opened).toEqual([]);
  });
});

describe('the bench routes', () => {
  it('reads the runs of bench.jsonl in the state folder', async () => {
    const tokens = { input_tokens: 1, output_tokens: 2, cache_creation_input_tokens: 3, cache_read_input_tokens: 4 };
    const configuration = { host: 'claude', model: 'opus', variant: 'full' };
    const run = {
      at: '2026-12-12T10:00:00.000Z',
      suite: 'default',
      task: 'acme/site#7',
      configuration,
      run: 1,
      solved: true,
      capped: false,
      timedOut: false,
      error: null,
      tokens,
      wallMs: 60_000,
    };
    const { send } = await served({}, false, { [BENCH]: `\n${JSON.stringify(run)}` });
    expect(await send('GET', '/api/bench')).toEqual([200, { runs: [run] }]);
  });

  it('adds the task of an issue with cedarloom bench add, and runs nothing for an issue a command could take for a flag', async () => {
    const { send, ran } = await served({ 'cedarloom bench add acme/site#7': 'added acme/site#7\n' });
    expect(await send('POST', '/api/bench/add', { issue: 'acme/site#7' })).toEqual([
      200,
      { output: 'added acme/site#7\n' },
    ]);
    expect(await send('POST', '/api/bench/add', { issue: '--help/x#1' })).toEqual([
      400,
      { code: 'api.bad-fields', params: { issues: ['issue'] } },
    ]);
    expect(ran).toEqual(['cedarloom bench add acme/site#7']);
  });
});
