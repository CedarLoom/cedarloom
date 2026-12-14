import { existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { type Exec, openStore } from '@cedarloom/use-cases';
import { describe, expect, it, onTestFinished, test } from 'vitest';
import { recordChange } from '../scripts/recorded-change.ts';
import { buildServer } from './server.ts';
import { Session } from './session.ts';
import { idleMachine } from './idle-machine.ts';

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

// A project whose store holds change r1, and a server with an exchanged session: cookie secret-1, CSRF value secret-2.
// `begun` runs as a change is recorded, after the checks before it; `exec` runs the commands of the project folder.
const served = async (begun: (notes: string) => void = () => undefined, exec: Exec = idleMachine.exec) => {
  const root = folder();
  mkdirSync(join(root, '.git'));
  const storeDir = folder();
  recordChange(root, storeDir);
  let count = 0;
  const session = new Session({ now: () => 0, secret: () => `secret-${count++}` });
  const notes = join(root, '.claude', 'notes.md');
  const newChangeId = (): string => {
    begun(notes);
    return 'u1';
  };
  const clock = { now: () => new Date('2026-11-19T07:00:00.000Z'), newChangeId };
  const project = { tree: { root, storeDir }, clock, node: '26.13.0', required: '>=26', cwd: root };
  const machine = { ...idleMachine, exec };
  const app = await buildServer({ session, log: () => undefined, project, machine, ui: join(root, 'ui') });
  onTestFinished(() => app.close());
  await app.inject({ method: 'POST', url: '/api/session', headers: { host: HOST }, payload: { token: 'secret-0' } });
  return { app, notes, root, storeDir };
};

type App = Awaited<ReturnType<typeof served>>['app'];
const cookie = { host: HOST, cookie: 'cedarloom_session_0=secret-1' };
const get = (app: App, url: string) => app.inject({ method: 'GET', url, headers: cookie });
const post = (app: App, url: string, planHash: string) =>
  app.inject({ method: 'POST', url, headers: { ...cookie, 'x-cedarloom-csrf': 'secret-2' }, payload: { planHash } });
const settle = (app: App) =>
  app.inject({ method: 'POST', url: '/api/changes/settle', headers: { ...cookie, 'x-cedarloom-csrf': 'secret-2' } });
const answer = (reply: { statusCode: number; json: () => unknown }) => [reply.statusCode, reply.json()];

describe('reads', () => {
  it('answers GET /api/doctor with the report and its findings', async () => {
    const { app } = await served();
    expect(answer(await get(app, '/api/doctor'))).toEqual([
      200,
      {
        checks: [
          { id: 'node', status: 'pass' },
          { id: 'project', status: 'pass' },
        ],
        findings: [],
      },
    ]);
  });

  it('answers GET /api/changes with the change summaries', async () => {
    const { app } = await served();
    expect(answer(await get(app, '/api/changes'))).toEqual([200, { changes: [r1], repo: null }]);
  });

  it('answers GET /api/changes/{id} with the change and its steps', async () => {
    const { app } = await served();
    const journal = { status: 'done', entries: null, mode: null, madeFolders: 0 };
    const steps = [{ kind: 'create', path: '.claude/notes.md', beforeHash: null, afterHash: NOTES, ...journal }];
    expect(answer(await get(app, '/api/changes/r1'))).toEqual([
      200,
      { ...r1, planHash: RUN_PLAN, operations: steps, generatedFrom: [] },
    ]);
  });

  it('answers GET /api/changes/{id}/diff with the diff of each step', async () => {
    const { app } = await served();
    const diff = '--- /dev/null\n+++ b/.claude/notes.md\n@@ -0,0 +1,1 @@\n+notes\n\\ No newline at end of file\n';
    expect(answer(await get(app, '/api/changes/r1/diff'))).toEqual([
      200,
      { steps: [{ path: '.claude/notes.md', diff }] },
    ]);
  });
});

// A project folder whose origin is acme/app on GitHub.
const withOrigin: Exec = async (command, args) =>
  [command, ...args].join(' ') === 'git remote get-url origin'
    ? { exitCode: 0, stdout: 'https://github.com/acme/app.git\n', stderr: '' }
    : null;

test('answers GET /api/changes with the repository of the project folder origin, which git reads', async () => {
  const { app } = await served(undefined, withOrigin);
  expect(answer(await get(app, '/api/changes'))).toEqual([200, { changes: [r1], repo: 'acme/app' }]);
});

describe('change ids', () => {
  it.each(['/api/changes/r2', '/api/changes/r2/undo', '/api/changes/r2/diff'])(
    'answers GET %s for an unknown change with 404 change.not-found',
    async (url) => {
      const { app } = await served();
      expect(answer(await get(app, url))).toEqual([404, { code: 'change.not-found', params: { change: 'r2' } }]);
    },
  );

  it.each(['/api/changes/-r1', '/api/changes/-r1/undo', '/api/changes/-r1/diff'])(
    'refuses GET %s with 400 api.bad-fields naming id',
    async (url) => {
      const { app } = await served();
      expect(answer(await get(app, url))).toEqual([400, { code: 'api.bad-fields', params: { issues: ['id'] } }]);
    },
  );

  it.each(['', '/undo', '/diff'])(
    'refuses GET /api/changes/{id}%s with an id over the router limit with 400',
    async (rest) => {
      const { app } = await served();
      const reply = await get(app, `/api/changes/${'a'.repeat(101)}${rest}`);
      expect(answer(reply)).toEqual([400, { code: 'api.bad-request', params: {} }]);
    },
  );
});

describe('store faults', () => {
  it.each([
    ['not a database', 'store.unreadable'],
    ['of another version', 'store.version-unsupported'],
  ])('answers GET /api/changes for a store %s with 500 %s', async (_case, code) => {
    const { app, storeDir } = await served();
    const file = join(storeDir, 'runs.sqlite');
    if (code === 'store.unreadable') writeFileSync(file, 'not a database, only text. '.repeat(20));
    else {
      const db = new DatabaseSync(file);
      db.exec('PRAGMA user_version = 3');
      db.close();
    }
    const params = code === 'store.unreadable' ? { path: file } : { found: 3, supported: 2 };
    expect(answer(await get(app, '/api/changes'))).toEqual([500, { code, params }]);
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

  it('answers GET /api/changes/{id}/undo with the plan and its hash', async () => {
    const { app } = await served();
    expect(answer(await get(app, '/api/changes/r1/undo'))).toEqual([
      200,
      {
        planHash: UNDO_PLAN,
        plan: { planHash: UNDO_PLAN, operations: [deleted], skipped: [] },
        refusals: [],
        findings: [],
      },
    ]);
  });

  it('answers GET /api/changes/{id}/undo with null keys and the refusal when the undo is refused', async () => {
    const { app, notes } = await served();
    writeFileSync(notes, 'edited');
    expect(answer(await get(app, '/api/changes/r1/undo'))).toEqual([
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
  it('applies the undo for the hash of its plan and records the undo change', async () => {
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
    expect(answer(await post(app, '/api/changes/r1/undo', UNDO_PLAN))).toEqual([200, { change: undone, findings: [] }]);
    expect(existsSync(notes)).toBe(false);
    expect((await get(app, '/api/changes/r1')).json()).toMatchObject({ undoneBy: 'u1' });
  });
});

// A change x left running by a process that stopped: its one step created .claude/other.md, and its journal entry is missing.
const unsettled = (root: string, storeDir: string): (() => unknown) => {
  writeFileSync(join(root, '.claude', 'other.md'), 'other');
  const clock = { now: () => new Date('2026-11-19T06:30:00.000Z'), newChangeId: () => 'x' };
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
  // The change's status and its step's, as the store holds them.
  return () => {
    const held = openStore(storeDir, clock);
    if (!held.ok) throw new Error(held.refusal.code);
    try {
      const change = held.value.change('x');
      return [change?.status, change?.operations[0]?.status];
    } finally {
      held.value.close();
    }
  };
};

describe('undo of a project with an unsettled change', () => {
  const left = ['running', 'pending'];

  it('answers GET and HEAD with undo.unsettled and settles nothing', async () => {
    const { app, root, storeDir } = await served();
    const journal = unsettled(root, storeDir);
    expect(answer(await get(app, '/api/changes/r1/undo'))).toEqual([
      200,
      {
        planHash: null,
        plan: null,
        refusals: [{ code: 'undo.unsettled', params: { change: 'r1', unsettled: 'x' } }],
        findings: [],
      },
    ]);
    const head = await app.inject({ method: 'HEAD', url: '/api/changes/r1/undo', headers: cookie });
    expect(head.statusCode).toBe(200);
    expect(journal()).toEqual(left);
    expect(existsSync(join(root, '.claude', 'other.md'))).toBe(true);
  });

  it('answers GET while another process holds the store', async () => {
    const { app, root, storeDir } = await served();
    const held = openStore(storeDir, { now: () => new Date(), newChangeId: () => 'y' });
    if (!held.ok) throw new Error(held.refusal.code);
    onTestFinished(() => held.value.close());
    expect((await get(app, '/api/changes/r1/undo')).json()).toMatchObject({ planHash: UNDO_PLAN });
    expect(existsSync(join(root, '.claude', 'notes.md'))).toBe(true);
  });

  it('recovers on POST, then applies the undo and answers the recovery findings', async () => {
    const { app, root, storeDir, notes } = await served();
    const journal = unsettled(root, storeDir);
    const recovered = { code: 'apply.recovered', severity: 'info', params: { change: 'x', path: '.claude/other.md' } };
    const reply = await post(app, '/api/changes/r1/undo', UNDO_PLAN);
    expect(answer(reply)).toEqual([
      200,
      { change: expect.objectContaining({ id: 'u1', undoes: 'r1' }), findings: [recovered] },
    ]);
    expect(existsSync(notes)).toBe(false);
    expect(journal()).toEqual(['interrupted', 'settled']);
  });
});

describe('settle of a project with an unsettled change', () => {
  it('settles on POST /api/changes/settle and answers its findings, so the preview plans the undo again', async () => {
    const { app, root, storeDir, notes } = await served();
    const journal = unsettled(root, storeDir);
    const recovered = { code: 'apply.recovered', severity: 'info', params: { change: 'x', path: '.claude/other.md' } };
    expect(answer(await settle(app))).toEqual([200, { findings: [recovered] }]);
    expect(journal()).toEqual(['interrupted', 'settled']);
    expect((await get(app, '/api/changes/r1/undo')).json()).toMatchObject({ planHash: UNDO_PLAN, refusals: [] });
    expect(existsSync(notes)).toBe(true);
  });

  it('refuses POST /api/changes/settle with 409 store.locked while another process holds the store', async () => {
    const { app, root, storeDir } = await served();
    unsettled(root, storeDir);
    const held = openStore(storeDir, { now: () => new Date(), newChangeId: () => 'y' });
    if (!held.ok) throw new Error(held.refusal.code);
    onTestFinished(() => held.value.close());
    expect(answer(await settle(app))).toEqual([
      409,
      { code: 'store.locked', params: { path: join(storeDir, 'runs.sqlite') } },
    ]);
    expect(existsSync(join(root, '.claude', 'other.md'))).toBe(true);
  });
});

describe('undo apply refusals', () => {
  it('refuses a stale plan hash with 409 plan.stale and changes nothing', async () => {
    const { app, notes } = await served();
    expect(answer(await post(app, '/api/changes/r1/undo', STALE))).toEqual([409, { code: 'plan.stale', params: {} }]);
    expect(existsSync(notes)).toBe(true);
    expect((await get(app, '/api/changes')).json()).toEqual({ changes: [r1], repo: null });
  });

  it('refuses POST without a plan hash with 400 api.bad-fields naming planHash', async () => {
    const { app } = await served();
    const reply = await app.inject({
      method: 'POST',
      url: '/api/changes/r1/undo',
      headers: { ...cookie, 'x-cedarloom-csrf': 'secret-2' },
      payload: {},
    });
    expect(answer(reply)).toEqual([400, { code: 'api.bad-fields', params: { issues: ['planHash'] } }]);
  });

  it('answers a refusal of the undo with 409 and its code', async () => {
    const { app, notes } = await served();
    writeFileSync(notes, 'edited');
    expect(answer(await post(app, '/api/changes/r1/undo', UNDO_PLAN))).toEqual([
      409,
      { code: 'undo.file-changed', params: { path: '.claude/notes.md' } },
    ]);
  });

  it('answers a refusal after its change is recorded with 409 and the change id', async () => {
    const { app } = await served((notes) => writeFileSync(notes, 'edited'));
    expect(answer(await post(app, '/api/changes/r1/undo', UNDO_PLAN))).toEqual([
      409,
      { code: 'plan.file-changed', params: { path: '.claude/notes.md' }, change: 'u1' },
    ]);
  });
});
