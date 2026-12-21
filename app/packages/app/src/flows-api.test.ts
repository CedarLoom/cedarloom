import { afterAll, describe, expect, it, onTestFinished } from 'vitest';
import type { Exec, Executed } from '@cedarloom/use-cases';
import { mkdirSync, mkdtempSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Machine } from './route-context.ts';
import { buildServer } from './server.ts';
import { Session } from './session.ts';

const HOST = '127.0.0.1:0';
const HASH_A = '1'.repeat(64);
const HASH_B = '2'.repeat(64);
const HASH_C = '3'.repeat(64);
const HASH_S = 'a'.repeat(64);
const SAMPLE = {
  schemaVersion: 1,
  id: 'quick-check',
  name: 'Quick check',
  description: 'Runs build and stops.',
  entry: 'build',
  steps: [
    { id: 'build', kind: 'skill', skill: 'workflow', writeAccess: 'workspace', transitions: { ok: 'done' } },
    { id: 'done', kind: 'end', writeAccess: 'read-only', outcome: 'merged' },
  ],
};
const LISTED = {
  templates: [
    { id: 'builtin/build', name: 'Build', layer: 'builtin', file: '/p/build.flow.json', planHash: HASH_A },
    { id: 'broken', layer: 'project', file: '/p/broken.flow.json', error: 'bad entry' },
  ],
};
const CATALOG = {
  skills: [{ name: 'workflow', layer: 'core' }],
  scripts: [{ id: 'stale-check', writeAccess: 'read-only', watcherSafe: true }],
  modelRoles: ['build', 'review'],
  instructions: [],
  variables: [
    { name: 'repo', class: 'safe' },
    { name: 'steps.<id>.summary', class: 'untrusted' },
  ],
};
const SHOWN = {
  id: 'builtin/build',
  layer: 'builtin',
  file: '/p/build.flow.json',
  planHash: HASH_A,
  template: { ...SAMPLE, id: 'builtin/build' },
  extensionChecks: [],
};
const RESOLVED = {
  id: 'builtin/build',
  steps: [{ step: 'build', skill: 'workflow', layer: 'core', path: '/p/SKILL.md', sha256: HASH_S }],
  instructions: [],
};
const PREVIEW = {
  id: 'quick-check',
  file: '/u/quick-check.flow.json',
  previousPlanHash: HASH_A,
  nextPlanHash: HASH_B,
  changed: true,
  stepsAdded: ['verify'],
  stepsRemoved: [],
  stepsChanged: [],
};
const temp = realpathSync.native(mkdtempSync(join(tmpdir(), 'cedarloom-flows-api-')));
const CLONE = join(temp, 'app');
mkdirSync(join(CLONE, '.git'), { recursive: true });
afterAll(() => rmSync(temp, { recursive: true, force: true }));

const WATCH_LIST = JSON.stringify({
  repos: [{ repo: 'acme/app', paused: false, merge: true, clone: CLONE, cloned: true }],
});
const ok = (body: unknown): Executed => ({ exitCode: 0, stdout: JSON.stringify(body), stderr: '' });
const machineOf = (makeExec: (folder: string | null) => Exec): Machine => ({
  exec: makeExec(null),
  execIn: makeExec,
  execBytes: async () => null,
  read: async (path) => {
    throw Object.assign(new Error(`no ${path}`), { code: 'ENOENT' });
  },
  config: async () => ({ ok: true, value: null }),
  now: () => 0,
  version: '0.49.0',
  bench: '/state/bench.jsonl',
  benchState: '/state/bench-run.json',
  alive: async () => false,
  startIn: () => async () => null,
  watcher: '/state/watcher',
  spawn: () => null,
  restart: async () => null,
});

const start = async (
  handle: (args: readonly string[], folder: string | null, input: string | undefined) => Executed | null,
) => {
  let count = 0;
  const session = new Session({ now: () => 0, nonce: () => `s-${count++}` });
  const calls: { args: readonly string[]; folder: string | null; input: string | undefined }[] = [];
  const makeExec =
    (folder: string | null): Exec =>
    async (_command, args, input) => {
      calls.push({ args, folder, input });
      return handle(args, folder, input);
    };
  const clock = { now: () => new Date(0), newChangeId: () => 'r1' };
  const project = { tree: null, storeDir: () => '', clock, node: '26.14.0', required: '>=26', cwd: '' };
  const app = await buildServer({
    session,
    log: () => {},
    project,
    machine: machineOf(makeExec),
    ui: '',
    metrics: { record: () => undefined },
  });
  onTestFinished(() => app.close());
  await app.inject({ method: 'POST', url: '/api/session', headers: { host: HOST }, payload: { token: 's-0' } });
  const authHeaders = { host: HOST, cookie: 'cedarloom_session_0=s-1', 'x-cedarloom-csrf': 's-2' };
  const send = async (
    method: 'GET' | 'POST',
    url: string,
    payload?: object | string,
    auth: boolean | 'no-csrf' = true,
  ) => {
    const base: Record<string, string> = { host: HOST };
    if (auth === true) Object.assign(base, authHeaders);
    else if (auth === 'no-csrf') base['cookie'] = authHeaders.cookie;
    const headers = typeof payload === 'string' ? { ...base, 'content-type': 'application/json' } : base;
    const res = await app.inject({
      method,
      url,
      headers,
      ...(payload === undefined ? {} : { payload }),
    });
    return [res.statusCode, res.json()] as const;
  };
  return { send, calls };
};

