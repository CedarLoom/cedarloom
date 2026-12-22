import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ENTRY = fileURLToPath(new URL('../src/cedarloom.mts', import.meta.url));
const READS = [['status'], ['status', '--full'], ['resources'], ['resources', '--since', '1h'], ['list'], ['logs'], ['sensitive', '{"files":[],"sensitivePaths":[],"ownerPaths":{}}'], ['clones', '[]'], ['actions', '--since', '1h']];

test('a subcommand that only reads loads no module of the poll', () => {
  const root = mkdtempSync(join(tmpdir(), 'entry-loads-'));
  const recorder = join(root, 'recorder.mjs');
  writeFileSync(recorder, `import { appendFileSync } from 'node:fs';
import { registerHooks } from 'node:module';
registerHooks({ load(url, context, next) { appendFileSync(process.env.LOADED, url + '\\n'); return next(url, context); } });
`);
  for (const [i, args] of READS.entries()) {
    const file = join(root, `loaded-${i}`);
    const run = spawnSync(process.execPath, ['--import', pathToFileURL(recorder).href, ENTRY, ...args], { env: { ...process.env, LOADED: file }, encoding: 'utf8' });
    assert.doesNotMatch(run.stderr, /^usage: /, args.join(' '));
    const loaded = readFileSync(file, 'utf8').split('\n').flatMap((url) => url.split('/packages/watcher/src/')[1] ?? []);
    assert.ok(loaded.includes('commands/read.mts'), args.join(' '));
    assert.deepEqual(loaded.filter((name) => name === 'poll.mts' || name.startsWith('poll/')), [], args.join(' '));
  }
});

test('a list with a malformed repository name is refused whole', () => {
  const run = spawnSync(process.execPath, [ENTRY, 'clones', '["o/r","../../x"]'], { encoding: 'utf8' });
  assert.deepEqual([run.status, run.stdout, run.stderr], [2, '', '../../x: must name a repository as owner/repo\n']);
});
