import assert from 'node:assert/strict';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { fakeCcusage, parses, setup } from './fixtures.mts';

test('tasks: its arguments, and the wrong ones refused', async () => {
  await parses([
    [['tasks'], { name: 'tasks', breakdown: false, local: false, fields: null, args: [] }],
    [['tasks', '--since', '7d', '--json'], { name: 'tasks', breakdown: false, local: false, fields: null, args: ['--since=7d', '--json'] }],
    [['tasks', '--breakdown', '--repo', 'o/r', '--repo', 'o/s', '--risk', 'critical'], { name: 'tasks', breakdown: true, local: false, fields: null, args: ['--repo=o/r', '--repo=o/s', '--risk=critical'] }],
    [['tasks', '--created-by', 'outside', '--built-by', 'cedarloom', '--search', 'export'], { name: 'tasks', breakdown: false, local: false, fields: null, args: ['--created-by=outside', '--built-by=cedarloom', '--search=export'] }],
    [['tasks', '--search', '-retry'], { name: 'tasks', breakdown: false, local: false, fields: null, args: ['--search=-retry'] }],
    [['tasks', '--json', '--local', '--fields', 'repo,jobs.kind'], { name: 'tasks', breakdown: false, local: true, fields: ['repo', 'jobs.kind'], args: ['--json'] }],
  ], [
    ['tasks', '--fields', 'repo'], ['tasks', '--breakdown', '--json', '--fields', 'repo'], ['tasks', '--since'], ['tasks', '--yaml'], ['tasks', '--since=7d'], ['tasks', '--breakdown', '--breakdown'], ['tasks', '--repo']
  ]);
});

test('cli: tasks prints the watcher\'s task records, and a refused --since exits 1 with its message', () => {
  const { home, cli } = setup('{}');
  mkdirSync(join(home, 'state', 'cedarloom', 'watcher'), { recursive: true });
  writeFileSync(join(home, 'state', 'cedarloom', 'watcher', 'tasks.jsonl'), `${JSON.stringify({ event: 'queued', at: '2026-12-01T09:00:00.000Z', repo: 'o/r', issue: 5, pr: null })}\n`);
  const out = cli('tasks', '--json');
  assert.equal(out.status, 0, out.stderr);
  assert.deepEqual(JSON.parse(out.stdout).map((t: { repo: unknown; issue: unknown; outcome: unknown; phases: { queued: unknown } }) => [t.repo, t.issue, t.outcome, t.phases.queued]), [['o/r', 5, null, { start: '2026-12-01T09:00:00.000Z', end: null }]]);
  // Another repository's tasks only, and the breakdown of the picked ones.
  assert.deepEqual(JSON.parse(cli('tasks', '--json', '--repo', 'o/other').stdout), []);
  const spent = cli('tasks', '--breakdown', '--json', '--repo', 'o/r');
  assert.equal(spent.status, 0, spent.stderr);
  // No worker had the task yet.
  assert.deepEqual([JSON.parse(spent.stdout).tasks, JSON.parse(spent.stdout).unread], [0, 0]);
  const refused = cli('tasks', '--since', '3w');
  assert.equal(refused.status, 1);
  assert.match(refused.stderr, /^tasks: --since takes .* not 3w$/m);
  // A filter's unknown value names the known ones, in both reads.
  for (const more of [[], ['--breakdown']]) {
    const unknown = cli('tasks', ...more, '--created-by', 'nobody');
    assert.equal(unknown.status, 1);
    assert.match(unknown.stderr, /--created-by takes team, outside, bots, unknown, not nobody$/m);
  }
  assert.equal(JSON.parse(cli('tasks', '--json', '--created-by', 'unknown').stdout).length, 1);
  assert.deepEqual(JSON.parse(cli('tasks', '--json', '--created-by', 'team').stdout), []);
});

