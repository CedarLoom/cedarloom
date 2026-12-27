import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Exec, ExecBytes, Executed } from '@cedarloom/use-cases';
import { afterAll, describe, expect, it, onTestFinished, vi } from 'vitest';
import { idleMachine } from './idle-machine.ts';
import { buildServer } from './server.ts';
import { Session } from './session.ts';
import type { Machine } from './route-context.ts';

const HOST = '127.0.0.1:0';
// The machine's files, and no long-running extension action to start.
const FIXED = {
  open: async () => true,
  answered: idleMachine.answered,
  watcher: '/state/cedarloom/watcher',
  userConfig: '/state/cedarloom.json',
  spawn: () => null,
  stored: idleMachine.stored,
};

// A server on `machine` with an exchanged session: cookie secret-1, CSRF value secret-2, which `headers` carry; it logs to `log`.
const withSession = async (machine: Machine, log: (text: string) => void) => {
  let count = 0;
  const session = new Session({ now: () => 0, nonce: () => `secret-${count++}` });
  const app = await buildServer({ session, log, machine, ui: '', metrics: { record: () => undefined } });
  onTestFinished(() => app.close());
  await app.inject({ method: 'POST', url: '/api/session', headers: { host: HOST }, payload: { token: 'secret-0' } });
  return { app, headers: { host: HOST, cookie: 'cedarloom_session_0=secret-1', 'x-cedarloom-csrf': 'secret-2' } };
};

// The answer of a list in turn, of anything else itself.
const nextOf = <T>(answer: T | T[]): T | undefined => (Array.isArray(answer) ? answer.shift() : answer);

// What `exec` prints as bytes: its answer's text as Latin-1, one byte a character.
const bytesOf =
  (exec: Exec): ExecBytes =>
  async (command, args) => {
    const done = await exec(command, args);
    return done === null ? null : { ...done, stdout: Buffer.from(done.stdout, 'latin1') };
  };

// The commands an exec runs: each one's line, and its stdin ('' for none) by its line.
const recorder = () => {
  const ran: string[] = [];
  const stdin: Record<string, string> = {};
  const note = (line: string, input: string | undefined) => {
    ran.push(line);
    stdin[line] = input ?? '';
  };
  return { ran, stdin, note };
};

// The config files of `files` as their JSON, null where there is none.
const readsIn = (files: Record<string, string>): Pick<Machine, 'config'> => ({
  config: async (path) => ({ ok: true, value: path in files ? JSON.parse(files[path] ?? '') : null }),
});

// A server whose cedarloom answers each command line from `answers` (a text: its stdout, with exit code 1 when empty; null: not
// installed; a promise: once it settles; a list: its texts in turn) and whose files hold `files`. `ran` records the command lines run, `folders` the folders a config route ran them in, `logged` what the server logs; `later` moves its clock on.
// A command started on its own in a folder, noted with a trailing &.
const starter =
  (folders: string[], note: (line: string, input: string | undefined) => void) =>
  (folder: string) =>
  async (command: 'cedarloom', args: readonly string[]) => {
    folders.push(folder);
    note(`${[command, ...args].join(' ')} &`, undefined);
    return 'started' as const;
  };

