import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { fakeCcusage, parses, setup } from './fixtures.mts';

test('report: its arguments, and the wrong ones refused', async () => {
  await parses([
    [['report', '7d', '--project', 'x'], { name: 'report', since: '7d', project: 'x', hashProjects: false, json: false }],
    [['report', 'all', '--json'], { name: 'report', since: 'all', hashProjects: false, json: true }],
    [['report', '7d', '--by', 'plugin'], { name: 'report', since: '7d', by: 'plugin', hashProjects: false, json: false }],
    [['report', '--hash-projects', '--hash-projects'], { name: 'report', since: '7d', hashProjects: true, json: false }],
  ], [
    ['report', '3w'], ['report', '--project', '--hash-projects'], ['report', '--json', '--json']
  ]);
});

test('cli: report prints the usage table, and a refused period exits 1 with its message', () => {
  const { home, cli } = setup('{}');
  mkdirSync(join(home, 'claude', 'projects', 'p'), { recursive: true });
  const use = { type: 'assistant', timestamp: new Date().toISOString(), message: { content: [{ type: 'tool_use', id: 't1', name: 'Skill', input: { skill: 'daily' } }] } };
  writeFileSync(join(home, 'claude', 'projects', 'p', 's.jsonl'), `${JSON.stringify(use)}\n`);
  const run = cli.env({ HOME: home, CODEX_HOME: join(home, 'codex') });

  const out = run('report', 'all');
  assert.equal(out.status, 0, out.stderr);
  assert.ok(out.stdout.includes('| skill | daily | Claude Code | 1 | 0 |'), out.stdout);

  const refused = run('report', '--since', '3w');
  assert.equal(refused.status, 1);
  assert.match(refused.stderr, /^scan: --since takes .* not 3w$/m);
});

test('cli: report --json prints data of several megabytes whole', () => {
  const { home, cli } = setup('{}');
  mkdirSync(join(home, 'claude', 'projects', 'p'), { recursive: true });
  // 10,000 tools, a usage row each: past the 1 MiB that a child's buffered output may hold.
  const content = Array.from({ length: 10_000 }, (_, i) => ({ type: 'tool_use', id: `t${i}`, name: `tool_${i}`, input: {} }));
  writeFileSync(join(home, 'claude', 'projects', 'p', 's.jsonl'), `${JSON.stringify({ type: 'assistant', timestamp: new Date().toISOString(), message: { content } })}\n`);
  const out = cli.env({ HOME: home, CODEX_HOME: join(home, 'codex') })('report', 'all', '--json');
  assert.equal(out.status, 0, out.stderr);
  assert.ok(out.stdout.length > 2 ** 20, String(out.stdout.length));
  assert.equal(JSON.parse(out.stdout).scan.usage.length, 10_000);
});

test('cli: report --json prices a session and each row\'s share by ccusage, and says once why a cost is missing', () => {
  const { home, cli } = setup('{}');
  const folder = join(home, 'claude', 'projects', 'p');
  mkdirSync(folder, { recursive: true });
  const turn = (id: string, model: string, input_tokens: number, content: object[]) => `${JSON.stringify({ type: 'assistant', timestamp: '2026-12-01T10:00:00.000Z', message: { id, model, content, usage: { input_tokens, output_tokens: 0, cache_creation_input_tokens: 0, cache_read_input_tokens: 0 } } })}\n`;
  const use = (id: string, name: string) => ({ type: 'tool_use', id, name, input: {} });
  writeFileSync(join(folder, 's1.jsonl'), turn('m1', 'priced', 600, [use('t1', 'Bash'), use('t2', 'Read')]) + turn('m2', 'priced', 200, []) + turn('m3', 'unpriced', 50, [use('t3', 'Grep')]) + turn('m4', 'unpriced', 0, [use('t4', 'Read')]) + turn('m5', 'unpriced', 0, [use('t5', 'Glob')]));
  const session = { sessionId: 's1', modelBreakdowns: [{ modelName: 'priced', cost: 4, inputTokens: 800, outputTokens: 0, cacheCreationTokens: 0, cacheReadTokens: 0 }, { modelName: 'unpriced', cost: 0, inputTokens: 50, outputTokens: 0, cacheCreationTokens: 0, cacheReadTokens: 0, missingPricing: true }] };
  const run = (ccusage: NodeJS.ProcessEnv, ...more: string[]) => {
    const out = cli.env({ HOME: home, ...ccusage })('report', 'all', '--json', '--agent', 'claude', ...more);
    assert.equal(out.status, 0, out.stderr);
    const { scan } = JSON.parse(out.stdout) as { scan: { groups?: { name: string; cost_usd: number | null; unpriced_tokens: number }[]; tokens: { model: string; cost_usd: number | null }[]; usage: { name: string; cost_usd: number | null; estimated: boolean }[] } };
    return { scan, stderr: out.stderr };
  };
  const priced = run(fakeCcusage(home, { claude: [session] }), '--by', 'model');
  assert.deepEqual(priced.scan.tokens.map((r) => [r.model, r.cost_usd]), [['priced', 4], ['unpriced', null]]);
  assert.deepEqual(priced.scan.usage.map((r) => [r.name, r.cost_usd, r.estimated]), [['Bash', 1.5, true], ['Glob', 0, true], ['Grep', null, true], ['Read', 1.5, true]]);
  assert.deepEqual(priced.scan.groups!.map((g) => [g.name, g.cost_usd, g.unpriced_tokens]), [['priced', 4, 0], ['unpriced', null, 50]]);
  assert.equal(priced.stderr.match(/some costs are left out: ccusage has no price for unpriced$/gm)?.length, 1, priced.stderr);

  const missing = run(fakeCcusage(home, null));
  assert.deepEqual(missing.scan.tokens.map((r) => r.cost_usd), [null, null]);
  assert.deepEqual(missing.scan.usage.map((r) => r.cost_usd), [null, null, null, null]);
  assert.equal(missing.stderr.match(/ccusage is not installed/g)?.length, 1, missing.stderr);
});
