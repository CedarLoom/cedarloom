import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { delimiter, join } from 'node:path';
import { test } from 'node:test';
import { CLI, parses, setup } from './fixtures.mts';

test('bench: its arguments, and the wrong ones refused', async () => {
  await parses([
    [['bench', 'run', '--k', '3'], { name: 'bench run', args: ['--k', '3'] }],
  ], [
    ['bench', 'run', '-k', '3']
  ]);
});

const BASE = 'a'.repeat(40), MERGE = 'd'.repeat(40);
const pr = (merged: boolean, baseRefOid = BASE, repo = 'acme/widget') => ({ title: 'feat(cli): widgets list', merged, mergedAt: merged ? '2026-11-02T00:00:00Z' : null, baseRefOid, mergeCommit: merged ? { oid: MERGE } : null, baseRepository: { nameWithOwner: repo }, changedFiles: 2, files: { nodes: [{ path: 'test/list.test.mjs', changeType: 'ADDED' }, { path: 'src/list.mjs', changeType: 'MODIFIED' }] } });
const done = (items: string[], size = 'M') => `**Goal:** Widgets.\r\n\r\n**Done when:**\r\n${items.map((i: string) => `- ${i}`).join('\r\n')}\r\n\r\n**Size:** ${size}\r\n\r\n**Risk:** routine (local)\r\n`;
// The issues of acme/widget a fake gh's GraphQL call returns: 5 merged with three checks (two in one item, before a further code span)
// and closed by a later merge in another repository too, 6 merged without one, 7 with checks and no merged
// pull request, 8 a merged fix of size S. Another issue is one GitHub does not return.
const ROUTINE = { labels: { nodes: [{ name: 'cl:risk:routine' }] } };
const ISSUES = {
  5: { ...ROUTINE, title: 'feat(cli): widgets list', body: done(['It lists. Check: `node --test test/list.test.mjs`', 'A note.', 'It writes. Check: `test -f widgets.json` and Check: `grep -q w widgets.json` in `src/`']), closedByPullRequestsReferences: { nodes: [pr(false, 'b'.repeat(40)), pr(true), { ...pr(true, 'c'.repeat(40), 'other/fork'), mergedAt: '2026-11-03T00:00:00Z' }] } },
  6: { ...ROUTINE, title: 'feat: widgets', body: done(['It lists.']), closedByPullRequestsReferences: { nodes: [pr(true)] } },
  7: { ...ROUTINE, title: 'feat: widgets', body: done(['It lists. Check: `true`']), closedByPullRequestsReferences: { nodes: [pr(false)] } },
  8: { ...ROUTINE, title: 'Widget count', body: done(['It counts. Check: `true`'], 'S'), closedByPullRequestsReferences: { nodes: [{ ...pr(true), title: 'fix: widget count' }] } },
};

// A user config whose build role is Claude sonnet at medium effort, a git repository and a fake gh answering ISSUES; returns a run of the
// command line in a folder.
function benched() {
  const { home, env } = setup(JSON.stringify({ models: { build: [{ agent: 'claude', model: 'sonnet', effort: 'medium' }] } }));
  const bin = join(home, 'bin');
  mkdirSync(bin);
  // A repository with the commits of the pull request's start and merge, the merge adding its test file; a fake claude finds nothing
  // missing when the prompt is checked against that test.
  const repo = join(home, 'repo');
  mkdirSync(join(repo, 'test'), { recursive: true });
  const git = (...args: string[]) => execFileSync('git', ['-C', repo, '-c', 'user.name=t', '-c', 'user.email=t@t', ...args], { encoding: 'utf8' }).trim();
  git('init', '-q');
  writeFileSync(join(repo, 'README.md'), 'widget\n');
  git('add', '.');
  git('commit', '-q', '-m', 'start');
  const base = git('rev-parse', 'HEAD');
  writeFileSync(join(repo, 'test', 'list.test.mjs'), 'the test\n');
  git('add', '.');
  git('commit', '-q', '-m', 'merge');
  const merge = git('rev-parse', 'HEAD');
  writeFileSync(join(bin, 'claude'), `#!${process.execPath}\nprocess.stdout.write(JSON.stringify({ result: '{"missing": []}', usage: {} }));\n`, { mode: 0o755 });
  writeFileSync(join(bin, 'gh'), `#!${process.execPath}
const args = process.argv.slice(2);
const field = (name) => args.find((a) => a.startsWith(name + '='))?.slice(name.length + 1);
const issues = ${JSON.stringify(ISSUES).replaceAll(BASE, base).replaceAll(MERGE, merge)};
const repository = \`\${field('owner')}/\${field('name')}\`.toLowerCase() === 'acme/widget' ? { nameWithOwner: 'acme/widget' } : null;
const numbers = [...field('query').matchAll(/i(\\d+): issue/g)].map((m) => m[1]);
for (const n of numbers) if (repository) repository['i' + n] = issues[n] ?? null;
console.log(JSON.stringify({ data: { repository } }));
if (!repository || numbers.some((n) => !issues[n])) { console.error('GraphQL: Could not resolve'); process.exitCode = 1; }
`, { mode: 0o755 });
  const at = (cwd: string, extra = {}) => (...args: string[]) => spawnSync(process.execPath, [CLI, ...args], { cwd, env: { ...env, PATH: `${bin}${delimiter}${env['PATH']}`, ...extra }, encoding: 'utf8' });
  return { home, repo, at, task5: { ...TASK5, startingRepoRefs: [base], mergeRef: merge } };
}

