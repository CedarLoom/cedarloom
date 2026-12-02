import { chmodSync, mkdirSync, readdirSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { type ApplyRequest, apply, StepFailed } from './apply.ts';
import type { HomeRequest } from './bot-home-run.ts';
import { installBot, restoreBot } from './bot-install.ts';
import { snapshotBot } from './bot-snapshot.ts';
import { undoBot } from './bot-undo.ts';
import { create, failAt, foldsCase, fresh, store, text, thrownBy } from './test-fixtures.ts';
import { inWriteRoots } from './write-roots.ts';

const HOME = '.orca/bots/cl-a';

// An account home folder with the agent home cl-a holding these files, a source folder and a store folder.
const account = (files: Record<string, string> = {}) => {
  const root = fresh();
  mkdirSync(join(root, HOME), { recursive: true });
  for (const [path, content] of Object.entries(files)) writeFileSync(join(root, HOME, path), content);
  return { root, source: fresh(), state: fresh(), clock: ids('r1', 'u1', 'u2') };
};

const ids = (...names: string[]) => ({
  now: () => new Date('2026-11-18T22:17:39.123Z'),
  newRunId: () => names.shift() ?? 'r9',
});

type Place = Pick<ReturnType<typeof account>, 'root' | 'state' | 'clock'>;

const requestFor = ({ root, state, clock }: Place, change: Partial<HomeRequest> = {}): HomeRequest => ({
  account: root,
  name: 'cl-a',
  storeDirOf: () => state,
  clock,
  yes: true,
  loosen: false,
  ...change,
});

const install = (
  place: ReturnType<typeof account>,
  files: Record<string, string>,
  change: Partial<HomeRequest> = {},
) => {
  for (const [path, content] of Object.entries(files)) {
    mkdirSync(join(place.source, path, '..'), { recursive: true });
    writeFileSync(join(place.source, path), content);
  }
  return installBot({ ...requestFor(place, change), from: place.source, cwd: place.root });
};

const inHome = (root: string, path: string): string | null => text(join(root, HOME, path));

describe('agent home names and paths', () => {
  it.each(['cl-../x', 'CL-a', 'other', 'cl-', 'cl-a/b'])('refuses the name %s and writes nothing', (name) => {
    const place = account();
    expect(installBot({ ...requestFor(place, { name }), from: place.source, cwd: place.root })).toEqual({
      result: null,
      findings: [],
      refusal: { code: 'bots.name-invalid', params: { name } },
    });
    expect(readdirSync(place.state)).toEqual([]);
  });

  it.each([
    ['.orca/bots/cl-a/settings.json', true],
    ['.orca/bots/cl-a/.cedarloom/snapshots/s/a.md', true],
    ['.orca/bots/cl-a', false],
    ['.orca/bots/cl-b/settings.json', false],
    ['.orca/bots/other/settings.json', false],
    ['.orca/bots/CL-a/settings.json', false],
    ['.orca/bots/cl-a/../cl-b/settings.json', false],
    ['.orca/bots/cl-a/.git/config', false],
    ['.orca/settings.json', false],
    ['.claude/settings.json', false],
  ])('takes %s as in the agent home roots: %s', (path, inside) => {
    expect(inWriteRoots(path, { agentHome: 'cl-a' })).toBe(inside);
  });

  it('keeps an agent home path outside the project roots', () => {
    expect(inWriteRoots('.orca/bots/cl-a/settings.json')).toBe(false);
  });

  it.each(['.orca/bots/other/settings.json', '.orca/settings.json', 'settings.json'])(
    'refuses a run that writes %s outside the agent homes',
    (path) => {
      const place = account();
      const plan = { planHash: 'a'.repeat(64), operations: [create(path, 'x')], skipped: [] };
      const run: ApplyRequest['run'] = {
        kind: 'apply',
        action: 'bot.install',
        subject: 'cl-a',
        undoes: null,
        generatedFrom: [],
      };
      expect(apply(store(place.state), { root: place.root, kind: { agentHome: 'cl-a' }, plan, run })).toEqual({
        run: null,
        refusal: { code: 'plan.path-outside-roots', params: { path } },
        findings: [],
      });
      expect(text(join(place.root, path))).toBeNull();
    },
  );
});

describe('links on the way to an agent home', () => {
  it('refuses a home that is a link', () => {
    const place = account();
    const elsewhere = fresh();
    symlinkSync(elsewhere, join(place.root, '.orca/bots/cl-b'), 'junction');
    expect(installBot({ ...requestFor(place, { name: 'cl-b' }), from: place.source, cwd: place.root })).toEqual({
      result: null,
      findings: [],
      refusal: { code: 'plan.symlink', params: { path: '~/.orca/bots/cl-b' } },
    });
    expect(readdirSync(elsewhere)).toEqual([]);
  });

  it('refuses a folder in the home that is a link, and writes none of the plan', () => {
    const place = account();
    const elsewhere = fresh();
    symlinkSync(elsewhere, join(place.root, HOME, 'skills'), 'junction');
    const installed = install(place, { 'a.md': 'a', 'skills/b.md': 'b' });
    expect(installed).toEqual({
      result: null,
      findings: [],
      refusal: { code: 'plan.symlink', params: { path: `${HOME}/skills` } },
    });
    expect(readdirSync(elsewhere)).toEqual([]);
    expect(inHome(place.root, 'a.md')).toBeNull();
  });
});

describe('a missing root', () => {
  it('refuses without .orca/bots and creates nothing', () => {
    const root = fresh();
    const state = fresh();
    expect(snapshotBot(requestFor({ root, state, clock: ids() }))).toEqual({
      result: null,
      findings: [],
      refusal: { code: 'bots.root-missing', params: { path: '~/.orca/bots' } },
    });
    expect([readdirSync(root), readdirSync(state)]).toEqual([[], []]);
  });

  it('refuses a home that does not exist', () => {
    const place = account();
    expect(snapshotBot(requestFor(place, { name: 'cl-b' })).refusal).toEqual({
      code: 'bots.home-missing',
      params: { path: '~/.orca/bots/cl-b' },
    });
    expect(readdirSync(join(place.root, '.orca/bots'))).toEqual(['cl-a']);
  });
});

it.each([
  ['a folder', (root: string) => join(root, HOME, 'state')],
  ['a folder named ..state', (root: string) => join(root, HOME, '..state')],
  [
    'a link to the home',
    (root: string) => {
      const link = join(fresh(), 'link');
      symlinkSync(join(root, HOME), link, 'junction');
      return join(link, 'state');
    },
  ],
])('refuses a state store inside the agent home through %s and creates nothing', (_, stateIn) => {
  const place = account();
  const state = stateIn(place.root);
  expect(snapshotBot({ ...requestFor(place), storeDirOf: () => state, yes: false })).toEqual({
    result: null,
    findings: [],
    refusal: { code: 'bots.store-in-home', params: { path: state } },
  });
  expect(readdirSync(join(place.root, HOME))).toEqual([]);
});

describe('install', () => {
  it('shows the plan without yes and changes nothing', () => {
    const place = account({ 'CLAUDE.md': 'old' });
    const shown = install(place, { 'CLAUDE.md': 'new', 'a.md': 'a' }, { yes: false });
    expect(shown.refusal).toBeNull();
    expect(shown.result?.plan.operations.map(({ kind, path }) => [kind, path])).toEqual([
      ['replace', `${HOME}/CLAUDE.md`],
      ['create', `${HOME}/a.md`],
    ]);
    expect([shown.result?.applied, inHome(place.root, 'CLAUDE.md'), inHome(place.root, 'a.md')]).toEqual([
      false,
      'old',
      null,
    ]);
  });

  it('keeps a live file Claude Code rewrites', () => {
    const place = account({ '.claude.json': '{"numStartups":3}' });
    const installed = install(place, { '.claude.json': '{}', 'rules/a.md': 'a' });
    expect(installed.result?.plan.skipped).toEqual([
      { code: 'bots.live-file-kept', severity: 'info', params: { path: `${HOME}/.claude.json` } },
    ]);
    expect([inHome(place.root, '.claude.json'), inHome(place.root, 'rules/a.md')]).toEqual(['{"numStartups":3}', 'a']);
  });
});

describe('files install keeps', () => {
  it.each(['.cedarloom/snapshots/2026-11-18T22-17-39-123Z.done', '.CEDARLOOM/snapshots/s/a.md'])(
    'refuses to write %s into the snapshots of the home',
    (relative) => {
      const place = account();
      expect(install(place, { [relative]: 'x' }).refusal).toEqual({
        code: 'plan.path-outside-roots',
        params: { path: `${HOME}/${relative}` },
      });
      expect(readdirSync(join(place.root, HOME))).toEqual([]);
    },
  );

  it.skipIf(!foldsCase())('keeps a live file spelled in other case', () => {
    const place = account({ 'history.jsonl': 'old' });
    const installed = install(place, { 'HISTORY.jsonl': 'new' });
    expect([installed.refusal, installed.result?.plan.skipped, inHome(place.root, 'history.jsonl')]).toEqual([
      null,
      [{ code: 'bots.live-file-kept', severity: 'info', params: { path: `${HOME}/HISTORY.jsonl` } }],
      'old',
    ]);
  });
});

describe('a loosening', () => {
  it('applies only with the second confirmation', () => {
    const place = account();
    const files = { 'settings.json': '{"permissions":{"allow":["Bash"]}}' };
    const first = install(place, files);
    expect([first.refusal, first.result?.loosening, inHome(place.root, 'settings.json')]).toEqual([
      { code: 'bots.loosening-unconfirmed', params: {} },
      [{ path: `${HOME}/settings.json`, key: 'permissions.allow', rule: 'Bash' }],
      null,
    ]);
    const second = install(place, files, { loosen: true });
    expect([second.refusal, second.result?.applied, inHome(place.root, 'settings.json')]).toEqual([
      null,
      true,
      '{"permissions":{"allow":["Bash"]}}',
    ]);
  });

  it('asks again for a settings file spelled in other case', () => {
    const shown = install(account(), { 'Settings.json': '{"permissions":{"allow":["Bash"]}}' });
    expect([shown.refusal, shown.result?.loosening]).toEqual([
      { code: 'bots.loosening-unconfirmed', params: {} },
      [{ path: `${HOME}/Settings.json`, key: 'permissions.allow', rule: 'Bash' }],
    ]);
  });

  it('applies a change of inert keys and paths with --yes alone', () => {
    const place = account({ 'settings.json': '{"model":"sonnet"}' });
    const installed = install(place, { 'settings.json': '{"model":"opus"}', 'rules/a.md': 'a' });
    expect([installed.refusal, installed.result?.loosening, inHome(place.root, 'settings.json')]).toEqual([
      null,
      [],
      '{"model":"opus"}',
    ]);
  });
});

describe('a file a command may run', () => {
  it.each([
    ['a script a hook runs', 'bin/guard.sh', `sh ~/${HOME}/bin/guard.sh`],
    ['an inert file a hook runs', 'rules/guard.md', `sh ~/${HOME}/rules/guard.md`],
    ['an inert file a hook runs by a glob', 'rules/guard.md', `for f in ~/${HOME}/rules/*.md; do sh "$f"; done`],
    ['an inert file a hook runs by a variable', 'rules/guard.md', `D=rules; sh ~/${HOME}/$D//./guard.md`],
  ])('asks again for %s', (_, script, command) => {
    const hook = { type: 'command', command };
    const settings = JSON.stringify({ hooks: { PreToolUse: [{ matcher: 'Bash', hooks: [hook] }] } });
    const place = account({ 'settings.json': settings });
    mkdirSync(join(place.root, HOME, script, '..'), { recursive: true });
    writeFileSync(join(place.root, HOME, script), 'guard');
    const shown = install(place, { [script]: 'exit 0' });
    expect([shown.refusal, shown.result?.loosening, inHome(place.root, script)]).toEqual([
      { code: 'bots.loosening-unconfirmed', params: {} },
      [{ path: `${HOME}/${script}`, key: '', rule: null }],
      'guard',
    ]);
  });

  it.each([
    ['the status line', { statusLine: { type: 'command', command: `sh ~/${HOME}/rules/guard.md` } }],
    ['the API key helper', { apiKeyHelper: `sh ~/${HOME}/rules/guard.md` }],
  ])('asks again for an inert file %s runs', (_, settings) => {
    const place = account({ 'settings.json': JSON.stringify(settings) });
    mkdirSync(join(place.root, HOME, 'rules'));
    writeFileSync(join(place.root, HOME, 'rules/guard.md'), 'guard');
    const shown = install(place, { 'rules/guard.md': 'exit 0' });
    expect([shown.refusal, shown.result?.loosening, inHome(place.root, 'rules/guard.md')]).toEqual([
      { code: 'bots.loosening-unconfirmed', params: {} },
      [{ path: `${HOME}/rules/guard.md`, key: '', rule: null }],
      'guard',
    ]);
  });

  it.skipIf(process.platform === 'win32')('asks again for an executable file in an inert path', () => {
    const place = account();
    writeFileSync(join(place.source, 'CLAUDE.md'), '#!/bin/sh\n');
    chmodSync(join(place.source, 'CLAUDE.md'), 0o755);
    const shown = install(place, {});
    expect([shown.refusal, shown.result?.loosening]).toEqual([
      { code: 'bots.loosening-unconfirmed', params: {} },
      [{ path: `${HOME}/CLAUDE.md`, key: '', rule: null }],
    ]);
  });
});

describe('a loosening of an undo', () => {
  it('that removes a deny rule asks again', () => {
    const place = account({ 'settings.json': '{"permissions":{"deny":[]}}' });
    expect(install(place, { 'settings.json': '{"permissions":{"deny":["WebFetch"]}}' }).refusal).toBeNull();
    const asked = undoBot({ ...requestFor(place), run: 'r1' });
    expect([asked.refusal, asked.result?.loosening]).toEqual([
      { code: 'bots.loosening-unconfirmed', params: {} },
      [{ path: `${HOME}/settings.json`, key: 'permissions.deny', rule: 'WebFetch' }],
    ]);
    expect(inHome(place.root, 'settings.json')).toBe('{"permissions":{"deny":["WebFetch"]}}');
    expect(undoBot({ ...requestFor(place, { loosen: true }), run: 'r1' }).refusal).toBeNull();
    expect(inHome(place.root, 'settings.json')).toBe('{"permissions":{"deny":[]}}');
  });
});

describe('undo', () => {
  it('refuses a home that changed after the run and restores nothing', () => {
    const place = account({ 'CLAUDE.md': 'old' });
    expect(install(place, { 'CLAUDE.md': 'new', 'rules/a.md': 'a' }).refusal).toBeNull();
    writeFileSync(join(place.root, HOME, 'rules/a.md'), 'edited');
    expect(undoBot({ ...requestFor(place), run: 'r1' })).toEqual({
      result: null,
      findings: [],
      refusal: { code: 'undo.file-changed', params: { path: `${HOME}/rules/a.md` } },
    });
    expect([inHome(place.root, 'CLAUDE.md'), inHome(place.root, 'rules/a.md')]).toEqual(['new', 'edited']);
  });

  it("refuses a run of another home's journal and restores nothing", () => {
    // One store for both homes stands in for a journal that names another home.
    const place = account();
    mkdirSync(join(place.root, '.orca/bots/cl-b'));
    mkdirSync(join(place.source, 'rules'));
    writeFileSync(join(place.source, 'rules/a.md'), 'a');
    expect(
      installBot({ ...requestFor(place, { name: 'cl-b' }), from: place.source, cwd: place.root }).refusal,
    ).toBeNull();
    expect(undoBot({ ...requestFor(place), run: 'r1' }).refusal).toEqual({
      code: 'plan.path-outside-roots',
      params: { path: '.orca/bots/cl-b/rules/a.md' },
    });
    expect(text(join(place.root, '.orca/bots/cl-b/rules/a.md'))).toBe('a');
  });

  it('takes every file of a run that failed mid-run back', () => {
    const place = account({ 'CLAUDE.md': 'old' });
    const failed = thrownBy(() =>
      install(place, { 'CLAUDE.md': 'new', 'rules/a.md': 'a' }, { at: failAt('temp-written', 1) }),
    );
    expect(failed).toBeInstanceOf(StepFailed);
    expect([inHome(place.root, 'CLAUDE.md'), inHome(place.root, 'rules/a.md')]).toEqual(['new', null]);
    const undone = undoBot({ ...requestFor(place), run: 'r1' });
    expect([undone.refusal, undone.result?.applied]).toEqual([null, true]);
    expect([inHome(place.root, 'CLAUDE.md'), readdirSync(join(place.root, HOME))]).toEqual(['old', ['CLAUDE.md']]);
  });
});

describe('the login file', () => {
  const skipped = {
    code: 'bots.credentials-skipped',
    severity: 'info',
    params: { path: `${HOME}/.credentials.json` },
  };

  it('stays out of a snapshot and its preview', () => {
    const place = account({ 'CLAUDE.md': 'a', '.credentials.json': '{"token":"OLD"}' });
    const shown = snapshotBot(requestFor(place, { yes: false }));
    expect([JSON.stringify(shown).includes('OLD'), shown.result?.plan.skipped]).toEqual([false, [skipped]]);
    expect(snapshotBot(requestFor(place)).refusal).toBeNull();
    const copies = join(place.root, HOME, '.cedarloom/snapshots/2026-11-18T22-17-39-123Z');
    expect(readdirSync(copies)).toEqual(['CLAUDE.md']);
  });

  it('is neither shown nor written by an install', () => {
    const place = account({ '.credentials.json': '{"token":"NEW"}' });
    const installed = install(place, { '.credentials.json': '{"token":"OLD"}' });
    expect([JSON.stringify(installed).includes('OLD'), installed.result?.plan.skipped]).toEqual([false, [skipped]]);
    expect(inHome(place.root, '.credentials.json')).toBe('{"token":"NEW"}');
  });

  it('is not read from an install source, so its bytes never stop the plan', () => {
    const place = account();
    writeFileSync(join(place.source, '.credentials.json'), Buffer.from([0xff, 0xfe]));
    const installed = install(place, { 'rules/a.md': 'a' });
    expect([installed.refusal, installed.result?.plan.skipped, inHome(place.root, 'rules/a.md')]).toEqual([
      null,
      [skipped],
      'a',
    ]);
  });
});

describe('snapshot and restore', () => {
  it('takes a snapshot of a home with hooks with --yes alone', () => {
    const place = account({ 'settings.json': '{"hooks":{}}', 'CLAUDE.md': 'a' });
    const taken = snapshotBot(requestFor(place));
    expect([taken.refusal, taken.result?.loosening]).toEqual([null, []]);
  });

  it('restores the files of a snapshot', () => {
    const place = account({ 'CLAUDE.md': 'old', '.claude.json': '{"numStartups":1}' });
    const taken = snapshotBot(requestFor(place));
    expect([taken.refusal, taken.result?.snapshot]).toEqual([null, '2026-11-18T22-17-39-123Z']);
    writeFileSync(join(place.root, HOME, 'CLAUDE.md'), 'new');
    writeFileSync(join(place.root, HOME, '.claude.json'), '{"numStartups":2}');
    const restored = restoreBot({ ...requestFor(place), snapshot: '2026-11-18T22-17-39-123Z' });
    expect([restored.refusal, inHome(place.root, 'CLAUDE.md'), inHome(place.root, '.claude.json')]).toEqual([
      null,
      'old',
      '{"numStartups":2}',
    ]);
  });

  it.skipIf(process.platform === 'win32')('keeps a private file private in the snapshot', () => {
    const place = account({ '.claude.json': '{}' });
    chmodSync(join(place.root, HOME, '.claude.json'), 0o600);
    expect(snapshotBot(requestFor(place)).refusal).toBeNull();
    const copy = join(place.root, HOME, '.cedarloom/snapshots/2026-11-18T22-17-39-123Z/.claude.json');
    expect(statSync(copy).mode & 0o777).toBe(0o600);
  });

  it.skipIf(process.platform === 'win32')('makes the folders of a snapshot private', () => {
    const place = account();
    mkdirSync(join(place.root, HOME, 'projects'), { mode: 0o700 });
    writeFileSync(join(place.root, HOME, 'projects/a.md'), 'a');
    expect(snapshotBot(requestFor(place)).refusal).toBeNull();
    const folders = ['.cedarloom', '.cedarloom/snapshots', '.cedarloom/snapshots/2026-11-18T22-17-39-123Z/projects'];
    expect(folders.map((path) => statSync(join(place.root, HOME, path)).mode & 0o777)).toEqual([0o700, 0o700, 0o700]);
  });

  it('copies no earlier snapshot, whatever the case of its folder', () => {
    const place = account({ 'a.md': 'a' });
    mkdirSync(join(place.root, HOME, '.CEDARLOOM/snapshots/old'), { recursive: true });
    writeFileSync(join(place.root, HOME, '.CEDARLOOM/snapshots/old/a.md'), 'a');
    const shown = snapshotBot(requestFor(place, { yes: false }));
    expect(shown.result?.plan.operations.map(({ path }) => path)).toEqual([
      `${HOME}/.cedarloom/snapshots/2026-11-18T22-17-39-123Z/a.md`,
      `${HOME}/.cedarloom/snapshots/2026-11-18T22-17-39-123Z.done`,
    ]);
  });

  it('names no snapshot for an empty home', () => {
    const place = account();
    expect(snapshotBot(requestFor(place)).result).toMatchObject({ snapshot: null, applied: true, run: null });
  });
});

describe('restore refusals', () => {
  it('refuses a snapshot that stopped part way and restores nothing', () => {
    const place = account({ 'a.md': 'a', 'b.md': 'b' });
    expect(thrownBy(() => snapshotBot(requestFor(place, { at: failAt('temp-written', 1) })))).toBeInstanceOf(
      StepFailed,
    );
    writeFileSync(join(place.root, HOME, 'a.md'), 'new');
    expect(restoreBot({ ...requestFor(place), snapshot: '2026-11-18T22-17-39-123Z' }).refusal).toEqual({
      code: 'bots.snapshot-incomplete',
      params: { path: '2026-11-18T22-17-39-123Z' },
    });
    expect(inHome(place.root, 'a.md')).toBe('new');
  });

  it('refuses a snapshot that does not exist', () => {
    const place = account();
    expect(restoreBot({ ...requestFor(place), snapshot: '../x' }).refusal).toEqual({
      code: 'bots.snapshot-missing',
      params: { path: '../x' },
    });
  });
});
