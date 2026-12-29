import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { appendFileSync, chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { type TestContext, test } from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { GitFailed } from '../../extensions/src/verify.mts';
import { FlowNotFoundError, loadFlowById } from '../src/flows.mts';
import { resolveStepSkill } from '../src/skill-resolve.mts';

const EXT = fileURLToPath(new URL('../../extensions/src/ext.mts', import.meta.url));
const FLOWS = fileURLToPath(new URL('../src/flows.mts', import.meta.url));
const GIT_ENV = { ...process.env, GIT_AUTHOR_NAME: 'Test', GIT_AUTHOR_EMAIL: 'test@example.com', GIT_COMMITTER_NAME: 'Test', GIT_COMMITTER_EMAIL: 'test@example.com', GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1' };

const step = { id: 'tidy', kind: 'skill', writeAccess: 'workspace', role: 'build', skill: 'acme/tidy', text: 'Tidy the code.', transitions: { ok: 'checks', fail: 'failed' } };
const checks = { id: 'checks', kind: 'gate', writeAccess: 'read-only', role: 'gate', gateKind: 'checks', transitions: { ok: 'done', fail: 'failed' } };
const flow = (over: object = {}, steps: object[] = [step]) => ({
  schemaVersion: 1, id: 'acme/clean', name: 'Clean', description: 'Tidies the code.', entry: 'tidy', noReviews: true,
  steps: [...steps, checks, { id: 'done', kind: 'end', writeAccess: 'read-only', outcome: 'done' }, { id: 'failed', kind: 'end', writeAccess: 'read-only', outcome: 'failed' }], ...over,
});

// A home of its own and the repository of extension acme, which ships the flow clean and the skill tidy.
function acme(t: TestContext) {
  const root = mkdtempSync(join(tmpdir(), 'ext-flows-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const env = { ...process.env, HOME: root, XDG_STATE_HOME: join(root, 'state'), XDG_CONFIG_HOME: join(root, 'config') };
  const repo = join(root, 'repo');
  const write = (path: string, text: string) => { mkdirSync(join(repo, path, '..'), { recursive: true }); writeFileSync(join(repo, path), text); };
  const git = (...args: string[]) => execFileSync('git', ['-c', 'commit.gpgsign=false', '-c', 'core.hooksPath=/dev/null', ...args], { cwd: repo, env: GIT_ENV, encoding: 'utf8' }).trim();
  const commit = () => { git('add', '-A'); git('commit', '-q', '--allow-empty', '-m', 'x'); };
  mkdirSync(repo);
  git('init', '-q', '-b', 'main');
  write('cedarloom-extension.json', JSON.stringify({ schemaVersion: 1, id: 'acme', version: '1.0.0', description: 'Test extension.', flows: [{ name: 'clean' }] }));
  write('flows/clean.flow.json', JSON.stringify(flow()));
  write('skills/tidy/SKILL.md', '---\nname: tidy\n---\nVersion one.\n');
  write('skills/tidy/scripts/fix.sh', 'true\n');
  commit();
  const ext = (...args: string[]) => spawnSync(process.execPath, [EXT, ...args], { env, encoding: 'utf8' });
  const ok = (...args: string[]) => { const r = ext(...args); assert.equal(r.status, 0, r.stderr); return r.stdout; };
  const load = (id = 'acme/clean') => loadFlowById(id, { project: null, env, owner: true });
  return { root, env, write, commit, ext, ok, load, url: pathToFileURL(repo).href, store: join(env.XDG_STATE_HOME, 'cedarloom', 'extensions') };
}

test('ext add refuses an extension whose flow is broken, reaches past the extension or runs a command', (t) => {
  const { write, commit, ext, url } = acme(t);
  const refused = (template: object, why: RegExp) => {
    write('flows/clean.flow.json', JSON.stringify(template));
    commit();
    const r = ext('add', url);
    assert.equal(r.status, 1);
    assert.match(r.stderr, why);
  };
  refused(flow({ '\u001b[2J\nApproved acme': 1 }), /unknown key \?\[2J\?Approved acme/);
  refused(flow({ entry: 'gone' }), /flows\/clean\.flow\.json: /);
  refused(flow({ id: 'builtin/clean' }), /must start with the extension's id/);
  refused(flow({ id: 'other/clean' }, [{ ...step, skill: 'other/tidy' }]), /its id other\/clean is not acme\/clean/);
  refused(flow({}, [{ ...step, skill: 'workflow' }]), /names its own skills alone/);
  refused(flow({}, [{ ...step, skill: 'other/tidy' }]), /names its own skills alone/);
  refused(flow({}, [{ ...step, skill: 'acme/gone' }]), /skills\/gone does not exist/);
  refused(flow({}, [{ id: 'tidy', kind: 'instruction', writeAccess: 'read-only', file: 'a.md', transitions: step.transitions }]), /cannot name an instruction file/);
  refused(flow({}, [{ id: 'tidy', kind: 'script', writeAccess: 'read-only', run: ['make'], transitions: step.transitions }]), /cannot run a command/);
});

test('a flow of an extension loads from the approved commit alone, and its approval shows what it does', (t) => {
  const { root, env, write, commit, ok, load, url, store } = acme(t);
  assert.throws(() => load(), FlowNotFoundError);
  ok('add', url);
  assert.throws(() => load(), FlowNotFoundError);
  const review = ok('approve', 'acme', '--confirm', 'acme');
  for (const line of ['Flow "acme/clean", "Clean": "Tidies the code."', '  reviews: skipped, as the flow runs none at any risk class', '  writes the workspace: step "tidy"', '  skill "acme/tidy", whose files a worker is told of: "skills/tidy/SKILL.md", "skills/tidy/scripts/fix.sh"', '  step "failed": {"kind":"end","writeAccess":"read-only","outcome":"failed"}']) assert.ok(review.split('\n').includes(line), `${line} is not in\n${review}`);
  const first = load();
  assert.deepEqual([first.layer, first.template.steps[0]?.id], ['extension', 'tidy']);
  const list = () => (JSON.parse(spawnSync(process.execPath, [FLOWS, 'list', '--json'], { cwd: root, env, encoding: 'utf8' }).stdout) as { templates: { id: string; layer: string }[] }).templates;
  assert.deepEqual(list().filter((f) => f.layer === 'extension').map((f) => f.id), ['acme/clean']);

  // A git that fails is no change of the extension, which would end its runs for good.
  mkdirSync(join(root, 'bin'));
  writeFileSync(join(root, 'bin', 'git'), '#!/bin/sh\necho "cannot fork" >&2\nexit 128\n');
  chmodSync(join(root, 'bin', 'git'), 0o755);
  const broken = { ...env, PATH: `${join(root, 'bin')}:${process.env['PATH']}` };
  assert.throws(() => loadFlowById('acme/clean', { project: null, env: broken, owner: true }), GitFailed);
  assert.throws(() => resolveStepSkill('acme/tidy', { env: broken }), GitFailed);

  // A user's copy names the extension's skill, and is bound to its commit too.
  mkdirSync(join(root, 'config', 'cedarloom', 'flows'), { recursive: true, mode: 0o700 });
  writeFileSync(join(root, 'config', 'cedarloom', 'flows', 'clean-copy.flow.json'), JSON.stringify(flow({ id: 'clean-copy' })));
  const copy = load('clean-copy').planHash;

  // Only the skill changes: the approved commit stays in use until the new one is approved, then the planHash a run started with is gone.
  write('skills/tidy/SKILL.md', 'Version two.\n');
  commit();
  ok('update', 'acme');
  assert.equal(load().planHash, first.planHash);
  assert.match(resolveStepSkill('acme/tidy', { env }).content, /Version one/);
  assert.match(ok('approve', 'acme', '--confirm', 'acme'), /changed: "skills\/tidy\/SKILL\.md"/);
  assert.notEqual(load().planHash, first.planHash);
  assert.notEqual(load('clean-copy').planHash, copy);
  assert.match(resolveStepSkill('acme/tidy', { env }).content, /Version two/);

  appendFileSync(join(store, 'acme', 'skills', 'tidy', 'SKILL.md'), 'Changed in place.\n');
  for (const read of [() => load(), () => load('clean-copy'), () => resolveStepSkill('acme/tidy', { env })]) assert.throws(read, /differs from approved commit/);
  const records = readFileSync(join(store, 'extensions.json'), 'utf8');
  writeFileSync(join(store, 'extensions.json'), '{');
  assert.deepEqual([list().some((f) => f.id === 'builtin/implement'), list().filter((f) => f.layer === 'extension').map((f) => f.id)], [true, ['extensions']]);
  writeFileSync(join(store, 'extensions.json'), records);
  ok('remove', 'acme');
  assert.throws(() => load(), FlowNotFoundError);
  assert.throws(() => load('clean-copy'), /acme is not in the store/);
  assert.throws(() => resolveStepSkill('acme/tidy', { env }), /acme is not in the store/);
});
