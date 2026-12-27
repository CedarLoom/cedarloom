import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import { delimiter, join } from 'node:path';
import { test } from 'node:test';
import { fakeHost, hostAnswer, parses, setup } from './fixtures.mts';

test('tickets: parses its filter and refuses an unknown state', () => parses([
  [['tickets'], { name: 'tickets', repo: null, args: [] }],
  [['tickets', 'o/r', '--state', 'refine', '--state', 'ready', '--json'], { name: 'tickets', repo: 'o/r', args: ['--state', 'refine', '--state', 'ready', '--json'] }],
], [['tickets', 'o/r', '--state', 'open'], ['tickets', 'o/r', '--state'], ['tickets', 'r'], ['tickets', 'o/r', 'o/s']]));

// gh lists one open issue of every repository but o/gone.
function watching(repos: string[], owners: object = {}) {
  const { home, cli } = setup(JSON.stringify({ watch: { owners, repos: Object.fromEntries(repos.map((repo) => [repo, {}])) } })), bin = join(home, 'bin');
  mkdirSync(bin);
  writeFileSync(join(bin, 'gh'), `#!${process.execPath}
const args = process.argv.slice(2), repo = args[args.indexOf('-R') + 1];
if (repo === 'o/gone') { console.error('gh: Not Found'); process.exit(1); }
console.log(JSON.stringify(args[0] === 'issue' ? [{ number: 1, title: 'A widget', state: 'OPEN', body: '', url: 'https://github.com/' + repo + '/issues/1', labels: [{ name: 'cl:deferred' }], assignees: [], createdAt: '', updatedAt: '', closedAt: null }] : []));
`, { mode: 0o755 });
  return { home, cli: cli.env({ PATH: `${bin}${delimiter}${process.env['PATH']}` }) };
}
const ticket = (repo: string) => ({ repo, number: 1, title: 'A widget', url: `https://github.com/${repo}/issues/1`, priority: null, risk: null, held: true, state: 'deferred', reasons: ['it is on hold (cl:deferred)'] });

test('tickets: without a name it lists every watched repository, and --state and --json reach the list', () => {
  const { cli } = watching(['o/r', 'o/s']);
  const all = cli('tickets', '--json');
  assert.equal(all.status, 0, all.stderr);
  assert.deepEqual(JSON.parse(all.stdout), { tickets: [ticket('o/r'), ticket('o/s')] });
  assert.deepEqual(JSON.parse(cli('tickets', 'o/r', '--state', 'ready', '--json').stdout), { tickets: [] });
  assert.equal(cli('tickets', 'o/r').stdout, 'o/r#1 - deferred: A widget\n  it is on hold (cl:deferred)\n');
});

test('tickets --json: a failure prints the error document, and an owner whose repositories are not listed exits 1 with the rest', () => {
  const { cli } = watching(['o/gone']);
  const failed = cli('tickets', 'o/gone', '--json');
  assert.deepEqual([failed.status, failed.stdout], [1, '{"error":{"code":"failed","params":{}}}\n']);
  const part = watching(['o/r'], { me: {} });
  fakeHost(part.home, hostAnswer, { offline: true });
  const out = part.cli('tickets', '--json');
  assert.deepEqual([out.status, JSON.parse(out.stdout)], [1, { tickets: [ticket('o/r')] }]);
});