const readHandler = (args: readonly string[]): Executed | null => {
  const answers: Record<string, Executed> = {
    'watch list --json': { exitCode: 0, stdout: WATCH_LIST, stderr: '' },
    'flow list --json': { exitCode: 1, stdout: JSON.stringify(LISTED), stderr: '' },
    'flow catalog --json': ok(CATALOG),
    'flow show builtin/build --json': ok(SHOWN),
    'flow resolve builtin/build --json': ok(RESOLVED),
    'flow show missing-flow --json': { exitCode: 1, stdout: '', stderr: 'flow template missing-flow: not found\n' },
  };
  return answers[args.join(' ')] ?? null;
};

describe('flows read routes', () => {
  it('reads list (including exit 1 with invalid entries), catalog, and show+resolve in the clone', async () => {
    const { send, calls } = await start(readHandler);
    expect(await send('GET', '/api/flows', undefined, false)).toEqual([401, { code: 'session.cookie', params: {} }]);
    expect(await send('GET', '/api/flows?clone=acme/app')).toEqual([200, LISTED]);
    expect(await send('GET', '/api/flows/catalog?clone=acme/app')).toEqual([200, CATALOG]);
    expect(await send('GET', '/api/flows/show?id=builtin/build&clone=acme/app')).toEqual([
      200,
      { ...SHOWN, resolvedSteps: RESOLVED.steps, resolvedInstructions: RESOLVED.instructions, resolveError: null },
    ]);
    expect(calls.find((c) => c.args.join(' ') === 'flow list --json')?.folder).toBe(CLONE);
  });

  it('returns 404 for unknown templates and rejects invalid ids before calling cedarloom', async () => {
    const { send, calls } = await start(readHandler);
    expect(await send('GET', '/api/flows/show?id=missing-flow')).toEqual([
      404,
      { code: 'flow.unknown', params: { id: 'missing-flow' } },
    ]);
    expect(await send('GET', '/api/flows/show?id=../escape')).toEqual([
      400,
      { code: 'api.bad-fields', params: { issues: ['id'] } },
    ]);
    expect(await send('GET', '/api/flows/show?id=--help')).toEqual([
      400,
      { code: 'api.bad-fields', params: { issues: ['id'] } },
    ]);
    expect(calls.some((c) => c.args.includes('../escape') || c.args.includes('--help'))).toBe(false);
  });

  it('keeps the template when resolve fails and rejects exit 1 list with no invalid entry', async () => {
    const { send } = await start((args) => {
      const key = args.join(' ');
      if (key === 'flow show quick-check --json') return ok({ ...SHOWN, id: 'quick-check' });
      if (key === 'flow resolve quick-check --json')
        return { exitCode: 1, stdout: '', stderr: 'skill missing: not found\n' };
      if (key === 'flow list --json')
        return { exitCode: 1, stdout: JSON.stringify({ templates: [] }), stderr: 'io error\n' };
      return null;
    });
    const [status, body] = await send('GET', '/api/flows/show?id=quick-check');
    expect(status).toBe(200);
    expect(body.resolvedSteps).toBeNull();
    expect(body.resolveError.code).toBe('command.failed');
    expect((await send('GET', '/api/flows'))[0]).toBe(502);
  });
});

it('flows show: drops resolvedSteps when resolve returns a skill that disagrees with the shown snapshot', async () => {
  const { send } = await start((args) => {
    const key = args.join(' ');
    if (key === 'flow show builtin/build --json') return ok(SHOWN);
    if (key === 'flow resolve builtin/build --json') {
      return ok({
        id: 'builtin/build',
        steps: [{ step: 'build', skill: 'tdd', layer: 'core', path: '/p/tdd.md', sha256: HASH_S }],
        instructions: [],
      });
    }
    return null;
  });
  const [status, body] = await send('GET', '/api/flows/show?id=builtin/build');
  expect(status).toBe(200);
  expect(body.resolvedSteps).toBeNull();
  expect(body.resolveError).toBeNull();
});

