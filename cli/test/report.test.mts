import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { parses, setup } from './fixtures.mts';

test('report: its arguments, and the wrong ones refused', async () => {
  await parses([
    [['report', '7d', '--project', 'x'], { name: 'report', since: '7d', project: 'x', hashProjects: false, json: false }],
    [['report', 'all', '--json'], { name: 'report', since: 'all', hashProjects: false, json: true }],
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