const served = async (
  answers: Record<string, string | (string | Promise<string>)[] | Promise<string> | Executed | null>,
  files: Record<string, string> = {},
  restart: Machine['restart'] = async () => null,
  over: Partial<Machine> = {},
) => {
  const { ran, stdin, note } = recorder();
  const exec: Exec = async (command, args, input) => {
    // The fields a read of the tasks names follow from its schema.
    const line = [command, ...args].join(' ').replace(/ --fields \S+$/, '');
    note(line, input);
    const answer = (await nextOf(answers[line])) ?? null;
    if (answer === null || typeof answer === 'object') return answer;
    return { exitCode: answer === '' ? 1 : 0, stdout: answer, stderr: '' };
  };
  let time = 0;
  const folders: string[] = [];
  const execIn = (folder: string): Exec => {
    folders.push(folder);
    return exec;
  };
  const machine = {
    exec,
    execIn,
    execBytes: bytesOf(exec),
    ...readsIn(files),
    now: () => time,
    version: '0.9.0',
  };
  const logged: string[] = [];
  const started = { ...FIXED, startIn: starter(folders, note), restart };
  const { app, headers } = await withSession({ ...started, ...machine, ...over }, (text) => void logged.push(text));
  const send = async (method: 'GET' | 'POST' | 'PUT', url: string, payload?: object) => {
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
  // A GET's whole reply, its body as bytes.
  const raw = (url: string) => app.inject({ method: 'GET', url, headers });
  const later = (ms: number) => {
    time += ms;
  };
  return { send, post, get, raw, ran, stdin, folders, logged, later, app, cookie: headers.cookie };
};

// Each command line's subcommand, without the arguments the use cases own; one started on its own ends in &.
const commands = (ran: readonly string[]): string[] =>
  ran.map((line) => {
    const name = /^cedarloom ([a-z]+(?: [a-z]+)?)(?= |$)/.exec(line)?.[1] ?? line;
    return line.endsWith(' &') ? `${name} &` : name;
  });

// The reads of the features, and a switch of one: read, write, wake the watcher, read again.
const FEATURES = ['config show', 'config schema'];
const SWITCH = [...FEATURES, 'config set', 'poll', ...FEATURES];

const DOCTOR = 'cedarloom doctor --json';
const LIST = 'cedarloom watch list --json';
// The clone of acme/app, a folder with a .git folder, and the watch list that names it, for a config route with ?clone.
// native expands Windows 8.3 short names (RUNNER~1), as rootOf resolves the paths the server answers with.
const APP_CLONE = realpathSync.native(mkdtempSync(join(tmpdir(), 'app-')));
mkdirSync(join(APP_CLONE, '.git'));
afterAll(() => rmSync(APP_CLONE, { recursive: true }));
const IN_APP = {
  [LIST]: JSON.stringify({
    repos: [{ repo: 'acme/app', workMode: 'build', merge: true, clone: APP_CLONE, cloned: true }],
    pages: {},
  }),
};
// What cedarloom watch list prints for acme/site, and the answer of GET /api/watcher/repos for it.
const watching = (workMode: string) =>
  JSON.stringify({
    repos: [{ repo: 'acme/site', workMode, merge: true, clone: '/nowhere/site', cloned: false }],
    pages: {},
  });
const watched = (workMode: string) => ({
  repos: [{ repo: 'acme/site', workMode, clone: null }],
  pages: {},
  findings: [],
});
const SIX_HOURS = 21_600_000;
// The failure header of an answer whose newer read, a doctor that printed nothing, failed.
const DOCTOR_FAILED = encodeURIComponent(
  JSON.stringify({ code: 'command.failed', params: { command: DOCTOR, exitCode: 1, message: null } }),
);
const checks = (status: string) => ({ checks: [{ id: 'watcher', status, text: 'watcher running' }] });

describe('the last answer of a slow read', () => {
  it('answers a slow read at once with its last answer and its age while a fresh read runs', async () => {
    const answers: Record<string, string | Promise<string>> = { [DOCTOR]: JSON.stringify(checks('pass')) };
    const { get, later } = await served(answers);
    expect(await get('/api/setup')).toEqual([200, checks('pass'), '0', undefined]);
    answers[DOCTOR] = new Promise<string>(() => undefined);
    later(SIX_HOURS + 1500);
    expect(await get('/api/setup')).toEqual([200, checks('pass'), '21601', undefined]);
    later(1000);
    expect(await get('/api/setup')).toEqual([200, checks('pass'), '21602', undefined]);
  });

  it('answers with its last answer after a failed read, and the failure', async () => {
    const answers: Record<string, string | Promise<string>> = { [DOCTOR]: JSON.stringify(checks('pass')) };
    const { get, later } = await served(answers);
    await get('/api/setup');
    const failing = Promise.withResolvers<string>();
    answers[DOCTOR] = failing.promise;
    later(SIX_HOURS);
    await get('/api/setup');
    failing.resolve('');
    answers[DOCTOR] = new Promise<string>(() => undefined);
    await expect.poll(() => get('/api/setup')).toEqual([200, checks('pass'), '21600', DOCTOR_FAILED]);
  });

  it('throws the error of a read that threw once, then answers with its last answer and the failure', async () => {
    const answers: Record<string, string | Promise<string>> = { [DOCTOR]: JSON.stringify(checks('pass')) };
    const { get, later } = await served(answers);
    await get('/api/setup');
    const throwing = Promise.withResolvers<string>();
    answers[DOCTOR] = throwing.promise;
    later(SIX_HOURS);
    await get('/api/setup');
    throwing.reject(new Error('killed by its timeout'));
    answers[DOCTOR] = new Promise<string>(() => undefined);
    await expect.poll(async () => (await get('/api/setup'))[0]).toBe(500);
    const failure = encodeURIComponent(JSON.stringify({ code: 'api.internal', params: {} }));
    expect(await get('/api/setup')).toEqual([200, checks('pass'), '21600', failure]);
  });
});

describe('the reads that crawl GitHub', () => {
  it.each([
    ['/api/todo', 'cedarloom todo --json', '{"steps":[],"reads":[]}', { steps: [], reads: [], findings: [] }],
    [
      '/api/watcher/repos',
      'cedarloom watch list --json',
      '{"repos":[{"repo":"acme/site","workMode":"build","merge":true,"clone":"/nowhere/site","cloned":false}],"pages":{}}',
      { repos: [{ repo: 'acme/site', workMode: 'build', clone: null }], pages: {}, findings: [] },
    ],
    ['/api/config', 'cedarloom config compare', '{"rows":[]}', { rows: [] }],
  ])(
    'answers a second GET %s within a minute from memory with its age, though the command now fails',
    async (url, line, printed, body) => {
      const answers: Record<string, string> = { [line]: printed };
      const { get, later } = await served(answers);
      expect(await get(url)).toEqual([200, body, '0', undefined]);
      answers[line] = '';
      later(59_000);
      expect(await get(url)).toEqual([200, body, '59', undefined]);
    },
  );

  it('starts a fresh read at most once a minute after a failed read', async () => {
    const answers: Record<string, string> = { [DOCTOR]: JSON.stringify(checks('pass')) };
    const { get, later } = await served(answers);
    await get('/api/setup');
    answers[DOCTOR] = '';
    later(SIX_HOURS);
    await get('/api/setup');
    await expect.poll(() => get('/api/setup')).toEqual([200, checks('pass'), '21600', DOCTOR_FAILED]);
    answers[DOCTOR] = JSON.stringify(checks('fail'));
    later(59_000);
    expect(await get('/api/setup')).toEqual([200, checks('pass'), '21659', DOCTOR_FAILED]);
    expect(await get('/api/setup')).toEqual([200, checks('pass'), '21659', DOCTOR_FAILED]);
    later(1000);
    await get('/api/setup');
    await expect.poll(() => get('/api/setup')).toEqual([200, checks('fail'), '0', undefined]);
  });
});

describe('the setup checks', () => {
  it('runs doctor once for the pages of six hours, and at once on Check again and after a change of the user config', async () => {
    const folder = mkdtempSync(join(tmpdir(), 'cedarloom-config-'));
    onTestFinished(() => rmSync(folder, { recursive: true, force: true }));
    const userConfig = join(folder, 'cedarloom.json');
    writeFileSync(userConfig, '{}');
    const answers: Record<string, string> = { [DOCTOR]: JSON.stringify(checks('pass')) };
    const { get, send, later, ran } = await served(answers, {}, undefined, { userConfig });
    await get('/api/setup');
    later(3_600_000);
    await get('/api/setup');
    later(SIX_HOURS - 3_601_000);
    await get('/api/setup');
    expect(ran).toEqual([DOCTOR]);
    answers[DOCTOR] = JSON.stringify(checks('warn'));
    expect(await send('POST', '/api/setup/again')).toEqual([200, checks('warn')]);
    expect(ran).toEqual([DOCTOR, DOCTOR]);
    answers[DOCTOR] = JSON.stringify(checks('fail'));
    utimesSync(userConfig, 1, 1);
    await get('/api/setup');
    await expect.poll(() => get('/api/setup')).toEqual([200, checks('fail'), '0', undefined]);
    expect(ran).toEqual([DOCTOR, DOCTOR, DOCTOR]);
  });

  it('keeps the checks over a restart, until the installed command has another version', async () => {
    const kept = new Map<string, unknown>([
      ['setup', checks('pass')],
      ['cli', '0.9.0'],
    ]);
    const capabilities = 'cedarloom capabilities --json';
    const answers = {
      [capabilities]: ['{"version": "0.9.0"}', '{"version": "0.10.0"}', '{"version": "0.10.0"}'],
      [DOCTOR]: JSON.stringify(checks('fail')),
    };
    const { get, ran } = await served(answers, {}, undefined, storeOf(kept));
    expect(await get('/api/setup')).toEqual([200, checks('pass'), '3600', undefined]);
    await get('/api/cli/compat');
    expect(ran).toEqual([capabilities]);
    await get('/api/cli/compat');
    await expect.poll(() => get('/api/setup')).toEqual([200, checks('fail'), '0', undefined]);
    await get('/api/cli/compat');
    expect(ran.filter((line) => line === DOCTOR)).toEqual([DOCTOR]);
  });
});

describe('the setup checks read on request', () => {
  it('refuses with the failure of the read, while the page keeps the checks before it', async () => {
    const answers: Record<string, string> = { [DOCTOR]: JSON.stringify(checks('pass')) };
    const { get, send } = await served(answers);
    await get('/api/setup');
    answers[DOCTOR] = '';
    expect(await send('POST', '/api/setup/again')).toEqual([
      502,
      { code: 'command.failed', params: { command: DOCTOR, exitCode: 1, message: null } },
    ]);
    expect(await get('/api/setup')).toEqual([200, checks('pass'), '0', DOCTOR_FAILED]);
  });

  it('reads checks stored without the version of their command anew', async () => {
    const answers = {
      'cedarloom capabilities --json': '{"version": "0.9.0"}',
      [DOCTOR]: JSON.stringify(checks('fail')),
    };
    const { get } = await served(answers, {}, undefined, storeOf(new Map([['setup', checks('pass')]])));
    await get('/api/cli/compat');
    await expect.poll(() => get('/api/setup')).toEqual([200, checks('fail'), '0', undefined]);
  });
});

describe('a read of what the polls of the watcher store', () => {
  it('starts a fresh read once a poll ended and not before, and answers the age of the oldest data', async () => {
    const watcher = mkdtempSync(join(tmpdir(), 'cedarloom-store-'));
    onTestFinished(() => rmSync(watcher, { recursive: true, force: true }));
    const polled = (msAgo: number) =>
      writeFileSync(
        join(watcher, 'watcher.json'),
        JSON.stringify({ pid: 4, polled: new Date(Date.now() - msAgo).toISOString() }),
      );
    polled(100_000);
    const ages = [90, 120].map((s, i) => ({ repo: `acme/r${i}`, at: new Date(Date.now() - s * 1000).toISOString() }));
    const line = 'cedarloom todo --json';
    const { raw, later, ran } = await served({ [line]: JSON.stringify({ steps: [], reads: ages }) }, {}, undefined, {
      watcher,
    });
    expect(Number((await raw('/api/todo')).headers['age'])).toBeGreaterThanOrEqual(120);
    later(3_600_000);
    expect((await raw('/api/todo')).headers['cedarloom-reading']).toBeUndefined();
    polled(0);
    expect((await raw('/api/todo')).headers['cedarloom-reading']).toBe('1');
    expect(ran).toEqual([line, line]);
  });
});

describe('the rows of a slow read', () => {
  it('gives the rows of the local files before the first answer, and the kept answer without a command after it', async () => {
    const row = { kind: 'merge', target: 'acme/app#12', reason: 'green', command: ['cedarloom', 'merge'] };
    const { send, ran } = await served({
      'cedarloom todo --json --local': JSON.stringify({ steps: [row], reads: [] }),
      'cedarloom todo --json': JSON.stringify({ steps: [{ ...row, reason: 'green and clean' }], reads: [] }),
    });
    expect(await send('GET', '/api/todo/rows')).toEqual([200, { steps: [row], reads: [], findings: [] }]);
    const all = [200, { steps: [{ ...row, reason: 'green and clean' }], reads: [], findings: [] }];
    expect(await send('GET', '/api/todo')).toEqual(all);
    const before = ran.length;
    expect(await send('GET', '/api/todo/rows')).toEqual(all);
    expect(ran.length).toBe(before);
  });
});

// The answers stored before a start by name, each an hour old, and `kept`, what the apps on them store and drop.
const storeOf = (kept: Map<string, unknown>): Pick<Machine, 'stored'> => ({
  stored: {
    of: (name, schema) => ({
      load: () => (kept.has(name) ? { value: schema.parse(kept.get(name)), age: 3_600_000 } : null),
      begin: () => (value) => void kept.set(name, value),
      drop: () => void kept.delete(name),
    }),
    clear: () => kept.clear(),
  },
});

const steps = (reason: string) => ({
  steps: [{ kind: 'merge', target: 'acme/app#12', reason, command: ['cedarloom', 'merge'] }],
  reads: [],
  findings: [],
});

describe('the answer stored before a start', () => {
  it('answers the first request at once with its age and says that a newer one is being read, then stores that one', async () => {
    const kept = new Map<string, unknown>([['todo', steps('green')]]);
    const reading = Promise.withResolvers<string>();
    const { raw, get } = await served({ 'cedarloom todo --json': reading.promise }, {}, undefined, storeOf(kept));
    const first = await raw('/api/todo');
    expect([first.json(), first.headers['age'], first.headers['cedarloom-reading']]).toEqual([
      steps('green'),
      '3600',
      '1',
    ]);
    reading.resolve(JSON.stringify({ steps: steps('clean').steps, reads: [] }));
    await expect.poll(() => get('/api/todo')).toEqual([200, steps('clean'), '0', undefined]);
    expect((await raw('/api/todo')).headers['cedarloom-reading']).toBeUndefined();
    expect(kept.get('todo')).toEqual(steps('clean'));
  });

  it('starts no work in a clone only the stored watch list names', async () => {
    const kept = new Map<string, unknown>([['repos', { ...JSON.parse(IN_APP[LIST]), findings: [] }]]);
    const { send, ran } = await served({ [LIST]: watching('build') }, {}, undefined, storeOf(kept));
    const body = { feature: 'bench', scope: 'local', on: true };
    const [status, refusal] = await send('POST', '/api/features/switch?clone=acme/app', body);
    expect([status, refusal.code]).toEqual([404, 'project.clone-unknown']);
    expect(commands(ran)).toEqual(['watch list']);
  });

  it('a posted answer drops the stored steps', async () => {
    const kept = new Map<string, unknown>([['todo', { steps: [], reads: [], findings: [] }]]);
    const answered = { 'cedarloom answer acme/app#14 B --question IC_kwDOA1b2': 'answered\n' };
    const { send } = await served(answered, {}, undefined, storeOf(kept));
    const answer = { kind: 'question', target: 'acme/app#14', letter: 'B', question: 'IC_kwDOA1b2', title: '' };
    await send('POST', '/api/held', { answers: [answer], now: true });
    expect(kept.has('todo')).toBe(false);
  });

  it('a CLI update drops the stored answers that name what is installed, a watcher start every one', async () => {
    const kept = new Map<string, unknown>(['setup', 'todo', 'overview', 'report 7d'].map((name) => [name, {}]));
    const done = { 'cedarloom update': 'updated\n', 'cedarloom start': 'watcher: started\n' };
    const { send } = await served(done, {}, undefined, storeOf(kept));
    expect((await send('POST', '/api/cli/update'))[0]).toBe(200);
    expect([...kept.keys()]).toEqual(['overview', 'report 7d']);
    expect((await send('POST', '/api/fix', { kind: 'watcher-start' }))[0]).toBe(200);
    expect(kept.size).toBe(0);
  });
});

describe('a read that a failure or a change ends', () => {
  it('waits a minute after a read that ran longer than a minute and failed', async () => {
    const kept = new Map<string, unknown>([['setup', checks('pass')]]);
    const reading = Promise.withResolvers<string>();
    const { raw, ran, later } = await served({ [DOCTOR]: reading.promise }, {}, undefined, storeOf(kept));
    await raw('/api/setup');
    later(SIX_HOURS);
    await raw('/api/setup');
    later(70_000);
    reading.resolve('');
    await expect.poll(async () => (await raw('/api/setup')).headers['cedarloom-reading']).toBeUndefined();
    later(59_000);
    expect((await raw('/api/setup')).headers['cedarloom-reading']).toBeUndefined();
    expect(commands(ran)).toEqual(['doctor']);
  });

  it('a pause retires the watch list read before it, also where the read after it fails', async () => {
    const kept = new Map<string, unknown>([['repos', { ...JSON.parse(watching('build')), findings: [] }]]);
    const before = Promise.withResolvers<string>();
    const lists: (string | Promise<string>)[] = [before.promise, ''];
    const { send, get } = await served(
      { [LIST]: lists, 'cedarloom mode acme/site watch': 'mode watch acme/site\n' },
      {},
      undefined,
      storeOf(kept),
    );
    expect((await get('/api/watcher/repos'))[2]).toBe('3600');
    expect((await send('POST', '/api/watcher/mode', { repo: 'acme/site', workMode: 'watch' }))[0]).toBe(200);
    before.resolve(watching('build'));
    await before.promise;
    expect((await get('/api/watcher/repos'))[2]).toBe('3600');
    expect(kept.has('repos')).toBe(false);
  });
});

describe('a request whose read a change interrupts', () => {
  it.each([
    ['the first list', 0],
    ['a list a minute old', 61_000],
  ])('a read of the projects that a pause interrupts takes the list read after the pause, with %s', async (_, age) => {
    const before = Promise.withResolvers<string>();
    const all = [IN_APP[LIST], before.promise, JSON.stringify({ repos: [], pages: {} })];
    const lists = age === 0 ? all.slice(1) : all;
    const { send, later } = await served({
      [LIST]: lists,
      'cedarloom mode acme/app watch': 'mode watch acme/app\n',
      'cedarloom project --json': JSON.stringify({ projects: [], reads: [] }),
    });
    if (age > 0) await send('GET', '/api/watcher/repos');
    later(age);
    const projects = send('GET', '/api/projects');
    await expect.poll(() => lists.length).toBe(1);
    await send('POST', '/api/watcher/mode', { repo: 'acme/app', workMode: 'watch' });
    before.resolve(IN_APP[LIST]);
    expect(await projects).toEqual([200, { projects: [], reads: [], findings: [] }]);
  });

  it('answers a read a CLI update interrupts with a read of its own', async () => {
    const before = Promise.withResolvers<string>();
    const lists: (string | Promise<string>)[] = [watching('build'), before.promise, watching('watch')];
    const { send, later } = await served(
      { [LIST]: lists, 'cedarloom update': 'updated\n' },
      {},
      undefined,
      storeOf(new Map()),
    );
    await send('GET', '/api/watcher/repos');
    later(61_000);
    const projects = send('GET', '/api/projects');
    await expect.poll(() => lists.length).toBe(1);
    await send('POST', '/api/cli/update');
    before.resolve(watching('build'));
    expect((await projects)[1].code).not.toBe('api.internal');
  });
});

describe('a first read that failed', () => {
  it('answers the refusal of a first read that failed for a minute, then reads again', async () => {
    const answers: Record<string, string> = { [DOCTOR]: '' };
    const { get, later } = await served(answers);
    const refusal = { code: 'command.failed', params: { command: DOCTOR, exitCode: 1, message: null } };
    expect(await get('/api/setup')).toEqual([502, refusal, undefined, undefined]);
    answers[DOCTOR] = JSON.stringify(checks('pass'));
    later(59_000);
    expect(await get('/api/setup')).toEqual([502, refusal, undefined, undefined]);
    later(1000);
    expect(await get('/api/setup')).toEqual([200, checks('pass'), '0', undefined]);
  });

  it('throws the error of a first read that threw, then answers api.internal for a minute without reading again', async () => {
    const threw = Promise.reject(new Error('killed by its timeout'));
    // Handled here too, as the read awaits it only once the request arrives.
    threw.catch(() => undefined);
    const answers: Record<string, Promise<string>> = { [DOCTOR]: threw };
    const { get, later, ran } = await served(answers);
    expect((await get('/api/setup'))[0]).toBe(500);
    answers[DOCTOR] = Promise.resolve(JSON.stringify(checks('pass')));
    later(59_000);
    expect(await get('/api/setup')).toEqual([500, { code: 'api.internal', params: {} }, undefined, undefined]);
    expect(commands(ran)).toEqual(['doctor']);
    later(1000);
    expect(await get('/api/setup')).toEqual([200, checks('pass'), '0', undefined]);
  });
});

describe('a command output of another shape', () => {
  it('cli compat version equal: answers 502 naming the field and both versions when cedarloom at the app version prints a document of another shape', async () => {
    const { send } = await served({
      'cedarloom config show --json --local': JSON.stringify({ models: { build: { layer: 'user' } } }),
      'cedarloom capabilities --json': '{"version": "0.9.0"}',
    });
    const command = 'cedarloom config show --json --local';
    const params = {
      command,
      field: '$.repo',
      expected: 'string',
      received: 'missing',
      version: '0.9.0',
      app: '0.9.0',
    };
    expect(await send('GET', '/api/agents')).toEqual([502, { code: 'command.shape', params }]);
  });
});

describe('findings of a page', () => {
  it('finding shape classified: a refusal the overview carries as a finding names both versions when they differ, or the app where they are equal', async () => {
    const overview = readFileSync(new URL('../../use-cases/src/fixtures/overview.json', import.meta.url), 'utf8');
    const read = async (version: string) =>
      (
        await served({
          'cedarloom overview --json': overview,
          'cedarloom list --json': JSON.stringify([{ job: 1 }]),
          'cedarloom capabilities --json': `{"version": "${version}"}`,
        })
      ).send('GET', '/api/overview');
    const [status, old] = await read('0.8.0');
    expect(status).toBe(200);
    expect(old.findings).toContainEqual({
      code: 'cli.mismatch',
      severity: 'warning',
      params: { version: '0.8.0', app: '0.9.0' },
    });
    const [, fits] = await read('0.9.0');
    expect(fits.findings).toContainEqual(
      expect.objectContaining({
        code: 'command.shape',
        severity: 'warning',
        params: expect.objectContaining({ app: '0.9.0' }),
      }),
    );
  });
});

describe('CLI compatibility routes', () => {
  it('cli compat mismatch: answers 502 with cli.mismatch on shape mismatch, reports compat and runs cedarloom update behind CSRF', async () => {
    const { send, post, ran } = await served({
      'cedarloom config show --json --local': JSON.stringify({ models: { build: { layer: 'user' } } }),
      'cedarloom capabilities --json': '{"version": "0.8.0"}',
      'cedarloom update': 'updated cedarloom\n',
    });
    expect(await send('GET', '/api/cli/compat')).toEqual([200, { status: 'mismatch', version: '0.8.0', app: '0.9.0' }]);
    expect(await send('GET', '/api/agents')).toEqual([
      502,
      { code: 'cli.mismatch', params: { version: '0.8.0', app: '0.9.0' } },
    ]);
    expect(await post('/api/cli/update', {}, { host: HOST, cookie: 'cedarloom_session_0=secret-1' })).toEqual([
      403,
      { code: 'session.csrf', params: {} },
    ]);
    expect(ran).not.toContain('cedarloom update');
    expect(await send('POST', '/api/cli/update')).toEqual([200, { output: 'updated cedarloom\n', restart: null }]);
    expect(ran).toContain('cedarloom update');
  });
});

const RESTARTING = {
  kind: 'restarting',
  version: '1.0.0',
  step: 'npx @cedarloom/app@1.0.0',
  token: 't',
  proof: 'p',
} as const;

describe('CLI update and the app restart', () => {
  it('an update that leaves the command at another version answers the restart, then hands over once the answer is sent', async () => {
    const asked: string[] = [];
    let handedOver = false;
    const { send } = await served(
      { 'cedarloom capabilities --json': '{"version": "cedarloom 1.0.0"}', 'cedarloom update': 'updated\n' },
      {},
      async (version) => {
        asked.push(version);
        return {
          answer: RESTARTING,
          handOver: () => {
            handedOver = true;
          },
        };
      },
    );
    expect(await send('POST', '/api/cli/update')).toEqual([200, { output: 'updated\n', restart: RESTARTING }]);
    expect([asked, handedOver]).toEqual([['1.0.0'], true]);
  });

  it('an update that leaves the command at the app version restarts nothing', async () => {
    const asked: string[] = [];
    const { send } = await served(
      { 'cedarloom capabilities --json': '{"version": "0.9.0"}', 'cedarloom update': 'updated\n' },
      {},
      async (version) => {
        asked.push(version);
        return null;
      },
    );
    expect(await send('POST', '/api/cli/update')).toEqual([200, { output: 'updated\n', restart: null }]);
    expect(asked).toEqual([]);
  });

  it('clears remembered failed reads after a successful CLI update so the next read runs at once', async () => {
    const answers: Record<string, string> = {
      [DOCTOR]: '{"checks":"bad"}',
      'cedarloom capabilities --json': '{"version": "0.46.0"}',
      'cedarloom update': 'updated\n',
    };
    const { send } = await served(answers);
    expect((await send('GET', '/api/setup'))[0]).toBe(502);
    answers[DOCTOR] = JSON.stringify(checks('pass'));
    expect((await send('POST', '/api/cli/update'))[0]).toBe(200);
    expect(await send('GET', '/api/setup')).toEqual([200, checks('pass')]);
  });
});

describe('CLI update cache reset under in-flight reads and deferred errors', () => {
  it('answers the first read after a successful CLI update with a fresh read', async () => {
    const answers: Record<string, string> = {
      [DOCTOR]: JSON.stringify(checks('pass')),
      'cedarloom update': 'updated\n',
    };
    const { send } = await served(answers);
    expect(await send('GET', '/api/setup')).toEqual([200, checks('pass')]);
    answers[DOCTOR] = JSON.stringify(checks('fail'));
    expect((await send('POST', '/api/cli/update'))[0]).toBe(200);
    expect(await send('GET', '/api/setup')).toEqual([200, checks('fail')]);
  });

  it('retires an in-flight read and logs a deferred background error on CLI update', async () => {
    const throwing = Promise.withResolvers<string>();
    const stale = Promise.withResolvers<string>();
    const answers: Record<string, string | Promise<string>> = {
      [DOCTOR]: JSON.stringify(checks('pass')),
      'cedarloom update': 'updated\n',
    };
    const { send, get, later, logged } = await served(answers);
    await get('/api/setup');
    answers[DOCTOR] = throwing.promise;
    later(SIX_HOURS);
    await get('/api/setup');
    throwing.reject(new Error('pre-update timeout'));
    await throwing.promise.catch(() => undefined);
    // Let the server's background catch handler record the deferred error before updating.
    await Promise.resolve();
    expect((await send('POST', '/api/cli/update'))[0]).toBe(200);
    expect(logged.join('')).toContain('pre-update timeout');

    answers[DOCTOR] = stale.promise;
    // After the update no answer is kept, so this request waits on the read the next update retires.
    const retired = get('/api/setup');
    expect((await send('POST', '/api/cli/update'))[0]).toBe(200);
    answers[DOCTOR] = JSON.stringify(checks('fail'));
    await get('/api/setup');
    stale.resolve('');
    await retired;
    await expect.poll(() => get('/api/setup')).toEqual([200, checks('fail'), '0', undefined]);
  });
});

describe('the watcher routes', () => {
  it('answers GET /api/config with the rows cedarloom printed', async () => {
    const row = { agent: 'codex', key: 'hooks', suggested: true, actual: false, state: 'differs', fix: 'trust' };
    const { send } = await served({ 'cedarloom config compare': JSON.stringify({ rows: [row] }) });
    expect(await send('GET', '/api/config')).toEqual([200, { rows: [row] }]);
  });

  it("answers GET /api/thresholds with Home's thresholds as config show prints them under app", async () => {
    const shown = {
      models: {},
      app: { stalePollMinutes: 30, failedTaskHours: 24, usageNearPoints: 8, stuckMinutes: 45 },
    };
    const { send } = await served({ 'cedarloom config show --json --local': JSON.stringify(shown) });
    expect(await send('GET', '/api/thresholds')).toEqual([
      200,
      { stalePollMinutes: 30, failedTaskHours: 24, usageNearPoints: 8, stuckMinutes: 45 },
    ]);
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
});

describe('a change of mode', () => {
  it('sets the mode of a repository, answers with what cedarloom printed and reads the watched repositories anew', async () => {
    const answers = { 'cedarloom mode acme/site watch': 'mode watch acme/site\n', [LIST]: watching('build') };
    const { send, get, ran, later } = await served(answers);
    expect(await get('/api/watcher/repos')).toEqual([200, watched('build'), '0', undefined]);
    later(10_000);
    answers[LIST] = watching('watch');
    expect(await send('POST', '/api/watcher/mode', { repo: 'acme/site', workMode: 'watch' })).toEqual([
      200,
      { output: 'mode watch acme/site\n' },
    ]);
    expect(await get('/api/watcher/repos')).toEqual([200, watched('watch'), '0', undefined]);
    expect(commands(ran)).toEqual(['watch list', 'mode', 'watch list']);
  });

  it('reads the watched repositories after a change once the read that ran before it ends', async () => {
    const before = Promise.withResolvers<string>();
    const answers: Record<string, string | Promise<string>> = {
      'cedarloom mode acme/site build': 'mode build acme/site\n',
      [LIST]: watching('watch'),
    };
    const { send, get, later } = await served(answers);
    await get('/api/watcher/repos');
    answers[LIST] = before.promise;
    later(60_000);
    await get('/api/watcher/repos');
    answers[LIST] = watching('build');
    const changed = send('POST', '/api/watcher/mode', { repo: 'acme/site', workMode: 'build' });
    before.resolve(watching('watch'));
    expect(await changed).toEqual([200, { output: 'mode build acme/site\n' }]);
    expect(await get('/api/watcher/repos')).toEqual([200, watched('build'), '0', undefined]);
  });

  it('reads the watched repositories anew only after a change that worked', async () => {
    const { send, ran } = await served({ 'cedarloom mode acme/site watch': '', [LIST]: watching('build') });
    await send('GET', '/api/watcher/repos');
    expect((await send('POST', '/api/watcher/mode', { repo: 'acme/site', workMode: 'watch' }))[0]).toBe(502);
    expect(commands(ran)).toEqual(['watch list', 'mode']);
  });
});

// What cedarloom project prints of acme/app on a default branch.
const onBranch = (defaultBranch: string): string =>
  JSON.stringify({
    projects: [{ repo: 'acme/app', release: null, checks: null, defaultBranch, unreleased: null }],
    reads: [],
  });

describe('a write that changes what kept answers say', () => {
  const at = '2026-12-14T15:10:00.000Z';
  const history = readFileSync(new URL('../../use-cases/src/fixtures/history.json', import.meta.url), 'utf8');
  it.each([
    ['a change of mode', '/api/watcher/mode', { repo: 'acme/app', workMode: 'watch' }, 'pass'],
    ['a config fix', '/api/fix', { kind: 'config-set', key: 'daysKept', value: '14' }, 'fail'],
    ['a revert', '/api/history/revert', { at, target: 'user daysKept' }, 'fail'],
  ])('%s has the projects read anew, and one of the config the setup checks', async (_, url, body, setup) => {
    const { send, get } = await served({
      [DOCTOR]: ['pass', 'fail'].map((status) => JSON.stringify(checks(status))),
      'cedarloom project --json': ['main', 'next'].map(onBranch),
      'cedarloom mode acme/app watch': 'mode watch acme/app\n',
      'cedarloom config set daysKept 14': 'written\n',
      [`cedarloom history --json --since ${at}`]: history,
      ...IN_APP,
    });
    expect((await get('/api/projects'))[1].projects[0].defaultBranch).toBe('main');
    await get('/api/setup');
    expect((await send('POST', url, body))[0]).toBe(200);
    expect((await get('/api/projects'))[1].projects[0].defaultBranch).toBe('next');
    expect(await get('/api/setup')).toEqual([200, checks(setup), '0', undefined]);
  });
});

describe('a change of mode after a read that threw', () => {
  it('answers the renewed repositories after a change of mode, and logs the error of the read before it that threw', async () => {
    const threw = Promise.reject(new Error('killed by its timeout'));
    // Handled here too, as the read awaits it only once the request arrives.
    threw.catch(() => undefined);
    const answers: Record<string, string | Promise<string>> = {
      'cedarloom mode acme/site watch': 'mode watch acme/site\n',
      [LIST]: watching('build'),
    };
    const { send, get, later, logged } = await served(answers);
    await get('/api/watcher/repos');
    answers[LIST] = threw;
    later(60_000);
    await get('/api/watcher/repos');
    answers[LIST] = watching('watch');
    await send('POST', '/api/watcher/mode', { repo: 'acme/site', workMode: 'watch' });
    expect(await get('/api/watcher/repos')).toEqual([200, watched('watch'), '0', undefined]);
    expect(logged.join('')).toContain('killed by its timeout');
  });
});

describe("a setting of a repository's own watch entry", () => {
  const REPO = 'acme/site.github.io';
  // What cedarloom project prints for REPO of the watched owner acme.
  const recorded = () => {
    const { settings } = JSON.parse(
      readFileSync(new URL('../../use-cases/src/fixtures/project.json', import.meta.url), 'utf8'),
    );
    const entry = ['watch', 'owners', 'acme', 'repos', REPO];
    settings.workMode.key = [...entry, 'workMode'];
    return { [`cedarloom project ${REPO} --json`]: JSON.stringify({ repo: REPO, settings }) };
  };

  it('writes the setting beside the key cedarloom project names, in the user config', async () => {
    const at = `cedarloom config set --scope user watch.owners.acme.repos.${REPO}`;
    const writes = { [`${at}.maxWorkers 3`]: 'set\n', [`${at}.autonomy.level "low"`]: 'set\n' };
    const { send, ran } = await served({ ...recorded(), ...writes });
    const workers = { repo: REPO, setting: 'maxWorkers', value: 3 };
    expect(await send('POST', '/api/projects/setting', workers)).toEqual([200, { saved: true }]);
    const level = { repo: REPO, setting: 'autonomy.level', value: 'low' };
    expect(await send('POST', '/api/projects/setting', level)).toEqual([200, { saved: true }]);
    expect(ran).toEqual(expect.arrayContaining(Object.keys(writes)));
  });
});

describe('the watcher routes that check their input', () => {
  it('runs nothing for a repository name a command could take for a flag', async () => {
    const { send, ran } = await served({});
    expect(await send('POST', '/api/watcher/mode', { repo: '--help/x', workMode: 'build' })).toEqual([
      400,
      { code: 'api.bad-fields', params: { issues: ['repo'] } },
    ]);
    expect(ran).toEqual([]);
  });
});

const runOf = (runId: string, pr: number) => ({
  runId,
  repo: 'acme/site',
  tracker: null,
  issue: null,
  pr,
  risk: 'high',
  step: null,
  gates: {},
});

// A run's state that records nothing but its start.
const QUIET_RUN = {
  repo: null,
  outcome: null,
  reason: null,
  endedAt: null,
  trigger: null,
  agent: null,
  headSha: null,
  models: null,
  startedAt: '2026-12-11T09:02:00.000Z',
  steps: [],
  verdicts: [],
};

describe('the runs of a task', () => {
  const START = '2026-12-11T09:00:00.000Z';
  const LIST_SINCE = `cedarloom run list --since ${START} --json`;

  it('task runs route: answers the runs of the task the query names', async () => {
    const show = 'cedarloom run show r-71 --json';
    const state = {
      runId: 'r-71',
      ...QUIET_RUN,
      artifacts: [],
    };
    const { send, ran } = await served({
      [LIST_SINCE]: JSON.stringify({ runs: [runOf('r-71', 71), runOf('r-72', 72)], unreadable: [] }),
      [show]: JSON.stringify({ state, events: [] }),
    });
    expect(await send('GET', `/api/task-runs?repo=acme/site&pr=71&start=${START}`)).toEqual([
      200,
      { runs: [state], findings: [] },
    ]);
    expect(commands(ran)).toEqual(['run list', 'run show']);
  });

  it('task runs route: answers no runs, and runs nothing, for a query that names no issue or pull request or an empty span', async () => {
    const { send, ran } = await served({});
    const none = [`repo=acme/site&start=${START}`, `repo=acme/site&pr=71&start=${START}&end=2026-12-11T08:00:00.000Z`];
    const answers = await Promise.all(none.map((query) => send('GET', `/api/task-runs?${query}`)));
    expect(answers).toEqual(none.map(() => [200, { runs: [], findings: [] }]));
    expect(ran).toEqual([]);
  });

  it('task runs route: runs nothing for a query that a command could take for a flag', async () => {
    const { send, ran } = await served({});
    const queries = [
      `repo=--help/x&pr=71&start=${START}`,
      `repo=acme/site&pr=0&start=${START}`,
      `repo=acme/site&pr=--json&start=${START}`,
      'repo=acme/site&pr=71&start=--json',
      `repo=acme/site&pr=71&start=${START}&end=7d`,
    ];
    const answers = await Promise.all(queries.map(async (query) => (await send('GET', `/api/task-runs?${query}`))[0]));
    expect(answers).toEqual(queries.map(() => 400));
    expect(ran).toEqual([]);
  });
});

describe('the watcher reads', () => {
  it('reads the watched repositories with cedarloom watch list and answers the work mode of each', async () => {
    const { send, ran } = await served({ [LIST]: watching('watch') });
    expect(await send('GET', '/api/watcher/repos')).toEqual([200, watched('watch')]);
    expect(commands(ran)).toEqual(['watch list']);
  });

  it('answers the path of a watched clone only where it is the top of a working tree', async () => {
    const base = realpathSync.native(mkdtempSync(join(tmpdir(), 'cedarloom-clones-')));
    onTestFinished(() => rmSync(base, { recursive: true, force: true }));
    const docs = join(base, 'docs');
    mkdirSync(join(docs, '.git'), { recursive: true });
    mkdirSync(join(docs, 'site'));
    const listed = {
      repos: [
        { repo: 'acme/docs', workMode: 'build', merge: true, clone: docs, cloned: true },
        { repo: 'acme/site', workMode: 'build', merge: true, clone: join(docs, 'site'), cloned: true },
        { repo: 'acme/off', workMode: 'watch', merge: true, clone: docs, cloned: false },
      ],
      pages: {},
    };
    const { send } = await served({ [LIST]: JSON.stringify(listed) });
    expect(await send('GET', '/api/watcher/repos')).toEqual([
      200,
      {
        repos: [
          { repo: 'acme/docs', workMode: 'build', clone: docs },
          { repo: 'acme/site', workMode: 'build', clone: null },
          { repo: 'acme/off', workMode: 'watch', clone: null },
        ],
        pages: {},
        findings: [],
      },
    ]);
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
    expect(commands(ran)).toEqual(['cap']);
  });
});

describe('the job stop route', () => {
  it('runs cedarloom cancel for the one job of a checked task, then reads the overview anew, and passes a refusal on', async () => {
    const overview = 'cedarloom overview --json';
    const refused = { exitCode: 1, stdout: '', stderr: 'acme/site#12: worker w-2 already ended\n' };
    const { send, ran } = await served({
      [overview]: readFileSync(new URL('../../use-cases/src/fixtures/overview.json', import.meta.url), 'utf8'),
      'cedarloom list --json': '[]',
      'cedarloom cancel acme/site#12 --job w-1': 'acme/site#12: job w-1 cancelled\n',
      'cedarloom cancel acme/site#12 --job w-2': refused,
    });
    await send('GET', '/api/overview');
    expect(await send('POST', '/api/watcher/stop', { task: 'acme/site#12', job: 'w-1' })).toEqual([
      200,
      { output: 'acme/site#12: job w-1 cancelled\n' },
    ]);
    await send('GET', '/api/overview');
    expect(ran.filter((line) => line === overview)).toHaveLength(2);
    expect(await send('POST', '/api/watcher/stop', { task: 'acme/site#12', job: 'w-2' })).toEqual([
      502,
      {
        code: 'command.failed',
        params: {
          command: 'cedarloom cancel acme/site#12 --job w-2',
          exitCode: 1,
          message: 'acme/site#12: worker w-2 already ended',
        },
      },
    ]);
    const bad = [
      { task: 'acme/site#12' },
      { task: 'acme/site#12', job: '--help' },
      { task: 'acme/site#12', job: '' },
      { task: 'acme/site', job: 'w-1' },
      { task: '--all/x#1', job: 'w-1' },
    ];
    const answers = await Promise.all(bad.map((body) => send('POST', '/api/watcher/stop', body)));
    expect(answers.map(([status]) => status)).toEqual(bad.map(() => 400));
    expect(ran.filter((line) => line.startsWith('cedarloom cancel'))).toEqual([
      'cedarloom cancel acme/site#12 --job w-1',
      'cedarloom cancel acme/site#12 --job w-2',
    ]);
  });
});

describe('the model override routes', () => {
  it("model routes: set as the app's and clear run only with the session and CSRF value, an issue and choice texts", async () => {
    const overrides = {
      overrides: { 'acme/site#12': { from: 'app', at: '2026-12-18T09:30:00.000Z', texts: ['model:build:frontier'] } },
      grades: { 'acme/site#12': { claude: { frontier: ['opus'] } } },
    };
    const { send, ran, post } = await served({
      'cedarloom model set acme/site#12 model:build:frontier --app --expect none --json': JSON.stringify(overrides),
      'cedarloom model clear acme/site#12 --expect 2026-12-18T09:30:00.000Z --json': JSON.stringify({
        overrides: {},
        grades: {},
      }),
      'cedarloom model set acme/site#12 model:build:codex/gpt-6.2-sol effort:review:max --app --expect none --json':
        JSON.stringify(overrides),
    });
    expect(
      await send('POST', '/api/models', { issue: 'acme/site#12', texts: ['model:build:frontier'], expect: 'none' }),
    ).toEqual([200, overrides]);
    expect(
      await send('POST', '/api/models', { issue: 'acme/site#12', texts: [], expect: '2026-12-18T09:30:00.000Z' }),
    ).toEqual([200, { overrides: {}, grades: {} }]);
    // A target the CLI stored, an agent's model, is kept by an edit of another step.
    const kept = ['model:build:codex/gpt-6.2-sol', 'effort:review:max'];
    expect((await send('POST', '/api/models', { issue: 'acme/site#12', texts: kept, expect: 'none' }))[0]).toBe(200);
    const body = { issue: 'acme/site#12', texts: ['model:frontier'], expect: 'none' };
    expect(await post('/api/models', body, { host: HOST })).toEqual([401, { code: 'session.cookie', params: {} }]);
    const texts = ['--help', 'model:opus --cli', 'size:frontier', 'model:-frontier'];
    expect(
      await Promise.all(
        texts.map((text) => send('POST', '/api/models', { issue: 'acme/site#12', texts: [text], expect: 'none' })),
      ),
    ).toEqual(texts.map(() => [400, { code: 'api.bad-fields', params: { issues: ['texts.0'] } }]));
    expect(commands(ran)).toEqual(['model set', 'model clear', 'model set']);
  });
});

describe('the proposal routes', () => {
  const ID = '3f9a1c0b7d2e';
  const FILE = `cedarloom proposals file ${ID} --json`;
  const DISMISS = `cedarloom proposals dismiss ${ID} --type wrong --json`;

  it('proposal routes: file and dismiss run only with the session and CSRF value and a proposal id', async () => {
    const { send, ran, post } = await served({
      [FILE]: JSON.stringify({ id: ID, repo: 'acme/site', issue: 90, url: 'https://github.com/acme/site/issues/90' }),
      [DISMISS]: JSON.stringify({ id: ID, status: 'dismissed', type: 'wrong' }),
    });
    expect(await send('POST', '/api/proposals/file', { id: ID })).toEqual([
      200,
      { id: ID, repo: 'acme/site', issue: 90, url: 'https://github.com/acme/site/issues/90' },
    ]);
    expect(await send('POST', '/api/proposals/dismiss', { id: ID, type: 'wrong' })).toEqual([
      200,
      { id: ID, status: 'dismissed', type: 'wrong' },
    ]);
    expect(await send('POST', '/api/proposals/dismiss', { id: ID, type: 'later' })).toEqual([
      400,
      { code: 'api.bad-fields', params: { issues: ['type'] } },
    ]);
    const cookie = { host: HOST, cookie: 'cedarloom_session_0=secret-1' };
    const routes = ['/api/proposals/file', '/api/proposals/dismiss'];
    const guarded = await Promise.all(
      routes.flatMap((route) => [post(route, { id: ID }, { host: HOST }), post(route, { id: ID }, cookie)]),
    );
    expect(guarded).toEqual(
      routes.flatMap(() => [
        [401, { code: 'session.cookie', params: {} }],
        [403, { code: 'session.csrf', params: {} }],
      ]),
    );
    const ids = ['--status', '3F9A1C0B7D2E', '3f9a1c0b7d2', '3f9a1c0b7d2e0', '../3f9a1c0b7d', 7, null];
    const sent = await Promise.all(
      routes.flatMap((route) =>
        ids.map((id) => send('POST', route, route.endsWith('dismiss') ? { id, type: 'wontfix' } : { id })),
      ),
    );
    expect(sent).toEqual(sent.map(() => [400, { code: 'api.bad-fields', params: { issues: ['id'] } }]));
    expect(commands(ran)).toEqual(['proposals file', 'proposals dismiss']);
  });

  it('proposal routes: a refused file answers what cedarloom said', async () => {
    const { send } = await served({ [FILE]: '' });
    const [status, body] = await send('POST', '/api/proposals/file', { id: ID });
    expect([status, body.code]).toEqual([502, 'command.failed']);
  });
});

describe('the attention routes', () => {
  const MARKS = { marks: [{ id: 'task-gave-up:acme/site#12', state: 'resolved', at: '2026-12-18T12:00:00.000Z' }] };
  const RESOLVE =
    'cedarloom attention resolve task-gave-up:acme/site#12=2026-12-18T11:00:00.000Z mishap:slow-ci --json';

  it('attention routes: list the marks, and mark only checked entry ids', async () => {
    const { send, ran } = await served({
      'cedarloom attention list --json': JSON.stringify(MARKS),
      [RESOLVE]: JSON.stringify(MARKS),
    });
    expect(await send('GET', '/api/attention')).toEqual([200, MARKS]);
    const ids = ['task-gave-up:acme/site#12=2026-12-18T11:00:00.000Z', 'mishap:slow-ci'];
    expect(await send('POST', '/api/attention', { action: 'resolve', ids })).toEqual([200, MARKS]);
    const bad = [['--json'], ['mishap:a b'], ['Mishap:a'], [7]];
    expect(await Promise.all(bad.map((list) => send('POST', '/api/attention', { action: 'seen', ids: list })))).toEqual(
      bad.map(() => [400, { code: 'api.bad-fields', params: { issues: ['ids.0'] } }]),
    );
    expect(await send('POST', '/api/attention', { action: 'seen', ids: [] })).toEqual([
      400,
      { code: 'api.bad-fields', params: { issues: ['ids'] } },
    ]);
    expect(await send('POST', '/api/attention', { action: 'dismiss', ids })).toEqual([
      400,
      { code: 'api.bad-fields', params: { issues: ['action'] } },
    ]);
    expect(commands(ran)).toEqual(['attention list', 'attention resolve']);
  });
});

const ARTIFACT_RUN = '1c968edc-c2d6-4511-a2ff-6b5f32c70743';
const recorded = (id: string, name: string) => ({ id, name, kind: 'result', bytes: 10, step: 'build' });
const ARTIFACT_SHOWN = JSON.stringify({
  state: {
    runId: ARTIFACT_RUN,
    ...QUIET_RUN,
    artifacts: [
      recorded('art-png', 'shot.png'),
      recorded('art-text', 'notes.md'),
      recorded('art-svg', 'shot.svg'),
      recorded('art-fake', 'fake.png'),
    ],
  },
  events: [],
});
const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00]);
const artifact = (id: string) => `cedarloom run artifact ${ARTIFACT_RUN} ${id}`;
// The reply of the artifact route to a download of `text` named `name`.
const download = (name: string, text: string) => [
  200,
  'application/octet-stream',
  'nosniff',
  `attachment; filename*=UTF-8''${name}`,
  Buffer.from(text),
];

describe('the artifact route', () => {
  it('artifact headers: answers with the content type of the checked kind and nosniff, and an attachment otherwise', async () => {
    const { raw } = await served({
      [`cedarloom run show ${ARTIFACT_RUN} --json`]: ARTIFACT_SHOWN,
      [artifact('art-png')]: PNG.toString('latin1'),
      [artifact('art-text')]: '<script>alert(1)</script>\n',
      [artifact('art-svg')]: '<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>',
      [artifact('art-fake')]: '<script>alert(1)</script>',
    });
    const read = async (id: string) => {
      const { statusCode, headers, rawPayload } = await raw(`/api/artifact?run=${ARTIFACT_RUN}&id=${id}`);
      return [
        statusCode,
        headers['content-type'],
        headers['x-content-type-options'],
        headers['content-disposition'] ?? null,
        rawPayload,
      ];
    };
    expect(await Promise.all(['art-png', 'art-text', 'art-svg', 'art-fake'].map(read))).toEqual([
      [200, 'image/png', 'nosniff', null, PNG],
      [200, 'text/plain; charset=utf-8', 'nosniff', null, Buffer.from('<script>alert(1)</script>\n')],
      download('shot.svg', '<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>'),
      download('fake.png', '<script>alert(1)</script>'),
    ]);
  });

  it('refuses an id the run did not record and a run or id that is not a plain name, and runs no artifact command', async () => {
    const { raw, ran } = await served({ [`cedarloom run show ${ARTIFACT_RUN} --json`]: ARTIFACT_SHOWN });
    const unknown = await raw(`/api/artifact?run=${ARTIFACT_RUN}&id=art-none`);
    expect([unknown.statusCode, unknown.json()]).toEqual([
      404,
      { code: 'artifact.unknown', params: { run: ARTIFACT_RUN, id: 'art-none' } },
    ]);
    const flags = await Promise.all(
      [
        `run=--help&id=art-png`,
        `run=${ARTIFACT_RUN}&id=--json`,
        `run=${ARTIFACT_RUN}&id=../x`,
        `run=${ARTIFACT_RUN}`,
      ].map((query) => raw(`/api/artifact?${query}`)),
    );
    expect(flags.map(({ statusCode }) => statusCode)).toEqual([400, 400, 400, 400]);
    expect(ran.filter((line) => line.startsWith('cedarloom run artifact'))).toEqual([]);
  });
});

// The replies to a POST without the session cookie, then with it but without the CSRF value.
const unguarded = (post: Awaited<ReturnType<typeof served>>['post'], route: string, body: object) =>
  Promise.all([
    post(route, body, { host: HOST }),
    post(route, body, { host: HOST, cookie: 'cedarloom_session_0=secret-1' }),
  ]);
const REFUSED = [
  [401, { code: 'session.cookie', params: {} }],
  [403, { code: 'session.csrf', params: {} }],
];

// The four reads of the inventory route.
const INVENTORY_READS = {
  'cedarloom capabilities --json': JSON.stringify({ version: '0.9.0', skills: ['workflow', 'kaizen'] }),
  'cedarloom config compare': JSON.stringify({
    rows: [
      { agent: 'antigravity', key: 'hooks', suggested: true, actual: true, state: 'match' },
      { agent: 'claude-code', key: 'enabled', suggested: true, actual: false, state: 'differs', fix: 'enable it' },
      { agent: 'claude-code', key: 'hooks', suggested: true, actual: true, state: 'match' },
      { agent: 'codex', key: 'enabled', suggested: true, actual: true, state: 'match' },
      { agent: 'codex', key: 'hooks', suggested: true, actual: null, state: 'missing', fix: 'trust not read' },
      { agent: 'codex', key: 'mode', suggested: 'here', actual: 'away', state: 'differs' },
    ],
  }),
  'cedarloom config show --json --local': JSON.stringify({
    instructions: [
      { name: 'working rules', file: '/plugin/instructions/global.md' },
      { name: 'organization', file: '/org/rules.md', error: 'ENOENT' },
    ],
  }),
  'cedarloom ext list --json': JSON.stringify([
    { id: 'ponytail', version: '0.2.0', approved: true, views: [], actions: [], settings: [] },
    { id: 'cswap', version: '0.1.0', approved: false, views: [], actions: [], settings: [] },
  ]),
};

describe('the inventory route', () => {
  it('answers the active skills, each agent hooks with its enabled row, the rule layers with their errors and the approved extensions', async () => {
    const { send } = await served(INVENTORY_READS);
    expect(await send('GET', '/api/inventory')).toEqual([
      200,
      {
        skills: ['workflow', 'kaizen'],
        hooks: [
          { agent: 'antigravity', state: 'on', fix: null },
          { agent: 'claude-code', state: 'off', fix: 'enable it' },
          { agent: 'codex', state: 'unknown', fix: 'trust not read' },
        ],
        rules: [
          { name: 'working rules', file: '/plugin/instructions/global.md', error: null },
          { name: 'organization', file: '/org/rules.md', error: 'ENOENT' },
        ],
        extensions: [{ id: 'ponytail', version: '0.2.0' }],
      },
    ]);
  });

  it('answers the refusal of a read that fails', async () => {
    const { send } = await served({ ...INVENTORY_READS, 'cedarloom config compare': '' });
    expect(await send('GET', '/api/inventory')).toEqual([
      502,
      { code: 'command.failed', params: { command: 'cedarloom config compare', exitCode: 1, message: null } },
    ]);
  });
});

// A todo step with its open question, as todo prints it before the answer.
const asked = {
  kind: 'owner-issue',
  target: 'acme/app#14',
  reason: 'r',
  page: 'https://github.com/acme/app/issues/14',
};
const question = {
  id: 'IC_kwDOA1b2',
  options: [
    { letter: 'A', label: 'Keep' },
    { letter: 'B', label: 'Drop' },
  ],
};

const HEAD = '0c1d2e3f4a5b6c7d8e9f0a1b2c3d4e5f6a7b8c9d';
const APPROVE = `cedarloom gate approve acme/app#14 --head ${HEAD} --json`;
const REJECT = `cedarloom gate reject acme/app#14 --head ${HEAD} --json`;
const ANSWER = 'cedarloom answer acme/app#14 B --question IC_kwDOA1b2';
const GATE = { kind: 'gate', repo: 'acme/app', pr: 14, head: HEAD, decision: 'approve', title: 'Add a clock' };
const LETTER = { kind: 'question', target: 'acme/app#14', letter: 'B', question: 'IC_kwDOA1b2', title: 'Keep it?' };
const GATE_ID = `gate acme/app#14 ${HEAD}`;
const decided = (decision: string) => JSON.stringify({ task: 'acme/app#14', pr: 14, head: HEAD, decision });
const held = (answers: object[], now = false) => ({ answers, now });

// A server that holds answers while the test's clock stands; `pass` moves it on.
const holding = async (answers: Parameters<typeof served>[0]) => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  onTestFinished(() => void vi.useRealTimers());
  const server = await served(answers);
  const pass = async (ms: number): Promise<void> => {
    server.later(ms);
    await vi.advanceTimersByTimeAsync(ms);
  };
  const states = async (): Promise<unknown[]> => {
    const [, { answers: list }] = await server.send('GET', '/api/held');
    return list.map(({ id, state, leavesInMs }: Record<string, unknown>) => [id, state, leavesInMs]);
  };
  return { ...server, pass, states };
};