const writeHandler =
  (seenInputs: (string | undefined)[], onWatch: () => void) =>
  (args: readonly string[], _folder: string | null, input: string | undefined): Executed | null => {
    if (args.join(' ') === 'watch list --json') {
      onWatch();
      return { exitCode: 0, stdout: WATCH_LIST, stderr: '' };
    }
    if (args[0] !== 'flow') return null;
    expect(args[2]).toBe('-');
    seenInputs.push(input);
    expect(input !== undefined && JSON.parse(input)).toEqual(SAMPLE);
    if (args[1] === 'validate') return ok({ valid: true, id: 'quick-check', scope: 'user', planHash: HASH_B });
    if (args[1] === 'preview') return ok(PREVIEW);
    if (args[1] === 'save') {
      if (args[args.indexOf('--expect') + 1] === HASH_A) {
        return {
          exitCode: 1,
          stdout: '',
          stderr: `/u/quick-check.flow.json: planHash mismatch: ${HASH_C}, expected ${HASH_A}\n`,
        };
      }
      return ok({ id: 'quick-check', file: '/u/quick-check.flow.json', previousPlanHash: HASH_C, planHash: HASH_B });
    }
    return null;
  };

describe('flows write routes', () => {
  it('validates, previews, and saves via stdin with --expect and typed conflict refusals', async () => {
    const seenInputs: (string | undefined)[] = [];
    let watchReads = 0;
    const { send, calls } = await start(writeHandler(seenInputs, () => watchReads++));
    expect(await send('POST', '/api/flows/validate', { scope: 'user', template: SAMPLE })).toEqual([
      200,
      { valid: true, id: 'quick-check', scope: 'user', planHash: HASH_B },
    ]);
    expect(await send('POST', '/api/flows/preview?clone=acme/app', { scope: 'project', template: SAMPLE })).toEqual([
      200,
      PREVIEW,
    ]);
    expect(
      await send('POST', '/api/flows/save?clone=acme/app', { scope: 'project', expect: HASH_A, template: SAMPLE }),
    ).toEqual([409, { code: 'flow.conflict', params: { id: 'quick-check', actual: HASH_C, expected: HASH_A } }]);
    expect(
      await send('POST', '/api/flows/save?clone=acme/app', { scope: 'project', expect: HASH_C, template: SAMPLE }),
    ).toEqual([
      200,
      { id: 'quick-check', file: '/u/quick-check.flow.json', previousPlanHash: HASH_C, planHash: HASH_B },
    ]);
    expect(watchReads).toBe(3);
    expect(seenInputs.length).toBe(4);
    expect(calls.findLast((c) => c.args[1] === 'save')?.args.slice(2)).toEqual([
      '-',
      '--expect',
      HASH_C,
      '--scope',
      'project',
      '--json',
    ]);
  });
});

describe('flows write guards', () => {
  it('rejects unauthenticated, uncloned project scope, bad expect, oversized drafts, and __proto__ keys', async () => {
    const { send, calls } = await start((args) =>
      args[1] === 'validate' && args[2] === '-'
        ? { exitCode: 1, stdout: '', stderr: '<stdin>: entry step missing\n' }
        : null,
    );
    expect(await send('POST', '/api/flows/save', { scope: 'user', expect: 'none', template: SAMPLE }, false)).toEqual([
      401,
      { code: 'session.cookie', params: {} },
    ]);
    expect(
      await send('POST', '/api/flows/save', { scope: 'user', expect: 'none', template: SAMPLE }, 'no-csrf'),
    ).toEqual([403, { code: 'session.csrf', params: {} }]);
    expect(await send('POST', '/api/flows/save', { scope: 'project', expect: 'none', template: SAMPLE })).toEqual([
      409,
      { code: 'config.scope', params: { key: 'flows', scope: 'project', reason: 'no_repo', layer: null } },
    ]);
    expect(await send('POST', '/api/flows/save', { scope: 'user', expect: 'bad', template: SAMPLE })).toEqual([
      400,
      { code: 'api.bad-fields', params: { issues: ['expect'] } },
    ]);
    expect(
      await send('POST', '/api/flows/validate', {
        scope: 'user',
        template: { ...SAMPLE, description: 'x'.repeat(270_000) },
      }),
    ).toEqual([413, { code: 'flow.size', params: { max: 262_144 } }]);
    expect(await send('POST', '/api/flows/validate', '{"scope":"user","template":{"__proto__":{"x":1}}}')).toEqual([
      400,
      { code: 'api.bad-request', params: {} },
    ]);
    expect(calls.length).toBe(0);
    expect(await send('POST', '/api/flows/validate', { scope: 'user', template: SAMPLE })).toEqual([
      409,
      { code: 'flow.invalid', params: { reason: '<stdin>: entry step missing' } },
    ]);
  });
});

