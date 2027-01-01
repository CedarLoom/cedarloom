import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { memory } from './poll-memory.mts';
import { buildFirst } from './flow-start.mts';
import { plainCopy, redForge, repoA, startsIn, watcherState, writeConfig } from './watcher-env.mts';

const { root, dir } = watcherState('watcher-sandbox', 'home');
Object.assign(process.env, { CLAUDE_CONFIG_DIR: join(root, 'claude') });
mkdirSync(process.env['HOME']!, { recursive: true });
// The sandbox the user config names, which the plain provider requires as well.
const SANDBOX = 'srt';

const { checkout, calls } = plainCopy(root);
const WATCHER = join(checkout, 'packages', 'watcher', 'src', 'cedarloom.mts');

// o/a's clone, whose default branch is red at its head: origin/main, as a fetch would leave it.
const { clone, git } = repoA(root);
git('update-ref', 'refs/remotes/origin/main', 'HEAD');
git('update-ref', 'refs/remotes/origin/feat/5-x', 'HEAD');
const HEAD = 'c'.repeat(40), RED = git('rev-parse', 'HEAD').toString().trim();
const agent = (body: string, at: string) => ({ author: 'me', association: 'OWNER', body: `${body}\n\n<!-- cedarloom: agent -->`, at });
const capStop = agent('The CedarLoom worker on this pull request ran out of time (its usage cap of 1000 tokens) and was stopped, so it waits for you.', '2026-12-09T00:00:02Z');
const { prs, red } = redForge(root, HEAD, RED);
buildFirst(process.env['XDG_CONFIG_HOME']!);
writeConfig({ session: 'plain', sandbox: SANDBOX, flow: { select: [{ when: {}, template: 'build-first' }] }, caps: { minutes: false }, models: { build: [{ agent: 'claude', model: 'opus', effort: 'high' }] }, repos: { 'o/a': { path: clone } } });

const { cycle }: typeof import('../src/poll/cycle.mts') = await import(join(checkout, 'packages', 'watcher', 'src', 'poll', 'cycle.mts'));
const { listRuns }: typeof import('../../flow/src/journal.mts') = await import(join(checkout, 'packages', 'flow', 'src', 'journal.mts'));
const { advanceFlowRun }: typeof import('../src/flow-runner.mts') = await import(join(checkout, 'packages', 'watcher', 'src', 'flow-runner.mts'));
const { redOf }: typeof import('../src/runs/facts.mts') = await import(join(checkout, 'packages', 'watcher', 'src', 'runs', 'facts.mts'));
// One poll over jobs, then rounds times the flow runs advanced and a poll, the first of which starts a new run's build step; the plain
// provider's start and continue command lines in them.
const poll = (jobs: object[], rounds = 0) => startsIn({ root, dir, calls }, jobs, async () => {
  const m = memory();
  await cycle(m);
  for (let i = 0; i < rounds; i++) {
    for (const r of listRuns().runs) await advanceFlowRun(r.runId);
    await cycle(m);
  }
});

test('watcher sandbox: the plain provider gets the configured --sandbox on a start, a capped run\'s continue and a limited run\'s continue', async () => {
  // A red default branch: its fix's flow run starts its build step.
  writeFileSync(red, '');
  const [started, ...more] = await poll([], 1);
  assert.match(started!, new RegExp(`^start --repo .* --sandbox ${SANDBOX}$`));
  assert.deepEqual(more, []);
  // The run's start names the red commit, which makes it a red fix's, and no issue was written for it.
  assert.deepEqual(listRuns().runs.map(redOf), [{ oid: RED, checks: [{ name: 'ci', url: '', lines: [] }] }]);
  assert.ok(!existsSync(join(root, 'issued')));
  rmSync(red);
  rmSync(join(dir, 'runs'), { recursive: true, force: true });

  // A follow-up on #5, whose worker the watcher stopped past its cap, continues in that worker's worktree once the owner raised the cap.
  const capped = { job: 'k5', sessionProvider: 'plain', repo: 'o/a', pr: 5, branch: 'feat/5-x', started: '2026-12-08T23:00:00Z', agent: 'claude', handled: true, outOfTime: true, capped: { metric: 'tokens', cap: 1000 }, caps: { tokens: 1000 }, used: { tokens: 1500 }, outcome: true };
  writeFileSync(join(dir, 'jobs.json'), JSON.stringify([capped]));
  writeFileSync(join(root, 'comments-5'), `${JSON.stringify(capStop)}\n`);
  writeFileSync(join(root, 'events-5'), `${JSON.stringify({ event: 'labeled', label: 'cl:needs-human', at: '2026-12-09T00:00:01Z' })}\n`);
  assert.equal(spawnSync(process.execPath, [WATCHER, 'cap', 'o/a#5', '3000'], { encoding: 'utf8', env: process.env }).status, 0);
  writeFileSync(prs, JSON.stringify([{ number: 5, url: 'https://github.com/o/a/pull/5', title: 'x', author: { login: 'me' }, headRefName: 'feat/5-x', headRefOid: HEAD, baseRefName: 'main', isDraft: false, isCrossRepository: false, labels: [], mergeable: 'MERGEABLE', mergeStateStatus: 'CLEAN', reviewDecision: '', statusCheckRollup: [{ name: 'checks', workflowName: 'ci', status: 'COMPLETED', conclusion: 'SUCCESS' }], updatedAt: '2026-12-09T00:00:00Z' }]));
  const [continued, ...others] = await poll(JSON.parse(readFileSync(join(dir, 'jobs.json'), 'utf8')));
  assert.match(continued!, new RegExp(`^continue k5 --brief-file .* --sandbox ${SANDBOX}$`));
  assert.deepEqual(others, []);
  writeFileSync(prs, '[]');

  // A worker that stopped at its usage limit continues on the next poll.
  const limited = { job: 'old', sessionProvider: 'plain', repo: 'o/a', pr: 7, followUp: true, branch: 'feat/7-x', agent: 'claude', role: { build: { candidates: [{ agent: 'claude', model: 'opus', effort: 'high' }] } }, limited: true, outcome: true, started: new Date().toISOString() };
  assert.deepEqual(await poll([limited]), [`continue old --agent claude --permission-mode auto --model opus --effort high --sandbox ${SANDBOX}`]);
});