describe('the held answers', () => {
  it('hold an answer for 10 seconds and then send it with no page open, bound to its commit or question', async () => {
    const { send, ran, pass, states } = await holding({ [APPROVE]: decided('approved'), [ANSWER]: 'answered\n' });
    await send('POST', '/api/held', held([GATE]));
    await pass(4000);
    await send('POST', '/api/held', held([LETTER]));
    expect(await states()).toEqual([
      [GATE_ID, 'held', 6000],
      ['question acme/app#14 IC_kwDOA1b2', 'held', 10_000],
    ]);
    await pass(5999);
    expect(ran).toEqual([]);
    await pass(1);
    expect(ran).toEqual([APPROVE]);
    await pass(4000);
    expect(ran).toEqual([APPROVE, ANSWER]);
    expect(await states()).toEqual([
      [GATE_ID, 'done', 0],
      ['question acme/app#14 IC_kwDOA1b2', 'done', 0],
    ]);
  });

  it('send no answer once the server ends, and the next server holds none', async () => {
    const { send, ran, pass, app } = await holding({ [APPROVE]: decided('approved') });
    await send('POST', '/api/held', held([GATE]));
    await pass(9000);
    await app.close();
    await pass(60_000);
    expect(ran).toEqual([]);
    const next = await holding({});
    expect(await next.states()).toEqual([]);
  });

  it('do not use an approval once its pull request has a newer commit, and say why', async () => {
    const stderr = `acme/app#14: its gate is on ${HEAD}, an older head than ${'b'.repeat(40)}`;
    const { send, ran, pass } = await holding({ [APPROVE]: { exitCode: 2, stdout: '', stderr } });
    await send('POST', '/api/held', held([GATE]));
    await pass(10_000);
    expect(ran).toEqual([APPROVE]);
    const [, { answers }] = await send('GET', '/api/held');
    expect(answers).toMatchObject([
      { state: 'failed', refusal: { code: 'command.failed', params: { command: APPROVE, message: stderr } } },
    ]);
  });
});

