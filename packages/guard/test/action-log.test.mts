import assert from 'node:assert/strict';
import { appendFileSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { actionNotices, actionOf, refusals } from '../src/action-log.mts';
import { retain } from '@cedarloom/watcher/cleanup';
import { initRepo } from '../../shared/test/git-repo.mts';
import { decideHook, guardCommand } from './guard-helper.mts';

const TOKEN = `ghp_${'a'.repeat(36)}`;
const stateHome = () => mkdtempSync(join(tmpdir(), 'action-log-'));
const watcherDir = (home: string) => join(home, 'cedarloom', 'watcher');
const logged = (home: string) => readdirSync(watcherDir(home)).filter((n) => n.startsWith('actions-')).flatMap((n) => readFileSync(join(watcherDir(home), n), 'utf8').trim().split('\n').map((l) => JSON.parse(l)));
// The lines without who made the call, which the first test covers.
const lines = (home: string) => logged(home).map(({ agent: _agent, repo: _repo, ...line }) => line);

test('action log: a refusal names its agent, session and repository, and a worker\'s also the job, run, step and task of the watcher\'s record', async () => {
  const home = stateHome(), work = join(home, 'work'), other = join(home, 'other'), chat = join(home, 'chat');
  for (const dir of [work, other, chat, watcherDir(home)]) mkdirSync(dir, { recursive: true });
  initRepo(chat)('remote', 'add', 'origin', 'https://github.com/o/chat.git');
  const job = { sessionProvider: 'plain', repo: 'o/r', branch: 'b', agent: 'claude', worktree: work };
  writeFileSync(join(watcherDir(home), 'jobs.json'), JSON.stringify([
    { ...job, job: 'job-7', issue: 7, pr: 9, flow: { run: 'flow-1', step: 'build', occurrence: 1, kind: 'build' } },
    { ...job, job: 'ended', issue: 1, handled: true },
    { ...job, job: 'job-8', agent: 'codex', tracker: 'PROJ', key: true, issue: 8, worktree: other },
  ]));
  const refused = async (session_id: string, cwd: string, agent = 'claude', mark?: string) => {
    const input = JSON.stringify({ session_id, cwd, tool_name: 'Bash', tool_input: { command: 'gh pr merge 3' } });
    assert.notEqual(await decideHook(input, { env: { XDG_STATE_HOME: home, CEDARLOOM_WORKER: mark }, cwd, argv: ['--agent', agent] }), null);
  };
  await refused('s-1', work, 'claude', '1');
  await refused('s-2', other, 'codex');
  await refused('s-3', chat);
  // A person's Claude Code session in the worker's worktree, here a folder of no repository.
  await refused('s-4', work);
  assert.deepEqual(logged(home).map(({ at: _at, action: _action, kind: _kind, refused: _refused, rule: _rule, answer: _answer, layer: _layer, command: _command, ...who }) => who), [
    { agent: 'claude', session: 's-1', repo: 'o/r', job: 'job-7', run: 'flow-1', step: 'build', task: 'o/r#7' },
    { agent: 'codex', session: 's-2', repo: 'o/r', job: 'job-8', task: 'PROJ-8' },
    { agent: 'claude', session: 's-3', repo: 'o/chat' },
    { agent: 'claude', session: 's-4' },
  ]);
});

test('action log: the guard records each outward call with its action, kind and refusal, masked, and skips reads', async () => {
  const home = stateHome();
  const env = { XDG_STATE_HOME: home };
  await guardCommand('git status', env);
  assert.deepEqual(readdirSync(home), []);
  await guardCommand(`gh issue comment 1 --body "${TOKEN}"`, env);
  await guardCommand('npm install left-pad', env);
  await guardCommand('gh pr merge 3 --squash', env);
  await guardCommand(`curl -H "Authorization: Bearer ${TOKEN}" -X POST https://example.com`, env);
  assert.deepEqual(lines(home).map(({ at: _at, ...line }) => line), [
    { action: 'unclassified', kind: 'gh issue comment', refused: false, command: 'gh issue comment 1 --body [redacted]' },
    { action: 'dependencies', kind: 'npm install', refused: false, command: 'npm install left-pad' },
    { action: 'merge', kind: 'gh pr merge', refused: true, rule: 'github-merge', answer: 'refuse', layer: 'default', command: 'gh pr merge 3 --squash' },
    { action: 'unclassified', kind: 'curl', refused: false, command: 'curl -H [redacted] -X POST https://example.com' },
  ]);
});

test('action log: a refusal no call stands for leaves one line: the path of a file write, else the shape of the calls alone', async () => {
  const home = stateHome();
  const env = { HOME: home, XDG_CONFIG_HOME: join(home, 'config'), XDG_STATE_HOME: home };
  const config = join(home, 'config', 'cedarloom', 'cedarloom.json');
  const write = (file_path: string) => decideHook(JSON.stringify({ tool_name: 'Write', tool_input: { file_path, content: 'hunter2' } }), { env });
  assert.equal(await write(join(home, 'notes.md')), null);
  assert.deepEqual(readdirSync(home), []);
  assert.notEqual(await write(config), null);
  assert.notEqual(await guardCommand(`echo "- hunter2 --hunter2" hunter2 > ${config}`, env), null);
  assert.notEqual(await guardCommand('gh pr "$VERB" 5 --body hunter2', env), null);
  assert.deepEqual(lines(home).map(({ at: _at, ...line }) => line), [
    { action: 'other', kind: 'Write', refused: true, rule: 'guard-files', answer: 'refuse', layer: 'default', command: config },
    { action: 'other', kind: 'Bash', refused: true, rule: 'guard-files', answer: 'refuse', layer: 'default', command: 'echo - …' },
    { action: 'other', kind: 'Bash', refused: true, rule: 'shell-unread', answer: 'refuse', layer: 'default', command: 'gh pr … --body …' },
  ]);
  assert.deepEqual(actionNotices(env), []);
});

test('refusals: a refused command counts once whatever calls it holds, the newest three show, and a missing or damaged log gives no number', async () => {
  const home = stateHome();
  const env = { XDG_STATE_HOME: home };
  const missing = refusals(env);
  assert.deepEqual([missing.of('github-merge'), missing.problem], [null, 'the action log holds no file of the last seven days']);
  await guardCommand('git push origin x && gh pr merge 3', env);
  const { problem, of } = refusals(env);
  assert.equal(problem, null);
  assert.deepEqual([of('github-merge')?.count, of('github-merge')?.examples.map((e) => e.commands)], [1, [['git push origin x', 'gh pr merge 3']]]);
  assert.deepEqual(of('github-release'), { count: 0, examples: [] });
  for (const [daysAgo, command] of [[7.01, 'old'], [6.9, 'a'], [4, 'b'], [3, 'c'], [2, 'd']] as const) {
    const at = new Date(Date.now() - daysAgo * 86_400_000).toISOString();
    appendFileSync(join(watcherDir(home), `actions-${at.slice(0, 10)}.jsonl`), `${JSON.stringify({ at, action: 'release', kind: 'gh release create', refused: true, rule: 'github-release', command })}\n`);
  }
  const week = refusals(env).of('github-release');
  assert.deepEqual([week?.count, week?.examples.map((e) => e.commands)], [4, [['d'], ['c'], ['b']]]);
  const [today] = readdirSync(watcherDir(home)).sort().toReversed() as [string];
  appendFileSync(join(watcherDir(home), today), '{"at":"20');
  const damaged = refusals(env);
  assert.deepEqual([damaged.of('github-release'), damaged.problem], [null, `line 3 of ${today} is damaged`]);
});

test('action log: a new unclassified kind is noticed once, with its examples', async () => {
  const home = stateHome();
  const env = { XDG_STATE_HOME: home };
  await guardCommand('gh issue comment 1 --body one', env);
  await guardCommand('gh issue comment 2 --body two', env);
  await guardCommand('npm install left-pad', env);
  const [notice, ...more] = actionNotices(env) as [string, ...string[]];
  assert.deepEqual(more, []);
  assert.ok(notice.includes('`gh issue comment … --body …`'), notice);
  assert.ok(!/one|two/.test(notice), notice);
  assert.deepEqual(actionNotices(env), []);
  await guardCommand('gh issue comment 3 --body three', env);
  assert.deepEqual(actionNotices(env), []);
  // A line of an earlier day that came in since, as a sandboxed worker's does at its job's end.
  const at = new Date(Date.now() - 2 * 86_400_000).toISOString();
  writeFileSync(join(watcherDir(home), `actions-${at.slice(0, 10)}.jsonl`), `${JSON.stringify({ at, action: 'unclassified', kind: 'gh gist create', refused: false, command: 'gh gist create a' })}\n`);
  assert.equal(actionNotices(env).length, 1);
});

test('action log: a secret-setting call leaves only its shape in the log and the notice, in files private to the user', async () => {
  const home = stateHome();
  const env = { XDG_STATE_HOME: home };
  assert.notEqual(await guardCommand('gh secret set FOO --body hunter2hunter2', env), null);
  assert.deepEqual(lines(home).map(({ action, kind, refused, command }) => ({ action, kind, refused, command })), [
    { action: 'unclassified', kind: 'gh secret set', refused: true, command: 'gh secret set … --body …' },
  ]);
  const [notice] = actionNotices(env) as [string];
  assert.ok(!notice.includes('hunter2'), notice);
  const file = readdirSync(watcherDir(home)).find((n) => n.startsWith('actions-'))!;
  assert.equal(statSync(join(watcherDir(home), file)).mode & 0o777, 0o600);
  assert.equal(statSync(join(watcherDir(home), 'action-kinds.json')).mode & 0o777, 0o600);
  assert.equal(statSync(watcherDir(home)).mode & 0o777, 0o700);
});

test('action log: a repository option before the noun keeps the secret mask', async () => {
  const home = stateHome();
  const env = { XDG_STATE_HOME: home };
  await guardCommand('gh -R o/r secret set FOO --body hunter2hunter2', env);
  await guardCommand('glab -R o/r variable set FOO hunter2hunter2', env);
  assert.deepEqual(lines(home).map(({ kind }) => kind), ['gh secret set', 'glab variable set']);
  assert.ok(lines(home).every(({ command }) => !command.includes('hunter2')));
});

test('action log: pipeline runs are dispatches, and a kind skips the options before and between its subcommand words', () => {
  const cases = ['glab ci run', 'az pipelines run --name x', 'docker compose -f prod.yml down -v', 'git -C repo-a push origin main', 'kubectl -n prod apply -f x.yml', 'cedarloom update --migrate-config', 'cedarloom update'];
  assert.deepEqual(cases.map((c) => actionOf(c.split(' '))), [
    { kind: 'glab ci run', action: 'dispatch' },
    { kind: 'az pipelines run', action: 'dispatch' },
    { kind: 'docker compose down', action: 'unclassified' },
    { kind: 'git push', action: 'unclassified' },
    { kind: 'kubectl apply', action: 'unclassified' },
    { kind: 'cedarloom update', action: 'configEdits' },
    null,
  ]);
  // A push the guard cannot tell from a tag's is covered by autonomy.actions.release.
  assert.equal(actionOf(['git', 'push', 'origin', 'x'], 'git-push-unread')?.action, 'release');
});

test('action log: the watcher deletes the files of days before watch.logDays and keeps the others', () => {
  const dir = watcherDir(stateHome());
  mkdirSync(dir, { recursive: true });
  for (const day of ['2026-05-31', '2026-06-01']) writeFileSync(join(dir, `actions-${day}.jsonl`), '');
  retain(dir, join(dir, '..'), '2026-06-01T12:00:00.000Z');
  assert.deepEqual(readdirSync(dir), ['actions-2026-06-01.jsonl']);
});

test('history: the watcher deletes the recorded actions before watch.logDays and keeps the others', () => {
  const dir = watcherDir(stateHome());
  mkdirSync(dir, { recursive: true });
  const line = (at: string) => `${JSON.stringify({ at, actor: 'cli', command: 'cap', target: 'o/r#1', outcome: 'ok' })}\n`;
  writeFileSync(join(dir, 'actions.jsonl'), `${line('2026-05-31T09:00:00.000Z')}${line('2026-06-02T09:00:00.000Z')}`);
  assert.deepEqual(retain(dir, join(dir, '..'), '2026-06-01T12:00:00.000Z'), ['1 recorded actions']);
  assert.equal(readFileSync(join(dir, 'actions.jsonl'), 'utf8'), line('2026-06-02T09:00:00.000Z'));
});