test('cli: tasks --json gives each job and task its cost: its own session\'s, a reviewer\'s at the average of its model', () => {
  const { home, cli } = setup('{}');
  mkdirSync(join(home, 'state', 'cedarloom', 'watcher'), { recursive: true });
  const row = (agent: string, model: string, reviewer: boolean, input_tokens: number) => ({ agent, model, account: null, subagent: false, reviewer, input_tokens, output_tokens: 0, cache_creation_input_tokens: 0, cache_read_input_tokens: 0 });
  const ended = (issue: number, tokens: object[]) => ({ event: 'ended', at: '2026-12-01T10:00:00.000Z', repo: 'o/r', issue, pr: null, job: `j${issue}`, kind: 'build', start: '2026-12-01T09:00:00.000Z', exitAt: null, active: 1, waits: {}, ownerWaits: [], outcome: 'failed', sessionProvider: 'plain', agent: 'claude', model: null, effort: null, sessions: [`s${issue}`], calls: null, tokens });
  writeFileSync(join(home, 'state', 'cedarloom', 'watcher', 'tasks.jsonl'), [ended(5, [row('claude', 'opus', false, 100), row('antigravity', 'gemini-high', true, 30)]), ended(6, [row('claude', 'new', false, 10)])].map((e) => `${JSON.stringify(e)}\n`).join(''));
  const session = (sessionId: string, modelName: string, cost: number, inputTokens: number) => ({ sessionId, modelBreakdowns: [{ modelName, cost, inputTokens }] });
  const out = cli.env(fakeCcusage(home, { claude: [session('s5', 'opus', 2, 200), session('other', 'opus', 90, 100)], antigravity: [session('r', 'gemini', 1, 10)] }))('tasks', '--json');
  assert.equal(out.status, 0, out.stderr);
  // 100 tokens at 2 / 200 and 30 at 1 / 10; no session ran on the model new.
  assert.deepEqual(JSON.parse(out.stdout).map((t: { issue: number; cost_usd: unknown; jobs: { cost_usd: unknown }[] }) => [t.issue, t.cost_usd, t.jobs.map((j) => j.cost_usd)]), [[5, 4, [4]], [6, null, [null]]]);
  // Each cost is worked out once: another price of the session changes nothing, and measures --cost reads the same ones.
  const again = cli.env(fakeCcusage(home, { claude: [session('s5', 'opus', 9, 9)] }));
  assert.deepEqual(JSON.parse(again('tasks', '--json').stdout).map((t: { cost_usd: unknown }) => t.cost_usd), [4, null]);
  const measured = again('measures', '--cost', '--json');
  assert.equal(measured.status, 0, measured.stderr);
  assert.equal(JSON.parse(measured.stdout).weeks.length, 8);
  // An hour later the job without a price is priced again.
  const file = join(home, 'state', 'cedarloom', 'watcher', 'job-costs.json');
  writeFileSync(file, JSON.stringify({ ...JSON.parse(readFileSync(file, 'utf8')), at: 1, asked: Date.now() }));
  const newer = cli.env(fakeCcusage(home, { claude: [session('s5', 'opus', 9, 9), session('s6', 'new', 3, 10)] }));
  assert.deepEqual(JSON.parse(newer('tasks', '--json', '--local').stdout).map((t: { cost_usd: unknown }) => t.cost_usd), [4, null], '--local waits for no pricing');
  assert.deepEqual(JSON.parse(newer('tasks', '--json').stdout).map((t: { cost_usd: unknown }) => t.cost_usd), [4, 3]);
  // --fields keeps the named fields alone, also those of each item of a list.
  const picked = cli('tasks', '--json', '--local', '--fields', 'issue,none,phases.build.start,jobs.kind,jobs.tokens.model');
  assert.equal(picked.stdout, `${JSON.stringify([
    { issue: 5, phases: { build: { start: '2026-12-01T09:00:00.000Z' } }, jobs: [{ kind: 'build', tokens: [{ model: 'opus' }, { model: 'gemini-high' }] }] },
    { issue: 6, phases: { build: { start: '2026-12-01T09:00:00.000Z' } }, jobs: [{ kind: 'build', tokens: [{ model: 'new' }] }] },
  ])}\n`, picked.stderr);
});