describe('a change of the held answers', () => {
  it('takes a held answer back for good, and none that was sent', async () => {
    const { send, ran, pass, states } = await holding({ [REJECT]: decided('rejected') });
    await send('POST', '/api/held', held([GATE]));
    await send('POST', '/api/held/take-back', { ids: [GATE_ID] });
    expect(await states()).toEqual([]);
    await pass(20_000);
    expect(ran).toEqual([]);
    await send('POST', '/api/held', held([{ ...GATE, decision: 'reject' }]));
    await pass(10_000);
    await send('POST', '/api/held/take-back', { ids: [GATE_ID] });
    expect(await states()).toEqual([[GATE_ID, 'done', 0]]);
    expect(ran).toEqual([REJECT]);
  });

  it('sends the last of two answers to one gate, and once', async () => {
    const { send, ran, pass } = await holding({ [REJECT]: decided('rejected') });
    await send('POST', '/api/held', held([GATE]));
    await pass(5000);
    await send('POST', '/api/held', held([{ ...GATE, decision: 'reject' }]));
    await pass(5000);
    expect(ran).toEqual([]);
    await pass(5000);
    expect(ran).toEqual([REJECT]);
  });

  it('holds and sends only the last of two answers to one gate in one request, and none once taken back', async () => {
    const { send, ran, pass, states } = await holding({ [REJECT]: decided('rejected') });
    const both = [GATE, { ...GATE, decision: 'reject' }];
    await send('POST', '/api/held', held(both));
    expect(await states()).toEqual([[GATE_ID, 'held', 10_000]]);
    await send('POST', '/api/held/take-back', { ids: [GATE_ID] });
    await pass(20_000);
    expect(ran).toEqual([]);
    await send('POST', '/api/held', held(both));
    await pass(10_000);
    expect(ran).toEqual([REJECT]);
  });
});

describe('sending held answers', () => {
  it('sends an answer that was taken once, also where a browser gives it again', async () => {
    const { send, ran, pass, states } = await holding({ [APPROVE]: decided('approved') });
    await send('POST', '/api/held', held([GATE], true));
    await send('POST', '/api/held', held([GATE]));
    expect(await states()).toEqual([[GATE_ID, 'done', 0]]);
    await pass(20_000);
    expect(ran).toEqual([APPROVE]);
  });

  it('sends an answer at once where asked, as a critical approval is, and a held one early', async () => {
    const { send, ran, pass } = await holding({ [APPROVE]: decided('approved'), [ANSWER]: 'answered\n' });
    const [, { answers }] = await send('POST', '/api/held', held([GATE], true));
    expect(answers).toMatchObject([{ id: GATE_ID, state: 'done' }]);
    expect(ran).toEqual([APPROVE]);
    await send('POST', '/api/held', held([LETTER]));
    await send('POST', '/api/held/send', { ids: ['question acme/app#14 IC_kwDOA1b2'] });
    await pass(20_000);
    expect(ran).toEqual([APPROVE, ANSWER]);
  });
});

describe('what the held answers take', () => {
  it('is only what the session and CSRF value cover', async () => {
    const { post, ran } = await holding({});
    expect(await unguarded(post, '/api/held', held([GATE], true))).toEqual(REFUSED);
    expect(await unguarded(post, '/api/held/take-back', { ids: [GATE_ID] })).toEqual(REFUSED);
    expect(await unguarded(post, '/api/held/send', { ids: [GATE_ID] })).toEqual(REFUSED);
    expect(ran).toEqual([]);
  });

  it.each([
    ['a flag as commit', GATE, { head: '--json' }],
    ['a short commit', GATE, { head: HEAD.slice(0, 7) }],
    ['a commit in capitals', GATE, { head: HEAD.toUpperCase() }],
    ['a commit with a flag', GATE, { head: `${HEAD} --reason x` }],
    ['another decision', GATE, { decision: 'merge' }],
    ['a flag as issue', LETTER, { target: '--help' }],
    ['another letter', LETTER, { letter: 'E' }],
    ['a small letter', LETTER, { letter: 'b' }],
    ['a flag as question', LETTER, { question: '--json' }],
    ['a question with a flag', LETTER, { question: 'IC_1 --x' }],
    ['a question with a control character', LETTER, { question: 'IC_1\u0000' }],
  ])('is not %s', async (_what, answer, over) => {
    const { send, ran, states } = await holding({});
    expect((await send('POST', '/api/held', held([{ ...answer, ...over }], true)))[0]).toBe(400);
    expect(ran).toEqual([]);
    expect(await states()).toEqual([]);
  });
});

describe('the steps after an answer', () => {
  it.each([
    ['taken', 'answered\n', asked],
    [
      'refused',
      { exitCode: 1, stdout: '', stderr: 'acme/app#14: a newer CedarLoom question exists\n' },
      { ...asked, question: { ...question, id: 'IC_kwDOA1c3' } },
    ],
  ])('are read anew once it was %s', async (_how, answer, after) => {
    const { send } = await served({
      'cedarloom todo --json': [
        JSON.stringify({ steps: [{ ...asked, question }], reads: [] }),
        JSON.stringify({ steps: [after], reads: [] }),
      ],
      [ANSWER]: answer,
    });
    expect(await send('GET', '/api/todo')).toEqual([200, { steps: [{ ...asked, question }], reads: [], findings: [] }]);
    await send('POST', '/api/held', held([LETTER], true));
    expect(await send('GET', '/api/todo')).toEqual([200, { steps: [after], reads: [], findings: [] }]);
  });
});

describe('the cost route', () => {
  it('answers a scope again at once with its age while a fresh read runs, and another scope with its own', async () => {
    const none = { weeks: [], repos: [] };
    const answers: Record<string, string | Promise<string>> = {
      'cedarloom measures --cost --json': JSON.stringify(none),
      'cedarloom measures --cost --json --repo acme/site': JSON.stringify(none),
    };
    const { get, later } = await served(answers);
    expect(await get('/api/cost')).toEqual([200, none, '0', undefined]);
    later(61_000);
    expect(await get('/api/cost?repo=acme/site')).toEqual([200, none, '0', undefined]);
    answers['cedarloom measures --cost --json'] = new Promise<string>(() => undefined);
    expect(await get('/api/cost')).toEqual([200, none, '61', undefined]);
  });
});

// The measures of a window as both `--by day` and the window alone print them, so Cost and Flow read the same lines.
const HOURS = { claimToPr: 1, prToOwner: 1, ownerToMerge: 1, claimToMerge: 1 };
const measuresOf = (since: string, until: string) => ({
  tokensPerMerge: 1,
  tokensPerMergeByAgent: {},
  merges: 1,
  firstTryRate: 1,
  ownerStops: 0,
  heldStarts: 0,
  heldByReason: {},
  medianHours: HOURS,
  ownerTouchesPerMerge: 0,
  reverts: 0,
  fixedAfterRate: 0,
  footprintThreshold: null,
  addressedRate: {},
  roundGate: { threads: 0, wouldSkip: 0, wouldSkipShare: 0 },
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
  agent: null,
  start: '2026-12-07T09:00:00.000Z',
  end: '2026-12-07T10:00:00.000Z',
  outcome: null,
  tokens: 1,
  calls: null,
  taskOutcome: null,
  taskScore: null,
}));

describe('the payload of the api metrics route', () => {
  it('names each repository of the jobs once', async () => {
    const { send } = await served({
      'cedarloom measures --json --since 7d --by day': JSON.stringify(PERIODS),
      'cedarloom measures --json --since 7d --rows': JSON.stringify(ROWS),
      'cedarloom measures --json --since 7d': JSON.stringify(
        measuresOf('2026-12-07T00:00:00.000Z', '2026-12-09T00:00:00.000Z'),
      ),
      'cedarloom tasks --json --local --since 7d': '[]',
    });
    const [metricsStatus, flow] = await send('GET', '/api/metrics?since=7d');
    expect([metricsStatus, flow.repos]).toEqual([200, ['acme/site', 'acme/app']]);
  });
});

describe('the scope of the cost and api metrics routes', () => {
  it('passes one repository or several owners as flags, and runs nothing for a name a command could take for a flag', async () => {
    const none = { weeks: [], repos: [] };
    const { send, ran } = await served({
      'cedarloom measures --cost --json --repo acme/site': JSON.stringify(none),
      'cedarloom measures --cost --json --owner acme --owner beta': JSON.stringify(none),
    });
    expect(await send('GET', '/api/cost?repo=acme/site')).toEqual([200, none]);
    expect(await send('GET', '/api/cost?owner=acme&owner=beta')).toEqual([200, none]);
    const refused = [400, { code: 'api.bad-fields', params: { issues: ['repo'] } }];
    expect(await send('GET', '/api/cost?repo=--help/x')).toEqual(refused);
    expect(await send('GET', '/api/metrics?since=7d&repo=--help/x')).toEqual(refused);
    expect(commands(ran)).toEqual(['measures', 'measures']);
  });
});

describe('the api metrics route', () => {
  it('passes a window of the flow to cedarloom as --since, and runs nothing for another', async () => {
    const { send, ran } = await served({
      'cedarloom measures --json --since 30d': JSON.stringify(
        measuresOf('2026-11-09T00:00:00.000Z', '2026-12-09T00:00:00.000Z'),
      ),
      'cedarloom measures --json --since 30d --by day': '[]',
      'cedarloom measures --json --since 30d --rows': '[]',
      'cedarloom tasks --json --local --since 30d': '[]',
    });
    expect(await send('GET', '/api/metrics?since=1y')).toEqual([
      400,
      { code: 'api.bad-fields', params: { issues: ['since'] } },
    ]);
    expect(ran).toEqual([]);
    expect((await send('GET', '/api/metrics?since=30d'))[0]).toBe(200);
  });
});

it('refuses a score or verdict with a null character, which no command takes', async () => {
  const { send, ran } = await served({});
  const mine = { task: 'acme/site#7', verdict: 'bad', reasons: [], note: 'too\u0000 long' };
  expect(await send('POST', '/api/score/mine', mine)).toEqual(refused('note'));
  const wrong = { job: 'job-1', scorer: 'verbosity' };
  expect(await send('POST', '/api/score/wrong', { ...wrong, scorer: 'ver\u0000bosity' })).toEqual(refused('scorer'));
  expect(await send('POST', '/api/score/wrong', { ...wrong, job: 'job\u00001' })).toEqual(refused('job'));
  expect(ran).toEqual([]);
});

describe('the kaizen routes', () => {
  it('kaizen scores: reads the scores and the ranked causes of the window the query names, and runs nothing for another', async () => {
    const none = { input: 0, output: 0, cacheWrite: 0, unread: 0 };
    const scores = {
      window: { since: '2026-12-07T00:00:00.000Z', until: '2026-12-14T00:00:00.000Z' },
      tokens: { judge: none, kaizen: none },
      scorers: [{ scorer: 'efficiency', days: [{ day: '2026-12-08', graded: 2, passed: 1 }] }],
      failed: [],
      mine: [],
      judges: [],
    };
    const ranked = { window: scores.window, causes: [], counts: { open: 2, closed: 1 } };
    const { send, ran } = await served({
      'cedarloom scores --json --since 90d': JSON.stringify(scores),
      'cedarloom scores --json --since 7d --repo acme/app --owner beta': JSON.stringify(scores),
      'cedarloom improvements --json --since 7d': JSON.stringify(ranked),
    });
    expect(await send('GET', '/api/scores?since=1y')).toEqual(refused('since'));
    expect(await send('GET', '/api/scores?since=7d&repo=bad')).toEqual(refused('repo'));
    expect(await send('GET', '/api/improvements')).toEqual(refused('since'));
    expect(ran).toEqual([]);
    expect(await send('GET', '/api/scores?since=90d')).toEqual([200, scores]);
    expect(await send('GET', '/api/scores?since=7d&repo=acme/app&owner=beta')).toEqual([200, scores]);
    expect(await send('GET', '/api/improvements?since=7d')).toEqual([200, ranked]);
  });

  it('score confirmation: estimates a task without grading, grades only on POST, and refuses a bad task ref', async () => {
    const dryRun = 'cedarloom score acme/site#7 --dry-run --json';
    const grade = 'cedarloom score acme/site#7';
    const estimate = {
      task: 'acme/site#7',
      jobs: [{ job: 'acme-site-7-1', scorers: ['efficiency'], tokens: 14_200 }],
      unreadable: ['acme-site-7-2'],
      tokens: 14_200,
    };
    const { send, ran } = await served({
      [dryRun]: JSON.stringify(estimate),
      [grade]: 'acme-site-7-1: efficiency efficient (1, passed): Clean.\n',
    });
    expect(await send('GET', '/api/score/estimate?task=--help%2Fx%231')).toEqual(refused('task'));
    expect(await send('POST', '/api/score', { tasks: ['--help/x#1'] })).toEqual(refused('tasks.0'));
    expect(ran).toEqual([]);
    expect(await send('GET', '/api/score/estimate?task=acme%2Fsite%237')).toEqual([200, estimate]);
    expect(commands(ran)).toEqual(['score']);
    expect(await send('POST', '/api/score', { tasks: ['acme/site#7'] })).toEqual([
      200,
      { output: 'acme-site-7-1: efficiency efficient (1, passed): Clean.\n' },
    ]);
    expect(commands(ran)).toEqual(['score', 'score']);
  });
});

describe('the score many routes', () => {
  it('score many: lists the unscored tasks without grading, and grades several tasks in one command', async () => {
    const unscored = {
      tasks: [{ task: 'acme/site#7', jobs: [], unreadable: ['acme-site-7-1'], tokens: 0 }],
      tokens: 0,
    };
    const { send, ran } = await served({
      'cedarloom score --unscored --dry-run --json': JSON.stringify(unscored),
      'cedarloom score acme/site#7 acme/site#9': 'acme/site#7: a: x efficient (1, passed): Clean.\n',
    });
    expect(await send('GET', '/api/score/unscored')).toEqual([200, unscored]);
    expect(await send('POST', '/api/score', { tasks: [] })).toEqual(refused('tasks'));
    expect(await send('POST', '/api/score', { tasks: ['acme/site#7', 'acme/site#9'] })).toEqual([
      200,
      { output: 'acme/site#7: a: x efficient (1, passed): Clean.\n' },
    ]);
    expect(commands(ran)).toEqual(['score', 'score']);
  });
});