const TASK5 = {
  title: 'acme/widget#5',
  repo: 'acme/widget',
  prompt: '**Goal:** Widgets.\n\n**Done when:**\n- It lists. Check: `node --test test/list.test.mjs`\n- A note.\n- It writes. Check: `test -f widgets.json` and Check: `grep -q w widgets.json` in `src/`\n\n**Size:** M\n\n**Risk:** routine (local)',
  successCriteria: ['node --test test/list.test.mjs', 'test -f widgets.json', 'grep -q w widgets.json'],
  startingRepoRefs: [BASE],
  mergeRef: MERGE,
  referencePaths: ['test/list.test.mjs'],
  heading: 'feat(cli): widgets list',
  tags: ['kind:feat', 'size:M', 'language:javascript', 'risk:routine', 'split:dev'],
};

test('cli: bench add writes a merged issue\'s task to the user suite folder, or with --scope project to .cedarloom/bench', () => {
  const { home, repo, at, task5 } = benched();
  const user = at(repo)('bench', 'add', 'Acme/Widget#5');
  assert.equal(user.status, 0, user.stderr);
  assert.deepEqual(JSON.parse(readFileSync(join(home, 'config', 'cedarloom', 'bench', 'default.json'), 'utf8')), { name: 'default', configurations: [{ agent: 'claude', model: 'sonnet', effort: 'medium', variant: 'full' }], tasks: [task5] });
  const project = at(repo)('bench', 'add', 'acme/widget#5', '--suite', 'core', '--scope', 'project');
  assert.equal(project.status, 0, project.stderr);
  assert.deepEqual(JSON.parse(readFileSync(join(repo, '.cedarloom', 'bench', 'core.json'), 'utf8')).tasks, [task5]);
  const again = at(repo)('bench', 'add', 'acme/widget#5');
  assert.equal(again.status, 1);
  assert.match(again.stderr, /acme\/widget#5 is in the suite already/);
});

test('cli: bench add refuses an issue without Check: commands or not merged, with its reason, and writes nothing', () => {
  const { home, repo, at } = benched();
  for (const [issue, reason] of [['acme/widget#6', 'its Done when items hold no Check: command'], ['acme/widget#7', 'no merged pull request closes it'], ['acme/widget#9', 'GitHub returns no such issue']] as [string, string][]) {
    const out = at(repo)('bench', 'add', issue);
    assert.equal(out.status, 1, issue);
    assert.ok(out.stderr.includes(reason), out.stderr);
  }
  assert.equal(existsSync(join(home, 'config', 'cedarloom', 'bench')), false);
});

test('cli: bench list prints each suite with its tasks, and remove takes a task out but never the last', () => {
  const { home, repo, at, task5 } = benched();
  const cli = at(repo);
  for (const n of [5, 8]) assert.equal(cli('bench', 'add', `acme/widget#${n}`).status, 0);
  const file = join(home, 'config', 'cedarloom', 'bench', 'default.json');
  const listed = cli('bench', 'list');
  assert.equal(listed.status, 0, listed.stderr);
  assert.equal(listed.stdout, `user default (${file}): 2 tasks\n  acme/widget#5  acme/widget  kind:feat size:M language:javascript risk:routine split:dev\n  acme/widget#8  acme/widget  kind:fix size:S language:javascript risk:routine split:dev\n`);
  assert.equal(cli('bench', 'remove', 'Acme/Widget#8').status, 0);
  assert.deepEqual(JSON.parse(readFileSync(file, 'utf8')).tasks, [task5]);
  const last = cli('bench', 'remove', 'acme/widget#5');
  assert.equal(last.status, 1);
  assert.match(last.stderr, /the suite's last task/);
  assert.deepEqual(JSON.parse(readFileSync(file, 'utf8')).tasks, [task5]);
});

test('cli: bench suggest lists the repository\'s merged tasks with checks by kind and size, each with why, and writes nothing', () => {
  const { home, repo, at } = benched();
  const watcher = join(home, 'state', 'cedarloom', 'watcher');
  mkdirSync(watcher, { recursive: true });
  const ended = (issue: number, job: string, outcome: string | null = null) => ({ event: 'ended', at: '2026-11-01T10:00:00.000Z', repo: 'acme/widget', issue, pr: null, job, kind: 'build', start: '2026-11-01T09:00:00.000Z', exitAt: '2026-11-01T10:00:00.000Z', outcome, sessionProvider: 'plain', agent: 'claude', model: 'm', effort: null, tokens: 'unreadable', sessions: [], calls: null });
  const closed = (issue: number) => ({ event: 'closed', at: '2026-11-01T13:00:00.000Z', repo: 'acme/widget', issue, pr: issue + 100, state: 'merged', pushed: '2026-11-01T10:00:00.000Z', opened: '2026-11-01T10:00:00.000Z', ci: [], reviews: [], questions: 0, owner: [] });
  // 5 merged on the first try, 8 after a second build worker; 6 has no check, 7 failed and 9 is gone from GitHub.
  const events = [ended(5, 'b5'), closed(5), ended(6, 'b6'), closed(6), ended(7, 'b7', 'failed'), ended(8, 'b8'), ended(8, 'b8x'), closed(8), ended(9, 'b9'), closed(9)];
  writeFileSync(join(watcher, 'tasks.jsonl'), events.map((e) => JSON.stringify(e)).join('\n') + '\n');
  const out = at(repo)('bench', 'suggest', '--repo', 'acme/widget');
  assert.equal(out.status, 0, out.stderr);
  assert.equal(out.stdout, [
    'KIND  SIZE  TASK           WHY                                         TITLE',
    'feat  M     acme/widget#5  first try, score 98, merged 2026-11-01      feat(cli): widgets list',
    'fix   S     acme/widget#8  several tries, score 98, merged 2026-11-01  Widget count',
    '',
  ].join('\n'));
  assert.equal(existsSync(join(home, 'config', 'cedarloom', 'bench')), false);
  assert.equal(existsSync(join(repo, '.cedarloom')), false);
});
