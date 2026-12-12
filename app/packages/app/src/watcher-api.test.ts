import type { Exec } from '@cedarloom/use-cases';
import { describe, expect, it, onTestFinished } from 'vitest';
import { buildServer } from './server.ts';
import { Session } from './session.ts';

const HOST = '127.0.0.1:0';
const REPORT = '/state/cedarloom/report.html';

// A server whose cedarloom answers each command line from `answers` (null: not installed), with an exchanged session:
// cookie secret-1, CSRF value secret-2. `ran` and `opened` record the command lines run and the files opened.
const served = async (answers: Record<string, string | null>, report = false) => {
  const ran: string[] = [];
  const opened: string[] = [];
  const exec: Exec = async (command, args) => {
    const line = [command, ...args].join(' ');
    ran.push(line);
    const stdout = answers[line] ?? null;
    return stdout === null ? null : { exitCode: stdout === '' ? 1 : 0, stdout, stderr: '' };
  };
  const machine = { exec, report: REPORT, exists: () => report, open: (path: string) => void opened.push(path) };
  let count = 0;
  const session = new Session({ now: () => 0, secret: () => `secret-${count++}` });
  const clock = { now: () => new Date(0), newRunId: () => 'r1' };
  const project = { root: '', storeDir: '', clock, node: '26.13.0', required: '>=26', cwd: '' };
  const app = await buildServer({ session, log: () => undefined, project, machine, ui: '' });
  onTestFinished(() => app.close());
  await app.inject({ method: 'POST', url: '/api/session', headers: { host: HOST }, payload: { token: 'secret-0' } });
  const headers = { host: HOST, cookie: 'cedarloom_session_0=secret-1', 'x-cedarloom-csrf': 'secret-2' };
  const send = async (method: 'GET' | 'POST', url: string, payload?: object) => {
    const reply = await app.inject({ method, url, headers, ...(payload === undefined ? {} : { payload }) });
    return [reply.statusCode, reply.json()];
  };
  return { send, ran, opened };
};

describe('the watcher routes', () => {
  it('answers GET /api/config with the rows cedarloom printed', async () => {
    const row = { host: 'codex', key: 'hooks', suggested: true, actual: false, state: 'differs', fix: 'trust' };
    const { send } = await served({ 'cedarloom config compare': JSON.stringify({ rows: [row] }) });
    expect(await send('GET', '/api/config')).toEqual([200, { rows: [row] }]);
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
      { code: 'command.failed', params: { command: 'cedarloom poll', exitCode: 1 } },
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

describe('the cost route', () => {
  it('reads the cost of the window the query names, and runs nothing for another window', async () => {
    const { send, ran } = await served({
      'cedarloom measures --json --since 7d --by day': '[]',
      'cedarloom measures --json --since 7d --rows': '[]',
      'cedarloom tasks --json': '[]',
    });
    expect(await send('GET', '/api/cost?since=7d&by=day')).toEqual([200, { periods: [], rows: [], tasks: [] }]);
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