describe('the kaizen run routes', () => {
  it('plan a search for causes without starting one, and take only a checked task, project, window and kind', async () => {
    const plan = { projects: [{ repo: 'acme/site', failures: 2, waiting: 1, tokens: 900 }] };
    const { send, ran } = await served({
      'cedarloom kaizen improve find --dry-run --since 30d': JSON.stringify(plan),
    });
    expect(await send('GET', '/api/causes/plan?since=30d')).toEqual([200, plan]);
    expect(await send('GET', '/api/kaizen-runs/score')).toEqual([200, { running: false, of: [], lines: [] }]);
    expect(await send('POST', '/api/kaizen-runs/score', { tasks: ['--help/x#1'] })).toEqual(refused('tasks.0'));
    const causes = { repo: '--help/x', since: '7d' };
    expect(await send('POST', '/api/kaizen-runs/causes', causes)).toEqual(refused('repo'));
    expect(await send('GET', '/api/kaizen-runs/other')).toEqual(refused('kind'));
    // The machine of this test has no cedarloom to spawn.
    expect(await send('POST', '/api/kaizen-runs/causes', { ...causes, repo: 'acme/site' })).toEqual([
      503,
      { code: 'command.missing', params: { command: 'cedarloom' } },
    ]);
    expect(ran).toEqual(['cedarloom kaizen improve find --dry-run --since 30d']);
  });
});

describe('the mishaps route', () => {
  it('kaizen mishaps: answers the causes of cedarloom mishaps, and 502 for a log of another schema version', async () => {
    const log = {
      schema_version: 1,
      causes: [
        {
          slug: 'flaky-test',
          kind: 'failure',
          status: 'new',
          status_date: null,
          places: [{ date: '2026-12-01', repo: 'acme/app' }],
        },
      ],
    };
    const { send } = await served({
      'cedarloom mishaps --json': [JSON.stringify(log), JSON.stringify({ ...log, schema_version: 2 })],
      'cedarloom capabilities --json': '{"version": "0.9.0"}',
    });
    expect(await send('GET', '/api/mishaps')).toEqual([200, log]);
    expect(await send('GET', '/api/mishaps')).toEqual([
      502,
      {
        code: 'command.shape',
        params: {
          command: 'cedarloom mishaps --json',
          field: '$.schema_version',
          expected: '1',
          received: 'number',
          version: '0.9.0',
          app: '0.9.0',
        },
      },
    ]);
  });
});

describe('the log route', () => {
  it('reads the log lines of the window and level the query names, and runs nothing for another level', async () => {
    const line = { time: '2026-12-14T14:30:03.183Z', level: 'error', ref: null, text: 'started' };
    const { send, ran } = await served({
      'cedarloom logs --json --since 6h --level warn -n 5001': JSON.stringify({
        file: '/state/watcher.log',
        lines: [line],
      }),
    });
    expect(await send('GET', '/api/logs?since=6h&level=fatal')).toEqual([
      400,
      { code: 'api.bad-fields', params: { issues: ['level'] } },
    ]);
    expect(ran).toEqual([]);
    expect(await send('GET', '/api/logs?since=6h&level=warn')).toEqual([200, { lines: [line], cut: false }]);
  });
});

describe('putting a ticket first', () => {
  it('puts a ticket that is not in the queue first with cedarloom queue add, and takes it out with queue remove', async () => {
    const queue = { starts: [], queue: ['acme/docs#3'], unreached: ['acme/docs#3'] };
    const { send, ran } = await served({
      'cedarloom queue add acme/docs#3 1': '1. acme/docs#3\n',
      'cedarloom queue remove acme/docs#3': 'The queue is empty.\n',
      'cedarloom queue --json': JSON.stringify(queue),
    });
    const answer = [200, { ...queue, findings: [] }];
    expect(await send('POST', '/api/queue/add', { issue: 'acme/docs#3', to: 'top' })).toEqual(answer);
    expect(await send('POST', '/api/queue/remove', { issue: 'acme/docs#3' })).toEqual(answer);
    expect(commands(ran)).toEqual(['queue add', 'queue', 'queue remove', 'queue']);
  });
});