it('flows validate: a refusal names the step the CLI message names, by index or by id, and none it does not hold', async () => {
  const said = ['flow.steps[1]: unknown key bogus', 'flow.step build: cannot reach any end step', 'flow.step x: no'];
  const { send } = await start((args) =>
    args[1] === 'validate' ? { exitCode: 1, stdout: '', stderr: `${said.shift() ?? ''}\n` } : null,
  );
  const validate = () => send('POST', '/api/flows/validate', { scope: 'user', template: SAMPLE });
  expect(await validate()).toEqual([
    409,
    { code: 'flow.invalid', params: { reason: 'flow.steps[1]: unknown key bogus', step: 'done' } },
  ]);
  expect(await validate()).toEqual([
    409,
    { code: 'flow.invalid', params: { reason: 'flow.step build: cannot reach any end step', step: 'build' } },
  ]);
  expect(await validate()).toEqual([409, { code: 'flow.invalid', params: { reason: 'flow.step x: no' } }]);
});

describe('flows write conflict and follow-up calls', () => {
  it('maps core-format planHash mismatch and does not pass draft stdin to capabilities probe', async () => {
    const { send, calls } = await start((args) => {
      if (args[1] === 'save') {
        return {
          exitCode: 1,
          stdout: '',
          stderr: `flow template planHash mismatch: expected null, actual ${HASH_A}\n`,
        };
      }
      if (args[1] === 'preview') return { exitCode: 0, stdout: '{"wrong":true}', stderr: '' };
      if (args[0] === 'capabilities') return ok({ version: '0.51.0', skills: [] });
      return null;
    });
    expect(await send('POST', '/api/flows/save', { scope: 'user', expect: 'none', template: SAMPLE })).toEqual([
      409,
      { code: 'flow.conflict', params: { id: 'quick-check', expected: 'null', actual: HASH_A } },
    ]);
    expect((await send('POST', '/api/flows/preview', { scope: 'user', template: SAMPLE }))[0]).toBe(502);
    const probe = calls.find((c) => c.args[0] === 'capabilities');
    expect(probe).toBeDefined();
    expect(probe?.input).toBeUndefined();
  });
});

const deleteBody = (hash: string, over = {}) => ({ scope: 'project', id: 'quick-check', expect: hash, ...over });
it('flows delete: deletes at the expected planHash in the clone; stale, missing, refused and unchecked requests fail', async () => {
  const deleted = {
    id: 'quick-check',
    scope: 'project',
    file: '/r/.cedarloom/flows/quick-check.flow.json',
    deletedPlanHash: HASH_A,
  };
  const { send, calls } = await start((args) => {
    if (args.join(' ') === 'watch list --json') return { exitCode: 0, stdout: WATCH_LIST, stderr: '' };
    if (args[1] !== 'delete') return null;
    const expected = args[args.indexOf('--expect') + 1];
    if (expected === HASH_B) {
      return { exitCode: 1, stdout: '', stderr: `flow template planHash mismatch: expected ${HASH_B}, actual null\n` };
    }
    if (expected === HASH_C) return { exitCode: 1, stdout: '', stderr: 'ELOOP: too many symbolic links encountered\n' };
    return ok(deleted);
  });
  expect(await send('POST', '/api/flows/delete?clone=acme/app', deleteBody(HASH_A))).toEqual([200, deleted]);
  expect(calls.find((c) => c.args[1] === 'delete')).toEqual({
    args: ['flow', 'delete', 'quick-check', '--expect', HASH_A, '--scope', 'project', '--json'],
    folder: CLONE,
    input: undefined,
  });
  expect(await send('POST', '/api/flows/delete?clone=acme/app', deleteBody(HASH_B))).toEqual([
    409,
    { code: 'flow.conflict', params: { id: 'quick-check', expected: HASH_B, actual: 'null' } },
  ]);
  expect(await send('POST', '/api/flows/delete?clone=acme/app', deleteBody(HASH_C))).toEqual([
    409,
    { code: 'flow.invalid', params: { reason: 'ELOOP: too many symbolic links encountered' } },
  ]);
  expect(await send('POST', '/api/flows/delete', deleteBody(HASH_A, { scope: 'user' }), false)).toEqual([
    401,
    { code: 'session.cookie', params: {} },
  ]);
  expect(await send('POST', '/api/flows/delete', deleteBody(HASH_A, { scope: 'user' }), 'no-csrf')).toEqual([
    403,
    { code: 'session.csrf', params: {} },
  ]);
  expect(await send('POST', '/api/flows/delete', deleteBody('none', { scope: 'user' }))).toEqual([
    400,
    { code: 'api.bad-fields', params: { issues: ['expect'] } },
  ]);
  expect(await send('POST', '/api/flows/delete', deleteBody(HASH_A, { scope: 'user', id: 'builtin/build' }))).toEqual([
    400,
    { code: 'api.bad-fields', params: { issues: ['id'] } },
  ]);
});
