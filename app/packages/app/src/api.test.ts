import { existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { openStore } from '@cedarloom/use-cases';
import { describe, expect, it, onTestFinished } from 'vitest';
import { recordRun } from '../scripts/recorded-run.ts';
import { buildServer } from './server.ts';
import { Session } from './session.ts';

const HOST = '127.0.0.1:0';
const NOTES = 'ab5aa97074c454a0632057e704220d9a6678fbf773a0a5806fc09b8173b07309';
const RUN_PLAN = '9a61f930ebe8d14eff200417fff3400460c6ecc0836074c03ab5d54065ef0b2a';
const UNDO_PLAN = '1dcd6e6c09b8288243cc3586f9338f22d036fd7c8709bc4dbe548301dc1207cc';
const STALE = '0'.repeat(64);
// SHA-256 of the text "other".
const OTHER = 'd9298a10d1b0735837dc4bd85dac641b0f3cef27a47e5d53a54f2f3f5b2fcffa';

// Each test's folders and server go when it ends.
const folder = (): string => {
  const path = realpathSync(mkdtempSync(join(tmpdir(), 'cedarloom-api-')));
  onTestFinished(() => rmSync(path, { recursive: true, force: true }));
  return path;
};

const r1 = {
  id: 'r1',
  kind: 'apply',
  action: 'workflow.new',
  subject: 'notes',
  status: 'done',
  startedAt: '2026-11-19T06:00:00.000Z',
  endedAt: '2026-11-19T06:00:00.000Z',
  undoes: null,
  undoneBy: null,
};

// A project whose store holds run r1, and a server with an exchanged session: cookie secret-1, CSRF value secret-2.
// `begun` runs as a run is recorded, after the checks before it.
const served = async (begun: (notes: string) => void = () => undefined) => {
  const root = folder();
  mkdirSync(join(root, '.git'));
  const storeDir = folder();
  recordRun(root, storeDir);
  let count = 0;
  const session = new Session({ now: () => 0, secret: () => `secret-${count++}` });
  const notes = join(root, '.claude', 'notes.md');
  const newRunId = (): string => {
    begun(notes);
    return 'u1';
  };
  const clock = { now: () => new Date('2026-11-19T07:00:00.000Z'), newRunId };
  const plugins = folder();
  const env = { CLAUDE_CODE_PLUGIN_CACHE_DIR: plugins, CLAUDE_CONFIG_DIR: folder() };
  const doctorInputs = { node: '26.13.0', required: '>=26', cwd: root, env, home: '', pluginRoot: null };
  const project = { root, storeDir, clock, ...doctorInputs };
  const app = await buildServer({ session, log: () => undefined, project, ui: join(root, 'ui') });
  onTestFinished(() => app.close());
  await app.inject({ method: 'POST', url: '/api/session', headers: { host: HOST }, payload: { token: 'secret-0' } });
  return { app, notes, plugins, root, storeDir };
};

type App = Awaited<ReturnType<typeof served>>['app'];
const cookie = { host: HOST, cookie: 'cedarloom_session_0=secret-1' };
const get = (app: App, url: string) => app.inject({ method: 'GET', url, headers: cookie });
const post = (app: App, url: string, planHash: string) =>
  app.inject({ method: 'POST', url, headers: { ...cookie, 'x-cedarloom-csrf': 'secret-2' }, payload: { planHash } });
const answer = (reply: { statusCode: number; json: () => unknown }) => [reply.statusCode, reply.json()];

describe('reads', () => {
  it('answers GET /api/doctor with the report and its findings', async () => {
    const { app, plugins } = await served();
    expect(answer(await get(app, '/api/doctor'))).toEqual([
      200,
      {
        checks: [
          { id: 'node', status: 'pass' },
          { id: 'project', status: 'pass' },
          { id: 'plugin', status: 'fail' },
          { id: 'definitions', status: 'skipped' },
          { id: 'generated', status: 'skipped' },
        ],
        plugin: null,
        findings: [{ code: 'plugin.not-found', severity: 'error', params: { pluginsRoot: plugins } }],
      },
    ]);
  });

  it('answers GET /api/runs with the run summaries', async () => {
    const { app } = await served();
    expect(answer(await get(app, '/api/runs'))).toEqual([200, { runs: [r1] }]);
  });

  it('answers GET /api/runs/{id} with the run and its steps', async () => {
    const { app } = await served();
    const journal = { status: 'done', entries: null, mode: null, madeFolders: 0 };
    const steps = [{ kind: 'create', path: '.claude/notes.md', beforeHash: null, afterHash: NOTES, ...journal }];
    expect(answer(await get(app, '/api/runs/r1'))).toEqual([
      200,
      { ...r1, planHash: RUN_PLAN, operations: steps, generatedFrom: [] },
    ]);
  });

  it('answers GET /api/runs/{id}/diff with the diff of each step', async () => {
    const { app } = await served();
    const diff = '--- /dev/null\n+++ b/.claude/notes.md\n@@ -0,0 +1,1 @@\n+notes\n\\ No newline at end of file\n';
    expect(answer(await get(app, '/api/runs/r1/diff'))).toEqual([200, { steps: [{ path: '.claude/notes.md', diff }] }]);
  });
});

describe('run ids', () => {
  it.each(['/api/runs/r2', '/api/runs/r2/undo', '/api/runs/r2/diff'])(
    'answers GET %s for an unknown run with 404 run.not-found',
    async (url) => {
      const { app } = await served();
      expect(answer(await get(app, url))).toEqual([404, { code: 'run.not-found', params: { run: 'r2' } }]);
    },
  );

  it.each(['/api/runs/-r1', '/api/runs/-r1/undo', '/api/runs/-r1/diff'])(
    'refuses GET %s with 400 api.bad-fields naming id',
    async (url) => {
      const { app } = await served();
      expect(answer(await get(app, url))).toEqual([400, { code: 'api.bad-fields', params: { issues: ['id'] } }]);
    },
  );

  it.each(['', '/undo', '/diff'])(
    'refuses GET /api/runs/{id}%s with an id over the router limit with 400',
    async (rest) => {
      const { app } = await served();
      const reply = await get(app, `/api/runs/${'a'.repeat(101)}${rest}`);
      expect(answer(reply)).toEqual([400, { code: 'api.bad-request', params: {} }]);
    },
  );
});

describe('store faults', () => {
  it.each([
    ['not a database', 'store.unreadable'],
    ['of another version', 'store.version-unsupported'],
  ])('answers GET /api/runs for a store %s with 500 %s', async (_case, code) => {
    const { app, storeDir } = await served();
    const runs = join(storeDir, 'runs.sqlite');
    if (code === 'store.unreadable') writeFileSync(runs, 'not a database, only text. '.repeat(20));
    else {
      const db = new DatabaseSync(runs);
      db.exec('PRAGMA user_version = 3');
      db.close();
    }
    const params = code === 'store.unreadable' ? { path: runs } : { found: 3, supported: 2 };
    expect(answer(await get(app, '/api/runs'))).toEqual([500, { code, params }]);
  });
});

describe('undo preview', () => {
  const deleted = {
    kind: 'delete',
    path: '.claude/notes.md',
    beforeHash: NOTES,
    afterHash: null,
    before: 'notes',
    after: null,
  };

  it('answers GET /api/runs/{id}/undo with the plan and its hash', async () => {
    const { app } = await served();
    expect(answer(await get(app, '/api/runs/r1/undo'))).toEqual([
      200,
      {
        planHash: UNDO_PLAN,
        plan: { planHash: UNDO_PLAN, operations: [deleted], skipped: [] },
        refusals: [],
        findings: [],
      },
    ]);
  });

  it('answers GET /api/runs/{id}/undo with null keys and the refusal when the undo is refused', async () => {
    const { app, notes } = await served();
    writeFileSync(notes, 'edited');
    expect(answer(await get(app, '/api/runs/r1/undo'))).toEqual([
      200,
      {
        planHash: null,
        plan: null,
        refusals: [{ code: 'undo.file-changed', params: { path: '.claude/notes.md' } }],
        findings: [],
      },
    ]);
  });
});

describe('undo apply', () => {
  it('applies the undo for the hash of its plan and records the undo run', async () => {
    const { app, notes } = await served();
    const undone = {
      ...r1,
      id: 'u1',
      kind: 'undo',
      action: 'undo',
      subject: 'r1',
      startedAt: '2026-11-19T07:00:00.000Z',
      endedAt: '2026-11-19T07:00:00.000Z',
      undoes: 'r1',
    };
    expect(answer(await post(app, '/api/runs/r1/undo', UNDO_PLAN))).toEqual([200, { run: undone, findings: [] }]);
    expect(existsSync(notes)).toBe(false);
    expect((await get(app, '/api/runs/r1')).json()).toMatchObject({ undoneBy: 'u1' });
  });
});

// A run x left running by a process that stopped: its one step created .claude/other.md, and its journal entry is missing.
const unsettled = (root: string, storeDir: string): (() => unknown) => {
  writeFileSync(join(root, '.claude', 'other.md'), 'other');
  const clock = { now: () => new Date('2026-11-19T06:30:00.000Z'), newRunId: () => 'x' };
  const store = openStore(storeDir, clock);
  if (!store.ok) throw new Error(store.refusal.code);
  const operation = {
    kind: 'create',
    path: '.claude/other.md',
    beforeHash: null,
    afterHash: OTHER,
    entries: null,
  } as const;
  store.value.begin({
    kind: 'apply',
    action: 'workflow.new',
    subject: 'other',
    undoes: null,
    generatedFrom: [],
    planHash: STALE,
    operations: [operation],
  });
  store.value.close();
  // The run's status and its step's, as the store holds them.
  return () => {
    const held = openStore(storeDir, clock);
    if (!held.ok) throw new Error(held.refusal.code);
    try {
      const run = held.value.run('x');
      return [run?.status, run?.operations[0]?.status];
    } finally {
      held.value.close();
    }
  };
};

describe('undo of a project with an unsettled run', () => {
  const left = ['running', 'pending'];

  it('answers GET and HEAD with undo.unsettled and settles nothing', async () => {
    const { app, root, storeDir } = await served();
    const journal = unsettled(root, storeDir);
    expect(answer(await get(app, '/api/runs/r1/undo'))).toEqual([
      200,
      {
        planHash: null,
        plan: null,
        refusals: [{ code: 'undo.unsettled', params: { run: 'r1', unsettled: 'x' } }],
        findings: [],
      },
    ]);
    const head = await app.inject({ method: 'HEAD', url: '/api/runs/r1/undo', headers: cookie });
    expect(head.statusCode).toBe(200);
    expect(journal()).toEqual(left);
    expect(existsSync(join(root, '.claude', 'other.md'))).toBe(true);
  });

  it('answers GET while another process holds the store', async () => {
    const { app, root, storeDir } = await served();
    const held = openStore(storeDir, { now: () => new Date(), newRunId: () => 'y' });
    if (!held.ok) throw new Error(held.refusal.code);
    onTestFinished(() => held.value.close());
    expect((await get(app, '/api/runs/r1/undo')).json()).toMatchObject({ planHash: UNDO_PLAN });
    expect(existsSync(join(root, '.claude', 'notes.md'))).toBe(true);
  });

  it('recovers on POST, then applies the undo and answers the recovery findings', async () => {
    const { app, root, storeDir, notes } = await served();
    const journal = unsettled(root, storeDir);
    const recovered = { code: 'apply.recovered', severity: 'info', params: { run: 'x', path: '.claude/other.md' } };
    const reply = await post(app, '/api/runs/r1/undo', UNDO_PLAN);
    expect(answer(reply)).toEqual([
      200,
      { run: expect.objectContaining({ id: 'u1', undoes: 'r1' }), findings: [recovered] },
    ]);
    expect(existsSync(notes)).toBe(false);
    expect(journal()).toEqual(['interrupted', 'settled']);
  });
});

describe('undo apply refusals', () => {
  it('refuses a stale plan hash with 409 plan.stale and changes nothing', async () => {
    const { app, notes } = await served();
    expect(answer(await post(app, '/api/runs/r1/undo', STALE))).toEqual([409, { code: 'plan.stale', params: {} }]);
    expect(existsSync(notes)).toBe(true);
    expect((await get(app, '/api/runs')).json()).toEqual({ runs: [r1] });
  });

  it('refuses POST without a plan hash with 400 api.bad-fields naming planHash', async () => {
    const { app } = await served();
    const reply = await app.inject({
      method: 'POST',
      url: '/api/runs/r1/undo',
      headers: { ...cookie, 'x-cedarloom-csrf': 'secret-2' },
      payload: {},
    });
    expect(answer(reply)).toEqual([400, { code: 'api.bad-fields', params: { issues: ['planHash'] } }]);
  });

  it('answers a refusal of the undo with 409 and its code', async () => {
    const { app, notes } = await served();
    writeFileSync(notes, 'edited');
    expect(answer(await post(app, '/api/runs/r1/undo', UNDO_PLAN))).toEqual([
      409,
      { code: 'undo.file-changed', params: { path: '.claude/notes.md' } },
    ]);
  });

  it('answers a refusal after its run is recorded with 409 and the run id', async () => {
    const { app } = await served((notes) => writeFileSync(notes, 'edited'));
    expect(answer(await post(app, '/api/runs/r1/undo', UNDO_PLAN))).toEqual([
      409,
      { code: 'plan.file-changed', params: { path: '.claude/notes.md' }, run: 'u1' },
    ]);
  });
});

const NOTES_FLOW = '{"name":"notes","description":"Notes"}\n';
const withNotes = async () => {
  const project = await served();
  mkdirSync(join(project.root, '.cedarloom', 'workflows'), { recursive: true });
  writeFileSync(join(project.root, '.cedarloom', 'workflows', 'notes.json'), NOTES_FLOW);
  return project;
};

describe('workflow definitions', () => {
  const NOTES_HASH = 'e7ec7a83299afb4a24fe4d0d71d8e2aa2c3b883f6141292aa8b303e9a78b713a';

  it('answers GET /api/workflows with the project definitions and the plugin finding', async () => {
    const { app, plugins } = await withNotes();
    expect(answer(await get(app, '/api/workflows'))).toEqual([
      200,
      {
        workflows: [
          { name: 'notes', source: 'project', path: '.cedarloom/workflows/notes.json', description: 'Notes' },
        ],
        findings: [{ code: 'plugin.not-found', severity: 'error', params: { pluginsRoot: plugins } }],
      },
    ]);
  });

  it('answers GET /api/workflows/project/{name} with the definition and the hash of its file', async () => {
    const { app } = await withNotes();
    expect(answer(await get(app, '/api/workflows/project/notes'))).toEqual([
      200,
      {
        name: 'notes',
        source: 'project',
        path: '.cedarloom/workflows/notes.json',
        hash: NOTES_HASH,
        definition: { name: 'notes', description: 'Notes' },
      },
    ]);
  });

  it('answers an unknown definition with 404 definition.not-found', async () => {
    const { app } = await withNotes();
    expect(answer(await get(app, '/api/workflows/project/other'))).toEqual([
      404,
      { code: 'definition.not-found', params: { name: 'other', source: 'project' } },
    ]);
  });

  it.each([
    ['/api/workflows/project/..%2F..%2Fx', 'name'],
    ['/api/workflows/..%2F..%2Fx/notes', 'source'],
  ])('refuses GET %s with 400 api.bad-fields naming %s', async (url, field) => {
    const { app } = await withNotes();
    expect(answer(await get(app, url))).toEqual([400, { code: 'api.bad-fields', params: { issues: [field] } }]);
  });

  it('serves the definitions of the project the server started in after its .git is gone', async () => {
    const { app, root } = await withNotes();
    rmSync(join(root, '.git'), { recursive: true });
    expect([
      (await get(app, '/api/workflows')).statusCode,
      (await get(app, '/api/workflows/project/notes')).statusCode,
    ]).toEqual([200, 200]);
  });
});

describe('workflow names', () => {
  it('refuses a name of 65 characters with 400 api.bad-fields', async () => {
    const { app } = await withNotes();
    expect(answer(await get(app, `/api/workflows/project/${'a'.repeat(65)}`))).toEqual([
      400,
      { code: 'api.bad-fields', params: { issues: ['name'] } },
    ]);
  });
});