describe('the queue move', () => {
  it('moves an entry to the bottom with cedarloom queue move, then answers the queue', async () => {
    const queue = { starts: [], queue: ['acme/site#14', 'acme/docs#3'], unreached: ['acme/site#14', 'acme/docs#3'] };
    const { send, ran } = await served({
      'cedarloom queue move acme/docs#3 999999': '1. acme/site#14\n2. acme/docs#3\n',
      'cedarloom queue --json': JSON.stringify(queue),
    });
    expect(await send('POST', '/api/queue/move', { issue: 'acme/docs#3', to: 'bottom' })).toEqual([
      200,
      { ...queue, findings: [] },
    ]);
    expect(commands(ran)).toEqual(['queue move', 'queue']);
  });

  it('moves an outside entry by its own reference', async () => {
    const queue = { starts: [], queue: ['PROJ-5'], unreached: ['PROJ-5'] };
    const { send, ran } = await served({
      'cedarloom queue move PROJ-5 1': '1. PROJ-5\n',
      'cedarloom queue --json': JSON.stringify(queue),
    });
    expect(await send('POST', '/api/queue/move', { issue: 'PROJ-5', to: 'top' })).toEqual([
      200,
      { ...queue, findings: [] },
    ]);
    expect(commands(ran)).toEqual(['queue move', 'queue']);
  });

  it.each([
    [{ issue: '--help', to: 'top' }, 'issue'],
    [{ issue: '-PROJ-5', to: 'top' }, 'issue'],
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
  it('reads the window cedarloom report covers, and answers it again at once while a fresh read runs', async () => {
    const data = {
      scan: { since: null, usage: [], calls: [], tokens: [] },
      mishaps: { causes: [] },
      tasks: [],
      held: [],
    };
    const line = 'cedarloom report --json --since 30d';
    const answers: Record<string, string | Promise<string>> = { [line]: JSON.stringify(data) };
    const { get, ran, later } = await served(answers);
    const none = { sessions: [], tokens: [], calls: [], tasks: [], held: [], mishaps: [] };
    expect(await get('/api/report?since=30d')).toEqual([200, none, '0', undefined]);
    answers[line] = new Promise<string>(() => undefined);
    later(61_000);
    expect(await get('/api/report?since=30d')).toEqual([200, none, '61', undefined]);
    expect(commands(ran)).toEqual(['report', 'report']);
  });
});

// The answer to a request whose `field` the route's schema refuses.
const refused = (field: string) => [400, { code: 'api.bad-fields', params: { issues: [field] } }];

// What bench runs --json prints of a run of acme/app that runs, or that ended.
const BENCH_RUN = '20261212090000000';
const BENCH_LIST = 'cedarloom bench runs --json';
const benchRunsOf = (state: 'running' | 'done') => ({
  changed: null,
  regressions: [],
  runs: [
    {
      run: BENCH_RUN,
      suite: 'nightly',
      repo: 'acme/app',
      started: '2026-12-12T09:00:00.000Z',
      ended: state === 'running' ? null : '2026-12-12T10:00:00.000Z',
      state,
      stopped: null,
      setups: [{ setup: 'claude/opus/full', configuration: { agent: 'claude', model: 'opus', variant: 'full' } }],
      tasks: 1,
      planned: 2,
      tries: 1,
      solved: 1,
      ms: 60_000,
      tokens: 1200,
      usd: null,
    },
  ],
});

describe('the bench run routes', () => {
  it('stops a run only while it runs, and starts none again meanwhile', async () => {
    const at = `/api/bench/runs/${BENCH_RUN}`;
    const running = await served({
      [BENCH_LIST]: JSON.stringify(benchRunsOf('running')),
      [`cedarloom bench stop ${BENCH_RUN}`]: 'stops\n',
      ...IN_APP,
    });
    expect(await running.send('GET', '/api/bench/runs')).toEqual([200, benchRunsOf('running')]);
    expect(await running.send('POST', `${at}/stop`)).toEqual([200, { output: 'stops\n' }]);
    expect(await running.send('POST', '/api/bench/runs/20261211090000000/stop')).toEqual([
      409,
      { code: 'bench.not-running', params: {} },
    ]);
    expect(await running.send('POST', `${at}/again`, { repo: 'acme/app' })).toEqual([
      409,
      { code: 'bench.running', params: { suite: 'nightly', started: '2026-12-12T09:00:00.000Z' } },
    ]);
    expect(running.ran.filter((line) => line.startsWith('cedarloom bench stop') || line.endsWith('&'))).toEqual([
      `cedarloom bench stop ${BENCH_RUN}`,
    ]);
  });

  it('runs an ended run again or scores it again on its own in the clone of its repository', async () => {
    const at = `/api/bench/runs/${BENCH_RUN}`;
    const done = await served({ [BENCH_LIST]: JSON.stringify(benchRunsOf('done')), ...IN_APP });
    expect(await done.send('POST', `${at}/again`, { repo: 'acme/app' })).toEqual([200, { started: true }]);
    expect(await done.send('POST', `${at}/rescore`, { repo: 'acme/app' })).toEqual([200, { started: true }]);
    expect(await done.send('POST', '/api/bench/runs/--help/again', { repo: 'acme/app' })).toEqual(refused('run'));
    expect(done.ran.filter((line) => line.endsWith('&'))).toEqual([
      `cedarloom bench run --again ${BENCH_RUN} &`,
      `cedarloom bench rescore --run ${BENCH_RUN} &`,
    ]);
    expect(done.folders).toEqual([APP_CLONE, APP_CLONE]);
  });
});

describe('the start of a bench run', () => {
  it('plans a bench run of the picks with cedarloom bench run --dry-run --json in the clone, starts it there on its own, and starts none while the latest suite run runs', async () => {
    const opus = { agent: 'claude', model: 'opus', effort: 'high', variant: 'full', flow: 'builtin/implement-review' };
    const args = `bench run default --task Fix the parser --config ${JSON.stringify(opus)} --k 2`;
    const plan = {
      suite: 'default',
      tasks: ['acme/app#7'],
      configurations: ['claude/opus/high/full'],
      k: 2,
      runs: 2,
      estimate: { tokens: 1800, usd: 0.5, ms: 60_000, unestimated: [] },
    };
    const { send, ran, folders } = await served({
      [`cedarloom ${args} --dry-run --json`]: JSON.stringify(plan),
      [BENCH_LIST]: JSON.stringify(benchRunsOf('done')),
      ...IN_APP,
    });
    const picks = { repo: 'acme/app', suite: 'default', tasks: ['Fix the parser'], configs: [opus], k: 2 };
    expect(await send('POST', '/api/bench/plan', picks)).toEqual([200, plan]);
    expect(await send('POST', '/api/bench/run', picks)).toEqual([200, { started: true }]);
    expect(await send('POST', '/api/bench/run', { ...picks, tasks: ['--help'] })).toEqual(refused('tasks.0'));
    expect(await send('POST', '/api/bench/run', { ...picks, tasks: ['Fix\u0000'] })).toEqual(refused('tasks.0'));
    expect(commands(ran)).toEqual(['watch list', 'bench run', 'watch list', 'bench runs', 'bench run &']);
    // What starts is what was planned.
    expect(ran[4]).toBe(`${ran[1]?.replace(' --dry-run --json', '')} &`);
    expect(folders).toEqual([APP_CLONE, APP_CLONE]);
    const started = '2026-12-12T09:00:00.000Z';
    const running = await served({ [BENCH_LIST]: JSON.stringify(benchRunsOf('running')), ...IN_APP });
    expect(await running.send('POST', '/api/bench/run', picks)).toEqual([
      409,
      { code: 'bench.running', params: { suite: 'nightly', started } },
    ]);
    expect(commands(running.ran)).toEqual(['watch list', 'bench runs']);
  });
});

describe('the use of a bench run', () => {
  it('takes a run that decides the builder and reviewer of every risk class and the flow', async () => {
    const keys = ['build', 'review'].flatMap((role) =>
      ['low', 'medium', 'high', 'critical'].map((risk) => `models.${role}.${risk}`),
    );
    const set = [...keys, 'flow.select'].map((key) => ({ key, value: [] }));
    const use = { run: BENCH_RUN, classes: [], set };
    const { send } = await served({
      [`cedarloom bench use ${BENCH_RUN} --json`]: JSON.stringify(use),
      ...Object.fromEntries(set.map(({ key }) => [`cedarloom config set --scope user ${key} []`, 'set\n'])),
      ...IN_APP,
    });
    expect(await send('POST', `/api/bench/runs/${BENCH_RUN}/use`, { repo: 'acme/app', set })).toEqual([200, use]);
  });

  it('sets what bench use names now where it is what the client confirmed, and refuses anything else', async () => {
    const at = `/api/bench/runs/${BENCH_RUN}/use`;
    const sonnet = { agent: 'claude', model: 'sonnet', effort: 'medium' };
    const rule = { when: { risk: ['medium'] }, template: 'builtin/implement-review' };
    const set = [
      { key: 'models.build.medium', value: [sonnet] },
      { key: 'flow.select', value: [rule] },
    ];
    const use = { run: BENCH_RUN, classes: [], set };
    const { send, ran, folders } = await served({
      [`cedarloom bench use ${BENCH_RUN} --json`]: JSON.stringify(use),
      [`cedarloom config set --scope user models.build.medium ${JSON.stringify([sonnet])}`]: 'set\n',
      [`cedarloom config set --scope user flow.select ${JSON.stringify([rule])}`]: 'set\n',
      ...IN_APP,
    });
    expect(await send('POST', at, { repo: 'acme/app', set })).toEqual([200, use]);
    expect(await send('POST', at, { repo: 'acme/app', set: set.slice(0, 1) })).toEqual([
      409,
      { code: 'bench.use-changed', params: {} },
    ]);
    expect(await send('POST', at, { repo: 'acme/app', set: [{ key: 'sandbox', value: [] }] })).toEqual(
      refused('set.0.key'),
    );
    expect(commands(ran)).toEqual([
      'watch list',
      'bench use',
      'config set',
      'config set',
      'bench use',
      'watch list',
      'bench use',
    ]);
    expect(folders[0]).toBe(APP_CLONE);
  });
});

describe('the bench add routes', () => {
  it('adds the task of an issue to a suite of a scope with cedarloom bench add in the clone of its repository, and runs nothing for an issue or suite a command could take for a flag', async () => {
    const add = 'cedarloom bench add acme/app#7 --suite smoke --scope project';
    const { send, ran, folders } = await served({ [add]: 'added acme/app#7\n', ...IN_APP });
    const body = { issue: 'acme/app#7', suite: 'smoke', scope: 'project' };
    expect(await send('POST', '/api/bench/add', body)).toEqual([200, { output: 'added acme/app#7\n' }]);
    expect(await send('POST', '/api/bench/add', { ...body, issue: '--help/x#1' })).toEqual(refused('issue'));
    expect(await send('POST', '/api/bench/add', { ...body, suite: '--help' })).toEqual(refused('suite'));
    expect(await send('POST', '/api/bench/add', { ...body, scope: 'local' })).toEqual(refused('scope'));
    expect([commands(ran), folders]).toEqual([['watch list', 'bench add'], [APP_CLONE]]);
  });

  it('suggests tasks from the last read until one is added to a suite', async () => {
    const task = { task: 'acme/app#7', title: 'Fix it', kind: 'fix', size: 'S', risk: 'low', reason: 'merged at once' };
    const { send, ran } = await served({
      ...IN_APP,
      'cedarloom bench suggest --pick 12 --json': [JSON.stringify([task]), '[]'],
      'cedarloom bench add acme/app#7 --suite smoke --scope project': 'added acme/app#7\n',
    });
    const suggested = () => send('GET', '/api/bench/suggested?repo=acme%2Fapp');
    expect((await suggested())[1]).toHaveLength(1);
    expect((await suggested())[1]).toHaveLength(1);
    expect(commands(ran).filter((name) => name === 'bench suggest')).toHaveLength(1);
    await send('POST', '/api/bench/add', { issue: 'acme/app#7', suite: 'smoke', scope: 'project' });
    expect(await suggested()).toEqual([200, []]);
  });

  it('an add drops the suggestions stored before a start, also where no request asked for them since', async () => {
    const kept = new Map<string, unknown>([[`bench-suggested ${APP_CLONE}`, []]]);
    const add = { 'cedarloom bench add acme/app#7 --suite smoke --scope user': 'added acme/app#7\n' };
    const { send } = await served({ ...IN_APP, ...add }, {}, undefined, storeOf(kept));
    const body = { issue: 'acme/app#7', suite: 'smoke', scope: 'user' };
    expect((await send('POST', '/api/bench/add', body))[0]).toBe(200);
    expect(kept.size).toBe(0);
  });

  it('refuses a project suite of an issue whose repository has no watched clone, and runs no bench add', async () => {
    const { send, ran } = await served(IN_APP);
    expect(await send('POST', '/api/bench/add', { issue: 'acme/site#7', suite: 'smoke', scope: 'project' })).toEqual([
      409,
      { code: 'config.scope', params: { key: 'bench', scope: 'project', reason: 'no_repo', layer: null } },
    ]);
    expect(commands(ran)).toEqual(['watch list']);
  });
});

describe('the bench form reads', () => {
  it('bench suites: names the suite and scope of each suite file cedarloom bench list --json reads, only the user ones for a repository without a clone', async () => {
    const suite = { configurations: [], tasks: [], tokenCap: 2_000_000 };
    const listed = [
      { scope: 'user', file: '/home/owner/.config/cedarloom/bench/default.json', name: 'default', ...suite },
      { scope: 'project', file: '/home/owner/src/site/.cedarloom/bench/ui.json', name: 'ui', ...suite },
    ];
    const { send } = await served({ 'cedarloom bench list --json': JSON.stringify(listed), ...IN_APP });
    expect(await send('GET', '/api/bench/suites?repo=acme/app')).toEqual([
      200,
      {
        suites: [
          { name: 'default', scope: 'user', tasks: [], configurations: [] },
          { name: 'ui', scope: 'project', tasks: [], configurations: [] },
        ],
        findings: [],
      },
    ]);
    expect(await send('GET', '/api/bench/suites?repo=acme/site')).toEqual([
      200,
      { suites: [{ name: 'default', scope: 'user', tasks: [], configurations: [] }], findings: [] },
    ]);
  });

  it('bench candidate: gives the file, kind, size, checks and reason of cedarloom bench add --dry-run --json, and refuses a suite a command could take for a flag', async () => {
    const dryRun = 'cedarloom bench add acme/site#7 --suite default --scope user --dry-run --json';
    const task = { title: 'acme/site#7', successCriteria: ['pnpm run build'], tags: ['size:S', 'kind:fix'] };
    const file = '/home/owner/.config/cedarloom/bench/default.json';
    const { send, ran } = await served({ [dryRun]: JSON.stringify({ file, task, reason: null }), ...IN_APP });
    const query = 'issue=acme%2Fsite%237&scope=user';
    expect(await send('GET', `/api/bench/candidate?${query}&suite=default`)).toEqual([
      200,
      { file, kind: 'fix', size: 'S', checks: ['pnpm run build'], reason: null },
    ]);
    expect(await send('GET', `/api/bench/candidate?${query}&suite=-x`)).toEqual([
      400,
      { code: 'api.bad-fields', params: { issues: ['suite'] } },
    ]);
    expect(commands(ran)).toEqual(['watch list', 'bench add']);
  });
});

const SET = 'cedarloom config set --scope user features.bench true';
const SHOW = 'cedarloom config show --json --local';
const SCHEMA = 'cedarloom config schema --json';
// The config schema, which marks the guard and monitor as affecting security.
const schemaOf = JSON.stringify({
  properties: {
    features: { properties: { guard: { 'x-effect': ['security'] } } },
    monitor: { 'x-effect': ['security'] },
  },
});
const USER = '/home/me/.config/cedarloom/cedarloom.json';
const ALL_SCOPES = ['user', 'owner', 'local', 'project'];
const OWNER_SCOPES = ['user', 'owner', 'local'];
const USER_SCOPE = ['user'];
const detailPart = (
  key: string,
  scopes: string[],
  project: string | null,
  state: { value?: boolean; layer?: string; offWins?: boolean } = {},
) => ({ value: false, layer: 'default', offWins: false, ...state, key, default: false, model: true, scopes, project });
const STATIC_FEATURE_DETAILS = {
  guard: {
    key: 'features.guard',
    value: true,
    default: true,
    layer: 'default',
    model: false,
    scopes: ALL_SCOPES,
    project: 'on-only',
    offWins: false,
    parts: [],
  },
  scores: {
    key: 'features.scores',
    value: true,
    default: true,
    layer: 'default',
    model: false,
    scopes: ALL_SCOPES,
    project: 'on-only',
    offWins: false,
    parts: [],
  },
  monitor: {
    key: 'monitor.scripts',
    value: true,
    default: true,
    layer: 'default',
    model: false,
    scopes: USER_SCOPE,
    project: null,
    offWins: false,
    parts: [],
  },
  schedules: {
    key: null,
    value: false,
    default: false,
    layer: 'default',
    model: false,
    scopes: [],
    project: null,
    offWins: false,
    parts: [detailPart('flow.triggers.maintain.enabled', ALL_SCOPES, 'off-only')],
  },
  nightly: {
    key: 'features.nightly',
    value: false,
    default: false,
    layer: 'default',
    model: true,
    scopes: OWNER_SCOPES,
    project: null,
    offWins: false,
    parts: [],
  },
};
const featureDetailsOf = (bench: boolean, layer: string, alertsFix: boolean) => ({
  guard: STATIC_FEATURE_DETAILS.guard,
  scores: STATIC_FEATURE_DETAILS.scores,
  bench: {
    key: 'features.bench',
    value: bench,
    default: false,
    layer,
    model: true,
    scopes: OWNER_SCOPES,
    project: null,
    offWins: false,
    parts: [],
  },
  alerts: {
    key: 'alerts.enabled',
    value: true,
    default: true,
    layer: 'default',
    model: false,
    scopes: ALL_SCOPES,
    project: 'off-only',
    offWins: true,
    parts: [
      detailPart('flow.triggers.alerts.enabled', ALL_SCOPES, 'off-only', {
        value: alertsFix,
        layer: alertsFix ? 'owner' : 'default',
      }),
    ],
  },
  monitor: STATIC_FEATURE_DETAILS.monitor,
  schedules: STATIC_FEATURE_DETAILS.schedules,
  nightly: STATIC_FEATURE_DETAILS.nightly,
});
// What config show prints of the user config, the repository here and the features: bench on or off in a layer, scores and
// the guard on by default, alerts and schedules with their automatic-run parts, and nightly, a feature the app knows nothing of.
const shownFeatures = (bench: boolean, layer: string, repo: string | null = 'acme/app', alertsFix = false) =>
  JSON.stringify({ files: { user: USER }, featureDetails: featureDetailsOf(bench, layer, alertsFix), repo });
const EFFECTS_MAP: Record<string, string[]> = { guard: ['security'], monitor: ['security'] };
// The features as the app answers them for shownFeatures: without a clone, with no repository.
const answered = (bench: boolean, layer: string, repo: string | null = null, alertsFix = false) => ({
  user: USER,
  repo,
  features: Object.fromEntries(
    Object.entries(featureDetailsOf(bench, layer, alertsFix)).map(([name, { value, parts, ...rest }]) => [
      name,
      {
        ...rest,
        on: value,
        effects: EFFECTS_MAP[name] ?? [],
        parts: parts.map(({ value: on, ...part }) => ({ ...part, on })),
      },
    ]),
  ),
});

describe('the feature routes', () => {
  it('features list: each feature switch with its state, default, the layer that set it, its model use and its effects from the schema', async () => {
    const { send } = await served({ [SCHEMA]: schemaOf, [SHOW]: shownFeatures(false, 'default') });
    expect(await send('GET', '/api/features')).toEqual([200, answered(false, 'default')]);
  });

  it('turns a feature on with config set in the user scope, wakes the watcher, then answers the features', async () => {
    const { send, ran } = await served({
      [SCHEMA]: schemaOf,
      [SHOW]: [shownFeatures(false, 'default'), shownFeatures(true, 'user')],
      [SET]: 'written\n',
      'cedarloom poll': 'watcher: polled\n',
    });
    expect(await send('POST', '/api/features/switch', { feature: 'bench', scope: 'user', on: true })).toEqual([
      200,
      { ...answered(true, 'user'), findings: [] },
    ]);
    expect(commands(ran)).toEqual([...SWITCH]);
  });

  it.each(['scores', 'guard'])(
    'feature toggle: turns %s off with config set false in the chosen scope',
    async (feature) => {
      const off = `cedarloom config set --scope user features.${feature} false`;
      const { send, ran } = await served({
        [SCHEMA]: schemaOf,
        [SHOW]: shownFeatures(false, 'default'),
        [off]: 'written\n',
        'cedarloom poll': 'watcher: polled\n',
      });
      expect((await send('POST', '/api/features/switch', { feature, scope: 'user', on: false }))[0]).toBe(200);
      expect(commands(ran)).toEqual([...SWITCH]);
    },
  );

  const stopped = Promise.reject(Object.assign(new Error('Command failed'), { killed: true, signal: 'SIGTERM' }));
  // Handled here too, as a change awaits it only once its request arrives.
  stopped.catch(() => undefined);
  it.each([
    ['exits 1', '', { code: 'command.failed', params: { command: 'cedarloom poll', exitCode: 1, message: null } }],
    ['is stopped at its timeout', stopped, { code: 'command.stopped', params: { command: 'cedarloom poll' } }],
  ])('answers the features after a change it wrote, with a warning when the wake %s', async (_, poll, finding) => {
    const { send } = await served({
      [SCHEMA]: schemaOf,
      [SHOW]: [shownFeatures(false, 'default'), shownFeatures(true, 'user')],
      [SET]: 'written\n',
      'cedarloom poll': poll,
    });
    expect(await send('POST', '/api/features/switch', { feature: 'bench', scope: 'user', on: true })).toEqual([
      200,
      { ...answered(true, 'user'), findings: [{ ...finding, severity: 'warning' }] },
    ]);
  });
});

describe('the scope picker of a feature change', () => {
  it('scope picker: turns a feature on with config set in the chosen scope', async () => {
    const local = 'cedarloom config set --scope local features.bench true';
    const { send, ran } = await served({
      [SCHEMA]: schemaOf,
      [SHOW]: [shownFeatures(false, 'local'), shownFeatures(true, 'local')],
      [local]: 'written\n',
      'cedarloom poll': 'watcher: polled\n',
      ...IN_APP,
    });
    const switched = { feature: 'bench', scope: 'local', on: true };
    expect(await send('POST', '/api/features/switch?clone=acme/app', switched)).toEqual([
      200,
      { ...answered(true, 'local', 'acme/app'), findings: [] },
    ]);
    expect(commands(ran)).toEqual(['watch list', ...SWITCH]);
  });

  it.each([
    { feature: 'bench', on: true, scope: 'project', layer: 'default', repo: 'acme/app', reason: 'spends' },
    { feature: 'scores', on: false, scope: 'project', layer: 'default', repo: 'acme/app', reason: 'on_only' },
    { feature: 'bench', on: true, scope: 'user', layer: 'local', repo: 'acme/app', reason: 'overridden' },
    { feature: 'bench', on: true, scope: 'local', layer: 'default', repo: null, reason: 'no_repo' },
  ])(
    'scope picker: answers 409 and runs no config set to switch $feature to $on in the $scope scope where bench is set by $layer',
    async ({ feature, on, scope, layer, repo, reason }) => {
      const { send, ran } = await served({ [SCHEMA]: schemaOf, [SHOW]: shownFeatures(false, layer, repo), ...IN_APP });
      const set = feature === 'bench' ? layer : 'default';
      expect(await send('POST', '/api/features/switch?clone=acme/app', { feature, scope, on })).toEqual([
        409,
        { code: 'config.scope', params: { key: `features.${feature}`, scope, reason, layer: set } },
      ]);
      expect(commands(ran)).toEqual(['watch list', ...FEATURES]);
    },
  );
});

describe('organization scope feature and part switches', () => {
  it.each([
    [{ feature: 'bench', scope: 'owner', on: true }, 'cedarloom config set --scope owner features.bench true'],
    [
      { feature: 'alerts', part: 'flow.triggers.alerts.enabled', scope: 'owner', on: true },
      'cedarloom config set --scope owner flow.triggers.alerts.enabled true',
    ],
    [
      { feature: 'schedules', part: 'flow.triggers.maintain.enabled', scope: 'owner', on: true },
      'cedarloom config set --scope owner flow.triggers.maintain.enabled true',
    ],
  ])('switches %j at the owner scope with %s', async (payload, cmd) => {
    const { send, ran } = await served({
      [SCHEMA]: schemaOf,
      [SHOW]: [shownFeatures(false, 'default'), shownFeatures(true, 'owner', 'acme/app', true)],
      [cmd]: 'written\n',
      'cedarloom poll': 'watcher: polled\n',
      ...IN_APP,
    });
    expect(await send('POST', '/api/features/switch?clone=acme/app', payload)).toEqual([
      200,
      { ...answered(true, 'owner', 'acme/app', true), findings: [] },
    ]);
    expect(commands(ran)).toEqual(['watch list', ...SWITCH]);
  });

  it('refuses switching flow.triggers.alerts.enabled on in project scope and refuses top-level schedules', async () => {
    const { send, ran } = await served({ [SCHEMA]: schemaOf, [SHOW]: shownFeatures(false, 'default'), ...IN_APP });
    expect(
      await send('POST', '/api/features/switch?clone=acme/app', {
        feature: 'alerts',
        part: 'flow.triggers.alerts.enabled',
        scope: 'project',
        on: true,
      }),
    ).toEqual([
      409,
      {
        code: 'config.scope',
        params: { key: 'flow.triggers.alerts.enabled', scope: 'project', reason: 'off_only', layer: 'default' },
      },
    ]);
    expect(
      await send('POST', '/api/features/switch?clone=acme/app', { feature: 'schedules', scope: 'owner', on: true }),
    ).toEqual([409, { code: 'config.feature', params: { key: 'schedules' } }]);
    expect(commands(ran)).toEqual(['watch list', ...FEATURES, 'watch list', ...FEATURES]);
  });
});

describe('the refused feature changes', () => {
  it('answers 409 with the reason config set printed when its loader refuses the change, and runs nothing after it', async () => {
    const reason = 'not written: the loader refuses the result:\nfeatures.bench: not allowed here';
    const { send, ran } = await served({
      [SCHEMA]: schemaOf,
      [SHOW]: shownFeatures(false, 'default'),
      [SET]: { exitCode: 1, stdout: '', stderr: `${reason}\n` },
    });
    expect(await send('POST', '/api/features/switch', { feature: 'bench', scope: 'user', on: true })).toEqual([
      409,
      { code: 'config.refused', params: { key: 'features.bench', reason } },
    ]);
    expect(commands(ran)).toEqual([...FEATURES, 'config set']);
  });
});

describe('the features config show does not list', () => {
  it.each(['judge', 'constructor'])(
    'feature toggle: refuses %s, a feature config show does not list, and runs no config set',
    async (feature) => {
      const { send, ran } = await served({ [SCHEMA]: schemaOf, [SHOW]: shownFeatures(false, 'default') });
      expect(await send('POST', '/api/features/switch', { feature, scope: 'user', on: true })).toEqual([
        409,
        { code: 'config.feature', params: { key: `features.${feature}` } },
      ]);
      expect(commands(ran)).toEqual([...FEATURES]);
    },
  );
});

describe('the fields of a feature change', () => {
  it.each([
    [{ feature: 'bench --scope project', scope: 'user', on: true }, 'feature'],
    [{ feature: 'Bench', scope: 'user', on: true }, 'feature'],
    [{ scope: 'user', on: true }, 'feature'],
    [{ feature: 'bench', scope: '--help', on: true }, 'scope'],
    [{ feature: 'bench', scope: 'default', on: true }, 'scope'],
    [{ feature: 'bench', on: true }, 'scope'],
    [{ feature: 'bench', scope: 'user', on: 'true' }, 'on'],
    [{ feature: 'bench', scope: 'user' }, 'on'],
  ])(
    'runs nothing for a feature that is no switch name, a scope config set does not take or no boolean: %j',
    async (payload, field) => {
      const { send, ran } = await served({});
      expect(await send('POST', '/api/features/switch', payload)).toEqual([
        400,
        { code: 'api.bad-fields', params: { issues: [field] } },
      ]);
      expect(ran).toEqual([]);
    },
  );
});

// An accounts report with one reading of the past, taken at `at`.
const reading = (at: string) =>
  JSON.stringify({ agents: [], past: [{ agent: 'claude', at, fiveHour: [{ account: 2, pct: 20 }] }] });

// A fresh set per test, as a server takes each answer off its list.
const twoReadings = () => ({
  'cedarloom accounts --json --since 24h': [reading('2026-12-14T08:00:00.000Z'), reading('2026-12-14T10:00:00.000Z')],
  'cedarloom poll': 'watcher: polled\n',
});

describe('the accounts stored before a start', () => {
  it('keeps the stored reading through a session exchange and a refused write', async () => {
    const kept = new Map<string, unknown>([['accounts', { agents: [], past: [] }]]);
    // served exchanges the session's token.
    const { post, cookie } = await served({}, {}, undefined, storeOf(kept));
    expect(kept.has('accounts')).toBe(true);
    expect((await post('/api/watcher/poll', {}, { host: HOST, cookie }))[0]).toBe(403);
    expect(kept.has('accounts')).toBe(true);
  });
});

describe('the accounts route', () => {
  it("answers GET /api/accounts with the watcher's readings from before the app started", async () => {
    const past = [
      { agent: 'claude', at: '2026-12-14T08:00:00.000Z', fiveHour: [{ account: 2, pct: 20 }] },
      { agent: 'claude', at: '2026-12-14T10:00:00.000Z', fiveHour: [{ account: 2, pct: 30 }] },
    ];
    const { send } = await served({ 'cedarloom accounts --json --since 24h': [JSON.stringify({ agents: [], past })] });
    const [status, body] = await send('GET', '/api/accounts');
    expect(status).toBe(200);
    expect(body.past).toEqual(past);
  });

  it('answers a second visit from the last reading at once and reads anew behind it', async () => {
    const { raw, later } = await served(twoReadings());
    await raw('/api/accounts');
    later(60_000);
    const second = await raw('/api/accounts');
    expect([second.json().past[0].at, second.headers['age'], second.headers['cedarloom-reading']]).toEqual([
      '2026-12-14T08:00:00.000Z',
      '60',
      '1',
    ]);
    await expect.poll(async () => (await raw('/api/accounts')).json().past[0].at).toBe('2026-12-14T10:00:00.000Z');
  });

  it('shows no reading from before a write', async () => {
    const { send } = await served(twoReadings());
    await send('GET', '/api/accounts');
    expect((await send('POST', '/api/watcher/poll'))[0]).toBe(200);
    const [, body] = await send('GET', '/api/accounts');
    expect(body.past[0].at).toBe('2026-12-14T10:00:00.000Z');
  });

  it('shows no reading from before the end of a sign-in, one taken while it ran included', async () => {
    const { promise: exited, resolve: end } = Promise.withResolvers<{ exitCode: number; stderr: string }>();
    const spawn: Machine['spawn'] = () => ({
      lines: (async function* () {})(),
      write: () => undefined,
      stop: () => undefined,
      exited,
    });
    const { send } = await served(twoReadings(), {}, undefined, { spawn });
    expect((await send('POST', '/api/accounts/claude/sign-in', { confirm: true }))[0]).toBe(200);
    expect((await send('GET', '/api/accounts'))[1].past[0].at).toBe('2026-12-14T08:00:00.000Z');
    end({ exitCode: 0, stderr: '' });
    await exited;
    expect((await send('GET', '/api/accounts'))[1].past[0].at).toBe('2026-12-14T10:00:00.000Z');
  });
});

const resourceSnapshot = (at: string, usedBytes: number, past: unknown[] = []) =>
  JSON.stringify({
    at,
    machine: {
      totalBytes: 1000,
      usedBytes,
      compressedBytes: Math.round(usedBytes / 3),
      freeBytes: 1000 - usedBytes,
      pressure: 'normal',
      load: 1,
      cores: 4,
      diskFreeBytes: 400,
      diskTotalBytes: 1000,
    },
    holds: null,
    gates: null,
    total: { rssBytes: 100, cpuPercent: 10, processes: 2 },
    components: [{ id: 'app', rssBytes: 100, cpuPercent: 10, processes: 2 }],
    past,
  });

describe('the resources route', () => {
  it('answers a second request within 30 seconds from the same process scan', async () => {
    const { send } = await served({
      'cedarloom resources --json': [
        resourceSnapshot('2026-12-15T10:00:00.000Z', 400),
        resourceSnapshot('2026-12-15T10:00:10.000Z', 450),
      ],
    });
    const answers = [await send('GET', '/api/resources'), await send('GET', '/api/resources')];
    expect(answers.map(([, { at }]) => at)).toEqual(['2026-12-15T10:00:00.000Z', '2026-12-15T10:00:00.000Z']);
  });

  it('resources history line keeps server readings across polls when the watcher stops recording', async () => {
    const { send } = await served({
      'cedarloom resources --json': [resourceSnapshot('2026-12-15T10:00:00.000Z', 400)],
      'cedarloom resources --json --since 24h': [
        resourceSnapshot('2026-12-15T10:15:00.000Z', 450, [
          {
            at: '2026-12-15T08:00:00.000Z',
            machine: { usedBytes: 350, compressedBytes: 100, freeBytes: 90, pressure: 'normal' },
            components: { app: { rssBytes: 90, cpuPercent: 8 } },
          },
        ]),
      ],
    });
    expect((await send('GET', '/api/resources'))[0]).toBe(200);
    const [status, body] = await send('GET', '/api/resources/past');
    expect(status).toBe(200);
    expect(
      body.past.map(({ at, machine: { usedBytes } }: { at: string; machine: { usedBytes: number } }) => [
        at,
        usedBytes,
      ]),
    ).toEqual([
      ['2026-12-15T08:00:00.000Z', 350],
      ['2026-12-15T10:00:00.000Z', 400],
      ['2026-12-15T10:15:00.000Z', 450],
    ]);
  });
});

// cedarloom's config schema as config schema --json prints it, and what config show prints of the files and layers.
const SETTINGS_SCHEMA = readFileSync(
  new URL('../../use-cases/src/fixtures/config-schema.json', import.meta.url),
  'utf8',
);
const PROJECT = '/work/acme/app/cedarloom.json';
const shownFiles = (files: object) =>
  JSON.stringify({
    files,
    repo: 'acme/app',
    sources: { merge: 'user', workers: 'user', maxWorkers: 'default', notify: 'user' },
    answers: { removals: { low: 'notify', medium: 'notify', high: 'ask', critical: 'ask' } },
    merge: false,
    workers: { githubToken: { file: '/home/sam/token' } },
    maxWorkers: 'auto',
    notify: { ntfy: NTFY },
    host: {
      file: '/state/host.json',
      settings: {
        maxWorkers: { value: 4, layer: 'host' },
        'cpu.holdPct': { value: 85, layer: 'default' },
        'cpu.hardPct': { value: 95, layer: 'host' },
      },
      error: null,
    },
  });
const NTFY = 'https://ntfy.example/secret-topic';
const configs = {
  [USER]: JSON.stringify({
    merge: false,
    notify: { ntfy: NTFY },
    watch: { repos: { 'acme/site.github.io': { priority: 'high' } } },
    owners: { ACME: { daysKept: 21 }, other: { daysKept: 5 } },
    repos: { 'Acme/App': { daysKept: 14 }, 'other/repo': { daysKept: 3 } },
  }),
  [PROJECT]: JSON.stringify({ merge: true }),
};
const settingsAnswers = (files: object = { user: USER, project: PROJECT }) => ({
  [SCHEMA]: SETTINGS_SCHEMA,
  [SHOW]: shownFiles(files),
});

describe('config routes', () => {
  it('runs in the clone of the watched repository clone names, in the home folder without one, and refuses another', async () => {
    const { send, folders } = await served({ ...settingsAnswers(), ...IN_APP }, configs);
    expect((await send('GET', '/api/settings'))[0]).toBe(200);
    expect((await send('GET', '/api/settings?clone=ACME/app'))[0]).toBe(200);
    expect(await send('GET', '/api/agents?clone=acme/site')).toEqual([
      404,
      { code: 'project.clone-unknown', params: { clone: 'acme/site' } },
    ]);
    expect(folders).toEqual([APP_CLONE]);
  });

  it('offers only the user scope without a clone, though the home folder is a repository, and writes no other', async () => {
    const { send, ran } = await served(settingsAnswers(), configs);
    expect((await send('GET', '/api/settings'))[1].repo).toBeNull();
    expect(await send('POST', '/api/settings', { path: ['merge'], scope: 'project', value: false })).toEqual([
      409,
      { code: 'config.scope', params: { key: 'merge', scope: 'project', reason: 'no_repo', layer: null } },
    ]);
    expect(commands(ran)).toEqual(['config schema', 'config show']);
  });
});

// What config show prints with `host` over its part of host.json.
const shownHost = (host: object): string => {
  const shown = JSON.parse(shownFiles({}));
  return JSON.stringify({ ...shown, host: { ...shown.host, ...host } });
};

describe('the limits of this computer', () => {
  it('reads what host.json sets, and writes a limit of this computer in the scope host, without a clone', async () => {
    const line = 'cedarloom config set --scope host cpu.holdPct 90';
    const after = shownHost({ settings: { 'cpu.holdPct': { value: 90, layer: 'host' } } });
    const answers = { [SCHEMA]: SETTINGS_SCHEMA, [SHOW]: [shownHost({}), shownHost({}), after, after] };
    const { send, ran } = await served({ ...answers, [line]: 'written\n' }, configs);
    expect((await send('GET', '/api/settings'))[1].host).toEqual({
      file: '/state/host.json',
      values: { maxWorkers: 4, cpu: { hardPct: 95 } },
      error: null,
    });
    const [status, body] = await send('POST', '/api/settings', { path: ['cpu', 'holdPct'], scope: 'host', value: 90 });
    expect([status, body.host.values]).toEqual([200, { cpu: { holdPct: 90 } }]);
    expect(commands(ran)).toEqual(['config schema', 'config show', 'config show', 'config set', 'config show']);
    expect(await send('POST', '/api/settings', { path: ['merge'], scope: 'host', value: true })).toEqual([
      409,
      { code: 'setting.unknown', params: { key: 'merge' } },
    ]);
  });

  it('writes nothing over a host.json the watcher refuses, not even what would mend it', async () => {
    const reason = 'host.json cpu.hardPct must be at least cpu.holdPct';
    const { send, ran } = await served({ [SCHEMA]: SETTINGS_SCHEMA, [SHOW]: shownHost({ error: reason }) }, configs);
    expect(await send('POST', '/api/settings', { path: ['cpu', 'holdPct'], scope: 'host', value: null })).toEqual([
      409,
      { code: 'config.refused', params: { key: 'cpu.holdPct', reason } },
    ]);
    expect(commands(ran)).toEqual(['config schema', 'config show']);
  });
});

describe('settings apply', () => {
  it("reads each scope from the files config show names, the owner and local scopes as the user config entries of the repository's owner and of the repository, without secrets", async () => {
    const { send } = await served({ ...settingsAnswers(), ...IN_APP }, configs);
    const [status, body] = await send('GET', '/api/settings?clone=acme/app');
    expect(status).toBe(200);
    expect(body).toMatchObject({
      values: {
        user: { merge: false, watch: { repos: { 'acme/site.github.io': { priority: 'high' } } } },
        owner: { daysKept: 21 },
        local: { daysKept: 14 },
        project: { merge: true },
      },
      hidden: { user: ['notify.ntfy'], owner: [], local: [], project: [] },
      sources: { merge: 'user' },
      resolved: { 'autonomy.actions': { removals: { low: 'notify', medium: 'notify', high: 'ask', critical: 'ask' } } },
      repo: 'acme/app',
    });
    // The value in effect of each key but the secrets and the maps only the user config sets, as workers.
    expect([Object.keys(body.values.user), body.inEffect]).toEqual([
      ['merge', 'watch'],
      { merge: false, maxWorkers: 'auto' },
    ]);
    expect(JSON.stringify(body)).not.toContain(NTFY);
  });

  it('reads a config file config show does not name as an empty scope', async () => {
    const { send } = await served(settingsAnswers({ user: USER }), configs);
    expect((await send('GET', '/api/settings'))[1].values.project).toEqual({});
  });

  it.each([
    [
      { path: ['rules', 'extra'], scope: 'user', value: 'true' },
      'cedarloom config set --scope user rules.extra "true"',
    ],
    [{ path: ['daysKept'], scope: 'local', value: null }, 'cedarloom config set --scope local daysKept null'],
    [{ path: ['merge'], scope: 'project', value: false }, 'cedarloom config set --scope project merge false'],
    [
      { path: ['watch', 'repos', 'acme/site.github.io', 'priority'], scope: 'user', value: 'low' },
      'cedarloom config set --scope user watch.repos.acme/site.github.io.priority "low"',
    ],
  ])('sets %j with config set and its value as JSON, then answers the settings read again', async (payload, line) => {
    const { send, ran } = await served({ ...settingsAnswers(), ...IN_APP, [line]: 'written\n' }, configs);
    // The page read the settings before, so the write uses the schema of that read.
    await send('GET', '/api/settings?clone=acme/app');
    ran.length = 0;
    const [status, body] = await send('POST', '/api/settings?clone=acme/app', payload);
    expect([status, body.hidden.user]).toEqual([200, ['notify.ntfy']]);
    expect(JSON.stringify(body)).not.toContain(NTFY);
    expect(commands(ran)).toEqual(['watch list', 'config show', 'config set', 'config show']);
  });
});

describe('the overrides of the user config', () => {
  it('names the watched projects and organizations that set a key themselves', async () => {
    const clone = join(APP_CLONE, 'cedarloom.json');
    const { send } = await served(
      { ...settingsAnswers(), ...IN_APP },
      { ...configs, [clone]: JSON.stringify({ $schema: 'x', merge: true, labels: { ready: 'go' } }) },
    );
    expect(await send('GET', '/api/settings/overrides')).toEqual([
      200,
      {
        overrides: [
          { key: 'daysKept', by: ['acme', 'acme/app'] },
          { key: 'merge', by: ['acme/app'] },
          { key: 'labels.ready', by: ['acme/app'] },
        ],
        findings: [],
      },
    ]);
  });
});

describe('config set null and scope', () => {
  it.each([
    [
      { path: ['grades', 'claude', 'frontier'], scope: 'user', value: null },
      'cedarloom config set --scope user grades.claude.frontier null',
    ],
    [
      { path: ['models', 'light'], scope: 'local', value: null },
      'cedarloom config set --scope local models.light null',
    ],
    [
      { path: ['models', 'review'], scope: 'project', value: null },
      'cedarloom config set --scope project models.review null',
    ],
    [
      { path: ['features', 'guard'], scope: 'project', value: null },
      'cedarloom config set --scope project features.guard null',
    ],
  ])('POST /api/settings forwards %j through %s in the clone', async (payload, line) => {
    const { send, ran } = await served({ ...settingsAnswers(), ...IN_APP, [line]: 'written\n' }, configs);
    const [status] = await send('POST', '/api/settings?clone=acme/app', payload);
    expect(status).toBe(200);
    expect(commands(ran)).toEqual(['watch list', 'config schema', 'config show', 'config set', 'config show']);
  });
});

describe('settings apply refusals', () => {
  it('answers 409 with the reason config set printed when it refuses, and reads nothing after it', async () => {
    const line = 'cedarloom config set --scope user watch.logDays 0';
    const reason = 'not written: watch.logDays: must be at least 1';
    const { send, ran } = await served(
      { ...settingsAnswers(), [line]: { exitCode: 1, stdout: '', stderr: `${reason}\n` } },
      configs,
    );
    expect(await send('POST', '/api/settings', { path: ['watch', 'logDays'], scope: 'user', value: 0 })).toEqual([
      409,
      { code: 'config.refused', params: { key: 'watch.logDays', reason } },
    ]);
    expect(commands(ran)).toEqual(['config schema', 'config show', 'config set']);
  });

  it.each([
    [['features', 'guard'], 'user'],
    [['repos', 'other/repo', 'daysKept'], 'user'],
    [['watch', 'repos', 'acme/new', 'priority'], 'user'],
  ])('answers 409 and runs no config set for %j, which is no field of the %s scope', async (path, scope) => {
    const { send, ran } = await served(settingsAnswers(), configs);
    expect(await send('POST', '/api/settings', { path, scope, value: false })).toEqual([
      409,
      { code: 'setting.unknown', params: { key: path.join('.') } },
    ]);
    expect(commands(ran)).toEqual(['config schema', 'config show']);
  });

  it.each([
    { path: [], scope: 'user', value: 1 },
    { path: ['merge'], scope: 'default', value: true },
    { path: ['merge'], scope: 'user' },
  ])('runs nothing for a body that is no setting change: %j', async (payload) => {
    const { send, ran } = await served(settingsAnswers(), configs);
    expect((await send('POST', '/api/settings', payload))[0]).toBe(400);
    expect(ran).toEqual([]);
  });

  it('refuses a value longer than a setting takes with 409 and runs nothing', async () => {
    const { send, ran } = await served(settingsAnswers(), configs);
    const payload = { path: ['rules', 'extra'], scope: 'user', value: 'x'.repeat(8191) };
    expect(await send('POST', '/api/settings', payload)).toEqual([
      409,
      { code: 'setting.size', params: { key: 'rules.extra', max: 8192 } },
    ]);
    expect(ran).toEqual([]);
  });
});

const triggerFixture = (name: string) =>
  readFileSync(new URL(`../../use-cases/src/fixtures/${name}`, import.meta.url), 'utf8');

const triggerAnswers = (extra: Record<string, string | Executed> = {}) => ({
  'cedarloom triggers list --json': triggerFixture('triggers-list.json'),
  'cedarloom triggers enable nightly --scope user --json': triggerFixture('triggers-enable.json'),
  'cedarloom triggers disable nightly --scope local --json': JSON.stringify({
    ...JSON.parse(triggerFixture('triggers-disable.json')),
    scope: 'local',
  }),
  'cedarloom triggers remove nightly --scope user --json': triggerFixture('triggers-remove.json'),
  'cedarloom triggers remove ghost --scope local --json': {
    exitCode: 1,
    stdout: '',
    stderr:
      '/work/acme/app/cedarloom.json: repos.acme/app.flow.triggers.ghost: not set in this file, so nothing is written\n',
  },
  'cedarloom triggers test nightly --json': triggerFixture('triggers-test.json'),
  'cedarloom triggers events --json': triggerFixture('triggers-events.json'),
  'cedarloom triggers preview - --json': triggerFixture('triggers-preview.json'),
  'cedarloom triggers run nightly --json': triggerFixture('triggers-run.json'),
  ...IN_APP,
  ...extra,
});

it('triggers api: lists, masks without a clone, toggles, tests and runs triggers', async () => {
  const { send, ran } = await served(triggerAnswers());
  const [status, uncloned] = await send('GET', '/api/triggers');
  expect([status, uncloned.repo, uncloned.triggers.map((t: { name: string }) => t.name)]).toEqual([
    200,
    null,
    ['nightly', 'implement'],
  ]);
  expect((await send('GET', '/api/triggers?clone=acme/app'))[1].triggers).toHaveLength(3);
  expect(await send('POST', '/api/triggers/nightly/enable', { scope: 'user' })).toEqual([
    200,
    { name: 'nightly', scope: 'user', enabled: true, effective: true },
  ]);
  expect(await send('POST', '/api/triggers/nightly/disable?clone=acme/app', { scope: 'local' })).toEqual([
    200,
    { name: 'nightly', scope: 'local', enabled: false, effective: false },
  ]);
  expect((await send('POST', '/api/triggers/nightly/test?clone=acme/app'))[0]).toBe(200);
  expect((await send('POST', '/api/triggers/nightly/run?clone=acme/app'))[0]).toBe(200);
  expect(await send('POST', '/api/triggers/nightly/remove', { scope: 'user' })).toEqual([
    200,
    { name: 'nightly', scope: 'user', removed: true },
  ]);
  const [ghostStatus, ghost] = await send('POST', '/api/triggers/ghost/remove?clone=acme/app', { scope: 'local' });
  expect([ghostStatus, ghost.code]).toEqual([409, 'trigger.refused']);
  expect(commands(ran)).toEqual([
    'triggers list',
    'watch list',
    'triggers list',
    'triggers enable',
    'watch list',
    'triggers disable',
    'triggers test',
    'watch list',
    'triggers run',
    'triggers remove',
    'watch list',
    'triggers remove',
  ]);
});

it('triggers api: serves the event catalog with the labels of the clone', async () => {
  const { send, ran } = await served(triggerAnswers());
  const [status, body] = await send('GET', '/api/triggers/events?clone=acme/app');
  expect([status, body.labels]).toEqual([200, ['bug', 'cl:ready']]);
  expect(commands(ran)).toContain('triggers events');
  // Without a clone the folder the CLI runs in names no repository of a user-scope trigger.
  const [, uncloned] = await send('GET', '/api/triggers/events');
  expect([uncloned.repo, uncloned.labels]).toEqual([null, null]);
});

it('triggers api: previews a draft in the clone with the draft on stdin, and needs a clone', async () => {
  const { send, ran, stdin } = await served(triggerAnswers());
  const draft = {
    enabled: true,
    trigger: 'issue.labeled',
    filter: { labels: ['ready'] },
    flow: 'builtin/implement-review',
  };
  const [status, body] = await send('POST', '/api/triggers/preview?clone=acme/app', draft);
  expect([status, body.matches.map((m: { key: string }) => m.key)]).toEqual([200, ['issue:42', 'issue:37']]);
  expect(JSON.parse(stdin['cedarloom triggers preview - --json'] ?? '')).toEqual(draft);
  expect(ran.filter((line) => line.includes('config set'))).toEqual([]);
  const [, uncloned] = await send('POST', '/api/triggers/preview', draft);
  expect(uncloned.code).toBe('trigger.refused');
});

it('triggers api: saves user definitions and atomically merges project-scope overrides', async () => {
  const show = triggerFixture('config-show.json');
  const spec = { enabled: true, trigger: 'schedule', flow: 'builtin/implement-review', at: 'Tue 05:00' };
  const putLine = `cedarloom config set --scope user flow.triggers.nightly ${JSON.stringify(spec)}`;
  const merged = { enabled: false, at: 'Wed 06:00' };
  const projLine = `cedarloom config set --scope project flow.triggers.nightly ${JSON.stringify(merged)}`;
  const wide = { enabled: false, at: 'Wed 06:00', activeHours: '00:00-23:59' };
  const wideLine = `cedarloom config set --scope project flow.triggers.nightly ${JSON.stringify(wide)}`;
  const projectFile = JSON.stringify({ flow: { triggers: { nightly: { enabled: false, at: 'Tue 05:00' } } } });
  const { send, ran } = await served(
    triggerAnswers({
      [SHOW]: show,
      [putLine]: 'written\n',
      [projLine]: 'written\n',
      [wideLine]: { exitCode: 1, stdout: '', stderr: 'project config may not widen activeHours\n' },
    }),
    { '/work/acme/app/cedarloom.json': projectFile },
  );
  expect((await send('PUT', '/api/triggers/nightly', { scope: 'user', ...spec }))[1].triggers).toHaveLength(2);
  expect((await send('PUT', '/api/triggers/nightly?clone=acme/app', { scope: 'project', at: 'Wed 06:00' }))[0]).toBe(
    200,
  );
  expect(
    await send('PUT', '/api/triggers/nightly?clone=acme/app', {
      scope: 'project',
      at: 'Wed 06:00',
      activeHours: '00:00-23:59',
    }),
  ).toEqual([
    409,
    {
      code: 'config.refused',
      params: { key: 'flow.triggers.nightly', reason: 'project config may not widen activeHours' },
    },
  ]);
  expect(commands(ran)).toEqual([
    'config show',
    'config set',
    'triggers list',
    'watch list',
    'config show',
    'config set',
    'triggers list',
    'watch list',
    'config show',
    'config set',
  ]);
});

it('triggers api: a default trigger keeps the keys the app does not know and drops the cleared ones', async () => {
  const entry = { enabled: true, flow: 'quick', waitHours: 6 };
  const line = 'cedarloom config set --scope local flow.triggers.alerts';
  const { send } = await served(
    triggerAnswers({
      [SHOW]: shownFiles({ user: USER }),
      [`${line} {"waitHours":6,"flow":"quick"}`]: 'written\n',
      'cedarloom config set --scope owner flow.triggers.alerts null': 'written\n',
    }),
    { [USER]: JSON.stringify({ repos: { 'acme/app': { flow: { triggers: { alerts: entry } } } } }) },
  );
  const put = '/api/triggers/alerts?clone=acme/app';
  expect((await send('PUT', put, { scope: 'local', flow: 'quick' }))[0]).toBe(200);
  expect((await send('PUT', put, { scope: 'owner' }))[0]).toBe(200);
});

it('triggers api: enforces CSRF, input validation and no-clone refusals before running cedarloom', async () => {
  const { send, app, cookie, ran } = await served({ ...IN_APP });
  const noCsrf = { host: HOST, cookie };
  const putNoCsrf = await app.inject({
    method: 'PUT',
    url: '/api/triggers/nightly',
    headers: noCsrf,
    payload: { scope: 'project' },
  });
  expect(putNoCsrf.statusCode).toBe(403);
  expect(
    (await app.inject({ method: 'POST', url: '/api/triggers/nightly/run?clone=acme/app', headers: noCsrf })).statusCode,
  ).toBe(403);
  expect(
    (await app.inject({ method: 'POST', url: '/api/triggers/nightly/test?clone=acme/app', headers: noCsrf }))
      .statusCode,
  ).toBe(403);
  expect((await send('POST', '/api/triggers/BAD/test?clone=acme/app'))[0]).toBe(400);
  expect((await send('PUT', '/api/triggers/nightly', { scope: 'project', enabled: true }))[0]).toBe(400);
  expect((await send('PUT', '/api/triggers/nightly?clone=acme/app', { scope: 'project' }))[0]).toBe(400);
  expect(await send('POST', '/api/triggers/nightly/enable', { scope: 'project' })).toEqual([
    409,
    {
      code: 'config.scope',
      params: { key: 'flow.triggers.nightly.enabled', scope: 'project', reason: 'no_repo', layer: null },
    },
  ]);
  expect((await send('POST', '/api/triggers/nightly/disable', { scope: 'local' }))[1].params.reason).toBe('no_repo');
  expect((await send('PUT', '/api/triggers/nightly', { scope: 'project', at: 'Wed 06:00' }))[1].params.reason).toBe(
    'no_repo',
  );
  expect((await send('POST', '/api/triggers/nightly/run'))[1].code).toBe('trigger.refused');
  expect((await send('POST', '/api/triggers/nightly/test'))[1].code).toBe('trigger.refused');
  expect(ran).toEqual([]);
});

it('triggers api: returns typed refusals for unknown clones, missing triggers and CLI rejections', async () => {
  const { send } = await served({
    'cedarloom triggers test missing-one --json': {
      exitCode: 1,
      stdout: JSON.stringify({ error: { code: 'trigger.unknown', params: { name: 'missing-one' } } }),
      stderr: '',
    },
    'cedarloom triggers test bad-tpl --json': { exitCode: 1, stdout: '', stderr: 'template builtin/x: not found\n' },
    'cedarloom triggers run nightly --json': {
      exitCode: 1,
      stdout: '',
      stderr: 'trigger nightly: held by ready-gate\n',
    },
    ...IN_APP,
  });
  expect((await send('GET', '/api/triggers?clone=acme/missing'))[0]).toBe(404);
  expect(await send('POST', '/api/triggers/missing-one/test?clone=acme/app')).toEqual([
    404,
    { code: 'trigger.unknown', params: { name: 'missing-one' } },
  ]);
  expect((await send('POST', '/api/triggers/bad-tpl/test?clone=acme/app'))[0]).toBe(409);
  expect(await send('POST', '/api/triggers/nightly/run?clone=acme/app')).toEqual([
    409,
    { code: 'trigger.refused', params: { name: 'nightly', reason: 'trigger nightly: held by ready-gate' } },
  ]);
  expect(await send('POST', '/api/triggers/nightly/enable?clone=acme/app', { scope: 'project' })).toEqual([
    409,
    {
      code: 'config.scope',
      params: { key: 'flow.triggers.nightly.enabled', scope: 'project', reason: 'schema', layer: null },
    },
  ]);
});

describe('POST /api/fix', () => {
  it('runs an allowlisted cedarloom fix command and returns its output', async () => {
    const { send, ran } = await served({ 'cedarloom poll': 'polled\n' });
    expect(await send('POST', '/api/fix', { kind: 'watcher-poll' })).toEqual([200, { output: 'polled\n' }]);
    expect(commands(ran)).toEqual(['poll']);
  });

  it('forgets the remembered reads after a successful watcher-stop or watcher-start', async () => {
    const { get, send } = await served({
      [DOCTOR]: ['pass', 'fail', 'warn'].map((status) => JSON.stringify(checks(status))),
      'cedarloom stop': 'watcher: stopped\n',
      'cedarloom start': 'watcher: started\n',
    });
    expect(await get('/api/setup')).toEqual([200, checks('pass'), '0', undefined]);
    expect(await send('POST', '/api/fix', { kind: 'watcher-stop' })).toEqual([200, { output: 'watcher: stopped\n' }]);
    expect(await get('/api/setup')).toEqual([200, checks('fail'), '0', undefined]);
    expect(await send('POST', '/api/fix', { kind: 'watcher-start' })).toEqual([200, { output: 'watcher: started\n' }]);
    expect(await get('/api/setup')).toEqual([200, checks('warn'), '0', undefined]);
  });

  it('rejects unknown fix kinds, an update, which runs only with the version check of POST /api/cli/update, or flag-like config values with 400 and runs nothing', async () => {
    const { send, ran } = await served({});
    expect((await send('POST', '/api/fix', { kind: 'merge' }))[0]).toBe(400);
    expect((await send('POST', '/api/fix', { kind: 'update' }))[0]).toBe(400);
    expect((await send('POST', '/api/fix', { kind: 'config-set', key: '--bad', value: 'true' }))[0]).toBe(400);
    expect(ran).toEqual([]);
  });
});

describe('the extension routes', () => {
  it('refuse an id or view the manifest rules refuse before any command runs, and an unapproved extension before ext run', async () => {
    const views = [{ name: 'notes', kind: 'list', command: 'notes' }];
    const listed = [{ id: 'standup', version: '0.2.0', approved: false, views, actions: [], settings: [] }];
    const { get, ran } = await served({ 'cedarloom ext list --json': JSON.stringify(listed) });
    expect((await get('/api/extensions/--help/views/notes')).slice(0, 2)).toEqual([
      400,
      { code: 'api.bad-fields', params: { issues: ['id'] } },
    ]);
    expect(ran).toEqual([]);
    expect((await get('/api/extensions/standup/views/notes')).slice(0, 2)).toEqual([
      409,
      { code: 'extension.unapproved', params: { id: 'standup' } },
    ]);
    expect(commands(ran)).toEqual(['ext list']);
  });
});

describe('extension runs', () => {
  it('start a long-running action only as a run, and answer a run they do not know with its refusal', async () => {
    const actions = [
      // Granted, as a hand-edited grants.json could mark it: a run still needs the confirmation.
      {
        name: 'login',
        description: 'Sign in.',
        view: 'accounts',
        timeout: 600,
        reply: { type: 'string' },
        granted: true,
      },
      { name: 'switch-next', description: 'Switch to the next account.', view: 'accounts' },
    ];
    const listed = [{ id: 'cswap', version: '1.0.0', commit: sha, approved: true, views: [], actions, settings: [] }];
    const { send } = await served({ 'cedarloom ext list --json': JSON.stringify(listed) });
    expect(await send('POST', '/api/extensions/cswap/actions/login', { confirm: true })).toEqual([
      409,
      { code: 'extension.action-long', params: { id: 'cswap', action: 'login' } },
    ]);
    // A run the page follows asks each time: none starts without the confirmation.
    expect(await send('POST', '/api/extensions/cswap/actions/login/runs', {})).toEqual([
      403,
      { code: 'extension.action-unconfirmed', params: { id: 'cswap', action: 'login' } },
    ]);
    expect(await send('POST', '/api/extensions/cswap/actions/switch-next/runs', { confirm: true })).toEqual([
      409,
      { code: 'extension.action-short', params: { id: 'cswap', action: 'switch-next' } },
    ]);
    // The machine of this test has no cedarloom to spawn.
    expect(await send('POST', '/api/extensions/cswap/actions/login/runs', { confirm: true })).toEqual([
      503,
      { code: 'command.missing', params: { command: 'cedarloom' } },
    ]);
    const run = '6b1f5c2e-8f1d-4c56-9a4e-0d6f2b7c9e10';
    const unknown = [404, { code: 'extension.run-unknown', params: { run } }];
    expect(await send('GET', `/api/extension-runs/${run}`)).toEqual(unknown);
    expect(await send('POST', `/api/extension-runs/${run}/reply`, { value: '1234', ask: 0 })).toEqual(unknown);
    expect(await send('POST', `/api/extension-runs/${run}/stop`, {})).toEqual(unknown);
    expect((await send('GET', '/api/extension-runs/..%2Fetc'))[0]).toBe(400);
  });
});

const sha = 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa';
const switchNext = (granted: boolean) => [
  { name: 'switch-next', description: 'Switch to the next account.', view: 'accounts', granted },
];
const switchListed = (granted: boolean) =>
  JSON.stringify([
    {
      id: 'cswap',
      version: '1.0.0',
      commit: sha,
      approved: true,
      views: [],
      actions: switchNext(granted),
      settings: [],
    },
  ]);

const list = 'cedarloom ext list --json';
const run = `cedarloom ext run cswap switch-next --commit ${sha} --json`;
const runConfirmed = `cedarloom ext run cswap switch-next --commit ${sha} --confirm --json`;
const unconfirmed = [403, { code: 'extension.action-unconfirmed', params: { id: 'cswap', action: 'switch-next' } }];

describe('extension action asks first', () => {
  it('runs an action only with the confirmation in its body, and only one the extension declares', async () => {
    const { send } = await served({ [list]: switchListed(false), [runConfirmed]: JSON.stringify({ active: 2 }) });
    expect(await send('POST', '/api/extensions/cswap/actions/switch-next', {})).toEqual(unconfirmed);
    expect(await send('POST', '/api/extensions/cswap/actions/switch-next', { remember: true })).toEqual(unconfirmed);
    expect(await send('POST', '/api/extensions/cswap/actions/login', { confirm: true })).toEqual([
      404,
      { code: 'extension.action-unknown', params: { id: 'cswap', action: 'login' } },
    ]);
    expect(await send('POST', '/api/extensions/cswap/actions/switch-next', { confirm: true })).toEqual([
      200,
      { output: '{\n  "active": 2\n}' },
    ]);
  });

  it('grants a confirmed action with remember before it runs it', async () => {
    const grant = `cedarloom ext grant cswap switch-next --commit ${sha}`;
    const { send } = await served({
      [list]: switchListed(false),
      [grant]: 'Granted',
      [runConfirmed]: JSON.stringify({ active: 2 }),
    });
    const body = { confirm: true, remember: true };
    expect(await send('POST', '/api/extensions/cswap/actions/switch-next', body)).toEqual([
      200,
      { output: '{\n  "active": 2\n}' },
    ]);
  });

  it('runs a granted action without the confirmation, but never with an input', async () => {
    const { send } = await served({ [list]: switchListed(true), [run]: JSON.stringify({ active: 2 }) });
    expect(await send('POST', '/api/extensions/cswap/actions/switch-next', {})).toEqual([
      200,
      { output: '{\n  "active": 2\n}' },
    ]);
    expect(await send('POST', '/api/extensions/cswap/actions/switch-next', { input: 1 })).toEqual(unconfirmed);
  });
});

describe('extension action grant', () => {
  it('revokes a grant the list shows, and only such a grant', async () => {
    const revoke = 'cedarloom ext revoke cswap switch-next';
    const { send } = await served({ [list]: switchListed(true), [revoke]: 'Revoked' });
    expect((await send('POST', '/api/extensions/cswap/actions/switch-next/revoke', { confirm: true }))[0]).toBe(200);
    // A grant the list does not show is refused without running ext revoke.
    expect(await send('POST', '/api/extensions/cswap/actions/login/revoke', { confirm: true })).toEqual([
      404,
      { code: 'extension.grant-unknown', params: { id: 'cswap', action: 'login' } },
    ]);
  });
});

describe('extension row action', () => {
  it('runs a confirmed row action with its row key and its input as JSON arguments of ext run', async () => {
    const percent = { type: 'number', minimum: 0, maximum: 100 };
    const actions = [
      { name: 'use', description: 'Use this account.', view: 'accounts', row: 'Account' },
      { name: 'set-limit', description: 'Set its 5-hour limit.', view: 'accounts', row: 'Account', input: percent },
    ];
    const listed = [{ id: 'cswap', version: '1.0.0', commit: sha, approved: true, views: [], actions, settings: [] }];
    const use = `cedarloom ext run cswap use --commit ${sha} --confirm --row "2" --json`;
    const set = `cedarloom ext run cswap set-limit --commit ${sha} --confirm --row "2" --input 85.5 --json`;
    const { send } = await served({
      'cedarloom ext list --json': JSON.stringify(listed),
      [use]: JSON.stringify({ active: '2' }),
      [set]: JSON.stringify({ limit: 85.5 }),
    });
    expect(await send('POST', '/api/extensions/cswap/actions/use', { confirm: true, row: '2' })).toEqual([
      200,
      { output: '{\n  "active": "2"\n}' },
    ]);
    expect(
      await send('POST', '/api/extensions/cswap/actions/set-limit', { confirm: true, row: '2', input: 85.5 }),
    ).toEqual([200, { output: '{\n  "limit": 85.5\n}' }]);
  });

  it('refuses a row and input longer than the app passes with 409 and runs nothing', async () => {
    const { send, ran } = await served({});
    const payload = { confirm: true, row: '2', input: 'x'.repeat(8187) };
    expect(await send('POST', '/api/extensions/cswap/actions/set-limit', payload)).toEqual([
      409,
      { code: 'extension.action-size', params: { id: 'cswap', action: 'set-limit', max: 8192 } },
    ]);
    expect(ran).toEqual([]);
  });
});

describe('extension settings form', () => {
  it('saves a value through ext set as one JSON argument and answers with the settings after it', async () => {
    const percent = { type: 'number', minimum: 0, maximum: 100 };
    const schema = { type: 'object', patternProperties: { '^[1-9][0-9]*$': percent }, additionalProperties: false };
    // A boolean subschema, valid JSON Schema, which the setting controls do not read.
    const flags = { name: 'flags', description: 'Flags.', schema: { type: 'object', properties: { on: true } } };
    const listed = (value: object) => [
      {
        id: 'cswap',
        version: '1.0.0',
        approved: true,
        views: [],
        actions: [],
        settings: [{ name: 'account-thresholds', description: 'Limits.', schema, value }, flags],
      },
    ];
    const set = 'cedarloom ext set cswap account-thresholds {"2":85,"4":75}';
    const { send, ran } = await served({
      'cedarloom ext list --json': [JSON.stringify(listed({ 2: 85 })), JSON.stringify(listed({ 2: 85, 4: 75 }))],
      [set]: 'cswap: account-thresholds set\n',
    });
    const value = { 2: 85, 4: 75 };
    expect(await send('POST', '/api/extensions/cswap/settings/account-thresholds', { value })).toEqual([
      200,
      listed(value),
    ]);
    expect(commands(ran)).toEqual(['ext list', 'ext set', 'ext list']);
  });
});

const PLUGIN_BASE = {
  version: '0.1.0',
  commit: '1a2b3c4d5e6f7a8b9c0d1e2f3a4b5c6d7e8f9a0b',
  views: [],
  actions: [],
  settings: [],
};
// What ext add --json prints, as far as the app reads it.
const ADDED = `${JSON.stringify({ commit: PLUGIN_BASE.commit })}\n`;
const pluginRow = (id: string, approved: boolean, source: string) => ({
  ...PLUGIN_BASE,
  id,
  source,
  approved,
});

describe('plugins page install routes', () => {
  it('installs an extension from its URL', async () => {
    const url = 'https://github.com/acme/cedarloom-notes.git';
    const standup = pluginRow('standup', false, 'https://github.com/acme/cedarloom-standup.git');
    const notes = pluginRow('notes', false, url);
    const { send } = await served({
      'cedarloom ext list --json': JSON.stringify([standup, notes]),
      [`cedarloom ext add ${url} --id notes --json`]: ADDED,
    });

    expect(await send('POST', '/api/extensions/install-url', { url: 'http://bad.test/a.git', id: 'notes' })).toEqual([
      400,
      { code: 'api.bad-fields', params: { issues: ['url'] } },
    ]);
    expect(await send('POST', '/api/extensions/install-url', { url, id: 'notes' })).toEqual([200, [standup, notes]]);
  });
});

describe('plugins page manage routes', () => {
  it('approves, updates and removes installed extensions', async () => {
    const standup = pluginRow('standup', false, 'https://github.com/acme/cedarloom-standup.git');
    const changelog = pluginRow('changelog', true, 'https://github.com/CedarLoom/cedarloom-changelog.git');
    const both = JSON.stringify([standup, changelog]);
    const { commit } = PLUGIN_BASE;
    const { send } = await served({
      'cedarloom ext list --json': [...Array.from({ length: 6 }, () => both), JSON.stringify([changelog])],
      [`cedarloom ext approve standup --commit ${PLUGIN_BASE.commit} --confirm standup`]: 'Approved standup.\n',
      'cedarloom ext update changelog': 'updated\n',
      'cedarloom ext remove standup': 'removed\n',
    });

    expect(await send('POST', '/api/extensions/standup/approve', { confirm: 'other', commit })).toEqual([
      409,
      { code: 'extension.confirm-id', params: { id: 'standup' } },
    ]);
    expect(await send('POST', '/api/extensions/standup/approve', { confirm: 'standup' })).toEqual([
      400,
      { code: 'api.bad-fields', params: { issues: ['commit'] } },
    ]);
    expect(await send('POST', '/api/extensions/standup/approve', { confirm: 'standup', commit })).toEqual([
      200,
      [standup, changelog],
    ]);
    expect(await send('POST', '/api/extensions/changelog/update', { confirm: true })).toEqual([
      200,
      [standup, changelog],
    ]);
    expect(await send('POST', '/api/extensions/standup/remove', { confirm: true })).toEqual([200, [changelog]]);
    expect(await send('POST', '/api/extensions/changelog/update', {})).toEqual([
      400,
      { code: 'api.bad-fields', params: { issues: ['confirm'] } },
    ]);
  });
});

describe('plugins page concurrency', () => {
  it('serializes concurrent extension install-url requests one after another', async () => {
    const first = Promise.withResolvers<string>();
    const urlA = 'https://github.com/acme/alpha.git';
    const urlB = 'https://github.com/acme/beta.git';
    const alpha = pluginRow('alpha', false, urlA);
    const beta = pluginRow('beta', false, urlB);
    const { send } = await served({
      'cedarloom ext list --json': [JSON.stringify([alpha]), JSON.stringify([alpha, beta])],
      [`cedarloom ext add ${urlA} --id alpha --json`]: first.promise,
      [`cedarloom ext add ${urlB} --id beta --json`]: ADDED,
    });
    const reqA = send('POST', '/api/extensions/install-url', { url: urlA, id: 'alpha' });
    const reqB = send('POST', '/api/extensions/install-url', { url: urlB, id: 'beta' });
    first.resolve(ADDED);
    expect(await Promise.all([reqA, reqB])).toEqual([
      [200, [alpha]],
      [200, [alpha, beta]],
    ]);
  });
});
