import assert from 'node:assert/strict';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { parses, setup } from './fixtures.mts';

test('export: its arguments, and the wrong ones refused', async () => {
  await parses([
    [['export'], { name: 'export', since: '30d', json: false }],
    [['export', '--since', '7d', '--out', 'a b.json'], { name: 'export', since: '7d', json: false, out: 'a b.json' }],
    [['export', '--json'], { name: 'export', since: '30d', json: true }],
  ], [['export', 'x'], ['export', '--out'], ['export', '--json', '--out', 'x.json']]);
});

test('cli: export writes the report --json prints to a new file, and never over an existing one', () => {
  const { home, cli } = setup('{}');
  const file = join(home, 'report.json');
  const out = cli('export', '--out', file);
  assert.equal(out.status, 0, out.stderr);
  assert.ok(out.stdout.includes(`anonymous report: ${file}\n`), out.stdout);
  assert.equal(readFileSync(file, 'utf8'), cli('export', '--json').stdout);

  writeFileSync(file, 'mine');
  const again = cli('export', '--out', file);
  assert.equal(again.status, 1);
  assert.match(again.stderr, /exists: name another file with --out/);
  assert.equal(readFileSync(file, 'utf8'), 'mine');

  const refused = cli('export', '--since', '3w', '--out', join(home, 'none.json'));
  assert.equal(refused.status, 1);
  assert.match(refused.stderr, /--since takes .* not 3w/);
  assert.ok(!existsSync(join(home, 'none.json')));
});

test('cli: export with a user config that is no JSON prints none of its text', () => {
  const { cli } = setup('{"repos": {"acme/zorblat": x}}');
  const out = cli('export', '--json');
  assert.equal(out.status, 1);
  assert.deepEqual(JSON.parse(out.stdout), { error: { code: 'failed', params: {} } });
  assert.match(out.stderr, /cedarloom\.json: not valid JSON/);
  assert.doesNotMatch(out.stderr, /zorblat|acme/);
});
