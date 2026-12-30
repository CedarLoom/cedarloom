import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';
import { setup } from './fixtures.mts';

const POLL = fileURLToPath(new URL('../../packages/watcher/src/poll/cycle.mts', import.meta.url));
const MEMORY = fileURLToPath(new URL('../../packages/watcher/test/poll-memory.mts', import.meta.url));

test('cli: after a poll of the watcher, what a page of the app loads asks GitHub for nothing', () => {
  const { home, env, cli } = setup(JSON.stringify({ repos: { 'o/r': { workMode: 'maintain' } }, monitor: { issues: false } }));
  const state = join(home, 'state', 'cedarloom', 'watcher'), bin = join(home, 'bin'), log = join(home, 'gh.log');
  // Files the fake gh looks for: GitHub answers nothing, not the page read, or gives every pull request a later update.
  const [down, broken, moved] = ['down', 'broken', 'moved'].map((name) => join(home, name)) as [string, string, string];
  mkdirSync(state, { recursive: true });
  mkdirSync(bin);
  const at = '2026-12-14T00:00:00Z', oid = 'a'.repeat(40);
  writeFileSync(join(state, 'jobs.json'), JSON.stringify([{ job: 'b1', sessionProvider: 'plain', repo: 'o/r', branch: 'b', started: at, issue: 7 }]));
  writeFileSync(join(state, 'run-heads.json'), JSON.stringify({ 1: { repo: 'o/r', at: new Date().toISOString() } }));
  const labels = (...names: string[]) => names.map((name) => ({ name }));
  const pull = (number: number, mergeStateStatus: string, ...names: string[]) => ({
    number, url: `https://github.com/o/r/pull/${number}`, title: `p${number}`, author: { kind: 'User', login: 'me' }, headRefName: `b${number}`, headRefOid: oid, baseRefName: 'main', isDraft: false, isCrossRepository: false,
    labels: labels(...names), mergeable: 'MERGEABLE', mergeStateStatus, reviewDecision: '', createdAt: at, updatedAt: at,
    statusCheckRollup: [{ __typename: 'CheckRun', name: 'ci', workflowName: 'w', status: 'COMPLETED', conclusion: 'SUCCESS', startedAt: at, completedAt: at, detailsUrl: 'https://github.com/o/r/actions/runs/1/job/1' }], files: [], changedFiles: 0,
  });
  const later = '2026-12-14T01:00:00Z';
  const pulls = [pull(1, 'BLOCKED', 'cl:needs-human'), pull(2, 'CLEAN')];
  const blocking = { nodes: [{ number: 9, state: 'OPEN', repository: { nameWithOwner: 'o/r' } }] }, none = { nodes: [] };
  const issue = { number: 5, title: 'Pick a color', state: 'OPEN', url: 'https://github.com/o/r/issues/5', createdAt: at, updatedAt: at, author: { __typename: 'User', login: 'me' }, assignees: none, labels: { nodes: labels('cl:needs-decision') }, blocking };
  const branch = { name: 'main', target: { oid, statusCheckRollup: { state: 'SUCCESS' }, history: none } };
  const page = {
    nameWithOwner: 'o/r', l0: none, l1: { nodes: [issue] }, i7: { title: 'Seven', state: 'OPEN', blocking: none },
    p1: { closingIssuesReferences: none, comments: { totalCount: 0, nodes: [] } }, p2: { closingIssuesReferences: { nodes: [{ number: 6, repository: { nameWithOwner: 'o/r' }, blocking }] }, comments: { totalCount: 1, nodes: [{ author: { __typename: 'User', login: 'me' }, body: 'CedarLoom follow-up 1 of 6 at head' }] } },
    latestRelease: { tagName: 'v1.0.0', publishedAt: at, url: 'https://github.com/o/r/releases/tag/v1.0.0' }, defaultBranchRef: branch, refs: { nodes: [{ name: 'v1.0.0', compare: { aheadBy: 4 } }] },
    file: null,
  };
  const merged = [{ number: 3, title: 'Three', url: 'https://github.com/o/r/pull/3', headRefName: 'b3', headRefOid: oid, isCrossRepository: false, labels: [], createdAt: at, closedAt: new Date().toISOString() }];
  const asked = { viewer: { login: 'me' }, repository: { nameWithOwner: 'o/r', viewerPermission: 'ADMIN', issueOrPullRequest: {
    kind: 'Issue', id: 'I_1', url: issue.url, state: 'OPEN', createdAt: at, body: '', author: { login: 'me' }, labels: { nodes: [] }, comments: { pageInfo: { hasPreviousPage: false }, nodes: [] }, timelineItems: { pageInfo: { hasPreviousPage: false }, nodes: [{ kind: 'LabeledEvent', createdAt: '2026-12-15T00:00:00Z', label: { name: 'cl:needs-decision' } }] },
  } } };
  // The fake gh takes its answers from this file.
  writeFileSync(join(bin, 'gh.json'), JSON.stringify({ log, down, broken, moved, later, page, branch, asked, merged, pulls }));
  writeFileSync(join(bin, 'gh'), `#!${process.execPath}
const { appendFileSync, existsSync, readFileSync } = require('node:fs');
const { log, down, broken, moved, later, page, branch, asked, merged, pulls } = JSON.parse(readFileSync(__dirname + '/gh.json', 'utf8'));
const args = process.argv.slice(2).join(' ');
appendFileSync(log, args + '\\n');
const say = (value) => console.log(typeof value === 'string' ? value : JSON.stringify(value));
if (existsSync(down) && /api user|graphql|^pr list/.test(args)) process.exit(1);
else if (existsSync(broken) && args.includes('closingIssuesReferences')) process.exit(1);
else if (args.startsWith('api user')) say('me');
else if (args.includes('closingIssuesReferences')) say({ data: { r0: page } });
else if (args.includes('r0: repository')) say({ data: { r0: { pullRequests: { totalCount: 2 }, defaultBranchRef: branch } } });
else if (args.includes('timelineItems')) say({ data: asked });
else if (args.includes('defaultBranchRef')) say({ data: { repository: { defaultBranchRef: branch } } });
else if (args.startsWith('pr list') && args.includes('--state merged')) say(merged);
else if (args.startsWith('pr list') && args.includes('--state open')) say(pulls.map((p) => (existsSync(moved) ? { ...p, updatedAt: later } : p)));
else if (args.startsWith('pr view 1 ')) say({ ...pulls[0], state: 'OPEN', autoMergeRequest: null, mergeCommit: null, closedAt: null, mergedAt: null, body: '' });
else if (args.includes('releases/latest')) say('v0.0.0');
else if (args.includes('.visibility')) say('"public"');
else if (args.startsWith('issue view 8 ')) say({ number: 8, state: 'OPEN', stateReason: '', labels: [], milestone: null });
else if (args.includes('viewerPermission')) say('ADMIN');
else if (/^(pr|issue|label) list|--paginate/.test(args)) say('[]');
`, { mode: 0o755 });
  const path = `${bin}:/usr/bin:/bin`;
  const poll = () => {
    writeFileSync(log, '');
    execFileSync(process.execPath, ['--input-type=module', '-e', `const { cycle } = await import(${JSON.stringify(POLL)}); const { memory } = await import(${JSON.stringify(MEMORY)}); await cycle(memory());`], { env: { ...env, PATH: path }, stdio: 'ignore' });
    return readFileSync(log, 'utf8');
  };
  // The reads that a change alone brings back: the question of an item, the merged list, the release, the comments and the project's facts.
  const once = [/viewer \{ login \}/, /--state merged/, /releases\/latest/, /comments\(last: 100\) \{ totalCount nodes \{ author/, /latestRelease/];
  const first = poll(), second = poll();
  for (const read of once) assert.match(first, read);
  for (const read of once) assert.doesNotMatch(second, read);
  writeFileSync(log, '');

  const run = cli.env({ PATH: path });
  const json = (...args: string[]) => {
    const out = run(...args, '--json');
    assert.equal(readFileSync(log, 'utf8'), '', args.join(' '));
    assert.equal(out.status, 0, `${args.join(' ')}: ${out.stderr}`);
    return JSON.parse(out.stdout);
  };
  const overview = json('overview');
  assert.deepEqual(overview.pullRequests.map((p: { number: number; followUps: number }) => [p.number, p.followUps]), [[1, 0], [2, 1]]);
  assert.deepEqual(overview.merged.map((p: { number: number }) => p.number), [3]);
  assert.deepEqual(overview.inProgress.map((j: { titles: string[] }) => j.titles), [['Seven']]);
  const steps = json('todo').steps.filter((s: { target: string }) => s.target.startsWith('o/r#'));
  assert.deepEqual(steps.map((s: { kind: string; target: string; unblocks?: number; at?: string }) => [s.kind, s.target, s.unblocks, s.at]), [
    ['merge', 'o/r#2', 1, undefined],
    ['owner-issue', 'o/r#5', 1, '2026-12-15T00:00:00.000Z'],
    ['needs-human', 'o/r#1', undefined, undefined],
  ]);
  assert.deepEqual(json('pr').pullRequests.map((p: { number: number }) => p.number), [1, 2]);
  assert.deepEqual(json('watch', 'list').repos.map((r: { repo: string; merges: string }) => [r.repo, r.merges]), [['o/r', 'none']]);
  const { projects, reads } = json('project');
  assert.deepEqual(projects.map((p: { unreleased: number; checks: string }) => [p.unreleased, p.checks]), [[4, 'SUCCESS']]);
  assert.deepEqual(reads.map((r: { repo: string }) => r.repo), ['o/r']);
  json('status');
  // A command that decides reads GitHub, however young the poll is.
  run('todo', '--check', 'merge', 'o/r#2');
  assert.notEqual(readFileSync(log, 'utf8'), '');

  // What this command changed on GitHub shows at once, not only after the next poll.
  const labelled = run('ready', 'o/r#8');
  assert.equal(labelled.status, 0, labelled.stderr);
  writeFileSync(log, '');
  run('pr', '--json');
  assert.match(readFileSync(log, 'utf8'), /pullRequests\(states: OPEN, first: 100/);

  // A poll whose page read failed keeps the old comments and question; the next one reads them, though the pull requests did not change again.
  writeFileSync(moved, '');
  writeFileSync(broken, '');
  poll();
  rmSync(broken);
  const third = poll();
  assert.match(third, /comments\(last: 100\) \{ totalCount nodes \{ author/);
  assert.match(third, /viewer \{ login \}/);
  // The login is not taken as good while GitHub answers nothing.
  const login = () => JSON.parse(readFileSync(join(state, 'pulls.json'), 'utf8')).own['repository login []'].at;
  const before = login();
  writeFileSync(down, '');
  poll();
  assert.equal(login(), before);
});
