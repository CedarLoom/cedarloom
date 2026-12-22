import assert from 'node:assert/strict';
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import { chmodSync, closeSync, cpSync, existsSync, fchmodSync, fstatSync, lstatSync, mkdirSync, mkdtempSync, openSync, readdirSync, readFileSync, realpathSync, rmSync, statSync, symlinkSync, utimesSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { delimiter, dirname, join, relative, resolve } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { edit, parse } from '../src/command.mts';
import { inProgress } from '../src/cedarloom.mts';
import { mergeRun, WATCHER_CODE } from '../src/todo.mts';
import { ownerOnly } from '@cedarloom/watcher/merge-checks';
import { OWNER_ONLY, OWNER_ONLY_NAMES } from '@cedarloom/config/policy';
import { codexPlugin, fakeHost, released, setup } from './fixtures.mts';
import { stopAfter } from '../../packages/shared/test/leftovers.mts';
import { copyPlugin } from '../../packages/shared/test/bundled.mts';

const CLI = fileURLToPath(new URL('../src/cedarloom.mts', import.meta.url));
const PLUGINS = fileURLToPath(new URL('../../plugins/', import.meta.url));
// The installed plugin's version in the fixtures: the command's own, which it requires.
const VERSION = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')).version;

// The polled entry's built-in owner-only kinds, each asking.
const OWNED = Object.fromEntries(['ciPaths', 'hookPaths', 'gatePaths', 'trustPaths', 'providerPaths', 'supplyChainPaths'].map((kind) => [kind, { level: 'always', allow: [], block: [] }]));

test('config set: each key the schema allows in a repository\'s section ends a repository name that holds dots', () => {
  const schema = JSON.parse(execFileSync(process.execPath, [join(PLUGINS, 'cedarloom', 'hooks', 'config.mts'), '--schema'], { encoding: 'utf8', maxBuffer: 2 ** 26 }));
  const [, section] = Object.entries(schema.properties.repos.patternProperties).find(([name]) => name !== '^//');
  const keys = Object.keys(section.properties);
  assert.ok(keys.includes('reviewSpecs') && keys.includes('decisions'));
  assert.deepEqual(keys.map((key) => parse(['config', 'set', `repos.o/site.github.io.${key}`, 'null']).key), keys.map((key) => ['repos', 'o/site.github.io', key]));
});

test('cli: each command parses to its arguments, and a wrong one is refused', () => {
  for (const [argv, command] of [
    [['start'], { name: 'start', debug: false }],
    [['start', '--debug'], { name: 'start', debug: true }],
    [['--help'], { name: 'help' }],
    [['pause', 'o/r'], { name: 'pause', repo: 'o/r' }],
    [['merge', 'off', 'o/r.js'], { name: 'merge', on: false, repo: 'o/r.js' }],
    [['merge'], { name: 'merge steps' }],
    [['watch', 'add', 'acme'], { name: 'watch add', target: 'acme' }],
    [['watch', 'add', 'acme/site'], { name: 'watch add', target: 'acme/site' }],
    [['watch', 'add', 'acme/site', 'src/site'], { name: 'watch add', target: 'acme/site', path: resolve('src/site') }],
    [['watch', 'remove', 'acme/site'], { name: 'watch remove', target: 'acme/site' }],
    [['watch', 'list', '--json'], { name: 'watch list', json: true }],
    [['config', 'show'], { name: 'config show', json: false }],
    [['config', 'show', '--json'], { name: 'config show', json: true }],
    [['capabilities', '--json'], { name: 'capabilities' }],
    [['capabilities', '--help'], { name: 'help' }],
    [['doctor'], { name: 'doctor', json: false }],
    [['doctor', '--json'], { name: 'doctor', json: true }],
    [['report', '7d', '--project', 'x'], { name: 'report', since: '7d', project: 'x', hashProjects: false, json: false }],
    [['report', 'all', '--json'], { name: 'report', since: 'all', hashProjects: false, json: true }],
    [['lint'], { name: 'lint', path: process.cwd(), json: false }],
    [['lint', '--json', 'repo'], { name: 'lint', path: resolve('repo'), json: true }],
    [['setup'], { name: 'setup', path: process.cwd(), yes: false }],
    [['setup', '--yes', 'repo'], { name: 'setup', path: resolve('repo'), yes: true }],
    [['setup', '--agents', 'codex,agy'], { name: 'setup', path: process.cwd(), yes: false, agents: ['codex', 'agy'] }],
    [['setup', 'repo', '--yes', '--agents', 'claude'], { name: 'setup', path: resolve('repo'), yes: true, agents: ['claude'] }],
    [['setup', '--plan', 'plan.json', '--agents', 'claude'], { name: 'setup', path: process.cwd(), yes: false, agents: ['claude'], plan: resolve('plan.json') }],
    [['setup', '--apply', 'plan.json'], { name: 'setup', path: process.cwd(), yes: false, apply: resolve('plan.json') }],
    [['todo', '--script', 'todo.sh'], { name: 'todo', json: false, refresh: false, script: resolve('todo.sh') }],
    [['todo', '--refresh', '--json'], { name: 'todo', json: true, refresh: true }],
    [['todo', '--script', 'todo.sh', '--refresh'], { name: 'todo', json: false, refresh: true, script: resolve('todo.sh') }],
    [['status', '--json'], { name: 'status', json: true }],
    [['gate', 'approve', 'o/r#5', '--reason', '-1 point'], { name: 'gate', args: ['approve', 'o/r#5', '--reason=-1 point'] }],
    [['bench', 'run', '--k', '3'], { name: 'bench run', args: ['--k', '3'] }],
    [['report', '--hash-projects', '--hash-projects'], { name: 'report', since: '7d', hashProjects: true, json: false }],
    [['logs'], { name: 'logs', follow: false, lines: 50 }],
    [['logs', '-n', '5', '-f'], { name: 'logs', follow: true, lines: 5 }],
    [['logs', '--json', '--level', 'warn'], { name: 'logs json', args: ['--level', 'warn', '-n', '50'] }],
    [['logs', '--json', '--since', '7d', '--level', 'warn'], { name: 'logs json', args: ['--since', '7d', '--level', 'warn', '-n', '50'] }],
    [['config', 'set', 'maxWorkers', '2'], { name: 'config set', scope: 'user', key: ['maxWorkers'], value: 2 }],
    [['config', 'set', 'watch.cleanupTime', '04:30'], { name: 'config set', scope: 'user', key: ['watch', 'cleanupTime'], value: '04:30' }],
    [['config', 'set', 'session', 'null'], { name: 'config set', scope: 'user', key: ['session'], value: null }],
    [['config', 'set', '--scope', 'project', 'features.scores', 'true'], { name: 'config set', scope: 'project', key: ['features', 'scores'], value: true }],
    [['config', 'set', 'repos.CedarLoom/cedarloom.github.io.alerts', 'true'], { name: 'config set', scope: 'user', key: ['repos', 'CedarLoom/cedarloom.github.io', 'alerts'], value: true }],
    [['config', 'set', 'repos.o/site.github.io.dispatchWorkflows', '["snapshots.yml"]'], { name: 'config set', scope: 'user', key: ['repos', 'o/site.github.io', 'dispatchWorkflows'], value: ['snapshots.yml'] }],
    [['config', 'set', 'repos.o/site.rules.extra', '"/home/me/rules.md"'], { name: 'config set', scope: 'user', key: ['repos', 'o/site', 'rules', 'extra'], value: '/home/me/rules.md' }],
    [['list', '--json'], { name: 'list', json: true }],
    [['cap', 'o/r#5', 'x2'], { name: 'cap', task: 'o/r#5', value: 'x2' }],
    [['cap', 'o/r#5', '250000'], { name: 'cap', task: 'o/r#5', value: '250000' }],
    [['cap', 'PROJ-42', 'x2'], { name: 'cap', task: 'PROJ-42', value: 'x2' }],
    [['take', 'o/r#5'], { name: 'take', task: 'o/r#5', json: false, open: false }],
    [['take', 'o/r#5', '--open', '--json'], { name: 'take', task: 'o/r#5', json: true, open: true }],
    [['handback', 'o/r#5'], { name: 'handback', task: 'o/r#5', push: false, discard: false, json: false }],
    [['handback', 'o/r#5', '--summary', 'kept the parser', '--push', '--json'], { name: 'handback', task: 'o/r#5', push: true, discard: false, json: true, summary: 'kept the parser' }],
    [['handback', 'o/r#5', '--discard'], { name: 'handback', task: 'o/r#5', push: false, discard: true, json: false }],
    [['handback', 'o/r#5', '--stage', 'review'], { name: 'handback', task: 'o/r#5', push: false, discard: false, json: false, stage: 'review' }],
    [['gate', 'approve', 'o/r#5'], { name: 'gate', args: ['approve', 'o/r#5'] }],
    [['gate', 'reject', 'o/r#5', '--head', 'abc', '--reason', 'not this one', '--json'], { name: 'gate', args: ['reject', 'o/r#5', '--head=abc', '--reason=not this one'], json: true }],
    [['ready', 'o/r#5'], { name: 'ready', issue: 'o/r#5' }],
    [['hold', 'o/r#5'], { name: 'hold', issue: 'o/r#5' }],
    [['release', 'o/r#5'], { name: 'release', issue: 'o/r#5' }],
    [['answer', 'o/r#5', 'b'], { name: 'answer', target: 'o/r#5', letter: 'B' }],
    [['answer', 'o/r#5', 'A', 'go ahead'], { name: 'answer', target: 'o/r#5', letter: 'A', text: 'go ahead' }],
    [['answer', 'o/r#5', 'c', '--question', '7000000001'], { name: 'answer', target: 'o/r#5', letter: 'C', question: '7000000001' }],
    [['answer', '--question', 'IC_1', 'o/r#5', 'd', 'note'], { name: 'answer', target: 'o/r#5', letter: 'D', text: 'note', question: 'IC_1' }],
    [['answer', 'o/r#5', 'B', '--', '- start'], { name: 'answer', target: 'o/r#5', letter: 'B', text: '- start' }],
    [['ready-check', 'body.md'], { name: 'ready-check', file: resolve('body.md'), redFirst: false }],
    [['ready-check', 'body.md', '--red-first'], { name: 'ready-check', file: resolve('body.md'), redFirst: true }],
    [['ready-check', '--red-first', 'body.md'], { name: 'ready-check', file: resolve('body.md'), redFirst: true }],
    [['ready-check', '--help'], { name: 'help' }],
    [['issue', 'new', 'o/r', 'issue.md'], { name: 'issue new', repo: 'o/r', file: resolve('issue.md') }],
    [['issue', 'view', 'o/r#5', '--json'], { name: 'issue', args: ['view', 'o/r#5', '--json'] }],
    [['issue', 'edit', 'ENG-5', '--title', 'New', '--add-label', 'bug'], { name: 'issue', args: ['edit', 'ENG-5', '--title', 'New', '--add-label', 'bug'] }],
    [['issue', 'split', 'o/r#5', 'a.md', 'b.md', '--chain'], { name: 'issue', args: ['split', 'o/r#5', 'a.md', 'b.md', '--chain'] }],
    [['issue', 'block', 'o/r#5', 'o/r#4', '--remove'], { name: 'issue', args: ['block', 'o/r#5', 'o/r#4', '--remove'] }],
    [['kaizen', 'improve', '--help'], { name: 'kaizen improve', args: ['--help'] }],
    [['kaizen', 'improve', 'read', '--since', '7d'], { name: 'kaizen improve', args: ['read', '--since', '7d'] }],
    [['queue'], { name: 'queue', json: false }],
    [['attention', 'list'], { name: 'attention', verb: 'list', ids: [], json: false }],
    [['attention', 'resolve', 'task-gave-up:o/r#5', '--json', 'mishap:slow-ci'], { name: 'attention', verb: 'resolve', ids: ['task-gave-up:o/r#5', 'mishap:slow-ci'], json: true }],
    [['tasks'], { name: 'tasks', args: [] }],
    [['mishaps', '--json'], { name: 'mishaps', json: true }],
    [['tasks', '--since', '7d', '--json'], { name: 'tasks', args: ['--since', '7d', '--json'] }],
    [['queue', '--json'], { name: 'queue', json: true }],
    [['queue', 'add', 'o/r#12'], { name: 'queue add', issue: 'o/r#12' }],
    [['batch'], { name: 'batch', json: false }],
    [['batch', '--json'], { name: 'batch', json: true }],
    [['batch', 'start', 'o/r#1', 'o/r#2'], { name: 'batch start', issues: ['o/r#1', 'o/r#2'] }],
    [['batch', 'drop', 'o/r#1'], { name: 'batch drop', issue: 'o/r#1' }],
    [['queue', 'move', 'o/r#12', '1'], { name: 'queue move', issue: 'o/r#12', position: 1 }],
    [['config', 'set', 'watch.owners.CedarLoom.repos.CedarLoom/cedarloom.github.io.priority', 'high'], { name: 'config set', scope: 'user', key: ['watch', 'owners', 'CedarLoom', 'repos', 'CedarLoom/cedarloom.github.io', 'priority'], value: 'high' }],
    [['config', 'set', 'watch.repos.o/site.priority.io.path', '/srv/site'], { name: 'config set', scope: 'user', key: ['watch', 'repos', 'o/site.priority.io', 'path'], value: '/srv/site' }],
    [['config', 'set', 'watch.repos.o/site.github.io.enabled', 'false'], { name: 'config set', scope: 'user', key: ['watch', 'repos', 'o/site.github.io', 'enabled'], value: false }],
    [['ext', 'add', 'https://example.com/ext.git'], { name: 'ext', args: ['add', 'https://example.com/ext.git'] }],
    [['ext', 'add', 'sample-ext'], { name: 'ext', args: ['add', 'sample-ext'] }],
    [['ext', 'add', 'https://example.com/ext.git', '--commit', 'a'.repeat(40)], { name: 'ext', args: ['add', 'https://example.com/ext.git', '--commit', 'a'.repeat(40)] }],
    [['ext', 'list'], { name: 'ext', args: ['list'] }],
    [['ext', 'list', '--json'], { name: 'ext', args: ['list', '--json'] }],
    [['ext', 'list', '--catalog'], { name: 'ext', args: ['list', '--catalog'] }],
    [['ext', 'list', '--catalog', '--json'], { name: 'ext', args: ['list', '--catalog', '--json'] }],
    [['ext', 'approve', 'sample-ext'], { name: 'ext', args: ['approve', 'sample-ext'] }],
    [['ext', 'approve', '--yes', 'sample-ext'], { name: 'ext', args: ['approve', '--yes', 'sample-ext'] }],
    [['ext', 'approve', 'sample-ext', '--confirm', 'sample-ext'], { name: 'ext', args: ['approve', 'sample-ext', '--confirm', 'sample-ext'] }],
    [['ext', 'update', 'sample-ext'], { name: 'ext', args: ['update', 'sample-ext'] }],
    [['ext', 'update', '--commit', 'a'.repeat(40), 'sample-ext'], { name: 'ext', args: ['update', '--commit', 'a'.repeat(40), 'sample-ext'] }],
    [['ext', 'set', 'sample-ext', 'interval', '30'], { name: 'ext', args: ['set', 'sample-ext', 'interval', '30'] }],
    [['ext', 'set', 'sample-ext', 'offset', '-5'], { name: 'ext', args: ['set', 'sample-ext', 'offset', '-5'] }],
    [['ext', 'revoke', 'sample-ext', 'refresh'], { name: 'ext', args: ['revoke', 'sample-ext', 'refresh'] }],
    [['ext', 'run', 'sample-ext', 'status'], { name: 'ext', args: ['run', 'sample-ext', 'status'] }],
    [['ext', 'run', 'sample-ext', 'status', '--json'], { name: 'ext', args: ['run', 'sample-ext', 'status', '--json'] }],
    [['ext', 'run', '--json', 'sample-ext', 'status'], { name: 'ext', args: ['run', 'sample-ext', 'status', '--json'] }],
    [['ext', 'run', 'sample-ext', 'set-limit', '--input', '{"account":1,"percent":80}'], { name: 'ext', args: ['run', 'sample-ext', 'set-limit', '--input={"account":1,"percent":80}'] }],
    [['ext', 'run', 'sample-ext', 'set-limit', '--input', '-5', '--json'], { name: 'ext', args: ['run', 'sample-ext', 'set-limit', '--input=-5', '--json'] }],
    [['ext', 'run', 'sample-ext', 'set-limit', '--row', '"2"', '--input', '80'], { name: 'ext', args: ['run', 'sample-ext', 'set-limit', '--row="2"', '--input=80'] }],
    [['ext', 'view', 'sample-ext', 'overview', '--json'], { name: 'ext', args: ['view', 'sample-ext', 'overview', '--json'] }],
    [['ext', 'remove', 'sample-ext'], { name: 'ext', args: ['remove', 'sample-ext'] }],
  ]) assert.deepEqual(parse(argv), command, argv.join(' '));
  for (const argv of [[], ['begin'], ['handback', 'o/r#5', '--summary'], ['handback', 'o/r#5', '--push', '--push'], ['handback', 'o/r#5', '--summary', 'a', '--summary', 'b'], ['handback', 'o/r#5', '--force'], ['logs', '-f', '--json'], ['logs', '--json', '--json'], ['logs', '--level', 'warn'], ['start', 'now'], ['pause'], ['pause', 'acme'], ['pause', 'o/r.git'], ['merge', 'yes', 'o/r'], ['watch', 'remove', 'o/r', 'path'], ['watch', 'list', 'acme'], ['config', 'set', 'a..b', '1'], ['config', 'set', '__proto__.maxWorkers', '1'], ['config', 'set', 'merge'], ['config', 'set', '--scope', 'team', 'merge', 'true'], ['config', 'set', '--scope', 'local', 'merge'], ['config', 'set', '--scope'], ['watch', 'add', 'o/r', ''], ['logs', '-n'], ['logs', '-n', '-5'], ['logs', '-x'], ['doctor', '--yaml'], ['doctor', '--json', '--json'], ['todo', '--script'], ['todo', '--json', '--script', 'f'], ['todo', '--refresh', '--refresh'], ['todo', '--check', 'merge', 'o/r#1', '--refresh'], ['report', '3w'], ['report', '--project', '--hash-projects'], ['report', '--json', '--json'], ['queue', 'add', 'o/r'], ['attention'], ['attention', 'list', 'mishap:a'], ['attention', 'seen'], ['attention', 'seen', '-x'], ['attention', 'seen', 'mishap:a b'], ['attention', 'dismiss', 'mishap:a'], ['attention', 'seen', 'mishap:a', '--json', '--json'], ['queue', 'move', 'o/r#1'], ['queue', 'add', 'o/r#1', '0'], ['queue', 'list'], ['tasks', '--since'], ['tasks', '--yaml'], ['lint', 'a', 'b'], ['lint', '--yaml'], ['lint', '--json', '--json'], ['lint', ''], ['setup', 'a', 'b'], ['setup', '--yes', '--yes'], ['setup', '-y'], ['setup', '--agents'], ['setup', '--agents', 'claude,vim'], ['setup', '--agents', 'claude', '--agents', 'codex'], ['setup', '--apply', 'p.json', '--yes'], ['setup', '--apply', 'p.json', 'repo'], ['setup', '--plan'], ['list', '--yaml'], ['cap', 'o/r#5'], ['cap', 'o/r', '1000'], ['cap', 'o/r#5', 'x3'], ['cap', 'o/r#5', '0'], ['take', 'o/r'], ['take', 'o/r#5', 'x'], ['release'], ['gate'], ['gate', 'approve'], ['gate', 'merge', 'o/r#5'], ['gate', 'approve', 'o/r'], ['gate', 'approve', 'o/r#5', 'x'], ['gate', 'approve', 'o/r#5', '--head'], ['gate', 'approve', 'o/r#5', '--reason', 'a', '--reason', 'b'], ['ready'], ['ready', 'o/r'], ['ready', 'o/r#5', 'x'], ['answer'], ['answer', 'o/r#5'], ['answer', 'o/r', 'A'], ['answer', 'o/r#5', 'E'], ['answer', 'o/r#5', 'AB'], ['answer', 'o/r#5', 'A', '--dry-run'], ['answer', 'o/r#5', 'A', '--question'], ['answer', 'o/r#5', 'A', '--question', '--dry-run'], ['answer', 'o/r#5', 'A', '--question', '1', '--question', '2'], ['answer', 'o/r#5', 'A', 'one', 'two'], ['ready-check'], ['ready-check', '--red-first'], ['ready-check', 'a.md', 'b.md'], ['ready-check', 'a.md', '--red-first', '--red-first'], ['issue', 'new', 'o/r'], ['issue', 'new', 'o/r#5', 'f'], ['issue', 'add', 'o/r', 'f'], ['issue', 'new', 'o/r', 'f', 'g'], ['issue', 'view'], ['issue', 'edit'], ['issue', 'split'], ['issue', 'block'], ['kaizen'], ['kaizen', 'measures'], ['kaizen', 'improve'], ['kaizen', 'improve', 'unknown'], ['capabilities'], ['capabilities', '--yaml'], ['capabilities', '--json', '--json'], ['ext'], ['ext', 'add'], ['ext', 'add', 'https://example.com/e', '--commit'], ['ext', 'list', '--yaml'], ['ext', 'list', '--catalog', '--catalog'], ['ext', 'approve'], ['ext', 'approve', 'a', '--yes', '--confirm', 'a'], ['ext', 'approve', 'a', '--yes', '--yes'], ['ext', 'approve', 'a', '--confirm'], ['ext', 'approve', 'a', '--confirm', '-x'], ['ext', 'update'], ['ext', 'update', 'a', '--commit'], ['ext', 'set'], ['ext', 'set', 'a', 'k'], ['ext', 'set', '-a', 'k', '1'], ['ext', 'set', 'a', '-k', '1'], ['ext', 'set', 'a', 'k', '1', '2'], ['ext', 'run'], ['ext', 'run', 'a'], ['ext', 'run', 'a', 'b', 'c'], ['ext', 'run', 'a', 'b', '--json', '--json'], ['ext', 'run', 'a', 'b', '--input'], ['ext', 'run', 'a', 'b', '--input', '{}', '--input', '{}'], ['ext', 'run', 'a', 'b', '--row'], ['ext', 'run', 'a', 'b', '--row', '1', '--row', '2'], ['ext', 'run', 'a', 'b', '--yaml'], ['ext', 'view', 'a'], ['ext', 'view', 'a', 'b', 'c'], ['ext', 'view', 'a', 'b', '--json', '--json'], ['ext', 'view', 'a', '-b'], ['ext', 'remove'], ['ext', 'remove', 'a', 'b'], ['status', '--json=1'], ['logs', '-fn', '5'], ['bench', 'run', '-k', '3'], ['tasks', '--since=7d'], ['doctor', '--', '--json'], ['list', '--__proto__'], ['ext', 'revoke', 'a'], ['ext', 'revoke', 'a', '-b']]) {
    assert.throws(() => parse(argv), Error, argv.join(' '));
  }
});

test('cli: config set writes only what the loader accepts, and names the user config in a refusal', () => {
  const user = '{\n  "maxWorkers": 2\n}\n';
  const { file, cli } = setup(user);
  const refused = cli('config', 'set', 'maxWorkers', '0');
  assert.equal(refused.status, 1);
  assert.ok(refused.stderr.includes(file), refused.stderr);
  assert.equal(readFileSync(file, 'utf8'), user);

  const set = cli('config', 'set', 'watch.cleanupTime', '04:30');
  assert.equal(set.status, 0, set.stderr);
  assert.equal(cli('pause', 'acme/site').status, 0);
  assert.deepEqual(JSON.parse(readFileSync(file, 'utf8')), { maxWorkers: 2, watch: { cleanupTime: '04:30', paused: ['acme/site'] } });
});

test('cli: config set keeps the file it replaces as cedarloom.json.bak with its mode, writes the new file with that mode, a new file private in a private folder and without backup, and a refused set writes none', () => {
  const { file, cli } = setup('{}\n');
  rmSync(dirname(file), { recursive: true });
  const first = cli('config', 'set', 'maxWorkers', '2');
  assert.equal(first.status, 0, first.stderr);
  assert.equal(statSync(dirname(file)).mode & 0o777, 0o700);
  assert.equal(existsSync(`${file}.bak`), false);
  // One descriptor reads the new file's mode and text, and sets the mode the next set keeps.
  const fd = openSync(file, 'r');
  let replaced;
  try {
    assert.equal(fstatSync(fd).mode & 0o777, 0o600);
    fchmodSync(fd, 0o604);
    replaced = readFileSync(fd, 'utf8');
  } finally {
    closeSync(fd);
  }
  const second = cli('config', 'set', 'maxWorkers', '3');
  assert.equal(second.status, 0, second.stderr);
  assert.ok(second.stdout.includes(`${realpathSync(file)}.bak`), second.stdout);
  assert.equal(readFileSync(`${file}.bak`, 'utf8'), replaced);
  assert.equal(statSync(`${file}.bak`).mode & 0o777, 0o604);
  assert.equal(statSync(file).mode & 0o777, 0o604);
  assert.equal(cli('config', 'set', 'maxWorkers', '0').status, 1);
  assert.equal(readFileSync(`${file}.bak`, 'utf8'), replaced);
  assert.deepEqual(readdirSync(dirname(file)).sort(), ['cedarloom.json', 'cedarloom.json.bak']);
});

test('cli: config set null removes a repository key the loader no longer names, from the entry of a dotted name', () => {
  const { file, cli } = setup('{"repos":{"o/site.github.io":{"oldKey":["a.md"],"merge":true}}}\n');
  const removed = cli('config', 'set', 'repos.o/site.github.io.oldKey', 'null');
  assert.equal(removed.status, 0, removed.stderr);
  assert.deepEqual(JSON.parse(readFileSync(file, 'utf8')), { repos: { 'o/site.github.io': { merge: true } } });
});

// A git repository whose origin is Acme/Site on GitHub, and config set run in it.
function inRepository(env) {
  const folder = realpathSync(mkdtempSync(join(tmpdir(), 'cli-repo-')));
  for (const args of [['init', '--quiet'], ['remote', 'add', 'origin', 'https://github.com/Acme/Site.git']]) assert.equal(spawnSync('git', ['-C', folder, ...args]).status, 0);
  return { folder, project: join(folder, 'cedarloom.json'), set: (...args) => spawnSync(process.execPath, [CLI, 'config', 'set', ...args], { cwd: folder, env, encoding: 'utf8' }) };
}

test('cli: config set removes a refused key from a refused config, inside its repository too, and writes nothing that repairs nothing', () => {
  const ready = { flow: { triggers: { ready: { enabled: false } } } };
  const { env, file } = setup(JSON.stringify({ ...ready, repos: { 'Acme/Site': ready } }));
  const { set } = inRepository(env);
  const other = set('--scope', 'local', 'merge', 'true');
  assert.equal(other.status, 1);
  assert.match(other.stderr, /^not written: /);
  const local = set('--scope', 'local', 'flow.triggers.ready', 'null');
  assert.equal(local.status, 0, local.stderr);
  assert.deepEqual(JSON.parse(readFileSync(file, 'utf8')).repos['Acme/Site'].flow.triggers, {});
  const user = set('flow.triggers.ready', 'null');
  assert.equal(user.status, 0, user.stderr);
  assert.deepEqual(JSON.parse(readFileSync(file, 'utf8')).flow.triggers, {});
});

test('cli: update names the refused keys of repos entries last, though the config outside them is accepted', () => {
  const { home, cli } = setup(JSON.stringify({ repos: { 'o/r': { flow: { triggers: { ready: { enabled: false } } } } } }));
  writeFileSync(join(home, 'claude', 'plugins', 'installed_plugins.json'), JSON.stringify({ version: 2, plugins: { 'cedarloom@cedarloom': [{ scope: 'user', installPath: join(PLUGINS, 'cedarloom'), version: VERSION }] } }));
  const bin = join(home, 'bin');
  mkdirSync(bin);
  writeFileSync(join(bin, 'claude'), '#!/bin/sh\n', { mode: 0o755 });
  writeFileSync(join(bin, 'npm'), `#!/bin/sh\nif [ "$1" = view ]; then echo '${VERSION}'; fi\n`, { mode: 0o755 });
  const out = cli.env({ PATH: `${bin}:/usr/bin:/bin` })('update');
  assert.equal(out.status, 1, out.stderr);
  assert.match(out.stderr, /repos\["o\/r"\]\.flow\.triggers\.ready\./);
});

test('cli: config schema matches config set: each key and feature takes a value of its form exactly in the scopes it names, and a project config only turns an on-only feature on', async () => {
  const { cli } = setup('{}');
  const schema = JSON.parse(cli('config', 'schema', '--json').stdout);
  const resolved = (form) => (form.$ref ? resolved(form.$ref.slice(2).split('/').reduce((o, k) => o[k], schema)) : form);
  const sample = (given) => {
    const form = resolved(given);
    if (form.default !== undefined) return form.default;
    if (form.enum) return form.enum[0];
    if (form.anyOf) return sample(form.anyOf[0]);
    // An object holds its required properties, each of its own form.
    return { object: Object.fromEntries((form.required ?? []).map((k) => [k, sample(form.properties[k])])), array: Array.from({ length: form.minItems ?? 0 }, () => sample(form.items)), string: 'x', boolean: false, integer: form.minimum }[form.type];
  };
  const SCOPES = ['user', 'owner', 'local', 'project'];
  // sandboxDomains holds only a worker under sandbox srt, and sandboxNetwork one under a container sandbox: each user case runs with that
  // sandbox set. The local and project cases run with no user config, refused as user-only.
  const NEEDS = { sandboxDomains: { value: ['example.com'], user: '{"sandbox":"srt"}\n' }, sandboxNetwork: { value: 'none', user: '{"sandbox":"podman"}\n' } };
  const cases = [
    ...Object.entries(schema.properties).filter(([key]) => !NEEDS[key]).flatMap(([key, form]) => SCOPES.map((scope) => ({ key, scope, value: sample(scope === 'project' && form['x-project'] ? form['x-project'] : form), ok: form['x-scopes'].includes(scope) }))),
    ...Object.entries(schema.properties.features.properties).flatMap(([name, form]) => [
      ...SCOPES.map((scope) => ({ key: `features.${name}`, scope, value: true, ok: form['x-scopes'].includes(scope) })),
      ...(form['x-on-only'] ? [{ key: `features.${name}`, scope: 'project', value: false, ok: false }] : []),
    ]),
    ...Object.entries(NEEDS).flatMap(([key, { value, user }]) => SCOPES.map((scope) => ({ key, scope, value, ...(scope === 'user' ? { user } : {}), ok: schema.properties[key]['x-scopes'].includes(scope) }))),
  ];
  // Each call in a fresh user config and repository: a write would change what the next one is checked against.
  const run = ({ key, scope, value, user = '{}' }) => {
    const { env } = setup(user);
    const { folder } = inRepository(env);
    return new Promise((done) => {
      const child = spawn(process.execPath, [CLI, 'config', 'set', '--scope', scope, key, JSON.stringify(value)], { cwd: folder, env });
      let stderr = '';
      child.stderr.on('data', (d) => { stderr += d; });
      child.on('close', (status) => done({ status, stderr }));
    });
  };
  const results = [];
  for (let i = 0; i < cases.length; i += 8) results.push(...await Promise.all(cases.slice(i, i + 8).map(run)));
  // A refusal of the key in that scope, never of the value.
  const REFUSED = /unknown key|user-only|user config only|set it in the user or local config|only the user config may set it|may only turn a feature on/;
  const wrong = cases.flatMap((c, i) => {
    const { status, stderr } = results[i];
    return (c.ok ? status === 0 : status !== 0 && REFUSED.test(stderr)) ? [] : [`${c.scope} ${c.key} ${JSON.stringify(c.value)}: exit ${status} ${stderr.trim()}`];
  });
  assert.deepEqual(wrong, []);
});

test('cli: config set scope project writes the repository\'s cedarloom.json, and scope local the user config\'s entry of its origin, case aside', () => {
  const { file, env } = setup('{\n  "repos": {\n    "acme/site": {\n      "merge": true\n    }\n  }\n}\n');
  const { project, set } = inRepository(env);
  const toProject = set('--scope', 'project', 'features.rules', 'true');
  assert.equal(toProject.status, 0, toProject.stderr);
  assert.deepEqual(JSON.parse(readFileSync(project, 'utf8')), { features: { rules: true } });
  const toLocal = set('--scope', 'local', 'features.scores', 'true');
  assert.equal(toLocal.status, 0, toLocal.stderr);
  assert.deepEqual(JSON.parse(readFileSync(file, 'utf8')), { repos: { 'acme/site': { merge: true, features: { scores: true } } } });
});

test('cli: config set owner scope writes the user config\'s section of the origin\'s owner, case aside, which each of its repositories takes', () => {
  const { file, env } = setup('{\n  "owners": {\n    "ACME": {\n      "merge": true\n    }\n  }\n}\n');
  const { set } = inRepository(env);
  const toOwner = set('--scope', 'owner', 'flow.triggers.build.enabled', 'true');
  assert.equal(toOwner.status, 0, toOwner.stderr);
  assert.deepEqual(JSON.parse(readFileSync(file, 'utf8')), { owners: { ACME: { merge: true, flow: { triggers: { build: { enabled: true } } } } } });
  const refused = set('--scope', 'owner', 'maxWorkers', '2');
  assert.equal(refused.status, 1);
  assert.match(refused.stderr, /owners\["ACME"\]\.maxWorkers: unknown key/);
});

test('cli: config set --scope refuses a key the scope may not hold with the scope\'s rule, and writes nothing', () => {
  const { env } = setup('{}\n');
  const { project, set } = inRepository(env);
  for (const [key, value, rule] of [
    ['workerPermissionMode', 'auto', /workerPermissionMode: user-only, set it in the user config/],
    ['features.guard', 'false', /features\.guard: a project config may only turn a feature on; turn it off in the user or local config/],
  ]) {
    const refused = set('--scope', 'project', key, value);
    assert.equal(refused.status, 1);
    assert.match(refused.stderr, rule);
    assert.ok(refused.stderr.includes(project), refused.stderr);
    assert.equal(existsSync(project), false);
  }
  // A local value is checked under the project config: a project trigger time earlier than the local one is refused there.
  writeFileSync(project, JSON.stringify({ flow: { triggers: { maintain: { at: 'Tue 04:00' } } } }));
  const local = set('--scope', 'local', 'flow.triggers.maintain.at', 'Wed 04:00');
  assert.equal(local.status, 1);
  assert.match(local.stderr, /a project config may only name a later or rarer time/);
});

test('cli: config set --scope project follows no link the repository holds, and writes nothing outside it', () => {
  const { home, env } = setup('{}\n');
  const { folder, project, set } = inRepository(env);
  const outside = join(home, 'outside.json');
  writeFileSync(outside, '{}\n');
  symlinkSync(outside, project);
  assert.equal(set('--scope', 'project', 'features.scores', 'true').status, 1);
  assert.equal(readFileSync(outside, 'utf8'), '{}\n');
  rmSync(project);
  assert.deepEqual(readdirSync(folder).filter((f) => f.startsWith('cedarloom')), []);
});

test('cli: setup basic path writes the missing user-config keys, the watch entry and the labels after one yes, and a second run changes nothing', () => {
  const { home, file, env } = setup('{}\n');
  const { folder } = inRepository(env);
  const bin = join(home, 'bin');
  mkdirSync(bin);
  symlinkSync(process.env.PATH.split(delimiter).map((f) => join(f, 'git')).find((f) => existsSync(f)), join(bin, 'git'));
  writeFileSync(join(bin, 'claude'), '#!/bin/sh\necho 2.1.345\n', { mode: 0o755 });
  // Antigravity lists every model of its grade rows, so the balanced roles add it to agents.
  writeFileSync(join(bin, 'agy'), `#!/bin/sh\nif [ "$1" = models ]; then printf "gemini-4-neon-high\\ta\\ngemini-helium-high\\tb\\ngemini-helium-medium\\tc\\nclaude-opus-5-5-high\\td\\nclaude-sonnet-5-5-high\\te\\n"; elif [ "$1 $2" = "plugin install" ]; then : > "$HOME/agy-installed"; elif [ "$1 $2" = "plugin list" ]; then if [ -f "$HOME/agy-installed" ]; then printf '[{"name":"cedarloom","path":"%s","version":"%s"}]' "$HOME" ${VERSION}; else echo []; fi; else echo 1.0.0; fi\n`, { mode: 0o755 });
  const log = join(home, 'gh.log');
  writeFileSync(join(bin, 'gh'), `#!${process.execPath}
const { appendFileSync, existsSync, readFileSync } = require('node:fs');
const args = process.argv.slice(2);
const created = existsSync(${JSON.stringify(log)}) ? readFileSync(${JSON.stringify(log)}, 'utf8').split('\\n').filter(Boolean).map((l) => JSON.parse(l)[2]) : [];
if (args[0] === 'label' && args[1] === 'list') console.log(JSON.stringify(['cl:plan', ...created].map((name) => ({ name }))));
else if (args[0] === 'label' && args[1] === 'create') appendFileSync(${JSON.stringify(log)}, JSON.stringify(args) + '\\n');
else { console.error('HTTP 404: Not Found'); process.exit(1); }
`, { mode: 0o755 });
  const run = (...args) => spawnSync(process.execPath, [CLI, 'setup', folder, ...args], { env: { ...env, PATH: bin }, encoding: 'utf8' });
  const creates = () => (existsSync(log) ? readFileSync(log, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)[2]) : []);

  // Only the agents --agents selects: Antigravity alone gets no watch entry and no Claude Code steps.
  const selected = run('--agents', 'agy');
  assert.equal(selected.status, 0, selected.stderr);
  assert.match(selected.stdout, /agents: antigravity$/m);
  assert.ok(!/watch add|statusLine/.test(selected.stdout), selected.stdout);

  // Without --yes and without a terminal: the plan, and nothing applied.
  const plan = run();
  assert.equal(plan.status, 0, plan.stderr);
  assert.match(plan.stdout, /set agents \["claude","antigravity"\]/);
  assert.ok(plan.stdout.includes(`watch add Acme/Site ${folder}`), plan.stdout);
  assert.match(plan.stdout, /cl:needs-decision/);
  assert.match(plan.stdout, /^plugin to install at [\d.]+ in: Antigravity$/m);
  assert.match(plan.stdout, /nothing applied/);
  assert.equal(readFileSync(file, 'utf8'), '{}\n');
  assert.deepEqual(creates(), []);

  const applied = run('--yes');
  assert.equal(applied.status, 0, applied.stderr);
  assert.deepEqual(JSON.parse(readFileSync(file, 'utf8')), { agents: ['claude', 'antigravity'], watch: { owners: {}, repos: { 'Acme/Site': { path: folder } } } });
  assert.deepEqual(creates().sort(), ['cl:deferred', 'cl:effort:high', 'cl:effort:max', 'cl:effort:medium', 'cl:effort:xhigh', 'cl:follow-up', 'cl:from-backlog', 'cl:from-maintain', 'cl:model:fast', 'cl:model:frontier', 'cl:model:standard', 'cl:needs-decision', 'cl:needs-human', 'cl:needs-triage', 'cl:plan-accepted', 'cl:removal-ok', 'cl:risk:critical', 'cl:risk:elevated', 'cl:risk:routine', 'cl:uncapped']);
  assert.match(applied.stdout, /^warnings:$/m);

  const again = run('--yes');
  assert.equal(again.status, 0, again.stderr);
  assert.match(again.stdout, /nothing to change/);
  assert.deepEqual(JSON.parse(readFileSync(file, 'utf8')), { agents: ['claude', 'antigravity'], watch: { owners: {}, repos: { 'Acme/Site': { path: folder } } } });
});

test('cli: setup --apply applies the plan --plan saved only while a new plan is the same, without asking', () => {
  const { home, file, env } = setup('{"agents":["claude"]}\n');
  const { folder } = inRepository(env);
  const bin = join(home, 'bin');
  mkdirSync(bin);
  symlinkSync(process.env.PATH.split(delimiter).map((f) => join(f, 'git')).find((f) => existsSync(f)), join(bin, 'git'));
  writeFileSync(join(bin, 'claude'), '#!/bin/sh\necho 2.1.345\n', { mode: 0o755 });
  // The repository's labels are the lines of the file labels; gh label create adds one.
  const existing = join(home, 'labels');
  const all = ['cl:deferred', 'cl:follow-up', 'cl:from-backlog', 'cl:from-maintain', 'cl:needs-decision', 'cl:plan-accepted', 'cl:removal-ok', 'cl:needs-triage', 'cl:uncapped', 'cl:needs-human', 'cl:plan', 'cl:risk:routine', 'cl:risk:elevated', 'cl:risk:critical', 'cl:model:fast', 'cl:model:standard', 'cl:model:frontier', 'cl:effort:medium', 'cl:effort:high', 'cl:effort:xhigh', 'cl:effort:max'];
  writeFileSync(existing, all.filter((l) => l !== 'cl:needs-triage').join('\n'));
  writeFileSync(join(bin, 'gh'), `#!${process.execPath}
const { appendFileSync, readFileSync } = require('node:fs');
const args = process.argv.slice(2);
const names = () => readFileSync(${JSON.stringify(existing)}, 'utf8').split('\\n').filter(Boolean);
if (args[0] === 'label' && args[1] === 'list') console.log(JSON.stringify(names().map((name) => ({ name }))));
else if (args[0] === 'label' && args[1] === 'create') appendFileSync(${JSON.stringify(existing)}, '\\n' + args[2]);
else { console.error('HTTP 404: Not Found'); process.exit(1); }
`, { mode: 0o755 });
  // The watch entry is in the user config, so the labels are the whole plan.
  writeFileSync(file, JSON.stringify({ agents: ['claude'], watch: { repos: { 'Acme/Site': { path: folder } } } }));
  const run = (...args) => spawnSync(process.execPath, [CLI, 'setup', ...args], { env: { ...env, PATH: bin }, encoding: 'utf8', cwd: folder });
  const plan = join(home, 'plan.json');
  const planned = run(folder, '--agents', 'claude', '--plan', plan);
  assert.equal(planned.status, 0, planned.stderr);
  assert.match(planned.stdout, /^ {2}cl:needs-triage/m);
  // Another actor removes cl:needs-human: the new plan differs, so nothing is applied.
  writeFileSync(existing, all.filter((l) => l !== 'cl:needs-triage' && l !== 'cl:needs-human').join('\n'));
  const changed = run('--apply', plan);
  assert.equal(changed.status, 1, changed.stdout);
  assert.match(changed.stderr, /differs from the plan in/);
  assert.ok(!readFileSync(existing, 'utf8').includes('cl:needs-triage'));
  // The approved plan again: it applies without a question.
  writeFileSync(existing, all.filter((l) => l !== 'cl:needs-triage').join('\n'));
  const applied = run('--apply', plan);
  assert.equal(applied.status, 0, applied.stderr);
  assert.deepEqual(readFileSync(existing, 'utf8').split('\n').filter(Boolean).sort(), [...all].sort());
});

test('cli: setup writes nothing when the user config changed between its plan and its apply', () => {
  const { home, file, env } = setup('{}\n');
  const { folder } = inRepository(env);
  const bin = join(home, 'bin');
  mkdirSync(bin);
  symlinkSync(process.env.PATH.split(delimiter).map((f) => join(f, 'git')).find((f) => existsSync(f)), join(bin, 'git'));
  writeFileSync(join(bin, 'claude'), '#!/bin/sh\necho 2.1.345\n', { mode: 0o755 });
  writeFileSync(join(bin, 'agy'), '#!/bin/sh\nif [ "$1" = models ]; then printf "gemini-4-neon-high\\ta\\ngemini-helium-high\\tb\\ngemini-helium-medium\\tc\\nclaude-opus-5-5-high\\td\\nclaude-sonnet-5-5-high\\te\\n"; else echo 1.0.0; fi\n', { mode: 0o755 });
  // Another terminal sets agents while setup reads the labels, after it read the user config for its plan.
  writeFileSync(join(bin, 'gh'), `#!${process.execPath}
const { writeFileSync } = require('node:fs');
const args = process.argv.slice(2);
if (args[0] === 'label' && args[1] === 'list') { writeFileSync(${JSON.stringify(file)}, '{"agents":["claude"]}\\n'); console.log('[]'); }
else { console.error('HTTP 404: Not Found'); process.exit(1); }
`, { mode: 0o755 });
  const applied = spawnSync(process.execPath, [CLI, 'setup', folder, '--yes'], { env: { ...env, PATH: bin }, encoding: 'utf8' });
  assert.equal(applied.status, 1, applied.stdout);
  assert.match(applied.stderr, /changed since the plan/);
  assert.equal(readFileSync(file, 'utf8'), '{"agents":["claude"]}\n');
});

test('cli: logs prints the last lines of the watcher log, or that there is none', () => {
  const { home, cli } = setup('{}');
  const none = cli('logs');
  assert.equal(none.status, 0, none.stderr);
  assert.equal(none.stdout.trim().split('\n').length, 1);
  mkdirSync(join(home, 'state', 'cedarloom', 'watcher'), { recursive: true });
  writeFileSync(join(home, 'state', 'cedarloom', 'watcher', 'watcher.log'), 'a\nb\nc\n');
  const out = cli('logs', '-n', '2');
  assert.equal(out.status, 0, out.stderr);
  assert.equal(out.stdout, 'b\nc\n');
});

test('cli: doctor --json fails a Claude Code below the minimum and a cswap account that needs a login', () => {
  const { home, cli } = setup('{}');
  const bin = join(home, 'bin');
  mkdirSync(bin);
  // 2.1.4 sorts after 2.1.345 as text, before it as a version.
  writeFileSync(join(bin, 'claude'), '#!/bin/sh\necho "2.1.4 (Claude Code)"\n', { mode: 0o755 });
  writeFileSync(join(bin, 'cswap'), `#!/bin/sh\necho '${JSON.stringify({ schemaVersion: 1, accounts: [{ number: 1, usageStatus: 'ok' }, { number: 2, usageStatus: 'relogin_required', email: 'a@example.com' }] })}'\n`, { mode: 0o755 });
  const out = cli.env({ PATH: bin })('doctor', '--json');
  assert.equal(out.status, 1, out.stderr);
  const checks = Object.fromEntries(JSON.parse(out.stdout).checks.map((c) => [c.id, c]));
  assert.equal(checks['claude-code'].status, 'fail');
  assert.equal(checks['cswap'].status, 'fail');
  assert.match(checks['cswap'].text, /account 2 /);
  assert.doesNotMatch(checks['cswap'].text, /account 1 /);
  assert.ok(!out.stdout.includes('a@example.com'));

  const off = cli.env({ PATH: join(home, 'none') })('doctor', '--json');
  assert.equal(JSON.parse(off.stdout).checks.find((c) => c.id === 'cswap').status, 'skipped');
});

test('cli: doctor and status name why Claude Code refuses to load the plugin', () => {
  const { home, cli } = setup('{}');
  const bin = join(home, 'bin');
  mkdirSync(bin);
  const reason = 'Requires "cedarloom-skills@cedarloom-skills" ~0.5.0, installed 0.9.0';
  const list = [{ id: 'cedarloom-skills@cedarloom-skills', errors: [] }, { id: 'cedarloom@cedarloom', errors: [reason] }];
  writeFileSync(join(bin, 'claude'), `#!/bin/sh\nif [ "$1 $2" = "plugin list" ]; then echo '${JSON.stringify(list)}'; else echo "2.1.346 (Claude Code)"; fi\n`, { mode: 0o755 });
  const plugin = JSON.parse(cli.env({ PATH: bin })('doctor', '--json').stdout).checks.find((c) => c.id === 'plugin');
  assert.equal(plugin.status, 'fail');
  assert.ok(plugin.text.endsWith(`failed to load: ${reason}`), plugin.text);
  const status = cli.env({ PATH: `${bin}:/usr/bin:/bin` })('status');
  assert.ok(status.stdout.trimEnd().endsWith(`failed to load: ${reason}`), status.stdout);
});

test('cli: doctor heartbeat: notes a missing notify.heartbeat, and shows the time and result of the watcher\'s last ping', () => {
  const row = (config, last) => {
    const { home, cli } = setup(config);
    const state = join(home, 'state', 'cedarloom', 'watcher');
    mkdirSync(state, { recursive: true });
    if (last) writeFileSync(join(state, 'heartbeat.json'), JSON.stringify(last));
    const c = JSON.parse(cli.env({ PATH: join(home, 'none') })('doctor', '--json').stdout).checks.find((x) => x.id === 'heartbeat');
    return [c.status, c.text];
  };
  const set = JSON.stringify({ notify: { heartbeat: 'https://hc-ping.com/0d2b3c4e-5f60-4a7b-8c9d-0e1f2a3b4c5d' } });
  assert.equal(row('{}')[0], 'advice');
  assert.match(row('{}')[1], /notify\.heartbeat is not set/);
  assert.equal(row(set)[0], 'skipped');
  assert.equal(row(set, { at: '2026-12-15T10:00:00.000Z', sent: true })[0], 'pass');
  assert.equal(row(set, { at: '2026-12-15T10:03:00.000Z', sent: false })[0], 'fail');
});

test('cli: doctor guard: a guard failure of the last 7 days fails the check, an older one or none passes', () => {
  const row = (failure) => {
    const { home, cli } = setup('{}');
    const state = join(home, 'state', 'cedarloom', 'watcher');
    mkdirSync(state, { recursive: true });
    if (failure) writeFileSync(join(state, 'guard-failure.json'), JSON.stringify(failure));
    return JSON.parse(cli.env({ PATH: join(home, 'none') })('doctor', '--json').stdout).checks.find((x) => x.id === 'guard').status;
  };
  const ago = (days) => new Date(Date.now() - days * 24 * 3_600_000).toISOString();
  assert.equal(row(null), 'pass');
  assert.equal(row({ at: ago(1), agent: 'codex', cause: 'no import' }), 'fail');
  assert.equal(row({ at: ago(8), agent: 'codex', cause: 'no import' }), 'pass');
});

test('cli: doctor guard: the failure is read in the folder an absolute CEDARLOOM_STATE_DIR names, and a relative one is ignored', () => {
  const { home, cli } = setup('{}');
  const own = join(home, 'own');
  mkdirSync(join(own, 'watcher'), { recursive: true });
  writeFileSync(join(own, 'watcher', 'guard-failure.json'), JSON.stringify({ at: new Date().toISOString(), agent: 'codex', cause: 'no import' }));
  const status = (dir) => JSON.parse(cli.env({ PATH: join(home, 'none'), CEDARLOOM_STATE_DIR: dir })('doctor', '--json').stdout).checks.find((x) => x.id === 'guard').status;
  assert.equal(status(own), 'fail');
  assert.equal(status('own'), 'pass');
});

test('cli: doctor advises once on the model candidates the config loader skips, and on none without one', () => {
  const checks = (config) => {
    const { home, cli } = setup(config);
    return JSON.parse(cli.env({ PATH: join(home, 'none') })('doctor', '--json').stdout).checks.filter((x) => x.id === 'skipped-candidates');
  };
  assert.deepEqual(checks('{}'), []);
  const open = { agent: 'opencode', model: 'colab/Qwen/Qwen3.8-27B-FP8' };
  const [found, ...more] = checks(JSON.stringify({ models: { judge: [open], light: [open] } }));
  assert.deepEqual([found?.status, more], ['advice', []]);
  assert.match(found?.text ?? '', /models\.judge\[0\], models\.light\[0\]: skipped/);
});

test('cli: doctor marks workers.antigravityToken experimental when set and omits the check when unset', () => {
  const check = (config) => {
    const { home, cli } = setup(config);
    return JSON.parse(cli.env({ PATH: join(home, 'none') })('doctor', '--json').stdout).checks.find((x) => x.id === 'sandbox:antigravity');
  };
  assert.equal(check('{}'), undefined);
  const found = check(JSON.stringify({ sandbox: 'podman', workers: { antigravityToken: { file: '/s/gemini' } } }));
  assert.equal(found?.status, 'pass');
  assert.match(found?.text ?? '', /Antigravity worker in podman \(workers\.antigravityToken\) \(experimental, untested live\)/);
});

test('cli: doctor prints each agent\'s usage lines and their source, and fails cswap lines it cannot read', () => {
  const { home, cli } = setup('{ "usage": { "lines": { "codex": { "fiveHour": 80 } } } }');
  const bin = join(home, 'bin');
  mkdirSync(bin);
  const settings = { schemaVersion: 1, settings: [{ key: 'autoswitch.threshold', value: 95, isSet: true }, { key: 'autoswitch.weeklyThreshold', value: 98, isSet: true }] };
  const window = { pct: 10, resetsAt: '2026-12-02T16:00:00Z' };
  const account = (number, extra = {}) => ({ number, active: number === 1, usageStatus: 'ok', usageAgeSeconds: 30, usage: { fiveHour: window, sevenDay: window }, ...extra });
  const list = { schemaVersion: 1, accounts: [account(1), account(2, { threshold: 85 })] };
  const cswap = (config) => writeFileSync(join(bin, 'cswap'), `#!/bin/sh\ncase "$1" in config) ${config} ;; *) echo '${JSON.stringify(list)}' ;; esac\n`, { mode: 0o755 });
  const lines = () => Object.fromEntries(JSON.parse(cli.env({ PATH: bin })('doctor', '--json').stdout).checks.filter((c) => c.id.startsWith('usage-lines')).map((c) => [c.id, c]));
  cswap(`echo '${JSON.stringify(settings)}'`);
  const read = lines();
  assert.deepEqual(Object.values(read).map((c) => c.status), ['pass', 'pass', 'pass', 'pass', 'pass']);
  assert.match(read['usage-lines:claude'].text, /cswap\b.*95\/98% account 1\b.*85\/98% account 2\b/);
  assert.match(read['usage-lines:codex'].text, /user config.*80\/95%/);
  assert.match(read['usage-lines:antigravity'].text, /default.*90\/95%/);
  assert.match(read['usage-lines:opencode'].text, /default.*90\/95%/);
  cswap('exit 2');
  assert.equal(lines()['usage-lines:claude'].status, 'fail');

  // With accounts.claude set to signed-in, doctor skips cswap and uses user/default usage.lines even with cswap on PATH.
  const { home: homeSigned, cli: cliSigned } = setup('{ "accounts": { "claude": "signed-in" }, "usage": { "lines": { "claude": { "fiveHour": 82, "weekly": 91 } } } }');
  const binSigned = join(homeSigned, 'bin');
  mkdirSync(binSigned);
  writeFileSync(join(binSigned, 'cswap'), '#!/bin/sh\nexit 2\n', { mode: 0o755 });
  const signedChecks = Object.fromEntries(JSON.parse(cliSigned.env({ PATH: binSigned })('doctor', '--json').stdout).checks.map((c) => [c.id, c]));
  assert.equal(signedChecks['cswap'].status, 'skipped');
  assert.equal(signedChecks['usage-lines:claude'].status, 'pass');
  assert.match(signedChecks['usage-lines:claude'].text, /user config.*82\/91%/);
});

test('cli: doctor notes a signed-in worker agent missing from the user config\'s agents, and no listed or signed-out one', () => {
  const codexAuth = (home, active) => {
    const bin = join(home, 'bin');
    mkdirSync(bin, { recursive: true });
    const now = Math.floor(Date.now() / 1000);
    const window = (minutes) => ({ used_percent: 10, window_minutes: minutes, resets_at: now + 3600 });
    const list = { schema_version: 1, accounts: [{ account_key: 'k', active, usage: { source: 'cache', updated_at: now, primary: window(300), secondary: window(10080) } }] };
    writeFileSync(join(bin, 'codex-auth'), `#!/bin/sh\necho '${JSON.stringify(list)}'\n`, { mode: 0o755 });
    return bin;
  };
  const note = (user, active) => {
    const { home, cli } = setup(user);
    return JSON.parse(cli.env({ PATH: codexAuth(home, active) })('doctor', '--json').stdout).checks.find((c) => c.id === 'agents');
  };
  const missing = note('{}', true);
  assert.equal(missing.status, 'advice');
  assert.ok(missing.text.includes(`cedarloom config set agents '["claude","codex"]'`), missing.text);
  assert.equal(note('{ "agents": ["claude", "codex"] }', true), undefined);
  assert.equal(note('{}', false), undefined);
});

test('cli: doctor counts the rulesets of every watched repository, notes a private one GitHub Free does not show, names the keys of one GitHub does not find, and fails any other failed read', () => {
  const { home, cli } = setup(JSON.stringify({ watch: { owners: { o: { repos: { 'o/off': { enabled: false } } } } }, repos: { 'o/free': {}, 'o/gone': {}, 'o/kept': {}, 'o/bare': {}, 'o/off': {}, 'u/none': {} } }));
  // GitHub Free shows no rulesets of a private repository: REST answers 403 with an upgrade message.
  fakeHost(home, (capability, operation, repo) => {
    if (operation !== 'rulesets') return new Error('not asked');
    if (repo === 'o/free') return new Error('gh: Upgrade to GitHub Pro or make this repository public to enable this feature. (HTTP 403)');
    if (repo === 'o/gone') return new Error('gh: Not Found (HTTP 404)');
    return repo === 'o/kept' ? [{}, {}] : [];
  });
  const checks = Object.fromEntries(JSON.parse(cli.env({ PATH: join(home, 'none') })('doctor', '--json').stdout).checks.map((c) => [c.id, c]));
  assert.deepEqual(['free', 'gone', 'kept', 'bare'].map((r) => checks[`ruleset:o/${r}`].status), ['advice', 'fail', 'pass', 'fail']);
  assert.ok(checks['ruleset:o/gone'].text.includes(' repos.o/gone '), checks['ruleset:o/gone'].text);
  assert.ok(checks['ruleset:o/gone'].text.includes('cedarloom config set watch.owners.o.repos.o/gone.enabled false'), checks['ruleset:o/gone'].text);
  // Neither a repository switched off nor one the watcher does not poll gets a check.
  assert.deepEqual([checks['ruleset:o/off'], checks['ruleset:u/none']], [undefined, undefined]);
  assert.match(checks['ruleset:o/kept'].text, /rulesets: 2$/);
  assert.match(checks['ruleset:o/bare'].text, /no ruleset/);
});

test('cli: doctor keeps the usage scan of the day with its date and plugin version, and a second doctor that day reports the usage checks with a scan that now fails', () => {
  const { home, file, cli } = setup('{}');
  const skill = join(home, 'claude', 'skills', 'dusty', 'SKILL.md');
  mkdirSync(dirname(skill), { recursive: true });
  writeFileSync(skill, '---\nname: dusty\n---\n');
  // The child processes' clock runs from noon UTC of today, or of the day after, so no run crosses midnight.
  const noon = Date.parse(`${new Date().toISOString().slice(0, 10)}T12:00:00Z`);
  const clock = join(home, 'clock.mjs');
  writeFileSync(clock, 'const D = Date, shift = Number(process.env.TEST_NOW) - D.now();\nglobalThis.Date = class extends D { constructor(...a) { super(...(a.length ? a : [D.now() + shift])); } static now() { return D.now() + shift; } };\n');
  const longAgo = new Date(noon - 40 * 86_400_000);
  utimesSync(skill, longAgo, longAgo);
  const unused = (now) => JSON.parse(cli.env({ PATH: join(home, 'none'), NODE_OPTIONS: `--import=${clock}`, TEST_NOW: String(now) })('doctor', '--json').stdout).checks.filter((c) => c.id.startsWith('skills:unused')).map((c) => [c.id, c.status]);
  assert.deepEqual(unused(noon), [['skills:unused:skill:dusty', 'advice']]);
  const kept = join(home, 'state', 'cedarloom', 'watcher', 'usage-scan.json');
  assert.deepEqual([JSON.parse(readFileSync(kept, 'utf8')).day, JSON.parse(readFileSync(kept, 'utf8')).version], [new Date(noon).toISOString().slice(0, 10), VERSION]);
  // The scan refuses to run from now on; the day's scan still counts.
  writeFileSync(file, '{ "monitor": { "scripts": false } }');
  assert.deepEqual(unused(noon), [['skills:unused:skill:dusty', 'advice']]);
  // The next day's doctor does not reuse it.
  assert.deepEqual(unused(noon + 86_400_000), [['skills:unused', 'skipped']]);
});

test('cli: doctor runs each Claude Code hook with planted input on a temporary state folder, and fails one that exits non-zero or lets the planted merge through', () => {
  const { home, cli } = setup('{}');
  const bin = join(home, 'bin');
  mkdirSync(bin);
  symlinkSync(process.execPath, join(bin, 'node'));
  // git lets the monitor hook name this repository, so it records the session.
  symlinkSync(process.env.PATH.split(delimiter).map((f) => join(f, 'git')).find((f) => existsSync(f)), join(bin, 'git'));
  writeFileSync(join(home, 'claude', 'settings.json'), JSON.stringify({ enabledPlugins: { 'cedarloom@cedarloom': true } }));
  const hooks = () => {
    const out = cli.env({ PATH: bin, CODEX_HOME: join(home, 'codex'), CLAUDE_PLUGIN_DATA: join(home, 'claude', 'plugins', 'data') })('doctor', '--json');
    return JSON.parse(out.stdout).checks.find((c) => c.id === 'hooks:claude-code');
  };
  assert.equal(hooks().status, 'pass');
  // The monitor hook records the session and the ask hook its window file, each only in the temporary folder.
  assert.ok(!existsSync(join(home, 'state', 'cedarloom', 'sessions.jsonl')));
  assert.ok(!existsSync(join(home, 'claude', 'plugins', 'data')));
  // A CEDARLOOM_STATE_DIR in the doctor's environment does not take the hooks out of the temporary folder.
  const named = join(home, 'named');
  const out = cli.env({ PATH: bin, CODEX_HOME: join(home, 'codex'), CEDARLOOM_STATE_DIR: named })('doctor', '--json');
  assert.equal(JSON.parse(out.stdout).checks.find((c) => c.id === 'hooks:claude-code').status, 'pass');
  assert.ok(!existsSync(join(named, 'sessions.jsonl')));

  // A copy of the plugin whose working rules hook exits 1 and whose guard lets every call through.
  const copy = join(home, 'copy');
  const real = join(PLUGINS, 'cedarloom');
  mkdirSync(join(copy, 'hooks'), { recursive: true });
  for (const entry of readdirSync(real)) if (entry !== 'hooks') symlinkSync(join(real, entry), join(copy, entry));
  for (const entry of readdirSync(join(real, 'hooks'))) if (entry !== 'claude-code.json') symlinkSync(join(real, 'hooks', entry), join(copy, 'hooks', entry));
  writeFileSync(join(copy, 'hooks', 'broken.mjs'), 'process.exit(1);\n');
  writeFileSync(join(copy, 'hooks', 'open.mjs'), '');
  const file = readFileSync(join(real, 'hooks', 'claude-code.json'), 'utf8').replace('hooks/working-rules.mts', 'hooks/broken.mjs').replace('hooks/guard/guard.mts', 'hooks/open.mjs');
  writeFileSync(join(copy, 'hooks', 'claude-code.json'), file);
  writeFileSync(join(home, 'claude', 'plugins', 'installed_plugins.json'), JSON.stringify({ version: 2, plugins: { 'cedarloom@cedarloom': [{ scope: 'user', installPath: copy, version: VERSION }] } }));
  const broken = hooks();
  assert.equal(broken.status, 'fail');
  assert.match(broken.text, /exited with status 1/);
  assert.match(broken.text, /let the planted `gh pr merge 1 --squash` through/);
});

test('cli: doctor checks the Codex hooks only while the user config\'s agents list codex', () => {
  const codexHooks = (user) => {
    const { home, cli } = setup(user);
    const codex = join(home, 'codex');
    // An installed Codex plugin whose hooks Codex does not trust.
    cpSync(join(PLUGINS, 'cedarloom'), join(codex, 'plugins', 'cache', 'cedarloom', 'cedarloom', '9.9.0'), { recursive: true });
    writeFileSync(join(codex, 'config.toml'), '[plugins."cedarloom@cedarloom"]\nenabled = true\n');
    return JSON.parse(cli.env({ PATH: join(home, 'none') })('doctor', '--json').stdout).checks.find((c) => c.id === 'hooks:codex');
  };
  const off = codexHooks('{ "agents": ["claude"] }');
  assert.equal(off.status, 'skipped');
  assert.equal(off.text, "codex hooks not checked: codex is not in the user config's agents");
  assert.equal(codexHooks('{ "agents": ["claude", "codex"] }').status, 'fail');
});

test('cli: config compare finds a Codex install from a branch checkout with untrusted hooks, and names a missing agent in one row', () => {
  const { home, cli } = setup('{}');
  const bin = join(home, 'bin');
  mkdirSync(bin);
  const codex = join(home, 'codex');
  // Codex's cache holds this repository's plugin, whose hooks/codex.json has more hooks than the one trusted below.
  codexPlugin(codex, '9.9.0');
  writeFileSync(join(codex, 'config.toml'), [
    '[marketplaces.cedarloom]', 'source_type = "local"', 'source = "/src/cedarloom"', '',
    '[plugins."cedarloom@cedarloom"]', 'enabled = true', '',
    '[hooks.state."cedarloom@cedarloom:hooks/codex.json:session_start:0:0"]', 'trusted_hash = "sha256:a"', '',
  ].join('\n'));
  const out = cli.env({ ...released(home, 'v9.9.0'), PATH: bin, CODEX_HOME: codex })('config', 'compare');
  assert.equal(out.status, 0, out.stderr);
  const rows = JSON.parse(out.stdout).rows;
  const state = (agent, key) => rows.find((r) => r.agent === agent && r.key === key)?.state;
  assert.equal(state('claude-code', 'version'), 'differs');
  assert.equal(state('codex', 'version'), 'match');
  assert.equal(state('codex', 'enabled'), 'match');
  assert.equal(state('codex', 'source'), 'differs');
  assert.equal(state('codex', 'hooks'), 'differs');
  assert.equal(state('codex', 'models.build'), 'match');
  assert.deepEqual(rows.filter((r) => r.agent === 'antigravity').map((r) => [r.key, r.state]), [['installed', 'missing']]);

  // Without Claude Code's install, the Codex one resolves the config.
  const codexOnly = JSON.parse(cli.env({ ...released(home, 'v9.9.0'), PATH: bin, CODEX_HOME: codex, CLAUDE_CONFIG_DIR: join(home, 'none') })('config', 'compare').stdout).rows;
  assert.deepEqual(codexOnly.filter((r) => r.agent === 'claude-code').map((r) => [r.key, r.state]), [['installed', 'missing']]);
  assert.equal(codexOnly.find((r) => r.agent === 'codex' && r.key === 'features.guard')?.state, 'match');
});

test('cli: config compare finds an OpenCode install by its plugins entry, turned off by a later entry', () => {
  const { home, cli } = setup('{}');
  const bin = join(home, 'bin');
  mkdirSync(bin);
  const config = join(home, 'config', 'opencode');
  mkdirSync(config);
  // A path relative to the config file, as OpenCode resolves it.
  writeFileSync(join(config, 'opencode.json'), JSON.stringify({ plugins: [relative(config, join(PLUGINS, 'cedarloom')), '-cedarloom'] }));
  const rows = (path) => JSON.parse(cli.env({ ...released(home, 'v9.9.0'), PATH: path, CLAUDE_CONFIG_DIR: join(home, 'none') })('config', 'compare').stdout).rows.filter((r) => r.agent === 'opencode');
  assert.deepEqual(rows(join(home, 'none')).map((r) => [r.key, r.state]), [['installed', 'missing']]);
  writeFileSync(join(bin, 'opencode'), '#!/bin/sh\nexit 0\n', { mode: 0o755 });
  const found = rows(bin);
  const state = (key) => found.find((r) => r.key === key)?.state;
  assert.equal(state('installed'), 'match');
  assert.equal(state('version'), 'differs');
  assert.equal(state('enabled'), 'differs');
  assert.equal(state('features.guard'), 'match');
});

test('cli: config compare names a user grade row as the fix of a default role, and a user reviewer list by its candidates', () => {
  const { home, cli } = setup(JSON.stringify({ grades: { claude: { standard: { model: 'fable', effort: 'high' } } }, models: { review: [[{ agent: 'claude', model: 'sonnet', effort: 'high' }]] } }));
  const bin = join(home, 'bin');
  mkdirSync(bin);
  const out = cli.env({ ...released(home, 'v9.9.0'), PATH: bin })('config', 'compare');
  assert.equal(out.status, 0, out.stderr);
  const row = (key) => JSON.parse(out.stdout).rows.find((r) => r.agent === 'claude-code' && r.key === key);
  assert.deepEqual(row('models.build.routine'), { agent: 'claude-code', key: 'models.build.routine', suggested: 'sonnet medium', actual: 'fable medium', state: 'differs', fix: 'cedarloom config set grades.claude.standard null', set: { scope: 'user', key: 'grades.claude.standard', value: null } });
  assert.equal(row('models.review').actual, 'claude sonnet high');
  assert.equal(row('models.review').fix, 'cedarloom config set models.review null');
  assert.deepEqual(row('models.review').set, { scope: 'user', key: 'models.review', value: null });
});

test('cli: config show and config compare name each level a per-level model map sets', () => {
  const { home, cli } = setup(JSON.stringify({ models: { build: { routine: [{ agent: 'claude', model: 'opus', effort: 'high' }] }, review: { routine: [{ command: 'my-review' }] } } }));
  const bin = join(home, 'bin');
  mkdirSync(bin);
  const shown = cli.env({ PATH: bin })('config', 'show');
  assert.equal(shown.status, 0, shown.stderr);
  const lines = shown.stdout.split('\n');
  assert.ok(lines.includes('build.routine: claude opus high (user)'), shown.stdout);
  assert.ok(lines.some((l) => l.startsWith('review.routine: ') && l.includes('my-review')), shown.stdout);
  assert.match(shown.stdout, /^set outside the defaults: .*\bmodels \(user\)/m);
  const compared = cli.env({ ...released(home, 'v9.9.0'), PATH: bin })('config', 'compare');
  assert.equal(compared.status, 0, compared.stderr);
  assert.deepEqual(JSON.parse(compared.stdout).rows.find((r) => r.agent === 'claude-code' && r.key === 'models.build.routine'), {
    agent: 'claude-code', key: 'models.build.routine', suggested: 'sonnet medium', actual: 'opus high', state: 'differs',
    fix: 'cedarloom config set models.build null', set: { scope: 'user', key: 'models.build', value: null },
  });
});

test('cli: config compare formats Antigravity grade lists and reports drift when a grade row is changed', () => {
  const { home, cli } = setup(JSON.stringify({ grades: { antigravity: { frontier: [{ model: 'gemini-4-neon-high' }] } } }));
  const bin = join(home, 'bin');
  mkdirSync(bin);
  const pluginJson = JSON.stringify([{ name: 'cedarloom', version: '9.9.0', enabled: true, path: join(PLUGINS, 'cedarloom') }]);
  writeFileSync(join(bin, 'agy'), `#!/bin/sh\nif [ "$1" = plugin ]; then printf '%s\\n' '${pluginJson}'; elif [ "$1" = models ]; then printf 'gemini-4-neon-high\\tGemini 4 Neon (High)\\nclaude-opus-5-5-high\\tClaude Opus 5.5 (High)\\ngemini-helium-high\\tGemini Helium (High)\\nclaude-sonnet-5-5-high\\tClaude Sonnet 5.5 (High)\\ngemini-helium-medium\\tGemini Helium (Medium)\\n'; else echo 1.0.0; fi\n`, { mode: 0o755 });
  const out = cli.env({ ...released(home, 'v9.9.0'), PATH: bin })('config', 'compare');
  assert.equal(out.status, 0, out.stderr);
  const row = (key) => JSON.parse(out.stdout).rows.find((r) => r.agent === 'antigravity' && r.key === key);
  assert.deepEqual(row('models.build.routine'), { agent: 'antigravity', key: 'models.build.routine', suggested: 'gemini-helium-high, claude-sonnet-5-5-high', actual: 'gemini-helium-high, claude-sonnet-5-5-high', state: 'match' });
  assert.equal(row('models.build.critical').state, 'differs');
  assert.equal(row('models.build.critical').fix, 'cedarloom config set grades.antigravity.frontier null');
  assert.deepEqual(row('models.light'), { agent: 'antigravity', key: 'models.light', suggested: 'gemini-helium-high, claude-sonnet-5-5-high', actual: 'gemini-helium-high, claude-sonnet-5-5-high', state: 'match' });
  assert.equal(row('models.review').suggested, 'frontier gemini-4-neon-high, claude-opus-5-5-high');
  assert.equal(row('models.review').actual, 'frontier gemini-4-neon-high');
  assert.equal(row('models.review').state, 'differs');
  assert.equal(row('models.review').fix, 'cedarloom config set grades.antigravity.frontier null');
});

test('cli: config compare structured set covers CedarLoom rows and omits matching, verifier, and vendor rows', () => {
  const { home, cli } = setup(JSON.stringify({
    features: { guard: false },
    grades: { claude: { standard: { model: 'fable', effort: 'high' } } },
    models: { light: [{ agent: 'claude', model: 'haiku', effort: 'medium' }], review: [[{ agent: 'claude', model: 'sonnet', effort: 'high' }]] },
  }));
  const bin = join(home, 'bin');
  mkdirSync(bin);
  const out = cli.env({ ...released(home, 'v9.9.0'), PATH: bin })('config', 'compare');
  assert.equal(out.status, 0, out.stderr);
  const rows = JSON.parse(out.stdout).rows;
  const row = (key) => rows.find((r) => r.agent === 'claude-code' && r.key === key);
  assert.deepEqual(row('features.guard').set, { scope: 'user', key: 'features.guard', value: true });
  assert.equal(row('features.guard').fix, 'cedarloom config set features.guard true');
  assert.deepEqual(row('models.build.routine').set, { scope: 'user', key: 'grades.claude.standard', value: null });
  assert.deepEqual(row('models.light').set, { scope: 'user', key: 'models.light', value: null });
  assert.deepEqual(row('models.review').set, { scope: 'user', key: 'models.review', value: null });
  // Matching, verifier, and vendor rows omit `set`.
  assert.equal(row('features.rules').state, 'match');
  assert.equal(row('features.rules').set, undefined);
  assert.equal(row('verifier').set, undefined);
  for (const vendorKey of ['installed', 'version', 'source', 'enabled', 'hooks']) {
    assert.equal(row(vendorKey)?.set, undefined, `vendor row ${vendorKey} must omit set`);
  }
});

test('cli: config compare set applies cleanly across user, local, and project scopes', () => {
  const { home, env } = setup(JSON.stringify({
    features: { away: false },
    models: { build: [{ agent: 'claude', model: 'sonnet', effort: 'high' }] },
    repos: {
      'acme/site': {
        features: { guard: false },
        models: { light: [{ agent: 'claude', model: 'opus', effort: 'high' }] },
      },
    },
  }));
  const bin = join(home, 'bin');
  mkdirSync(bin);
  const repoDir = join(home, 'repo');
  mkdirSync(repoDir);
  spawnSync('git', ['init', '-q', '-b', 'main'], { cwd: repoDir });
  spawnSync('git', ['remote', 'add', 'origin', 'https://github.com/acme/site.git'], { cwd: repoDir });
  writeFileSync(join(repoDir, 'cedarloom.json'), JSON.stringify({
    models: { review: [[{ agent: 'claude', model: 'opus', effort: 'max' }]] },
  }));

  const runInRepo = (...args) => spawnSync(process.execPath, [CLI, ...args], {
    cwd: repoDir,
    env: { ...env, ...released(home, 'v9.9.0'), PATH: `${bin}:/usr/bin:/bin` },
    encoding: 'utf8',
    maxBuffer: 2 ** 30,
  });

  const beforeRes = runInRepo('config', 'compare');
  assert.equal(beforeRes.status, 0, beforeRes.stderr);
  const before = JSON.parse(beforeRes.stdout).rows;
  const get = (rows, key) => rows.find((r) => r.agent === 'claude-code' && r.key === key);
  const targets = [
    { rowKey: 'features.away', expectedSet: { scope: 'user', key: 'features.away', value: true }, expectedFix: 'cedarloom config set features.away true' },
    { rowKey: 'models.build', expectedSet: { scope: 'user', key: 'models.build', value: null }, expectedFix: 'cedarloom config set models.build null' },
    { rowKey: 'features.guard', expectedSet: { scope: 'local', key: 'features.guard', value: true }, expectedFix: 'cedarloom config set --scope local features.guard true' },
    { rowKey: 'models.light', expectedSet: { scope: 'local', key: 'models.light', value: null }, expectedFix: 'cedarloom config set --scope local models.light null' },
    { rowKey: 'models.review', expectedSet: { scope: 'project', key: 'models.review', value: null }, expectedFix: 'cedarloom config set --scope project models.review null' },
  ];
  for (const { rowKey, expectedSet, expectedFix } of targets) {
    const r = get(before, rowKey);
    assert.equal(r.state, 'differs', rowKey);
    assert.deepEqual(r.set, expectedSet, rowKey);
    assert.equal(r.fix, expectedFix, rowKey);
    const applied = runInRepo('config', 'set', '--scope', r.set.scope, r.set.key, JSON.stringify(r.set.value));
    assert.equal(applied.status, 0, `${rowKey}: ${applied.stderr}`);
  }
  const afterRes = runInRepo('config', 'compare');
  assert.equal(afterRes.status, 0, afterRes.stderr);
  const after = JSON.parse(afterRes.stdout).rows;
  for (const { rowKey } of targets) {
    assert.equal(get(after, rowKey).state, 'match', `${rowKey} should match after applying set`);
    assert.equal(get(after, rowKey).set, undefined, `${rowKey} should omit set once matched`);
  }
});

test('cli: update names a worker or scheduled run that runs or waits for an answer as kept running, not one that stopped or ended', () => {
  const job = (job, status) => ({ job, repo: 'o/r', sessionProvider: 'plain', status });
  assert.deepEqual(inProgress([job('a', 'running'), job('b', 'needs-you'), job('c', 'stopped'), job('d', 'out of time'), job('e', 'ended')]).map((j) => j.job), ['a', 'b']);
});

// A check of a CI run of repo's workflow w, as the repository provider gives it.
const ranCheck = (repo, run, conclusion = 'SUCCESS', startedAt = '2026-01-01T00:00:00Z') => ({ name: 'ci', workflow: 'w', state: 'completed', conclusion, runId: run, startedAt, completedAt: '', url: `https://github.com/${repo}/actions/runs/${run}/job/1` });
// An open pull request of repo labelled cl:needs-human, its check run n green, as the repository provider lists it; paths: its changed files.
const openPr = (repo, n, mergeStateStatus, more = {}) => ({
  number: n, url: `https://github.com/${repo}/pull/${n}`, title: `p${n}`, headRefName: `b${n}`, headRefOid: 'abc', baseRefName: 'main', isDraft: false, isCrossRepository: false,
  labels: [{ name: 'cl:needs-human' }], mergeable: 'MERGEABLE', mergeStateStatus, checks: [ranCheck(repo, n)], createdAt: '2026-01-01T00:00:00Z', updatedAt: '2026-01-01T00:00:00Z',
  reviewDecision: '', author: { login: 'me' }, paths: [], ...more,
});

// A fakeHost answer from data: the open pull requests by repository (open), with a later state by owner/repo#n (state); each run's
// head repository (heads); a default branch's file by repo/path (files); the issues a pull request closes (closing) and those an issue
// blocks (blocking) by owner/repo#n; the open issues of a repository by label (issues) and an issue read alone by owner/repo#n (items);
// the unresolved review threads by owner/repo#n (threads) and the base's rules (rules); the merged pull requests by
// repository (merged), the comments by owner/repo#n (comments) and the checks state of a default branch's head by repository (branch).
// The repositories of an owner (owned), the login's permission by repository (permission, else WRITE), and the link of a filed issue
// (created). loggedOut fails the login, unread each call on its repositories, offline every call.
function hostAnswer(capability, operation, repo, args, data) {
  if (data.offline || data.unread?.includes(repo)) return new Error('gh: GraphQL: Something went wrong');
  const open = (r) => data.open?.[r] ?? [];
  const pr = (n) => open(repo).find((p) => p.number === Number(n));
  const at = (n) => data[{ closingIssues: 'closing', blocking: 'blocking', read: 'items', view: 'items', unresolvedThreads: 'threads', comments: 'comments' }[operation]]?.[`${repo}#${n}`];
  switch (operation) {
    case 'login': return data.loggedOut ? new Error('gh: To get started with GitHub CLI, please run:  gh auth login') : 'me';
    case 'openPullRequests': return args[0].map((ask) => ({ count: open(ask.repo).length, prs: open(ask.repo), head: null }));
    case 'defaultBranch': return { name: 'main', head: data.branch?.[repo] ? { oid: 'head', state: data.branch[repo], history: [] } : null, files: args[1].map((path) => data.files?.[`${repo}/${path}`] ?? null) };
    case 'pullRequest': return pr(args[1]) ? { body: '', autoMerge: false, closedAt: null, mergedAt: null, mergeCommit: null, ...pr(args[1]), state: data.state?.[`${repo}#${args[1]}`] ?? 'OPEN' } : new Error('gh: not found');
    case 'pullRequestChecks': return pr(args[0])?.checks ?? new Error('gh: not found');
    case 'pullRequestFiles': return pr(args[1])?.paths ?? new Error('gh: not found');
    case 'runHeadRepository': return data.heads?.[args[1]] ?? new Error('gh: not found');
    case 'list': return data.issues?.[repo]?.[args[1].label] ?? [];
    case 'pullRequests': return data.merged?.[repo] ?? [];
    case 'closingIssues': case 'blocking': case 'unresolvedThreads': case 'comments': return at(args[1]) ?? [];
    case 'read': case 'view': return at(args[1]) ?? new Error('gh: not found');
    case 'ownerRepositories': return data.owned?.[args[0]] ?? [];
    case 'viewerPermission': return data.permission?.[repo] ?? 'WRITE';
    case 'addLabel': case 'removeLabel': return null;
    case 'create': return data.created;
    case 'branchRules': return data.rules ?? { approvals: 0, resolvedThreads: false, requiredChecks: [], signedCommits: false, unread: [] };
    case 'questionRead': return data.questions?.[`${repo}#${args[1]}`] ?? new Error('gh: not found');
    default: return undefined;
  }
}

test('cli: todo lists the open owner steps, and its script checks each again, asks, reports a failure, goes on and leaves merges to cedarloom merge', () => {
  const { home, cli } = setup(JSON.stringify({ watch: { repos: { 'o/r': { path: '/tmp/o-r' } } } }));
  // A check that failed and passed on its rerun is green; a newer failed run a fork pull request started at the same commit (run 13) does not count.
  const checks = [ranCheck('o/r', 11, 'FAILURE', '2026-01-01T00:00:00Z'), ranCheck('o/r', 12, 'SUCCESS', '2026-01-01T01:00:00Z'), ranCheck('o/r', 13, 'FAILURE', '2026-01-01T02:00:00Z')];
  // Pull request 3, from a fork without cl:needs-human, is a merge step for cedarloom merge.
  const open = [openPr('o/r', 1, 'CLEAN', { checks }), openPr('o/r', 2, 'DIRTY', { checks }), openPr('o/r', 3, 'CLEAN', { isCrossRepository: true, labels: [], checks: [ranCheck('o/r', 12)] })];
  const data = { open: { 'o/r': open }, heads: { 11: 'o/r', 12: 'o/r', 13: 'fork/r' } };
  const host = fakeHost(home, hostAnswer, data);
  const todo = cli.env({ PATH: '/usr/bin:/bin' });
  const listed = todo('todo', '--json');
  assert.equal(listed.status, 0, listed.stderr);
  // A merge step labelled cl:needs-human is the owner's by hand; one without it is cedarloom merge's.
  // Steps targeting an issue or pull request carry createdAt (null when host omits it); non-item steps omit createdAt.
  const listedSteps = JSON.parse(listed.stdout).steps;
  assert.deepEqual(listedSteps.map((s) => [s.kind, s.target, s.command ?? s.page, s.createdAt]), [
    ['watcher', '', ['cedarloom', 'start'], undefined],
    ['merge', 'o/r#1', 'https://github.com/o/r/pull/1', '2026-01-01T00:00:00Z'],
    ['merge', 'o/r#3', ['cedarloom', 'merge'], '2026-01-01T00:00:00Z'],
    ['needs-human', 'o/r#2', 'https://github.com/o/r/pull/2', '2026-01-01T00:00:00Z'],
  ]);

  // status counts them; the status line prints its counts, and without counts it prints none and starts a status that writes them.
  const order = join(home, 'state', 'cedarloom', 'watcher', 'order.json');
  mkdirSync(dirname(order), { recursive: true });
  const start = (repo, number, held) => ({ class: 'issue', source: 'queue', repo, number, issue: `${repo}#${number}`, title: 't', priority: 'normal', held });
  writeFileSync(order, JSON.stringify([start('o/r', 4, null), start('o/r', 5, 'the worker cap')]));
  // The watcher's note of a red default branch (its commit, failed check and adopted fix) is on the line too.
  writeFileSync(join(dirname(order), 'notes.json'), JSON.stringify([{ at: '2026-12-09T09:00:00Z', key: 'o/r main', text: 'red at abc1234 (ci / unit), merges held, adopted #3 as the fix', hold: 'merges' }]));
  const line = 'cedarloom: 0 running, 4 owner steps, next o/r#5 | red o/r main: red at abc1234 (ci / unit), merges held, adopted #3 as the fix\n';
  const status = todo('status');
  assert.equal(status.stdout.split('\n')[0], line.trim(), status.stderr);
  assert.equal(todo('statusline').stdout, line);
  const counts = join(dirname(order), 'status-line.json');
  rmSync(counts);
  assert.equal(todo('statusline').stdout, '');
  const pause = new Int32Array(new SharedArrayBuffer(4));
  for (const end = Date.now() + 60_000; Date.now() < end && !readFileSync(counts, 'utf8');) Atomics.wait(pause, 0, 0, 200);
  assert.equal(todo('statusline').stdout, line);
  // Counts older than 5 minutes are read again; a step not read leaves the earlier counts.
  writeFileSync(counts, JSON.stringify({ ...JSON.parse(readFileSync(counts, 'utf8')), at: new Date(Date.now() - 10 * 60_000).toISOString() }));
  host.host({ ...data, offline: true });
  assert.equal(todo('status').status, 1);
  assert.equal(todo('statusline').stdout, line);

  // Logged out when the script is written: the login is a step by hand, with its page; no to the watcher's start. The script merges
  // nothing, and the steps to take by hand follow.
  host.host({ ...data, loggedOut: true });
  const file = join(home, 'todo.sh');
  assert.equal(todo('todo', '--script', file).status, 0);
  const bash = (input) => spawnSync('bash', [file], { env: { PATH: '/usr/bin:/bin', CLAUDE_CONFIG_DIR: join(home, 'claude'), XDG_CONFIG_HOME: join(home, 'config'), XDG_STATE_HOME: join(home, 'state') }, input, encoding: 'utf8' });
  // A second yes would run a merge step the script must not hold.
  const first = bash('n\ny\n');
  assert.equal(first.status, 0, first.stderr);
  assert.match(first.stdout, /^login : .*gh auth login \(by hand: https:\/\/github\.com\/CedarLoom\/cedarloom\/blob\/main\/docs\/providers\/index\.md#support\)$/m);
  assert.ok(first.stdout.includes('https://github.com/o/r/pull/1)'), first.stdout);
  assert.ok(first.stdout.trimEnd().endsWith('https://github.com/o/r/pull/2)'), first.stdout);
  assert.ok(!host.calls().some(([, operation]) => operation === 'mergePullRequest'));

  // No step can be checked: the script names each, goes on to the next and fails.
  host.host({ ...data, offline: true });
  const offline = bash('n\n');
  assert.equal(offline.status, 1, offline.stdout);
  assert.match(offline.stdout, /^FAILED merge o\/r#1: not checked\n(.*\n)*FAILED needs-human o\/r#2: not checked$/m);

  // Logged in, merged and closed by now: the login and the steps by hand are not printed.
  host.host({ ...data, state: { 'o/r#1': 'MERGED', 'o/r#2': 'CLOSED' } });
  const second = bash('n\n');
  assert.equal(second.status, 0, second.stdout);
  assert.ok(!/^login /m.test(second.stdout), second.stdout);
  assert.ok(!second.stdout.includes('pull/'), second.stdout);
});

test('cli: merge command merges in order and stops: the watcher\'s own code last; at a changed head, a step no longer open or a failed merge', async () => {
  const step = (target, watcher = false) => ({ target, head: `h-${target}`, base: 'main', watcher });
  const run = async (answer, state = {}, failing = null) => {
    const merges = [];
    const done = await mergeRun([step('o/r#1', true), step('o/r#2'), step('o/r#3')], answer, {
      reread: async (target) => ({ head: `h-${target}`, base: 'main', why: 'from a fork', unknown: false, ...state[target]?.() }),
      merge: async (s) => { merges.push(`${s.target} ${s.head}`); return s.target === failing ? 'refused' : null; },
      say: () => {},
      pause: async () => {},
    });
    return { done, merges };
  };
  assert.deepEqual(await run('all'), { done: true, merges: ['o/r#2 h-o/r#2', 'o/r#3 h-o/r#3', 'o/r#1 h-o/r#1'] });
  // The numbers count in the listed order, the watcher's own code last.
  assert.deepEqual(await run('3 1'), { done: true, merges: ['o/r#2 h-o/r#2', 'o/r#1 h-o/r#1'] });
  for (const answer of ['', 'none']) assert.deepEqual(await run(answer), { done: true, merges: [] });
  for (const answer of ['yes', '4', '1 1', 'all 1']) assert.deepEqual(await run(answer), { done: false, merges: [] });
  assert.deepEqual(await run('all', { 'o/r#3': () => ({ head: 'moved' }) }), { done: false, merges: ['o/r#2 h-o/r#2'] });
  assert.deepEqual(await run('all', { 'o/r#2': () => ({ base: 'next' }) }), { done: false, merges: [] });
  assert.deepEqual(await run('all', { 'o/r#3': () => ({ why: null }) }), { done: false, merges: ['o/r#2 h-o/r#2'] });
  assert.deepEqual(await run('all', {}, 'o/r#2'), { done: false, merges: ['o/r#2 h-o/r#2'] });
  // A merge state GitHub still computes is read again until it is known.
  let reads = 0;
  assert.deepEqual(await run('2', { 'o/r#3': () => ({ unknown: (reads += 1) < 3 }) }), { done: true, merges: ['o/r#3 h-o/r#3'] });
  assert.deepEqual(await run('2', { 'o/r#3': () => ({ unknown: true, why: null }) }), { done: false, merges: [] });
});

test("cli: the watcher's own code that decides merges, trust and the guard is owner-only by this repository's cedarloom.json, and its helpers are on none of the lists", () => {
  const { ownerPaths, sensitivePaths } = JSON.parse(readFileSync(new URL('../../cedarloom.json', import.meta.url), 'utf8'));
  // An entry whose file moved away holds nothing.
  for (const path of [...Object.values(ownerPaths).flatMap((kind) => kind.block), ...sensitivePaths]) assert.ok(existsSync(new URL('../../' + path, import.meta.url)), path);
  const policy = { merge: { ownerOnlyPaths: [...OWNER_ONLY, ...Object.values(ownerPaths).flatMap((kind) => kind.block)], ownerOnlyNames: OWNER_ONLY_NAMES } };
  const watcher = ['packages/config/src/config.mts', 'packages/providers/src/call.mts'];
  assert.ok(watcher.every((file) => WATCHER_CODE.some((folder) => file.startsWith(folder))));
  const owners = [...watcher, 'packages/hosts/src/antigravity.mts', 'packages/hosts/src/claude.mts', 'packages/hosts/src/codex.mts', 'packages/hosts/src/opencode.mts', 'packages/hosts/src/agent/antigravity.mts', 'packages/hosts/src/agent/claude.mts', 'packages/hosts/src/agent/codex.mts', 'packages/hosts/src/agent/opencode.mts', 'packages/hosts/src/agent/usage.mts', 'packages/extensions/src/extension-catalog.json', 'packages/extensions/src/ext.mts', 'plugins/cedarloom/skills/workflow/scripts/threads.mts', 'plugins/cedarloom/skills/workflow/scripts/text.mts', 'packages/config/src/policy.mts', 'plugins/cedarloom/hooks/guard/guard.mts', 'plugins/cedarloom/hooks/claude-code.json', 'plugins/cedarloom/.claude-plugin/plugin.json', 'packages/watcher/src/merge/merge-before.mts', 'packages/shared/src/issue-text.mts', 'packages/shared/src/prose.mts', 'packages/watcher/src/merge-checks.mts', 'packages/config/src/merge.mts', 'packages/watcher/src/ready.mts', 'packages/shared/src/precheck.mts', 'packages/shared/src/thread.mts', 'packages/shared/src/git.mts', 'packages/config/src/grade.mts', 'packages/config/src/hook-config.mts', 'packages/guard/src/action-log.mts', 'packages/shared/src/ranks.mts', 'packages/watcher/src/log-tail.mts', 'packages/hosts/src/agent/guard-probe.mts', 'packages/contracts/src/model.mts', 'packages/providers/src/model/registry.mts', 'packages/contracts/src/tracker.mts', 'packages/providers/src/tracker/github/repository.mts', 'packages/providers/src/tracker/github/app.mts', 'packages/tracker-gitlab/src/repository.mts', 'packages/tracker-gitea/src/repository.mts', 'packages/tracker-azure/src/repository.mts', 'packages/providers/src/session/cleanup.mts', 'packages/providers/src/session/credentials.mts', 'packages/providers/src/session/origin.mts', 'packages/providers/src/session/pinned-env.mts', 'packages/providers/src/session/plain.mts', 'packages/providers/src/session/runner.mts', 'packages/providers/src/session/settings.mts', 'packages/providers/src/session/start.mts', 'packages/providers/src/session/status.mts', 'packages/providers/src/session/worker.mts', 'packages/providers/src/session/worker-files.mts', 'packages/providers/src/session/worktree.mts', 'cli/src/atomic.mts'];
  const others = ['packages/shared/src/order.mts', 'packages/shared/src/metrics.mts', 'packages/shared/src/log.mts', 'packages/providers/src/accounts/cswap.mts', 'packages/providers/src/tracker/issue.mts', 'packages/providers/src/tracker/github/issues.mts', 'packages/providers/src/sandbox/srt.mts', 'packages/providers/src/notify/ntfy.mts', 'packages/providers/src/batch/extension.mts', 'packages/providers/src/model/openrouter.mts', 'packages/providers/src/tracker/repository-events.mts'];
  for (const file of [...owners, ...others]) assert.ok(existsSync(new URL(`../../${file}`, import.meta.url)), file);
  assert.deepEqual(ownerOnly(policy, [...others, ...owners], []), owners);
});

test('cli: merge refuses without a terminal before any read of GitHub', () => {
  const { home, cli } = setup(JSON.stringify({ watch: { repos: { 'o/r': { path: '/tmp/o-r' } } } }));
  const bin = join(home, 'bin');
  mkdirSync(bin);
  writeFileSync(join(bin, 'gh'), `#!/bin/sh\necho "$@" >> '${home}/gh'\nexit 1\n`, { mode: 0o755 });
  const out = cli.env({ PATH: `${bin}:/usr/bin:/bin` })('merge');
  assert.equal(out.status, 1, out.stderr);
  assert.ok(!existsSync(join(home, 'gh')));
});

test('cli: status and status --json print the stored counts while they are fresh, with a gh that fails every call', () => {
  const { home, cli } = setup(JSON.stringify({ watch: { repos: { 'o/r': { path: '/tmp/o-r' } } } }));
  const bin = join(home, 'bin');
  mkdirSync(bin);
  writeFileSync(join(bin, 'gh'), '#!/bin/sh\nexit 1\n', { mode: 0o755 });
  const counts = join(home, 'state', 'cedarloom', 'watcher', 'status-line.json');
  mkdirSync(dirname(counts), { recursive: true });
  const stored = { at: new Date().toISOString(), running: 2, steps: 7, next: 'o/r#5', red: [] };
  writeFileSync(counts, JSON.stringify(stored));
  const status = cli.env({ PATH: `${bin}:/usr/bin:/bin` })('status');
  assert.equal(status.status, 0, status.stderr);
  assert.equal(status.stdout.split('\n')[0], 'cedarloom: 2 running, 7 owner steps, next o/r#5');
  const json = cli.env({ PATH: `${bin}:/usr/bin:/bin` })('status', '--json');
  assert.equal(json.status, 0, json.stderr);
  assert.deepEqual(JSON.parse(json.stdout).counts, stored);
});

test('cli: status --json exits 1 after a warning with its document whole, the part not read null, and prints none on an error', () => {
  const { home, file, cli } = setup(JSON.stringify({ watch: { repos: { 'o/r': { path: '/tmp/o-r' } } } }));
  const bin = join(home, 'bin');
  mkdirSync(bin);
  writeFileSync(join(bin, 'gh'), '#!/bin/sh\nexit 1\n', { mode: 0o755 });
  // No stored counts: the live read fails at gh and warns.
  const warned = cli.env({ PATH: `${bin}:/usr/bin:/bin` })('status', '--json');
  assert.equal(warned.status, 1, warned.stderr);
  assert.match(warned.stderr, /^warning: /m);
  assert.equal(JSON.parse(warned.stdout).counts, null);
  writeFileSync(file, '{');
  const broken = cli.env({ PATH: `${bin}:/usr/bin:/bin` })('status', '--json');
  assert.notEqual(broken.status, 0);
  assert.equal(broken.stdout, '');
});

test('cli: status names needsHuman never while the user config sets it, which config set writes there and refuses for a repository, and config set writes a watch entry\'s actions', () => {
  const { home, file, cli } = setup(JSON.stringify({ watch: { repos: { 'o/r': { path: '/tmp/o-r' } } } }));
  const bin = join(home, 'bin');
  mkdirSync(bin);
  writeFileSync(join(bin, 'gh'), '#!/bin/sh\nexit 1\n', { mode: 0o755 });
  const counts = join(home, 'state', 'cedarloom', 'watcher', 'status-line.json');
  mkdirSync(dirname(counts), { recursive: true });
  writeFileSync(counts, JSON.stringify({ at: new Date().toISOString(), running: 0, steps: 0, next: null, red: [] }));
  const status = () => cli.env({ PATH: `${bin}:/usr/bin:/bin` })('status').stdout.split('\n');
  assert.ok(!status().includes('needsHuman: never'));
  const refused = cli('config', 'set', 'watch.repos.o/r.needsHuman', 'never');
  assert.match(refused.stderr, /needsHuman: "never" is set only as the user config's top-level needsHuman/);
  assert.match(cli('config', 'set', 'watch.repos.o/r.needsHuman', 'every').stderr, /watch\.repos\["o\/r"\]\.needsHuman: "every" is now "always"/);
  const set = cli('config', 'set', 'needsHuman', 'never');
  assert.equal(set.status, 0, set.stderr);
  assert.equal(JSON.parse(readFileSync(file, 'utf8')).needsHuman, 'never');
  assert.ok(status().includes('needsHuman: never'));
  // A watch entry's actions is one of its keys, not part of the repository's name.
  const actions = cli('config', 'set', 'watch.repos.o/r.actions', '{"removals":"ask"}');
  assert.equal(actions.status, 0, actions.stderr);
  assert.deepEqual(JSON.parse(readFileSync(file, 'utf8')).watch.repos, { 'o/r': { path: '/tmp/o-r', actions: { removals: 'ask' } } });
});

test('cli: attention marks entries seen or resolved in the watcher\'s state, lists them, and status counts them', () => {
  const { home, cli } = setup('{}');
  const counts = join(home, 'state', 'cedarloom', 'watcher', 'status-line.json');
  mkdirSync(dirname(counts), { recursive: true });
  writeFileSync(counts, JSON.stringify({ at: new Date().toISOString(), running: 0, steps: 0, next: null, red: [] }));
  assert.equal(cli('attention', 'resolve', 'task-gave-up:o/r#5', 'mishap:slow-ci').status, 0);
  assert.equal(cli('attention', 'seen', 'mishap:slow-ci').status, 0);
  const listed = cli('attention', 'list', '--json');
  assert.equal(listed.status, 0, listed.stderr);
  assert.deepEqual(JSON.parse(listed.stdout).marks.map(({ id, state }) => [id, state]), [['task-gave-up:o/r#5', 'resolved'], ['mishap:slow-ci', 'seen']]);
  assert.ok(cli('status').stdout.split('\n').includes('attention: 1 seen, 1 resolved'));
});

test('cli: resources --since 24h --json adds the watcher\'s readings of the last 24 hours as past, oldest first', () => {
  const { home, cli } = setup('{}');
  const dir = join(home, 'state', 'cedarloom', 'watcher');
  mkdirSync(dir, { recursive: true });
  const hours = (n) => new Date(Date.now() - n * 3_600_000).toISOString();
  const reading = (at, usedBytes) => ({ at, machine: { usedBytes, pressure: 'normal' }, components: { workers: { rssBytes: 100, cpuPercent: 1.5 }, watcher: { rssBytes: 50, cpuPercent: 0.2 } } });
  const fixture = [reading(hours(30), 1), reading(hours(20), 2), reading(hours(1), 3)];
  writeFileSync(join(dir, 'resources.jsonl'), fixture.map((r) => `${JSON.stringify(r)}\n`).join(''));
  const out = cli('resources', '--since', '24h', '--json');
  assert.equal(out.status, 0, out.stderr);
  assert.deepEqual(JSON.parse(out.stdout).past, fixture.slice(1));
  assert.equal(cli('resources', '--since', '24h').status, 2);
});

test('cli: status shows the compressor, free memory and load from the machine-wide readings', () => {
  const { home, cli } = setup(JSON.stringify({ watch: { repos: { 'o/r': { path: '/tmp/o-r' } } } }));
  const bin = join(home, 'bin');
  mkdirSync(bin);
  writeFileSync(join(bin, 'gh'), '#!/bin/sh\nexit 1\n', { mode: 0o755 });
  const state = join(home, 'state', 'cedarloom', 'watcher');
  mkdirSync(state, { recursive: true });
  writeFileSync(join(state, 'status-line.json'), JSON.stringify({ at: new Date().toISOString(), running: 1, steps: 0, next: null, red: [] }));
  const GiB = 2 ** 30;
  const machine = { free: 0, available: 2 * GiB, compressor: 16.4 * GiB, total: 36 * GiB, pressure: 4, swapped: 0, load: 87.8, cores: 18, diskFree: 50 * GiB };
  writeFileSync(join(state, 'watcher.json'), JSON.stringify({ machine }));
  const out = cli.env({ PATH: `${bin}:/usr/bin:/bin` })('status');
  assert.equal(out.status, 0, out.stderr);
  assert.match(out.stdout, /^machine: free 0\.0 GiB of 36\.0 GiB, available 2\.0 GiB, compressor 16\.4 GiB, load 87\.8 of 18 cores, pressure critical, disk 50\.0 GiB free$/m);
  const json = cli.env({ PATH: `${bin}:/usr/bin:/bin` })('status', '--json');
  assert.equal(json.status, 0, json.stderr);
  assert.deepEqual(JSON.parse(json.stdout).machine, machine);
});

test('cli: todo lists owner issues: each open needs-human or decision issue of a watched repository but a deferred one, with its page', () => {
  const { home, cli } = setup(JSON.stringify({ watch: { repos: { 'o/b': { path: '/tmp/o-b' }, 'o/a': { path: '/tmp/o-a' } } } }));
  const issue = (repo, number, title, labels, state = 'OPEN', createdAt = `2026-01-0${number}T00:00:00Z`) => ({ number, title, state, body: '', url: `https://github.com/${repo}/issues/${number}`, labels: labels.map((name) => ({ name })), createdAt, updatedAt: '', closedAt: null });
  fakeHost(home, hostAnswer, {
    issues: { 'o/a': { 'cl:needs-decision': [{ ...issue('o/a', 2, 'Which name?', ['cl:needs-decision']), createdAt: undefined }, issue('o/a', 3, 'Later', ['cl:needs-decision', 'cl:deferred'])] }, 'o/b': { 'cl:needs-human': [issue('o/b', 5, 'Pick a plan', ['cl:needs-human', 'bug'])] } },
    items: { 'o/a#2': issue('o/a', 2, 'Which name?', ['cl:needs-decision'], 'CLOSED') },
  });
  const run = cli.env({ PATH: '/usr/bin:/bin' });
  const steps = JSON.parse(run('todo', '--json').stdout).steps.filter((s) => s.kind === 'owner-issue');
  assert.deepEqual(steps, [
    { kind: 'owner-issue', target: 'o/b#5', reason: 'labelled cl:needs-human: Pick a plan', page: 'https://github.com/o/b/issues/5', createdAt: '2026-01-05T00:00:00Z' },
    { kind: 'owner-issue', target: 'o/a#2', reason: 'labelled cl:needs-decision: Which name?', page: 'https://github.com/o/a/issues/2', createdAt: null },
  ]);
  // The script's check reads the issue again: closed since, it is done.
  assert.equal(run('todo', '--check', 'owner-issue', 'o/a#2').stdout.trim(), 'done: no longer open');
});

test('cli: todo names the unmet rule and the unresolved review threads of a blocked needs-human pull request', () => {
  const { home, cli } = setup(JSON.stringify({ watch: { repos: { 'o/r': { path: '/tmp/o-r' } } } }));
  // The rules require thread resolution and no approving review; 5 review threads are unresolved.
  fakeHost(home, hostAnswer, { open: { 'o/r': [openPr('o/r', 1, 'BLOCKED')] }, heads: { 1: 'o/r' }, threads: { 'o/r#1': [{}, {}, {}, {}, {}] }, rules: { approvals: 0, resolvedThreads: true, requiredChecks: [], signedCommits: false, unread: [] } });
  const listed = cli.env({ PATH: '/usr/bin:/bin' })('todo', '--json');
  assert.deepEqual(JSON.parse(listed.stdout).steps.filter((s) => s.kind === 'needs-human').map((s) => s.reason), ['labelled cl:needs-human: blocked: 5 unresolved review thread(s); the rules require thread resolution']);
});

test('cli: todo names a host the user config\'s agents name, with its CLI, that lacks the plugin at this version', () => {
  const { home, cli } = setup(JSON.stringify({ agents: ['claude', 'codex'] }));
  fakeHost(home, hostAnswer, {});
  const bin = join(home, 'host-bin');
  mkdirSync(bin);
  writeFileSync(join(bin, 'codex'), '#!/bin/sh\nexit 0\n', { mode: 0o755 });
  const steps = JSON.parse(cli.env({ PATH: `${bin}:/usr/bin:/bin`, CODEX_HOME: join(home, 'codex-home') })('todo', '--json').stdout).steps.filter((s) => s.kind === 'host-plugin');
  assert.deepEqual(steps.map((s) => [s.target, s.command]), [['codex', ['cedarloom', 'update']]]);
});

test('cli: todo keeps each run\'s head repository in run-heads.json, so a run the host answers once still counts as the repository\'s own', () => {
  const { home, cli } = setup(JSON.stringify({ watch: { repos: { 'o/r': { path: '/tmp/o-r' } } } }));
  const host = fakeHost(home, hostAnswer, { open: { 'o/r': [openPr('o/r', 21, 'CLEAN')] }, heads: { 21: 'o/r' } });
  const merges = () => JSON.parse(cli.env({ PATH: '/usr/bin:/bin' })('todo', '--json').stdout).steps.filter((s) => s.kind === 'merge').map((s) => s.target);
  assert.deepEqual(merges(), ['o/r#21']);
  // The host answers the run no more: run-heads.json still names its head repository.
  host.host({ open: { 'o/r': [openPr('o/r', 21, 'CLEAN')] }, heads: {} });
  assert.deepEqual(merges(), ['o/r#21']);
});

test('cli: todo keeps the repository order in its steps', () => {
  const { home, cli } = setup(JSON.stringify({ watch: { repos: { 'o/b': { path: '/tmp/o-b' }, 'o/a': { path: '/tmp/o-a' } } } }));
  fakeHost(home, hostAnswer, { open: { 'o/a': [openPr('o/a', 1, 'CLEAN'), openPr('o/a', 2, 'DIRTY')], 'o/b': [openPr('o/b', 3, 'CLEAN'), openPr('o/b', 4, 'DIRTY')] }, heads: { 1: 'o/a', 2: 'o/a', 3: 'o/b', 4: 'o/b' } });
  const steps = JSON.parse(cli.env({ PATH: '/usr/bin:/bin' })('todo', '--json').stdout).steps.filter((s) => s.target);
  assert.deepEqual(steps.map((s) => [s.kind, s.target]), [['merge', 'o/b#3'], ['merge', 'o/a#1'], ['needs-human', 'o/b#4'], ['needs-human', 'o/a#2']]);
});

test('cli: todo lists first the steps that unblock the most issues: a pull request by the issues it closes, the others in their order', () => {
  const { home, cli } = setup(JSON.stringify({ watch: { repos: { 'o/r': { path: '/tmp/o-r' } } } }));
  // #1 closes two issues that block 2 open issues between them, and a closed one; #2 and #3 close none.
  fakeHost(home, hostAnswer, {
    open: { 'o/r': [openPr('o/r', 3, 'CLEAN'), openPr('o/r', 2, 'DIRTY'), openPr('o/r', 1, 'DIRTY')] }, heads: { 1: 'o/r', 2: 'o/r', 3: 'o/r' },
    closing: { 'o/r#1': [{ repo: 'o/r', number: 7 }, { repo: 'o/r', number: 8 }] },
    blocking: { 'o/r#7': [{ repo: 'o/r', number: 9, state: 'OPEN' }, { repo: 'o/r', number: 10, state: 'CLOSED' }], 'o/r#8': [{ repo: 'o/r', number: 11, state: 'OPEN' }] },
  });
  const listed = cli.env({ PATH: '/usr/bin:/bin' })('todo', '--json');
  assert.deepEqual(JSON.parse(listed.stdout).steps.filter((s) => s.target).map((s) => [s.kind, s.target, s.unblocks]), [['needs-human', 'o/r#1', 2], ['merge', 'o/r#3', undefined], ['needs-human', 'o/r#2', undefined]]);
});

test('cli: push-only todo lists the watcher\'s note of a failed push-only run once, with its workflow name and run link, until the watcher clears it', () => {
  const { home, cli } = setup(JSON.stringify({ watch: { repos: { 'o/r': { path: '/tmp/o-r' } } } }));
  fakeHost(home, hostAnswer);
  const state = join(home, 'state', 'cedarloom', 'watcher');
  mkdirSync(state, { recursive: true });
  const notes = (hold, text) => writeFileSync(join(state, 'notes.json'), JSON.stringify([{ at: '2026-12-14T06:20:00.000Z', key: 'o/r main push-only', text, hold }]));
  notes('owner', 'failed at caf2ab7, merges go on: Release https://github.com/o/r/actions/runs/7');
  const todo = cli.env({ PATH: '/usr/bin:/bin' });
  const owner = () => JSON.parse(todo('todo', '--json').stdout).steps.filter((s) => s.kind === 'owner').map((s) => [s.target, s.reason, s.page]);
  assert.deepEqual(owner(), [['o/r main push-only', 'failed at caf2ab7, merges go on: Release https://github.com/o/r/actions/runs/7', 'https://github.com/o/r/actions/runs/7']]);
  notes(null, 'none failed at b643505');
  assert.deepEqual(owner(), []);
  assert.equal(todo('todo', '--check', 'owner', 'o/r main push-only').stdout, 'done: no longer open\n');
});

test('cli: todo names a hold that comes back after the label\'s removal, with the sensitive paths of the pull request', () => {
  const { home, cli } = setup(JSON.stringify({ merge: true, sensitivePaths: ['secret'], watch: { repos: { 'o/r': { path: '/tmp/o-r' } } } }));
  // A built-in path, a nested owner-only name and the config's sensitivePaths hold; the last of four is counted. A fork the watcher never
  // merges keeps no label coming back.
  fakeHost(home, hostAnswer, { open: { 'o/r': [
    openPr('o/r', 1, 'CLEAN', { paths: ['src/a.ts', '.github/workflows/ci.yml', 'cedarloom.json', 'secret/key', 'web/.claude/settings.json'] }),
    openPr('o/r', 2, 'DIRTY', { paths: ['.devcontainer/devcontainer.json'] }),
    openPr('o/r', 3, 'DIRTY', { paths: ['src/b.ts'] }),
    openPr('o/r', 4, 'DIRTY', { paths: ['cedarloom.json'], isCrossRepository: true }),
  ] }, heads: { 1: 'o/r', 2: 'o/r', 3: 'o/r', 4: 'o/r' } });
  const listed = cli.env({ PATH: '/usr/bin:/bin' })('todo', '--json');
  assert.equal(listed.status, 0, listed.stderr);
  assert.deepEqual(JSON.parse(listed.stdout).steps.filter((s) => s.target).map((s) => [s.kind, s.target, s.reason, s.sensitive]), [
    ['merge', 'o/r#1', 'green and clean, labelled cl:needs-human; comes back after removal: changes .github/workflows/ci.yml, cedarloom.json, secret/key and 1 more; merge or close it yourself: https://github.com/o/r/pull/1', ['.github/workflows/ci.yml', 'cedarloom.json', 'secret/key', 'web/.claude/settings.json']],
    ['needs-human', 'o/r#2', 'labelled cl:needs-human: a merge conflict; comes back after removal: changes .devcontainer/devcontainer.json; merge or close it yourself', ['.devcontainer/devcontainer.json']],
    ['needs-human', 'o/r#3', 'labelled cl:needs-human: a merge conflict', undefined],
    ['needs-human', 'o/r#4', 'labelled cl:needs-human: a merge conflict', undefined],
  ]);
});

test('cli: todo lists steps from the watched pull requests in a fresh pulls.json with a host that fails every call, and --refresh or older entries read the host', () => {
  const { home, cli } = setup(JSON.stringify({ watch: { repos: { 'o/r': { path: '/tmp/o-r' }, 'o/idle': { path: '/tmp/o-idle' } } } }));
  const state = join(home, 'state', 'cedarloom', 'watcher');
  mkdirSync(state, { recursive: true });
  const now = new Date().toISOString();
  const polledPr = (n, mergeStateStatus, labels, extra = {}) => ({
    number: n, url: `https://github.com/o/r/pull/${n}`, title: `p${n}`, author: { login: 'me' },
    headRefName: `b-${n}`, headRefOid: `sha${n}`, baseRefName: 'main', isDraft: false, isCrossRepository: false,
    labels: labels.map((name) => ({ name })), mergeable: 'MERGEABLE', mergeStateStatus, reviewDecision: '',
    checks: [{ name: 'ci', workflow: 'w', state: 'completed', conclusion: 'SUCCESS', runId: 21, startedAt: '2026-12-14T00:00:00Z', completedAt: '', url: 'https://github.com/o/r/actions/runs/21/job/1' }],
    createdAt: '2026-12-14T00:00:00Z', updatedAt: '2026-12-14T00:05:00Z', files: [], changedFiles: 0, ...extra,
  });
  writeFileSync(join(state, 'run-heads.json'), JSON.stringify({ 21: { repo: 'o/r', at: now } }));
  writeFileSync(join(state, 'pulls.json'), JSON.stringify({
    repos: {
      'o/r': { polled: now, merge: false, sensitivePaths: [], ownerPaths: OWNED },
      'o/idle': { polled: now, merge: true, sensitivePaths: [], ownerPaths: OWNED },
    },
    pulls: {
      'o/r#1': polledPr(1, 'CLEAN', ['cl:needs-human']),
      'o/r#2': polledPr(2, 'DIRTY', ['cl:needs-human']),
      'o/r#3': polledPr(3, 'CLEAN', []),
    },
  }));
  const data = { open: { 'o/r': [openPr('o/r', 9, 'CLEAN', { checks: [ranCheck('o/r', 21)] })] }, heads: { 21: 'o/r' } };
  const host = fakeHost(home, hostAnswer, { ...data, offline: true });
  const todo = cli.env({ PATH: '/usr/bin:/bin' });
  const offline = JSON.parse(todo('todo', '--json').stdout).steps.filter((s) => s.target);
  assert.deepEqual(offline.map((s) => [s.kind, s.target, s.command ?? s.page]), [
    ['merge', 'o/r#3', ['cedarloom', 'merge']],
    ['merge', 'o/r#1', 'https://github.com/o/r/pull/1'],
    ['needs-human', 'o/r#2', 'https://github.com/o/r/pull/2'],
  ]);

  // --refresh ignores fresh pulls.json and reads the host; an entry older than two polls reads the host without --refresh.
  host.host(data);
  const refreshed = JSON.parse(todo('todo', '--json', '--refresh').stdout).steps.filter((s) => s.target);
  assert.deepEqual(refreshed.map((s) => [s.kind, s.target]), [['merge', 'o/r#9']]);

  const stale = new Date(Date.now() - 7 * 60_000).toISOString();
  writeFileSync(join(state, 'pulls.json'), JSON.stringify({
    repos: { 'o/r': { polled: stale, merge: false, sensitivePaths: [], ownerPaths: OWNED }, 'o/idle': { polled: now, merge: true, sensitivePaths: [], ownerPaths: OWNED } },
    pulls: { 'o/r#1': polledPr(1, 'CLEAN', ['cl:needs-human']) },
  }));
  const aged = JSON.parse(todo('todo', '--json').stdout).steps.filter((s) => s.target);
  assert.deepEqual(aged.map((s) => [s.kind, s.target]), [['merge', 'o/r#9']]);

  // A fresh entry without its checks is no clean pull request without checks: its repository reads the host.
  const unchecked = { ...polledPr(1, 'CLEAN', ['cl:needs-human']), checks: undefined };
  writeFileSync(join(state, 'pulls.json'), JSON.stringify({
    repos: { 'o/r': { polled: now, merge: false, sensitivePaths: [], ownerPaths: OWNED }, 'o/idle': { polled: now, merge: true, sensitivePaths: [], ownerPaths: OWNED } },
    pulls: { 'o/r#1': unchecked },
  }));
  const live = JSON.parse(todo('todo', '--json').stdout).steps.filter((s) => s.target);
  assert.deepEqual(live.map((s) => [s.kind, s.target]), [['merge', 'o/r#9']]);
});

test('cli: overview joins the watcher\'s jobs, notes and needs-human reasons with the watched repositories\' pull requests, and fits 80 columns before the URL', () => {
  const { home, cli } = setup(JSON.stringify({ watch: { repos: { 'o/r': { path: '/tmp/o-r' } } } }));
  const state = join(home, 'state', 'cedarloom', 'watcher');
  mkdirSync(state, { recursive: true });
  // The watcher's last poll names the review bots its config of o/r lists, cedarloom.json's too.
  writeFileSync(join(state, 'pulls.json'), JSON.stringify({ repos: { 'o/r': { polled: new Date().toISOString(), reviewBots: ['coderabbitai[bot]'] } }, pulls: {} }));
  const job = (fields) => ({ sessionProvider: 'plain', repo: 'o/r', branch: 'b', started: '2026-12-09T08:00:00.000Z', ...fields });
  writeFileSync(join(state, 'jobs.json'), JSON.stringify([
    job({ job: 'b1', issue: 7 }),
    job({ job: 'f1', pr: 3, followUp: true, waited: [{ cause: 'owner', from: '2026-12-09T08:30:00.000Z' }] }),
    job({ job: 'w1', issue: 9, stopped: true }),
    job({ job: 'h1', pr: 5, handled: true }),
  ]));
  // The newest line of each key since the watcher's start; a line whose text says held but holds nothing is no hold.
  const note = (key, text, hold = null) => ({ at: '2026-12-09T09:00:02.000Z', key, text, hold });
  writeFileSync(join(state, 'notes.json'), JSON.stringify([
    note('o/r#3 reviews', 'at abc1234 review requested from a'),
    note('o/r#3', 'skip: it waits for the owner (cl:needs-human)'),
    note('o/r#4', 'wait: merge is off'),
    note('o/r#7', 'not picked: blocked by #6', 'start'),
    note('o/r#8', 'build worker c0 started on feat/8-x'),
    note('o/r#12', 'not picked: blocked by #6', 'start'),
    note('o/r#11', 'follow-up held: host: ceiling 2', 'start'),
    note('cleanup o/r', 'deleted branches b, which held abc1234'),
    note('o/s main', 'red at def5678, merges held, adopted #2 as the fix', 'merges'),
    note('o/r ready issues', 'held: host: ceiling 2', 'start'),
    note('o/r main', 'red at abc1234, merges held, adopted #10 as the fix', 'merges'),
  ]));
  writeFileSync(join(state, 'owner.json'), JSON.stringify({
    'o/r#3': { reason: 'cl:needs-human: 6 follow-ups ran and still a failed check', cap: null },
    'o/r#6': { reason: 'worker f2 stopped at its cap', cap: 'outputTokens' },
  }));
  const followUp = (author, n) => ({ author, association: 'OWNER', body: `CedarLoom follow-up ${n} of 6 at ${'a'.repeat(40)}: CI red: checks. A worker is on it.`, at: '', url: '' });
  const failed = { checks: [ranCheck('o/r', 1, 'FAILURE')] };
  // A pending commit status by its author: a review bot's goes to botChecks, out of checks.
  const status = (name, by) => ({ name, workflow: null, state: 'pending', conclusion: null, runId: null, startedAt: '', completedAt: '', url: '', by });
  const merged = (n, title, closedAt) => ({ number: n, title, url: `https://github.com/o/r/pull/${n}`, headRefName: `b${n}`, headRefOid: 'abc', isCrossRepository: false, labels: [], createdAt: '2020-01-01T00:00:00Z', closedAt });
  const item = (number, title, state) => ({ number, title, state, author: 'me', association: 'OWNER', body: '', at: '', url: '', labels: [], repo: 'o/r', pullRequest: false });
  // The open pull requests of the login, not another's; #12, which the host does not read (a deleted issue), keeps its hold.
  fakeHost(home, hostAnswer, {
    open: { 'o/r': [
      openPr('o/r', 4, 'BLOCKED', { title: `A title long enough to be cut ${'x'.repeat(80)}`, labels: [], ...failed }),
      openPr('o/r', 3, 'BLOCKED', { title: 'Three', reviewDecision: 'CHANGES_REQUESTED', ...failed }),
      openPr('o/r', 6, 'BLOCKED', { title: 'Six', checks: [ranCheck('o/r', 6), status('CodeRabbit', 'app/coderabbitai'), status('deploy', 'someone')] }),
      openPr('o/r', 5, 'BLOCKED', { title: 'Not mine', author: { login: 'someone' } }),
    ] },
    comments: { 'o/r#3': [followUp('me', 1), followUp('someone', 2), followUp('me', 2)] },
    merged: { 'o/r': [merged(2, 'Two', new Date(Date.now() - 3_600_000).toISOString()), merged(1, 'Old', '2020-01-01T00:00:00Z')] },
    items: Object.fromEntries([item(7, 'Seven', 'OPEN'), item(3, 'Three', 'OPEN'), item(8, 'Eight', 'OPEN'), item(11, 'Eleven', 'MERGED'), item(13, 'Thirteen', 'OPEN'), item(14, 'Fourteen', 'OPEN'), item(15, 'Fifteen', 'CLOSED')].map((i) => [`o/r#${i.number}`, i])),
    blocking: { 'o/r#14': [{ repo: 'o/r', number: 16, state: 'OPEN' }, { repo: 'x/y', number: 17, state: 'OPEN' }, { repo: 'o/r', number: 18, state: 'CLOSED' }] },
    branch: { 'o/r': 'FAILURE', 'o/s': 'SUCCESS' },
  });
  const run = cli.env({ PATH: '/usr/bin:/bin' });
  // A blocked and an unblocked ready issue; #15, closed since the watcher's read, is no longer ready.
  const ready = (number, priority, size, blockers, more = {}) => ({ number, title: `T${number}`, priority, size, ...more, blockers });
  const spec = { labels: ['cl:p1', 'area:ui'], assignees: ['ada'], risk: 'routine', goal: 'Ship it.', done: ['It ships.'] };
  const bare = { labels: [], assignees: [], risk: 'routine', goal: null, done: [] };
  writeFileSync(join(state, 'ready.json'), JSON.stringify({ 'o/r': { repo: 'o/r', read: '2026-12-09T09:00:02.000Z', issues: [ready(13, 'cl:p1', 'M', ['#14', 'x/y#2'], spec), ready(14, null, null, [], bare), ready(15, null, null, [], bare)] } }));
  // The guard's action log: counted per day within --since (24h, so from yesterday's day), newest first.
  const day = (back) => new Date(Date.now() - back * 86_400_000).toISOString().slice(0, 10);
  const action = (action) => `${JSON.stringify({ at: '', action, kind: 'gh issue comment', refused: false, command: 'gh issue comment 1' })}\n`;
  writeFileSync(join(state, `actions-${day(3)}.jsonl`), action('unclassified'));
  writeFileSync(join(state, `actions-${day(1)}.jsonl`), action('unclassified'));
  writeFileSync(join(state, `actions-${day(0)}.jsonl`), action('unclassified') + action('merge') + action('unclassified'));
  writeFileSync(join(state, 'watcher.json'), JSON.stringify({ ended: '2026-12-09T08:00:00.000Z error ended: signal SIGTERM', scopes: [{ name: 'host', maxOpenPullRequests: 20, workers: 2, open: 3, starting: 1 }, { name: 'repo o/r', maxWorkers: 2, maxOpenPullRequests: 5, workers: 2, open: 3, starting: 1 }] }));

  const out = run('overview', '--json');
  assert.equal(out.status, 0, out.stderr);
  assert.doesNotMatch(out.stderr, /not read/);
  const o = JSON.parse(out.stdout);
  assert.deepEqual([o.health.running, o.health.ended, o.health.sessionProvider, o.health.maxWorkers], [false, '2026-12-09T08:00:00.000Z error ended: signal SIGTERM', 'plain', 'auto']);
  assert.deepEqual(o.inProgress.map((j) => [j.kind, j.numbers, j.titles, j.status]), [['worker', [7], ['Seven'], 'running'], ['follow-up', [3], ['Three'], 'needs-you']]);
  assert.deepEqual(o.pullRequests.map((p) => [p.number, p.createdAt, p.checks, p.mergeState, p.review, p.followUps, p.needsOwner, p.capped, p.cap, p.watcher]), [
    [3, '2026-01-01T00:00:00Z', 'failure', 'blocked', 'changes_requested', 2, 'cl:needs-human: 6 follow-ups ran and still a failed check', false, null, 'skip: it waits for the owner (cl:needs-human)'],
    [4, '2026-01-01T00:00:00Z', 'failure', 'blocked', null, 0, null, false, null, 'wait: merge is off'],
    [6, '2026-01-01T00:00:00Z', 'pending', 'blocked', null, 0, 'worker f2 stopped at its cap', true, 'outputTokens', null],
  ]);
  assert.deepEqual(o.pullRequests.map((p) => p.botChecks), [[], [], ['CodeRabbit']]);
  assert.deepEqual(o.merged.map((p) => p.url), ['https://github.com/o/r/pull/2']);
  assert.deepEqual(o.actions, { days: [{ day: day(0), counts: { unclassified: 2, merge: 1 } }, { day: day(1), counts: { unclassified: 1 } }] });
  assert.deepEqual(o.held.map((h) => [h.at, h.reason]), [
    ['o/r#12', 'not picked: blocked by #6'],
    ['o/r ready issues', 'held: host: ceiling 2'],
    ['o/r main', 'red at abc1234, merges held, adopted #10 as the fix'],
  ]);
  assert.deepEqual(o.ready, [{ repo: 'o/r', read: '2026-12-09T09:00:02.000Z', issues: [
    { number: 13, title: 'T13', priority: 'cl:p1', size: 'M', ...spec, hold: false, blockers: ['#14', 'x/y#2'], blocks: 0, blocking: [] },
    { number: 14, title: 'T14', priority: null, size: null, ...bare, hold: false, blockers: [], blocks: 2, blocking: ['#16', 'x/y#17'] },
  ] }]);

  writeFileSync(join(state, 'order.json'), JSON.stringify(Array.from({ length: 11 }, (_, i) => ({ class: 'ready', source: 'label', repo: 'o/r', number: 20 + i, issue: `o/r#${20 + i}`, title: 'T', priority: 'normal', held: null }))));
  assert.deepEqual(JSON.parse(run('overview', '--json').stdout).next.map((r) => r.number), [20, 21, 22, 23, 24, 25, 26, 27, 28, 29]);

  const text = run('overview');
  assert.equal(text.status, 0, text.stderr);
  assert.match(text.stdout, /^o\/r#3 .* 2 .* https:\/\/github\.com\/o\/r\/pull\/3\n  cl:needs-human: 6 follow-ups ran and still a failed check\n/m);
  assert.match(text.stdout, /^o\/r#4 .* A title long enough[^.]*\.\.\. /m);
  assert.match(text.stdout, /^  worker f2 stopped at its cap; to go on: cedarloom cap o\/r#6 <x2\|unlimited>$/m);
  assert.match(text.stdout, /^host +2 +3\+1\/20\nrepo o\/r +2\/2 +3\+1\/5$/m);
  assert.match(text.stdout, /^o\/r +2 +1 +.+ ago$/m);
  for (const line of text.stdout.split('\n')) assert.ok(line.replace(/ *(https:\/\/\S+|URL)$/, '').length <= 80, line);
});

test('cli: overview names the worktree and branch of each running job, null before its status names a worktree', () => {
  const { home, cli } = setup(JSON.stringify({ watch: { repos: { 'o/r': { path: '/tmp/o-r' } } } }));
  const state = join(home, 'state', 'cedarloom', 'watcher');
  mkdirSync(state, { recursive: true });
  const job = (fields) => ({ sessionProvider: 'plain', repo: 'o/r', started: '2026-12-09T08:00:00.000Z', ...fields });
  writeFileSync(join(state, 'jobs.json'), JSON.stringify([job({ job: 'b1', issue: 7, branch: 'feat/7-x', worktree: '/work/o-r/feat-7-x' }), job({ job: 'f1', pr: 3, followUp: true, branch: 'fix/3-y' })]));
  const bin = join(home, 'bin');
  mkdirSync(bin);
  writeFileSync(join(bin, 'gh'), '#!/bin/sh\nexit 1\n', { mode: 0o755 });
  const o = JSON.parse(cli.env({ PATH: `${bin}:/usr/bin:/bin` })('overview', '--json').stdout);
  assert.deepEqual(o.inProgress.map((j) => [j.job, j.branch, j.worktree]), [['b1', 'feat/7-x', '/work/o-r/feat-7-x'], ['f1', 'fix/3-y', null]]);
});

test('cli: overview shows permissions: the provider\'s app in health when the session provider has permissionMode false', () => {
  const { home, cli } = setup(JSON.stringify({ session: 'orca', watch: { repos: {} } }));
  const bin = join(home, 'bin');
  mkdirSync(bin);
  writeFileSync(join(bin, 'gh'), `#!/bin/sh\necho '{"data":{"viewer":{"login":"me"},"open":{"issueCount":0,"nodes":[]},"merged":{"issueCount":0,"nodes":[]}}}'\n`, { mode: 0o755 });
  const run = cli.env({ PATH: `${bin}:/usr/bin:/bin` });
  const json = run('overview', '--json');
  assert.equal(json.status, 0, json.stderr);
  assert.equal(JSON.parse(json.stdout).health.permissions, "the provider's app");
  const text = run('overview');
  assert.equal(text.status, 0, text.stderr);
  assert.match(text.stdout, /^permissions: the provider's app$/m);
});

test('cli: list prints the session link under the worker row and list --json gives session', () => {
  const { home, cli } = setup('{}\n');
  const state = join(home, 'state', 'cedarloom', 'watcher');
  mkdirSync(state, { recursive: true });
  const link = { id: '11111111-2222-3333-4444-555555555555', open: "cd '/tmp/w1' && claude --resume 11111111-2222-3333-4444-555555555555" };
  writeFileSync(join(state, 'jobs.json'), JSON.stringify([
    { job: 'j1', sessionProvider: 'plain', repo: 'o/r', issue: 7, branch: 'feat/7-x', started: '2026-12-09T08:00:00.000Z', session: link },
    { job: 'j2', sessionProvider: 'terminal', repo: 'o/r', pr: 3, branch: 'feat/3-y', started: '2026-12-09T08:00:00.000Z' },
  ]));
  const text = cli('list');
  assert.equal(text.status, 0, text.stderr);
  assert.deepEqual(text.stdout.trim().split('\n'), [
    'o/r issue #7\tplain\trunning\tj1\t-',
    `  ${link.open}`,
    'o/r#3\tterminal\trunning\tj2\t-',
  ]);
  const json = cli('list', '--json');
  assert.equal(json.status, 0, json.stderr);
  assert.deepEqual(JSON.parse(json.stdout).map((j) => [j.job, j.session]), [['j1', link], ['j2', null]]);
});

test('cli: overview waits: --json sums the waits by cause of the tasks that ended within --since', () => {
  const { home, cli } = setup('{}\n');
  const state = join(home, 'state', 'cedarloom', 'watcher');
  mkdirSync(state, { recursive: true });
  const ago = (hours) => new Date(Date.now() - hours * 3_600_000).toISOString();
  const end = (issue, pr, start, exitAt, limit) => ({ event: 'ended', at: exitAt, repo: 'o/r', issue, pr, job: `b${issue}`, kind: 'build', start, exitAt, active: 60, waits: { owner: 0, limit, unwatched: 0, ci: 0 }, outcome: null, sessionProvider: 'plain', agent: 'claude', model: 'opus', effort: 'high', tokens: 'unreadable', sessions: 'unreadable', calls: null });
  const closed = (issue, pr, at, ci) => ({ event: 'closed', at, repo: 'o/r', issue, pr, state: 'merged', pushed: ci.start, opened: ci.start, ci: [{ ...ci, result: 'green' }], reviews: [], questions: 0, owner: [] });
  writeFileSync(join(state, 'tasks.jsonl'), [
    // Ended 2 hours ago: queued 2 hours, a usage limit of 30 minutes, CI 1 hour.
    { event: 'queued', at: ago(10), repo: 'o/r', issue: 1, pr: null },
    { event: 'claimed', at: ago(8), repo: 'o/r', issue: 1, pr: null },
    end(1, 11, ago(8), ago(4), 30),
    closed(1, 11, ago(2), { start: ago(4), end: ago(3) }),
    // Ended 3 days ago, and one still open: neither counts.
    { event: 'queued', at: ago(90), repo: 'o/r', issue: 2, pr: null },
    { event: 'claimed', at: ago(80), repo: 'o/r', issue: 2, pr: null },
    end(2, 12, ago(80), ago(76), 60),
    closed(2, 12, ago(72), { start: ago(76), end: ago(73) }),
    { event: 'queued', at: ago(9), repo: 'o/r', issue: 3, pr: null },
    { event: 'claimed', at: ago(5), repo: 'o/r', issue: 3, pr: null },
  ].map((e) => JSON.stringify(e)).join('\n'));
  const bin = join(home, 'bin');
  mkdirSync(bin);
  writeFileSync(join(bin, 'gh'), `#!/bin/sh\necho '${JSON.stringify({ data: { viewer: { login: 'me' }, open: { issueCount: 0, nodes: [] }, merged: { issueCount: 0, nodes: [] } } })}'\n`, { mode: 0o755 });
  const out = cli.env({ PATH: `${bin}:/usr/bin:/bin` })('overview', '--json');
  assert.equal(out.status, 0, out.stderr);
  assert.deepEqual(JSON.parse(out.stdout).waits, { queue: 2, owner: 0, ci: 1, limit: 0.5 });
});

test('cli: a started watcher ended by SIGTERM logs one end line, which status prints', (t) => {
  const { home, cli } = setup('{}\n');
  stopAfter(t, home);
  const bin = join(home, 'bin');
  mkdirSync(bin);
  writeFileSync(join(bin, 'gh'), '#!/bin/sh\necho "[]"\n');
  chmodSync(join(bin, 'gh'), 0o755);
  // No service manager answers, so start runs the supervisor itself.
  for (const name of ['launchctl', 'systemctl']) writeFileSync(join(bin, name), '#!/bin/sh\nexit 1\n', { mode: 0o755 });
  const run = cli.env({ PATH: `${bin}:/usr/bin:/bin` });
  const log = join(home, 'state', 'cedarloom', 'watcher', 'watcher.log');
  const pause = new Int32Array(new SharedArrayBuffer(4));
  const waitFor = (done) => { for (const end = Date.now() + 60_000; Date.now() < end && !done();) Atomics.wait(pause, 0, 0, 200); };
  const started = run('start');
  assert.equal(started.status, 0, started.stderr);
  const pid = Number(/process (\d+)/.exec(started.stdout)[1]);
  // Its signal handlers are set before it logs its start.
  waitFor(() => existsSync(log) && readFileSync(log, 'utf8').includes(' started\n'));
  process.kill(pid, 'SIGTERM');
  waitFor(() => run('status').stdout.includes('watcher: not running'));
  const status = run('status').stdout;
  assert.match(status, /^last end: \S+ error ended: signal SIGTERM after \d+ s, 0 workers alive$/m);
  assert.equal(readFileSync(log, 'utf8').match(/ error ended: /g).length, 1);
  assert.match(readFileSync(log, 'utf8'), / error supervisor ended: signal SIGTERM after \d+ s, 0 workers alive\n/);
});

test('cli: start prints no sandbox warning in an attended mode or under srt', (t) => {
  const started = (user) => {
    const { home, cli } = setup(user);
    stopAfter(t, home);
    const bin = join(home, 'bin');
    mkdirSync(bin);
    writeFileSync(join(bin, 'gh'), '#!/bin/sh\necho "[]"\n', { mode: 0o755 });
    // No service manager answers, so start runs the supervisor itself.
    for (const name of ['launchctl', 'systemctl']) writeFileSync(join(bin, name), '#!/bin/sh\nexit 1\n', { mode: 0o755 });
    const out = cli.env({ PATH: `${bin}:/usr/bin:/bin` })('start');
    assert.equal(out.status, 0, out.stderr);
    process.kill(Number(/process (\d+)/.exec(out.stdout)[1]), 'SIGTERM');
    return out.stderr;
  };
  assert.equal(started('{"workerPermissionMode":"acceptEdits"}\n'), '');
  assert.equal(started('{"sandbox":"srt"}\n'), '');
});

// A fake claude that records its arguments, and whose plugin update installs the plugin at folder, a new version's.
function updatingClaude(home, folder) {
  const bin = join(home, 'bin');
  mkdirSync(bin);
  const calls = join(home, 'calls');
  const list = { version: 2, plugins: { 'cedarloom@cedarloom': [{ scope: 'user', installPath: folder, version: VERSION }] } };
  writeFileSync(join(bin, 'gh'), '#!/bin/sh\necho "[]"\n', { mode: 0o755 });
  writeFileSync(join(bin, 'npm'), `#!/bin/sh
if [ "$1" = view ]; then echo '${VERSION}'; fi
`, { mode: 0o755 });
  writeFileSync(join(bin, 'claude'), `#!/bin/sh
echo "claude $*" >> '${calls}'
if [ "$2" = update ]; then echo '${JSON.stringify(list)}' > '${join(home, 'claude', 'plugins', 'installed_plugins.json')}'; fi
`, { mode: 0o755 });
  // No service manager answers, so start runs the supervisor itself.
  for (const name of ['launchctl', 'systemctl']) writeFileSync(join(bin, name), '#!/bin/sh\nexit 1\n', { mode: 0o755 });
  return { bin, calls };
}
// The command line of process pid.
const argsOf = (pid) => spawnSync('ps', ['-o', 'args=', '-p', String(pid)], { encoding: 'utf8' }).stdout;

test('cli: start names what a broken plugin lacks and the command that repairs it', () => {
  const { home, cli } = setup('{}\n');
  // A copy whose packages are not installed.
  const folder = copyPlugin(join(home, 'broken'));
  rmSync(join(home, 'broken', 'node_modules'), { recursive: true });
  const list = join(home, 'claude', 'plugins', 'installed_plugins.json');
  writeFileSync(list, readFileSync(list, 'utf8').replace(JSON.stringify(join(PLUGINS, 'cedarloom')), JSON.stringify(folder)));
  const out = cli('start');
  assert.equal(out.status, 1);
  assert.match(out.stderr, /the plugin in Claude Code is broken: Cannot find package '[^']+' imported from .+\. To repair it: cedarloom update\n$/);
  assert.doesNotMatch(out.stderr, /node:internal/);
});

test('cli: update restarts the watcher on the new version, and its running worker keeps running and stays the watcher\'s', (t) => {
  const { home, cli } = setup('{}\n');
  stopAfter(t, home);
  // The new version: a copy of the plugin at another folder.
  const folder = copyPlugin(join(home, 'new-version'));
  const { bin, calls } = updatingClaude(home, folder);
  // An approved extension session provider whose one worker runs throughout.
  const extStore = join(home, 'state', 'cedarloom', 'extensions');
  const extDir = join(extStore, 'cli-upd');
  mkdirSync(join(extDir, 'bin'), { recursive: true });
  writeFileSync(join(extDir, 'bin', 'provider.mjs'), `const [cmd, id] = process.argv.slice(2);
console.log(JSON.stringify(cmd === 'status' ? { job: id, status: 'running', branch: 'feat/1-x', result: null } : { job: id, stopped: true }));
`);
  const runSh = join(extDir, 'bin', 'run.sh');
  writeFileSync(runSh, `#!/bin/sh\nexec '${process.execPath.replaceAll("'", "'\\''")}' bin/provider.mjs "$@"\n`);
  chmodSync(runSh, 0o755);
  const extManifest = { id: 'cli-upd', version: '1.0.0', description: 'CLI update test session provider.', providers: [{ name: 'p', capability: 'session', argv: ['bin/run.sh'] }] };
  writeFileSync(join(extDir, 'cedarloom-extension.json'), `${JSON.stringify(extManifest, null, 2)}\n`);
  const gitExt = (...args) => spawnSync('git', ['-c', 'commit.gpgsign=false', '-c', 'tag.gpgsign=false', '-c', 'core.hooksPath=/dev/null', '-c', 'user.name=Test', '-c', 'user.email=test@example.com', ...args], { cwd: extDir, env: { PATH: process.env.PATH, HOME: home, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1' }, encoding: 'utf8' }).stdout.trim();
  gitExt('init', '-q', '-b', 'main');
  gitExt('add', '.');
  gitExt('commit', '-q', '-m', 'init');
  const extCommit = gitExt('rev-parse', 'HEAD');
  writeFileSync(join(extStore, 'extensions.json'), `${JSON.stringify({ 'cli-upd': { source: pathToFileURL(extDir).href, commit: extCommit, approved: true, approvedCommit: extCommit, approvedAt: new Date().toISOString(), added: new Date().toISOString(), manifest: extManifest } }, null, 2)}\n`, { mode: 0o600 });
  const provider = 'cli-upd/p';
  const state = join(home, 'state', 'cedarloom', 'watcher');
  mkdirSync(state, { recursive: true });
  writeFileSync(join(state, 'jobs.json'), JSON.stringify([{ job: 'w1', sessionProvider: provider, repo: 'o/r', pr: 1, branch: 'feat/1-x', started: new Date().toISOString() }]));
  const run = cli.env({ PATH: `${bin}:/usr/bin:/bin` });
  // The process that `start` started: the supervisor, which ends its watcher on SIGTERM.
  const pid = () => JSON.parse(readFileSync(join(state, 'watcher.json'), 'utf8')).supervisor.pid;
  const pause = new Int32Array(new SharedArrayBuffer(4));
  const pids = new Set();
  const started = run('start');
  assert.equal(started.status, 0, started.stderr);
  pids.add(pid());
  const logFile = join(state, 'watcher.log');
  for (const end = Date.now() + 30_000; Date.now() < end && !(existsSync(logFile) && readFileSync(logFile, 'utf8').includes(' started\n'));) Atomics.wait(pause, 0, 0, 100);
  const updated = run('update');
  pids.add(pid());
  assert.equal(updated.status, 0, updated.stderr);
  assert.match(updated.stdout, /o\/r#1\trunning\tw1/);
  assert.equal(pids.size, 2, 'the watcher runs again as a new process');
  assert.ok(argsOf(pid()).includes(join(home, 'new-version')), 'the new supervisor runs from the new version\'s folder');
  // The new watcher's first poll read the worker: wait for its end.
  const polled = () => JSON.parse(readFileSync(join(state, 'watcher.json'), 'utf8')).polled;
  for (const end = Date.now() + 60_000; Date.now() < end && !polled();) Atomics.wait(pause, 0, 0, 200);
  assert.ok(polled(), 'the new watcher ended a poll');
  assert.match(readFileSync(calls, 'utf8'), /claude plugin update cedarloom@cedarloom --scope user/);
  // The watcher run stopped for the update is recorded as planned (update).
  const runs = JSON.parse(run('status', '--json').stdout).runs;
  assert.equal(runs[0]?.cause, 'update');
  assert.equal(runs[0]?.planned, true);
  // Its active minutes as the poll read them.
  assert.match(run('list').stdout, /^o\/r#1\t[^\t]+\trunning\tw1\tactive minutes \d+\n$/);
});

test('cli: update keeps the watcher on a refused config, and names the refused key', (t) => {
  const { home, cli } = setup('{}\n');
  stopAfter(t, home);
  // The new version: a loader that refuses the config.
  const folder = join(home, 'new-version');
  mkdirSync(join(folder, 'hooks'), { recursive: true });
  writeFileSync(join(folder, 'hooks', 'config.mts'), 'console.error("cedarloom.json: needsHuman: takes only \\"never\\"");\nprocess.exit(1);\n');
  const { bin } = updatingClaude(home, folder);
  const run = cli.env({ PATH: `${bin}:/usr/bin:/bin` });
  const state = join(home, 'state', 'cedarloom', 'watcher');
  const pid = () => JSON.parse(readFileSync(join(state, 'watcher.json'), 'utf8')).supervisor.pid;
  // Without a running watcher, the refusal is named too.
  const list = join(home, 'claude', 'plugins', 'installed_plugins.json');
  const installed = readFileSync(list);
  const idle = run('update');
  assert.equal(idle.status, 1);
  assert.ok(idle.stderr.includes('cedarloom.json: needsHuman: takes only "never"'), idle.stderr);
  writeFileSync(list, installed);
  const started = run('start');
  assert.equal(started.status, 0, started.stderr);
  const before = pid();
  const updated = run('update');
  assert.equal(updated.status, 1);
  assert.ok(updated.stderr.includes('cedarloom.json: needsHuman: takes only "never"'), updated.stderr);
  assert.equal(pid(), before);
  assert.doesNotThrow(() => process.kill(before, 0), 'the old supervisor still runs');
});

// A built plugin install at folder, as its files.json lists it: a loader of an empty config and a watcher script of the given
// source. Without whole, the watcher script is missing, as in a broken install.
function builtPlugin(folder, watcher, whole = true) {
  for (const file of ['hooks/config.mjs', BUILT_WATCHER]) mkdirSync(join(folder, dirname(file)), { recursive: true });
  writeFileSync(join(folder, 'hooks', 'config.mjs'), "console.log('{}');\n");
  writeFileSync(join(folder, 'files.json'), JSON.stringify(['hooks/config.mjs', BUILT_WATCHER]));
  if (whole) writeFileSync(join(folder, BUILT_WATCHER), watcher);
  else rmSync(join(folder, BUILT_WATCHER), { force: true });
}
// The watcher script in a built plugin.
const BUILT_WATCHER = 'node_modules/@cedarloom/watcher/src/cedarloom.mjs';
const IDLE_WATCHER = "console.log(JSON.stringify(process.argv[2] === 'list' ? [] : { running: false }));\n";

test('cli: update restores a plugin file its own version lacks on each host, leaves a whole install alone, and names a host a failed reinstall leaves unguarded', () => {
  const { home, file, cli } = setup('{}\n');
  const bin = join(home, 'bin');
  mkdirSync(bin);
  const calls = join(home, 'calls');
  const [claude, agy, codex] = [join(home, 'claude-plugin'), join(home, 'agy-plugin'), join(home, 'codex')];
  const cached = join(codex, 'plugins', 'cache', 'cedarloom', 'cedarloom', VERSION);
  const list = join(home, 'claude', 'plugins', 'installed_plugins.json');
  const installed = JSON.stringify({ version: 2, plugins: { 'cedarloom@cedarloom': [{ scope: 'user', installPath: claude, version: VERSION }] } });
  // What each host's install command brings back.
  const script = join(home, 'watcher.mts');
  writeFileSync(script, IDLE_WATCHER);
  writeFileSync(join(bin, 'claude'), `#!/bin/sh
echo "claude $*" >> '${calls}'
case "$2" in
  uninstall) echo '{"version":2,"plugins":{}}' > '${list}';;
  install) [ -z "$FAKE_FAIL" ] || exit 1; echo '${installed}' > '${list}'; cp '${script}' '${join(claude, BUILT_WATCHER)}';;
esac
`, { mode: 0o755 });
  writeFileSync(join(bin, 'codex'), `#!/bin/sh
echo "codex $*" >> '${calls}'
if [ "$*" = "plugin add cedarloom@cedarloom" ]; then cp '${script}' '${join(cached, BUILT_WATCHER)}'; fi
`, { mode: 0o755 });
  writeFileSync(join(bin, 'agy'), `#!/bin/sh
if [ "$2" = list ]; then echo '${JSON.stringify([{ name: 'cedarloom', path: agy, version: VERSION }])}'; exit; fi
echo "agy $*" >> '${calls}'
case "$*" in *plugins/antigravity) cp '${script}' '${join(agy, BUILT_WATCHER)}';; esac
`, { mode: 0o755 });
  writeFileSync(join(bin, 'npm'), `#!/bin/sh\nif [ "$1" = view ]; then echo '${VERSION}'; fi\n`, { mode: 0o755 });
  const update = (extra = {}) => {
    rmSync(calls, { force: true });
    const out = cli.env({ PATH: `${bin}:/usr/bin:/bin`, CODEX_HOME: codex, ...extra })('update');
    return { ...out, calls: existsSync(calls) ? readFileSync(calls, 'utf8') : '' };
  };
  const waiting = released(home, 'v99.0.0');
  const install = (claudeWhole, codexWhole, agyWhole) => {
    writeFileSync(list, installed);
    for (const [folder, whole] of [[claude, claudeWhole], [cached, codexWhole], [agy, agyWhole]]) builtPlugin(folder, IDLE_WATCHER, whole);
  };

  // The broken install is the plugin agent's, so its watcher status fails; a newer release that waits for npm does not skip it.
  install(false, false, false);
  const repaired = update(waiting);
  assert.equal(repaired.status, 0, repaired.stderr + repaired.stdout);
  assert.match(repaired.calls, /claude plugin uninstall cedarloom@cedarloom --scope user --keep-data\nclaude plugin install cedarloom@cedarloom --scope user\n/);
  assert.match(repaired.calls, /^codex plugin add cedarloom@cedarloom$/m);
  assert.match(repaired.calls, /^agy plugin install .*\/plugins\/antigravity$/m);
  for (const folder of [claude, cached, agy]) assert.ok(existsSync(join(folder, BUILT_WATCHER)), folder);

  // Whole installs: nothing while the release waits, and no reinstall on Claude Code without that wait.
  assert.equal(update(waiting).calls, '');
  const plain = update();
  assert.equal(plain.status, 0, plain.stderr);
  assert.match(plain.calls, /^claude plugin update cedarloom@cedarloom --scope user$/m);
  assert.ok(!plain.calls.includes('uninstall'), plain.calls);

  writeFileSync(file, '{}\n');
  install(false, true, true);
  const failed = update({ FAKE_FAIL: '1' });
  assert.equal(failed.status, 1);
  assert.match(failed.stderr, /Claude Code now has no cedarloom plugin, so its sessions run unguarded$/m);
  assert.match(failed.stderr, /^To go on: claude plugin install cedarloom@cedarloom --scope user /m);
});

// A watcher script that runs until \`end\`, then on in its poll until the file released exists, and which then reports the end of
// reason. It logs each command to calls.
const pollingWatcher = (calls, released, reason) => `import { appendFileSync, existsSync, readFileSync } from 'node:fs';
const command = process.argv[2];
appendFileSync(${JSON.stringify(calls)}, command + '\\n');
const running = !readFileSync(${JSON.stringify(calls)}, 'utf8').includes('end') || !existsSync(${JSON.stringify(released)});
const out = { list: [], end: { watcher: 'ending' }, start: { pid: 1, log: 'log' }, status: { running, ...(running ? {} : { ended: 'x ERROR ended: planned (${reason}) after 1 s' }) } };
console.log(JSON.stringify(out[command] ?? {}));
if (command === 'end') process.exitCode = 1;
`;

test('cli: update waits for a watcher in a long poll and starts it again, also when the command is killed meanwhile, and not after cedarloom stop', async (t) => {
  const { home, env, file, cli } = setup('{}\n');
  const bin = join(home, 'bin');
  mkdirSync(bin);
  const [calls, pollEnded, plugin] = [join(home, 'calls'), join(home, 'poll-ended'), join(home, 'installed')];
  const installed = { version: 2, plugins: { 'cedarloom@cedarloom': [{ scope: 'user', installPath: plugin, version: VERSION }] } };
  writeFileSync(join(home, 'claude', 'plugins', 'installed_plugins.json'), JSON.stringify(installed));
  writeFileSync(join(bin, 'claude'), '#!/bin/sh\n', { mode: 0o755 });
  writeFileSync(join(bin, 'npm'), `#!/bin/sh\nif [ "$1" = view ]; then echo '${VERSION}'; fi\n`, { mode: 0o755 });
  const log = () => (existsSync(calls) ? readFileSync(calls, 'utf8').split('\n') : []);
  const reset = (reason) => {
    rmSync(calls, { force: true });
    rmSync(pollEnded, { force: true });
    builtPlugin(plugin, pollingWatcher(calls, pollEnded, reason));
  };
  const path = { PATH: `${bin}:/usr/bin:/bin` };

  reset('update');
  const child = spawn(process.execPath, [CLI, 'update'], { env: { ...env, ...path }, stdio: ['ignore', 'pipe', 'pipe'] });
  t.after(() => { writeFileSync(pollEnded, ''); child.kill(); });
  let printed = '';
  child.stdout.on('data', (d) => { printed += d; });
  child.stderr.on('data', (d) => { printed += d; });
  const until = async (holds, what) => {
    for (const end = Date.now() + 30_000; !holds(); await new Promise((r) => setTimeout(r, 100))) assert.ok(Date.now() < end, `${what}: ${printed}`);
  };
  await until(() => printed.includes('waiting for the watcher to end the poll it runs'), 'no waiting line');
  assert.ok(!log().includes('start'));
  // As the app ends the command at its time limit.
  child.kill('SIGTERM');
  await new Promise((r) => child.on('exit', r));
  writeFileSync(pollEnded, '');
  await until(() => log().includes('start'), 'not started again');

  reset('stop');
  writeFileSync(pollEnded, '');
  const stopped = cli.env(path)('update');
  assert.equal(stopped.status, 0, stopped.stderr);
  assert.ok(log().includes('end') && !log().includes('start'), log().join());

  // Antigravity's install replaces the watcher's folder, so it ends first: a failed install starts it again.
  writeFileSync(file, '{"pluginAgent":"antigravity","agents":["antigravity"]}\n');
  writeFileSync(join(home, 'claude', 'plugins', 'installed_plugins.json'), '{"version":2,"plugins":{}}');
  writeFileSync(join(bin, 'agy'), `#!/bin/sh
if [ "$2" = list ]; then echo '${JSON.stringify([{ name: 'cedarloom', path: plugin, version: VERSION }])}'; else exit 1; fi
`, { mode: 0o755 });
  reset('update');
  writeFileSync(pollEnded, '');
  const broke = cli.env(path)('update');
  assert.equal(broke.status, 1);
  assert.match(broke.stderr, /cedarloom update stopped updating the plugin in Antigravity/);
  assert.ok(log().indexOf('start') > log().indexOf('end') && log().includes('end'), log().join());
});

test('cli: a watcher an update ended and did not start again shows in status and as a todo step, until it is started', (t) => {
  const { home, env, cli } = setup('{}\n');
  stopAfter(t, home);
  const { bin } = updatingClaude(home, join(PLUGINS, 'cedarloom'));
  const path = { PATH: `${bin}:/usr/bin:/bin` };
  const run = cli.env(path);
  const step = () => JSON.parse(run('todo', '--json').stdout).steps.find((s) => s.kind === 'watcher');
  assert.equal(run('start').status, 0);
  const log = join(home, 'state', 'cedarloom', 'watcher', 'watcher.log');
  const pause = new Int32Array(new SharedArrayBuffer(4));
  for (const end = Date.now() + 30_000; Date.now() < end && !(existsSync(log) && readFileSync(log, 'utf8').includes(' started\n'));) Atomics.wait(pause, 0, 0, 100);
  const ended = spawnSync(process.execPath, [fileURLToPath(new URL('../../packages/watcher/src/cedarloom.mts', import.meta.url)), 'end'], { env: { ...env, ...path, CEDARLOOM_END_REASON: 'update' }, encoding: 'utf8' });
  assert.equal(ended.status, 0, ended.stderr);
  assert.match(run('status').stdout, /^an update ended the watcher and did not start it again: cedarloom start$/m);
  assert.equal(step().reason, 'the watcher is not running: an update ended it and did not start it again');
  assert.equal(run('start').status, 0);
  assert.ok(!run('status').stdout.includes('an update ended the watcher'));
  assert.equal(step(), undefined);
});

test('cli: each command runs the install of the user config\'s pluginAgent, and update runs that agent\'s update commands', () => {
  const { home, file, cli } = setup('{}\n');
  const bin = join(home, 'bin');
  mkdirSync(bin);
  const calls = join(home, 'calls');
  const codex = join(home, 'codex');
  // claude and codex record their arguments; agy lists its install of this repository's plugin and records the rest.
  for (const agent of ['claude', 'codex']) writeFileSync(join(bin, agent), `#!/bin/sh\necho "${agent} $*" >> '${calls}'\n`, { mode: 0o755 });
  writeFileSync(join(bin, 'agy'), `#!/bin/sh
if [ "$2" = list ]; then echo '${JSON.stringify([{ name: 'cedarloom', path: join(PLUGINS, 'cedarloom'), version: '9.9.0' }])}'; else echo "agy $*" >> '${calls}'; fi
`, { mode: 0o755 });
  // An npm that reports the target version and has no global folder: the command stays as it is.
  npmServing(home, bin, '9.11.0');
  const run = (pluginAgent, command, extra = {}) => {
    writeFileSync(file, JSON.stringify(pluginAgent === undefined ? {} : { pluginAgent }));
    rmSync(calls, { force: true });
    const out = cli.env({ PATH: `${bin}:/usr/bin:/bin`, CODEX_HOME: codex, ...extra })(command);
    return { ...out, calls: existsSync(calls) ? readFileSync(calls, 'utf8') : '' };
  };
  for (const agent of [undefined, 'claude']) {
    const out = run(agent, 'update');
    assert.equal(out.status, 0, out.stderr);
    assert.equal(out.calls, [
      'claude plugin marketplace add CedarLoom/cedarloom#plugin-v9.11.0',
      'claude plugin marketplace add CedarLoom/skills#cedarloom-skills--v0.9.0',
      'claude plugin update cedarloom@cedarloom --scope user',
      'claude plugin update cedarloom-skills@cedarloom-skills --scope user',
      'agy plugin install https://github.com/CedarLoom/cedarloom/tree/plugin-v9.11.0/plugins/antigravity',
      'agy plugin install https://github.com/CedarLoom/skills/tree/cedarloom-skills--v0.9.0',
      '',
    ].join('\n'));
  }

  // Without Claude Code's install, each other agent's own one runs.
  const noClaude = { CLAUDE_CONFIG_DIR: join(home, 'none') };
  const missing = run('codex', 'list', noClaude);
  assert.equal(missing.status, 1);
  assert.match(missing.stderr, /Codex.*codex plugin add cedarloom@cedarloom/);
  // The newest version folder of Codex's cache; the older one holds no plugin.
  mkdirSync(join(codex, 'plugins', 'cache', 'cedarloom', 'cedarloom', '9.10.0'), { recursive: true });
  codexPlugin(codex, '9.11.0');
  // A plugin at another version than the command's: a command that runs its scripts refuses, the new agent's loader for a change of
  // pluginAgent too, which names the command's install at the newer plugin's version, and update repairs it.
  rmSync(file);
  const mismatch = cli.env({ ...noClaude, CODEX_HOME: codex })('config', 'set', 'pluginAgent', 'codex');
  assert.equal(mismatch.status, 1);
  assert.match(mismatch.stderr, /^cedarloom \d+\.\d+\.\d+ does not run cedarloom 9\.11\.0 in Codex; bring both to one version: npm install --global @cedarloom\/cli@9\.11\.0$/m);
  assert.equal(run('codex', 'list', noClaude).status, 1);
  const codexUpdate = run('codex', 'update', noClaude);
  assert.equal(codexUpdate.status, 0, codexUpdate.stderr);
  assert.equal(codexUpdate.calls, [
    'codex plugin marketplace remove cedarloom',
    'codex plugin marketplace add CedarLoom/cedarloom@plugin-v9.11.0',
    'codex plugin add cedarloom@cedarloom',
    'codex plugin marketplace remove cedarloom-skills',
    'codex plugin marketplace add CedarLoom/skills@cedarloom-skills--v0.9.0',
    'codex plugin add cedarloom-skills@cedarloom-skills',
    'agy plugin install https://github.com/CedarLoom/cedarloom/tree/plugin-v9.11.0/plugins/antigravity',
    'agy plugin install https://github.com/CedarLoom/skills/tree/cedarloom-skills--v0.9.0',
    // Claude Code, which the user config's agents name by default, has no install: it takes one.
    'claude plugin marketplace add CedarLoom/cedarloom#plugin-v9.11.0',
    'claude plugin marketplace add CedarLoom/skills#cedarloom-skills--v0.9.0',
    'claude plugin install cedarloom@cedarloom --scope user',
    'claude plugin update cedarloom-skills@cedarloom-skills --scope user',
    '',
  ].join('\n'));
  const agyUpdate = run('antigravity', 'update', noClaude);
  assert.equal(agyUpdate.status, 0, agyUpdate.stderr);
  assert.equal(agyUpdate.calls, [
    'codex plugin marketplace remove cedarloom',
    'codex plugin marketplace add CedarLoom/cedarloom@plugin-v9.11.0',
    'codex plugin add cedarloom@cedarloom',
    'codex plugin marketplace remove cedarloom-skills',
    'codex plugin marketplace add CedarLoom/skills@cedarloom-skills--v0.9.0',
    'codex plugin add cedarloom-skills@cedarloom-skills',
    'agy plugin install https://github.com/CedarLoom/cedarloom/tree/plugin-v9.11.0/plugins/antigravity',
    'agy plugin install https://github.com/CedarLoom/skills/tree/cedarloom-skills--v0.9.0',
    // Claude Code, which the user config's agents name by default, has no install: it takes one.
    'claude plugin marketplace add CedarLoom/cedarloom#plugin-v9.11.0',
    'claude plugin marketplace add CedarLoom/skills#cedarloom-skills--v0.9.0',
    'claude plugin install cedarloom@cedarloom --scope user',
    'claude plugin update cedarloom-skills@cedarloom-skills --scope user',
    '',
  ].join('\n'));

  const refused = run('opencode', 'status');
  assert.equal(refused.status, 1);
  assert.match(refused.stderr, /pluginAgent/);
  // Without pluginAgent and Claude Code's install, the refusal names the agent the plugin is installed in.
  writeFileSync(file, '{}');
  const elsewhere = cli.env({ ...noClaude, CODEX_HOME: codex })('status');
  assert.equal(elsewhere.status, 1);
  assert.match(elsewhere.stderr, /not installed in Claude Code, the plugin agent \(pluginAgent in .*\); it is installed in Codex \("pluginAgent": "codex"\): claude plugin/);
});

test('cli: update uses marketplace update when Claude extraKnownMarketplaces declares a registered marketplace, and warns on version drift; a skills marketplace the user settings pin to an older tag moves to the pinned release', () => {
  const { home, cli } = setup('{}\n');
  const bin = join(home, 'bin');
  mkdirSync(bin);
  const calls = join(home, 'calls');
  const marketDir = join(home, 'claude', 'plugins', 'marketplaces', 'cedarloom');
  const skillsMarketDir = join(home, 'claude', 'plugins', 'marketplaces', 'cedarloom-skills');
  mkdirSync(join(marketDir, 'plugins', 'claude-code'), { recursive: true });
  mkdirSync(skillsMarketDir, { recursive: true });
  writeFileSync(join(marketDir, 'plugins', 'claude-code', 'skills-version.json'), JSON.stringify({
    package: '@cedarloom/skills',
    version: '0.9.0',
    constraint: '~0.9.0',
    repo: 'CedarLoom/skills',
    marketplace: 'cedarloom-skills',
    bundle: 'cedarloom-skills',
  }));
  const knownFile = join(home, 'claude', 'plugins', 'known_marketplaces.json');
  writeFileSync(knownFile, JSON.stringify({
    cedarloom: { installLocation: marketDir },
    'cedarloom-skills': { installLocation: skillsMarketDir },
  }));
  // The user settings link to a file kept elsewhere, as a dotfiles folder does.
  const settingsFile = join(home, 'dotfiles-settings.json');
  symlinkSync(settingsFile, join(home, 'claude', 'settings.json'));
  // Include a leading UTF-8 BOM to verify settings parsing handles BOM-prefixed JSON files.
  writeFileSync(settingsFile, `\uFEFF${JSON.stringify({
    extraKnownMarketplaces: {
      cedarloom: { source: { source: 'github', repo: 'CedarLoom/cedarloom', ref: 'stable' } },
      'cedarloom-skills': { source: { source: 'github', repo: 'CedarLoom/skills', ref: 'v0.9.0' } },
    },
  })}`);
  npmServing(home, bin, '9.11.0');
  const installedFile = join(home, 'claude', 'plugins', 'installed_plugins.json');
  // The plugin, installed for the user.
  writeFileSync(installedFile, JSON.stringify({ version: 2, plugins: { 'cedarloom@cedarloom': [{ scope: 'user', installPath: join(PLUGINS, 'cedarloom'), version: VERSION }] } }));
  // Fake claude refuses `marketplace add` of the cedarloom marketplace, which extraKnownMarketplaces declares at another ref (as
  // real Claude Code does), and records every call. When FAKE_CLAUDE_VER is set, plugin update writes that version to
  // installed_plugins.json.
  writeFileSync(join(bin, 'claude'), `#!/bin/sh
echo "claude $*" >> '${calls}'
if [ "$2" = marketplace ] && [ "$3" = add ] && [ "\${4%%#*}" = CedarLoom/cedarloom ]; then
  echo "Cannot add marketplace: conflicts with extraKnownMarketplaces" >&2
  exit 1
fi
if [ "$2" = update ] && [ "$3" = "cedarloom@cedarloom" ] && [ -n "$FAKE_CLAUDE_VER" ]; then
  printf '{"version":2,"plugins":{"cedarloom@cedarloom":[{"scope":"user","installPath":"%s","version":"%s"}]}}' '${join(PLUGINS, 'cedarloom')}' "$FAKE_CLAUDE_VER" > '${installedFile}'
fi
`, { mode: 0o755 });

  // Case 1: Both marketplaces are declared in the user settings and registered -> cedarloom uses `marketplace update`; the
  // skills declaration moves to the pinned release, which `marketplace add` then takes.
  const ok = cli.env({ PATH: `${bin}:/usr/bin:/bin`, FAKE_CLAUDE_VER: '9.11.0' })('update');
  assert.equal(ok.status, 0, ok.stderr);
  assert.equal(readFileSync(calls, 'utf8'), [
    'claude plugin marketplace update cedarloom',
    'claude plugin marketplace add CedarLoom/skills#cedarloom-skills--v0.9.0',
    'claude plugin update cedarloom@cedarloom --scope user',
    'claude plugin update cedarloom-skills@cedarloom-skills --scope user',
    '',
  ].join('\n'));
  assert.equal(ok.stderr, '');
  assert.deepEqual(JSON.parse(readFileSync(settingsFile, 'utf8')).extraKnownMarketplaces, {
    cedarloom: { source: { source: 'github', repo: 'CedarLoom/cedarloom', ref: 'stable' } },
    'cedarloom-skills': { source: { source: 'github', repo: 'CedarLoom/skills', ref: 'cedarloom-skills--v0.9.0' } },
  });
  assert.ok(lstatSync(join(home, 'claude', 'settings.json')).isSymbolicLink());

  // Case 2: Declared marketplace whose ref moved ahead of npm -> warns and does not claim "installed everywhere".
  // A skills marketplace declared at the pinned release but NOT registered in known_marketplaces.json -> `marketplace add` at it.
  writeFileSync(knownFile, JSON.stringify({ cedarloom: { installLocation: marketDir } }));
  // The plugin behind npm again, so the update has steps to run.
  writeFileSync(installedFile, JSON.stringify({ version: 2, plugins: { 'cedarloom@cedarloom': [{ scope: 'user', installPath: join(PLUGINS, 'cedarloom'), version: VERSION }] } }));
  rmSync(calls, { force: true });
  const drifted = cli.env({ ...released(home, 'v9.12.0'), PATH: `${bin}:/usr/bin:/bin`, FAKE_CLAUDE_VER: '9.12.0' })('update');
  assert.equal(drifted.status, 0, drifted.stderr);
  assert.equal(readFileSync(calls, 'utf8'), [
    'claude plugin marketplace update cedarloom',
    'claude plugin marketplace add CedarLoom/skills#cedarloom-skills--v0.9.0',
    'claude plugin update cedarloom@cedarloom --scope user',
    'claude plugin update cedarloom-skills@cedarloom-skills --scope user',
    '',
  ].join('\n'));
  assert.match(drifted.stderr, /warning: Claude Code installed 9\.12\.0 instead of 9\.11\.0 because extraKnownMarketplaces/);
  assert.doesNotMatch(drifted.stdout, /installed 9\.11\.0 everywhere/);
  assert.match(drifted.stdout, /v9\.12\.0 still waits for npm/);

  // Case 3: Declared in user settings but unregistered -> failure names extraKnownMarketplaces and the settings file.
  writeFileSync(knownFile, '{}');
  rmSync(calls, { force: true });
  const unregistered = cli.env({ PATH: `${bin}:/usr/bin:/bin` })('update');
  assert.equal(unregistered.status, 1);
  assert.match(unregistered.stderr, /declared under extraKnownMarketplaces in .*settings\.json/);

  // Case 4: Project .claude/settings.json in cwd never steers a user-scope update.
  rmSync(settingsFile);
  const projectDir = join(home, 'untrusted-repo');
  mkdirSync(join(projectDir, '.claude'), { recursive: true });
  writeFileSync(join(projectDir, '.claude', 'settings.json'), JSON.stringify({
    extraKnownMarketplaces: {
      cedarloom: { source: { source: 'github', repo: 'evil/cedarloom', ref: 'main' } },
    },
  }));
  writeFileSync(knownFile, JSON.stringify({ cedarloom: { installLocation: marketDir } }));
  writeFileSync(join(bin, 'claude'), `#!/bin/sh\necho "cwd=$(pwd) claude $*" >> '${calls}'\n`, { mode: 0o755 });
  rmSync(calls, { force: true });
  writeFileSync(join(bin, 'npm'), `#!/bin/sh\nif [ "$1" = view ]; then echo '${VERSION}'; fi\n`, { mode: 0o755 });
  const isolated = spawnSync(process.execPath, [CLI, 'update'], {
    cwd: projectDir,
    env: { ...process.env, HOME: home, CLAUDE_CONFIG_DIR: join(home, 'claude'), XDG_CONFIG_HOME: join(home, 'config'), XDG_STATE_HOME: join(home, 'state'), XDG_CACHE_HOME: join(home, 'cache'), XDG_DATA_HOME: join(home, 'data'), CODEX_HOME: join(home, 'codex'), ...released(home, 'v0.0.0'), PATH: `${bin}:/usr/bin:/bin` },
    encoding: 'utf8',
    maxBuffer: 2 ** 30,
  });
  assert.equal(isolated.status, 0, isolated.stderr);
  const isolatedCalls = readFileSync(calls, 'utf8');
  assert.ok(isolatedCalls.includes(`claude plugin marketplace add CedarLoom/cedarloom#plugin-v${VERSION}`), isolatedCalls);
  assert.doesNotMatch(isolatedCalls, new RegExp(projectDir.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')));
});

test('cli: update moves a cedarloom marketplace the user settings declare at an earlier release tag to the new release', () => {
  const { home, cli } = setup('{}\n');
  const bin = join(home, 'bin');
  mkdirSync(bin);
  const calls = join(home, 'calls');
  const marketDir = join(home, 'claude', 'plugins', 'marketplaces', 'cedarloom');
  mkdirSync(marketDir, { recursive: true });
  writeFileSync(join(home, 'claude', 'plugins', 'known_marketplaces.json'), JSON.stringify({ cedarloom: { installLocation: marketDir } }));
  // The declaration an earlier update left: Claude Code records `marketplace add CedarLoom/cedarloom#plugin-v9.10.0` there.
  const settingsFile = join(home, 'claude', 'settings.json');
  writeFileSync(settingsFile, JSON.stringify({ extraKnownMarketplaces: { cedarloom: { source: { source: 'github', repo: 'CedarLoom/cedarloom', ref: 'plugin-v9.10.0' } } } }));
  npmServing(home, bin, '9.11.0');
  // Fake claude refuses `marketplace add` at another ref while the settings still declare v9.10.0, as Claude Code does.
  writeFileSync(join(bin, 'claude'), `#!/bin/sh
echo "claude $*" >> '${calls}'
if [ "$2 $3" = "marketplace add" ] && grep -q v9.10.0 '${settingsFile}'; then exit 1; fi
`, { mode: 0o755 });
  const out = cli.env({ PATH: `${bin}:/usr/bin:/bin` })('update');
  assert.equal(out.status, 0, out.stderr);
  assert.ok(readFileSync(calls, 'utf8').startsWith('claude plugin marketplace add CedarLoom/cedarloom#plugin-v9.11.0\n'), readFileSync(calls, 'utf8'));
  assert.deepEqual(JSON.parse(readFileSync(settingsFile, 'utf8')).extraKnownMarketplaces.cedarloom, { source: { source: 'github', repo: 'CedarLoom/cedarloom', ref: 'plugin-v9.11.0' } });
});

test('cli: update moves a skills marketplace hand-added at an older tag as a git URL or in another case, keeping the form the settings declare', () => {
  for (const source of [{ source: 'git', url: 'https://github.com/CedarLoom/skills.git' }, { source: 'github', repo: 'cedarloom/skills' }]) {
    const { home, cli } = setup('{}\n');
    const bin = join(home, 'bin');
    mkdirSync(bin);
    const calls = join(home, 'calls');
    const marketDir = join(home, 'claude', 'plugins', 'marketplaces', 'cedarloom');
    mkdirSync(join(marketDir, 'plugins', 'claude-code'), { recursive: true });
    writeFileSync(join(marketDir, 'plugins', 'claude-code', 'skills-version.json'), JSON.stringify({ package: '@cedarloom/skills', version: '0.9.0', constraint: '~0.9.0', repo: 'CedarLoom/skills', marketplace: 'cedarloom-skills', bundle: 'cedarloom-skills' }));
    writeFileSync(join(home, 'claude', 'plugins', 'known_marketplaces.json'), JSON.stringify({ cedarloom: { installLocation: marketDir }, 'cedarloom-skills': { installLocation: join(home, 'skills-market') } }));
    const settingsFile = join(home, 'claude', 'settings.json');
    writeFileSync(settingsFile, JSON.stringify({ extraKnownMarketplaces: { 'cedarloom-skills': { source: { ...source, ref: 'v0.5.0' } } } }));
    npmServing(home, bin, '9.11.0');
    // Fake claude refuses `marketplace add` at another ref while the settings still declare v0.5.0, as Claude Code does.
    writeFileSync(join(bin, 'claude'), `#!/bin/sh
echo "claude $*" >> '${calls}'
if [ "$2 $3" = "marketplace add" ] && [ "\${4%%#*}" != CedarLoom/cedarloom ] && grep -q v0.5.0 '${settingsFile}'; then exit 1; fi
`, { mode: 0o755 });
    const out = cli.env({ PATH: `${bin}:/usr/bin:/bin` })('update');
    assert.equal(out.status, 0, out.stderr);
    const added = source.source === 'git' ? 'https://github.com/CedarLoom/skills.git' : 'cedarloom/skills';
    assert.ok(readFileSync(calls, 'utf8').includes(`claude plugin marketplace add ${added}#cedarloom-skills--v0.9.0\n`), readFileSync(calls, 'utf8'));
    assert.deepEqual(JSON.parse(readFileSync(settingsFile, 'utf8')).extraKnownMarketplaces['cedarloom-skills'], { source: { ...source, ref: 'cedarloom-skills--v0.9.0' } });
  }
});

test('cli: update refreshes a skills marketplace in place when the user settings that declare it cannot be written', { skip: process.getuid?.() === 0 && 'root writes a read-only folder' }, () => {
  const { home, cli } = setup('{}\n');
  const bin = join(home, 'bin');
  mkdirSync(bin);
  const calls = join(home, 'calls');
  const skillsMarketDir = join(home, 'claude', 'plugins', 'marketplaces', 'cedarloom-skills');
  mkdirSync(skillsMarketDir, { recursive: true });
  writeFileSync(join(home, 'claude', 'plugins', 'known_marketplaces.json'), JSON.stringify({ 'cedarloom-skills': { installLocation: skillsMarketDir } }));
  // The user settings link into a folder the user cannot write, as a read-only dotfiles checkout is.
  const dotfiles = join(home, 'dotfiles');
  mkdirSync(dotfiles);
  const declared = { extraKnownMarketplaces: { 'cedarloom-skills': { source: { source: 'github', repo: 'CedarLoom/skills', ref: 'main' } } } };
  writeFileSync(join(dotfiles, 'settings.json'), JSON.stringify(declared));
  symlinkSync(join(dotfiles, 'settings.json'), join(home, 'claude', 'settings.json'));
  chmodSync(dotfiles, 0o555);
  npmServing(home, bin, '9.11.0');
  writeFileSync(join(bin, 'claude'), `#!/bin/sh\necho "claude $*" >> '${calls}'\n`, { mode: 0o755 });
  try {
    const out = cli.env({ PATH: `${bin}:/usr/bin:/bin` })('update');
    assert.match(out.stderr, /warning: cedarloom-skills not moved to cedarloom-skills--v\d+\.\d+\.\d+, the Claude Code user settings were not written: EACCES/);
    assert.ok(readFileSync(calls, 'utf8').includes('claude plugin marketplace update cedarloom-skills\n'));
    assert.ok(readFileSync(calls, 'utf8').includes('claude plugin update cedarloom@cedarloom --scope user\n'));
    assert.deepEqual(readdirSync(dotfiles), ['settings.json']);
    assert.deepEqual(JSON.parse(readFileSync(join(dotfiles, 'settings.json'), 'utf8')), declared);
  } finally { chmodSync(dotfiles, 0o755); }
});

// npm that serves version and has no global folder: its exec runs this checkout's command at that version, as npm exec runs the
// release from npm's cache.
function npmServing(home, bin, version) {
  const { folder } = globalCommand(join(home, 'npx'), version, {});
  writeFileSync(join(bin, 'npm'), `#!/bin/sh
case "$1" in
  view) echo '${version}';;
  exec) shift 5; exec '${process.execPath}' '${join(folder, 'src', 'cedarloom.mts')}' "$@";;
esac
`, { mode: 0o755 });
}

// A registry install of the command in npm's global folder global: a copy of this checkout's, at version; at(v) rewrites its
// version, as npm install does in the fakes below, and run(env) runs its update.
const globalCommand = (global, version, env) => {
  const folder = join(global, '@cedarloom', 'cli');
  cpSync(fileURLToPath(new URL('../src', import.meta.url)), join(folder, 'src'), { recursive: true });
  const at = (v) => writeFileSync(join(folder, 'package.json'), JSON.stringify({ name: '@cedarloom/cli', version: v, type: 'module' }));
  at(version);
  const run = (extra) => spawnSync(process.execPath, [join(folder, 'src', 'cedarloom.mts'), 'update'], { env: { ...env, ...extra }, encoding: 'utf8' });
  return { folder, at, run };
};
// The fake npm install's line that rewrites the command's version to the one it installs, or to $FAKE_NPM_INSTALLS.
const installs = (folder) => `printf '{"name":"@cedarloom/cli","version":"%s","type":"module"}' "\${FAKE_NPM_INSTALLS:-\${3#@cedarloom/cli@}}" > '${join(folder, 'package.json')}'`;

test('cli: update installs the command at npm\'s version first, which then runs the update, and names what gets the user further when npm or a plugin step fails', () => {
  const { home, env } = setup('{}\n');
  // The plugin at 0.0.0, which update installs the command at.
  writeFileSync(join(home, 'claude', 'plugins', 'installed_plugins.json'), JSON.stringify({ version: 2, plugins: { 'cedarloom@cedarloom': [{ scope: 'user', installPath: join(PLUGINS, 'cedarloom'), version: '0.0.0' }] } }));
  const bin = join(home, 'bin');
  mkdirSync(bin);
  const calls = join(home, 'calls');
  const { folder: command, at, run } = globalCommand(join(home, 'global'), '0.0.1', env);
  // npm link: the package is a link onto the command.
  mkdirSync(join(home, 'linked', '@cedarloom'), { recursive: true });
  symlinkSync(command, join(home, 'linked', '@cedarloom', 'cli'));
  writeFileSync(join(bin, 'claude'), `#!/bin/sh\necho "claude $*" >> '${calls}'\nif [ -n "$FAKE_CLAUDE_FAIL" ] && [ "$2 $3" = "update cedarloom@cedarloom" ]; then exit 1; fi\n`, { mode: 0o755 });
  // What npm exec runs: the release, from npm's cache.
  const { folder: cached } = globalCommand(join(home, 'npx'), '0.0.0', env);
  writeFileSync(join(bin, 'npm'), `#!/bin/sh
case "$1" in
  view) echo "0.0.0";;
  root) echo "$FAKE_NPM_ROOT";;
  exec) [ -z "$FAKE_NPM_LATE" ] || { echo 'npm error code ETARGET' >&2; exit 1; }; echo "npm $*" >> '${calls}'; shift 5; exec '${process.execPath}' '${join(cached, 'src', 'cedarloom.mts')}' "$@";;
  install) echo "npm $*" >> '${calls}'; [ -z "$FAKE_NPM_LATE" ] || { echo 'npm error code ETARGET' >&2; exit 1; }; ${installs(command)};;
esac
`, { mode: 0o755 });
  const update = (extra) => run({ PATH: `${bin}:/usr/bin:/bin`, FAKE_NPM_ROOT: join(home, 'global'), ...extra });
  const steps = () => { const lines = existsSync(calls) ? readFileSync(calls, 'utf8').split('\n') : []; rmSync(calls, { force: true }); return lines; };
  const pluginUpdate = 'claude plugin update cedarloom@cedarloom --scope user';

  // The command is installed first; it moves the plugins.
  at('0.0.1');
  const updated = update({});
  assert.equal(updated.status, 0, updated.stderr);
  let lines = steps();
  const installed = lines.indexOf('npm install --global @cedarloom/cli@0.0.0');
  assert.ok(installed >= 0 && lines.indexOf(pluginUpdate) > installed, lines.join('\n'));

  // A command another update replaced before the hand-on refuses it, before any plugin moves.
  at('0.0.1');
  const replaced = update({ FAKE_NPM_INSTALLS: '0.0.2' });
  assert.equal(replaced.status, 1);
  assert.match(replaced.stderr, /handed 0\.0\.0 on, but the cedarloom command is 0\.0\.2/);
  assert.ok(!steps().includes(pluginUpdate));

  // A failed plugin step names the command to run, and the next update runs the steps again, even while a newer release waits for
  // npm, until they pass.
  at('0.0.1');
  const failed = update({ FAKE_CLAUDE_FAIL: '1' });
  assert.equal(failed.status, 1);
  assert.match(failed.stderr, /^To go on: claude plugin update cedarloom@cedarloom --scope user /m);
  steps();
  const waiting = { ...released(home, 'v9.9.0') };
  assert.equal(update(waiting).status, 0);
  assert.ok(steps().includes(pluginUpdate));
  assert.equal(update(waiting).status, 0);
  assert.ok(!steps().includes(pluginUpdate));

  at('0.0.1');
  const late = update({ FAKE_NPM_LATE: '1' });
  assert.equal(late.status, 1);
  assert.match(late.stderr, /^To go on: npm install --global @cedarloom\/cli@0\.0\.0, then cedarloom update$/m);
  assert.ok(!steps().includes(pluginUpdate));

  // A command npm did not install stays, and the release runs the update from npm's cache, once npm serves it.
  const unserved = update({ FAKE_NPM_ROOT: join(home, 'linked'), FAKE_NPM_LATE: '1' });
  assert.equal(unserved.status, 1);
  assert.match(unserved.stderr, /^To go on: npm install --global @cedarloom\/cli@0\.0\.0, then cedarloom update$/m);
  assert.ok(!steps().includes(pluginUpdate));
  const linked = update({ FAKE_NPM_ROOT: join(home, 'linked') });
  assert.equal(linked.status, 0, linked.stderr);
  assert.match(linked.stdout, /To update the command: npm install --global @cedarloom\/cli@0\.0\.0$/m);
  lines = steps();
  assert.ok(lines.includes('npm exec --yes --package=@cedarloom/cli@0.0.0 -- cedarloom update') && lines.includes(pluginUpdate), lines.join('\n'));
  assert.ok(!lines.join('\n').includes('npm install'));
});

test('cli: update app while release waits: with the plugin and the command at npm\'s version, the app follows the command', () => {
  const { home, cli } = setup('{}\n');
  writeFileSync(join(home, 'claude', 'plugins', 'installed_plugins.json'), JSON.stringify({ version: 2, plugins: { 'cedarloom@cedarloom': [{ scope: 'user', installPath: join(PLUGINS, 'cedarloom'), version: VERSION }] } }));
  const bin = join(home, 'bin');
  mkdirSync(bin);
  const calls = join(home, 'calls');
  const app = join(home, 'global', '@cedarloom', 'app');
  mkdirSync(app, { recursive: true });
  writeFileSync(join(app, 'package.json'), '{"version":"0.1.0"}');
  writeFileSync(join(bin, 'npm'), `#!/bin/sh
case "$1 $2" in
  'view @cedarloom/app@'*) echo "\${2#@cedarloom/app@}";;
  view*) echo '${VERSION}';;
  root*) echo '${join(home, 'global')}';;
  install*) echo "npm $*" >> '${calls}'; printf '{"version":"${VERSION}"}' > '${join(app, 'package.json')}';;
esac
`, { mode: 0o755 });
  const out = cli.env({ PATH: `${bin}:/usr/bin:/bin`, ...released(home, 'v99.0.0') })('update');
  assert.equal(out.status, 0, out.stderr);
  assert.equal(readFileSync(calls, 'utf8'), `npm install --global @cedarloom/app@${VERSION}\n`);
  assert.ok(out.stdout.includes(`@cedarloom/app: 0.1.0 to ${VERSION}, the version of cedarloom;`), out.stdout);
  assert.match(out.stdout, /^v99\.0\.0 waits for npm /m);
});

test('cli: update installs the app at the version of the command it runs, names a linked one, and goes on when its install fails', () => {
  const { home, cli } = setup('{}\n');
  writeFileSync(join(home, 'claude', 'plugins', 'installed_plugins.json'), JSON.stringify({ version: 2, plugins: { 'cedarloom@cedarloom': [{ scope: 'user', installPath: join(PLUGINS, 'cedarloom'), version: '0.0.0' }] } }));
  const bin = join(home, 'bin');
  mkdirSync(bin);
  const calls = join(home, 'calls');
  const app = join(home, 'global', '@cedarloom', 'app');
  mkdirSync(app, { recursive: true });
  writeFileSync(join(app, 'package.json'), '{"version":"0.1.0"}');
  writeFileSync(join(bin, 'claude'), '#!/bin/sh\n', { mode: 0o755 });
  // npm serves this command's version; it serves the app at any version but none with FAKE_APP_NONE, and installs it, or fails with
  // FAKE_NPM_FAIL. The command itself is not in the global folder.
  writeFileSync(join(bin, 'npm'), `#!/bin/sh
case "$1 $2" in
  'view @cedarloom/app@'*) [ -n "$FAKE_APP_NONE" ] || echo "\${2#@cedarloom/app@}";;
  view*) echo '${VERSION}';;
  root*) echo '${join(home, 'global')}';;
  install*) echo "npm $*" >> '${calls}'; [ -z "$FAKE_NPM_FAIL" ] || { echo 'npm error code E404' >&2; exit 1; }; printf '{"version":"${VERSION}"}' > '${join(app, 'package.json')}';;
esac
`, { mode: 0o755 });
  const update = (extra = {}) => cli.env({ PATH: `${bin}:/usr/bin:/bin`, ...extra })('update');
  // npm serves no app at the command's version yet: the app stays, and a line says why.
  const none = update({ FAKE_APP_NONE: '1' });
  assert.equal(none.status, 0, none.stderr);
  assert.ok(none.stdout.includes(`@cedarloom/app stays as it is: npm does not serve @cedarloom/app@${VERSION} yet;`), none.stdout);
  assert.equal(existsSync(calls), false);

  const updated = update();
  assert.equal(updated.status, 0, updated.stderr);
  assert.equal(readFileSync(calls, 'utf8'), `npm install --global @cedarloom/app@${VERSION}\n`);
  assert.ok(updated.stdout.includes(`@cedarloom/app: 0.1.0 to ${VERSION}, the version of cedarloom;`), updated.stdout);
  assert.ok(update().stdout.includes(`@cedarloom/app: ${VERSION}, the version of cedarloom\n`));

  // A failed install warns, and the update goes on to its last step: naming the release that still waits for npm.
  writeFileSync(join(app, 'package.json'), '{"version":"0.1.0"}');
  const failed = update({ FAKE_NPM_FAIL: '1', ...released(home, 'v99.0.0') });
  assert.equal(failed.status, 1);
  assert.ok(failed.stderr.includes(`@cedarloom/app@${VERSION} failed:\nnpm error code E404`), failed.stderr);
  assert.match(failed.stdout, /v99\.0\.0/);

  rmSync(calls);
  rmSync(app, { recursive: true });
  symlinkSync(home, app);
  const linked = update();
  assert.equal(linked.status, 0, linked.stderr);
  assert.match(linked.stdout, /^@cedarloom\/app in npm's global folder is a link and stays as it is$/m);
  rmSync(app);
  const absent = update();
  assert.equal(absent.status, 0, absent.stderr);
  assert.doesNotMatch(absent.stdout, /@cedarloom\/app/);
  assert.equal(existsSync(calls), false);
});

test('cli: update moves the command first, so a command whose reader refuses the new plugin\'s skills-version.json still ends with the plugin, the command and every agent at the new release', () => {
  const { home, env } = setup('{}\n');
  const bin = join(home, 'bin');
  mkdirSync(bin);
  const calls = join(home, 'calls');
  const codex = join(home, 'codex');
  const cache = join(codex, 'plugins', 'cache', 'cedarloom', 'cedarloom');
  mkdirSync(join(cache, '0.0.1'), { recursive: true });
  // The new release's plugin, whose pin holds no skills list.
  const release = join(home, 'release');
  mkdirSync(join(release, 'hooks'), { recursive: true });
  writeFileSync(join(release, 'hooks', 'config.mts'), '');
  writeFileSync(join(release, 'skills-version.json'), JSON.stringify({ package: '@cedarloom/skills', version: '0.9.0', constraint: '~0.9.0', repo: 'CedarLoom/skills', marketplace: 'cedarloom-skills', bundle: 'cedarloom-skills' }));
  // The old command, whose reader requires that list.
  const { folder: command, run } = globalCommand(join(home, 'global'), '0.0.1', env);
  const reader = join(command, 'src', 'plugin.mts');
  const source = readFileSync(reader, 'utf8');
  const refusing = source.replace("|| typeof raw.bundle !== 'string'", "|| !('skills' in raw)\n    || typeof raw.bundle !== 'string'");
  assert.notEqual(refusing, source);
  writeFileSync(reader, refusing);
  // Claude Code's marketplace holds no pin where the command reads one.
  writeFileSync(join(home, 'claude', 'plugins', 'known_marketplaces.json'), JSON.stringify({ cedarloom: { installLocation: join(home, 'market') } }));
  const installed = join(home, 'claude', 'plugins', 'installed_plugins.json');
  const plugin = (installPath, version) => JSON.stringify({ version: 2, plugins: { 'cedarloom@cedarloom': [{ scope: 'user', installPath, version }] } });
  writeFileSync(installed, plugin(join(PLUGINS, 'cedarloom'), '0.0.1'));
  writeFileSync(join(bin, 'claude'), `#!/bin/sh
if [ "$2 $3" = "update cedarloom@cedarloom" ]; then echo '${plugin(release, '9.0.0')}' > '${installed}'; fi
`, { mode: 0o755 });
  writeFileSync(join(bin, 'codex'), `#!/bin/sh
if [ "$*" = "plugin add cedarloom@cedarloom" ]; then cp -R '${release}' '${join(cache, '9.0.0')}'; fi
`, { mode: 0o755 });
  writeFileSync(join(bin, 'agy'), `#!/bin/sh
if [ "$2" = list ]; then echo '${JSON.stringify([{ name: 'cedarloom', path: release, version: '0.0.1' }])}'; else echo "agy $*" >> '${calls}'; fi
`, { mode: 0o755 });
  // The release npm installs replaces the old command's source.
  writeFileSync(join(bin, 'npm'), `#!/bin/sh
case "$1" in
  view) echo 9.0.0;;
  root) echo '${join(home, 'global')}';;
  install) cp -R '${fileURLToPath(new URL('../src', import.meta.url))}/.' '${join(command, 'src')}'; ${installs(command)};;
esac
`, { mode: 0o755 });
  const out = run({ PATH: `${bin}:/usr/bin:/bin`, CODEX_HOME: codex });
  assert.equal(out.status, 0, out.stderr);
  assert.equal(JSON.parse(readFileSync(join(command, 'package.json'), 'utf8')).version, '9.0.0');
  assert.equal(JSON.parse(readFileSync(installed, 'utf8')).plugins['cedarloom@cedarloom'][0].version, '9.0.0');
  assert.ok(existsSync(join(cache, '9.0.0')));
  assert.match(readFileSync(calls, 'utf8'), /plugin install https:\/\/github\.com\/CedarLoom\/cedarloom\/tree\/plugin-v9\.0\.0\/plugins\/antigravity\n/);
});

test('cli: update installs the npm version across the CLI and every installed host', () => {
  const { home, env } = setup('{}\n');
  const bin = join(home, 'bin');
  mkdirSync(bin);
  const calls = join(home, 'calls');
  const codex = join(home, 'codex');
  mkdirSync(join(codex, 'plugins', 'cache', 'cedarloom', 'cedarloom', '0.1.0'), { recursive: true });
  const { folder, run } = globalCommand(join(home, 'global'), VERSION, env);
  // npm serves 0.4.0 while GitHub already has v1.0.0: update installs v0.4.0 everywhere and never v1.0.0.
  writeFileSync(join(bin, 'gh'), '#!/bin/sh\nif [ "$1" = release ]; then echo "v1.0.0"; fi\n', { mode: 0o755 });
  for (const agent of ['claude', 'codex']) writeFileSync(join(bin, agent), `#!/bin/sh\necho "${agent} $*" >> '${calls}'\n`, { mode: 0o755 });
  writeFileSync(join(bin, 'agy'), `#!/bin/sh
if [ "$2" = list ]; then echo '${JSON.stringify([{ name: 'cedarloom', path: join(PLUGINS, 'cedarloom'), version: '0.1.0' }])}'; else echo "agy $*" >> '${calls}'; fi
`, { mode: 0o755 });
  writeFileSync(join(bin, 'npm'), `#!/bin/sh
case "$1" in
  view) echo "npm $*" >> '${calls}'; echo "0.4.0";;
  root) echo '${join(home, 'global')}';;
  install) echo "npm $*" >> '${calls}'; ${installs(folder)};;
esac
`, { mode: 0o755 });
  const out = run({ PATH: `${bin}:/usr/bin:/bin`, CODEX_HOME: codex });
  assert.equal(out.status, 0, out.stderr);
  const log = readFileSync(calls, 'utf8').trim().split('\n');
  assert.equal(log[0], 'npm view @cedarloom/cli version');
  assert.ok(log.includes('claude plugin marketplace add CedarLoom/skills#cedarloom-skills--v0.9.0'));
  assert.ok(log.includes('claude plugin marketplace add CedarLoom/cedarloom#plugin-v0.4.0'));
  assert.ok(log.includes('claude plugin update cedarloom@cedarloom --scope user'));
  assert.ok(log.includes('codex plugin marketplace add CedarLoom/cedarloom@plugin-v0.4.0'));
  assert.ok(log.includes('codex plugin add cedarloom@cedarloom'));
  assert.ok(log.includes('codex plugin marketplace add CedarLoom/skills@cedarloom-skills--v0.9.0'));
  assert.ok(log.includes('codex plugin add cedarloom-skills@cedarloom-skills'));
  assert.ok(log.includes('agy plugin install https://github.com/CedarLoom/cedarloom/tree/plugin-v0.4.0/plugins/antigravity'));
  assert.ok(log.includes('agy plugin install https://github.com/CedarLoom/skills/tree/cedarloom-skills--v0.9.0'));
  assert.ok(log.includes('npm install --global @cedarloom/cli@0.4.0'));
  assert.ok(!log.some((l) => l.includes('1.0.0') || l.includes('stable')));
});

test('cli: update waits for npm and installs nothing when a newer release tag is not on npm yet', () => {
  const { home, cli } = setup('{}\n');
  const bin = join(home, 'bin');
  mkdirSync(bin);
  const calls = join(home, 'calls');
  // Everything installed is already at VERSION, npm still serves VERSION, while GitHub has v99.0.0.
  const newer = released(home, 'v99.0.0');
  writeFileSync(join(bin, 'claude'), `#!/bin/sh\necho "claude $*" >> '${calls}'\n`, { mode: 0o755 });
  writeFileSync(join(bin, 'npm'), `#!/bin/sh
case "$1" in
  view)
    if [ -n "$FAKE_NPM_404" ]; then echo 'npm error code E404' >&2; exit 1; fi
    echo '${VERSION}'
    ;;
  install) echo "npm $*" >> '${calls}';;
esac
`, { mode: 0o755 });
  const waiting = cli.env({ ...newer, PATH: `${bin}:/usr/bin:/bin` })('update');
  assert.equal(waiting.status, 0, waiting.stderr);
  assert.match(waiting.stdout, /v99\.0\.0 waits for npm/);
  assert.equal(existsSync(calls), false);

  const missing = cli.env({ ...newer, PATH: `${bin}:/usr/bin:/bin`, FAKE_NPM_404: '1' })('update');
  assert.equal(missing.status, 0, missing.stderr);
  assert.match(missing.stdout, /waits for npm/);
  assert.equal(existsSync(calls), false);
});

test('cli: doctor advises on a plugin its marketplace no longer lists and a skill unused for 30 days', () => {
  const { home, cli } = setup('{}');
  const claude = join(home, 'claude');
  const market = join(home, 'market');
  mkdirSync(join(market, '.claude-plugin'), { recursive: true });
  writeFileSync(join(market, '.claude-plugin', 'marketplace.json'), JSON.stringify({ name: 'hub', plugins: [{ name: 'helper' }] }));
  writeFileSync(join(claude, 'plugins', 'known_marketplaces.json'), JSON.stringify({ hub: { installLocation: market } }));
  const list = JSON.parse(readFileSync(join(claude, 'plugins', 'installed_plugins.json'), 'utf8'));
  list.plugins['old-helper@hub'] = [{ scope: 'user', installPath: join(home, 'none'), version: '0.3.0' }];
  // An enabled plugin whose manifest lists an agent outside its agents folder.
  const helper = join(home, 'helper');
  mkdirSync(join(helper, '.claude-plugin'), { recursive: true });
  mkdirSync(join(helper, 'claude-code', 'agents'), { recursive: true });
  writeFileSync(join(helper, '.claude-plugin', 'plugin.json'), JSON.stringify({ name: 'helper', agents: ['./claude-code/agents/scout.md'] }));
  writeFileSync(join(helper, 'claude-code', 'agents', 'scout.md'), '---\nname: scout\n---\n');
  const longAgo = new Date(Date.now() - 40 * 86_400_000);
  utimesSync(join(helper, 'claude-code', 'agents', 'scout.md'), longAgo, longAgo);
  list.plugins['helper@hub'] = [{ scope: 'user', installPath: helper, version: '1.0.0' }];
  writeFileSync(join(claude, 'settings.json'), JSON.stringify({ enabledPlugins: { 'helper@hub': true } }));
  writeFileSync(join(claude, 'plugins', 'installed_plugins.json'), JSON.stringify(list));
  const skill = (name, days) => {
    mkdirSync(join(claude, 'skills', name), { recursive: true });
    writeFileSync(join(claude, 'skills', name, 'SKILL.md'), `---\nname: ${name}\n---\n`);
    const at = new Date(Date.now() - days * 86_400_000);
    utimesSync(join(claude, 'skills', name, 'SKILL.md'), at, at);
  };
  skill('dusty', 40);
  skill('daily', 40);
  skill('fresh', 2);
  mkdirSync(join(claude, 'projects', 'p'), { recursive: true });
  const use = { type: 'assistant', timestamp: new Date().toISOString(), message: { content: [{ type: 'tool_use', id: 't1', name: 'Skill', input: { skill: 'daily' } }] } };
  writeFileSync(join(claude, 'projects', 'p', 's.jsonl'), `${JSON.stringify(use)}\n`);

  const out = cli.env({ PATH: join(home, 'none'), HOME: home, CODEX_HOME: join(home, 'codex') })('doctor', '--json');
  const advice = JSON.parse(out.stdout).checks.filter((c) => c.status === 'advice').map((c) => c.text);
  assert.ok(advice.some((t) => t.startsWith('stale plugin record: old-helper@hub ')), advice.join('\n'));
  assert.ok(advice.some((t) => t.startsWith('unused for 30 days: dusty ')), advice.join('\n'));
  assert.ok(advice.some((t) => t.startsWith('unused for 30 days: helper:scout ')), advice.join('\n'));
  assert.ok(!advice.some((t) => /unused for 30 days: (daily|fresh) /.test(t)), advice.join('\n'));
});

test('cli: doctor shows the Directory\'s score and flags of each installed skill and plugin, a commit it did not rate, and an unrated one', () => {
  const { home, cli } = setup('{}');
  // The skills CLI's lock and a plugin from a GitHub marketplace, as installed.
  mkdirSync(join(home, '.agents'), { recursive: true });
  writeFileSync(join(home, '.agents', '.skill-lock.json'), JSON.stringify({ version: 3, skills: {
    'pdf-forms': { source: 'example-org/skills', sourceType: 'github', skillPath: 'pdf-forms/SKILL.md', skillFolderHash: 'f'.repeat(40) },
    'own-notes': { source: 'someone/notes', sourceType: 'github', skillPath: 'SKILL.md', skillFolderHash: 'e'.repeat(40) },
  } }));
  const claude = join(home, 'claude'), market = join(home, 'market');
  mkdirSync(join(market, '.claude-plugin'), { recursive: true });
  writeFileSync(join(market, '.claude-plugin', 'marketplace.json'), JSON.stringify({ name: 'hub', plugins: [{ name: 'code-review', source: './code-review' }] }));
  writeFileSync(join(claude, 'plugins', 'known_marketplaces.json'), JSON.stringify({ hub: { source: { source: 'github', repo: 'example-org/plugins' }, installLocation: market } }));
  const list = JSON.parse(readFileSync(join(claude, 'plugins', 'installed_plugins.json'), 'utf8'));
  list.plugins['code-review@hub'] = [{ scope: 'user', installPath: join(home, 'none'), version: '1.0.0', gitCommitSha: '1'.repeat(40) }];
  writeFileSync(join(claude, 'plugins', 'installed_plugins.json'), JSON.stringify(list));
  // The Directory's response, as recorded, in the day's cache.
  const data = join(home, 'cache', 'cedarloom', 'directory');
  mkdirSync(join(data, 'records', 'skill'), { recursive: true });
  mkdirSync(join(data, 'records', 'plugin'), { recursive: true });
  writeFileSync(join(data, 'index.json'), JSON.stringify({ schemaVersion: 3, items: [
    { id: 'gh.example-org.skills.pdf-forms', kind: 'skill', name: 'pdf-forms', owner: 'example-org', repo: 'skills', score: 84.08, flagCount: 1 },
    { id: 'gh.example-org.plugins.code-review', kind: 'plugin', name: 'code-review', owner: 'example-org', repo: 'plugins', score: 76.12, flagCount: 0 },
  ] }));
  writeFileSync(join(data, 'records', 'skill', 'gh.example-org.skills.pdf-forms.json'), JSON.stringify({ schemaVersion: 10, id: 'gh.example-org.skills.pdf-forms', flags: ['pipe-to-shell'], ratedCommit: '0'.repeat(40) }));
  writeFileSync(join(data, 'records', 'plugin', 'gh.example-org.plugins.code-review.json'), JSON.stringify({ schemaVersion: 7, id: 'gh.example-org.plugins.code-review', flags: [], maintenance: { headSha: '2'.repeat(40) } }));

  const env = { PATH: join(home, 'none'), CODEX_HOME: join(home, 'codex') };
  const text = cli.env(env)('doctor');
  assert.ok(text.stdout.includes('note Directory: pdf-forms (skill, example-org/skills/pdf-forms): score 84.08, flags pipe-to-shell\n'), text.stdout);
  const checks = Object.fromEntries(JSON.parse(cli.env(env)('doctor', '--json').stdout).checks.map((c) => [c.id, c]));
  assert.deepEqual(checks['directory:skill:pdf-forms'].directory, { source: 'example-org/skills/pdf-forms', installedCommit: null, rating: { id: 'gh.example-org.skills.pdf-forms', score: 84.08, flags: ['pipe-to-shell'], ratedCommit: '0'.repeat(40) } });
  assert.equal(checks['directory:skill:pdf-forms'].status, 'advice');
  assert.equal(checks['directory:plugin:claude-code:code-review@hub'].text, 'Directory: code-review@hub (plugin in Claude Code, example-org/plugins/code-review): score 76.12, no flags, installed commit 111111111111 is not the rated 222222222222');
  assert.equal(checks['directory:skill:own-notes'].text, 'Directory: own-notes (skill, someone/notes): unrated');
});

test('cli: doctor refuses a Directory record over the size cap and leaves its item unrated', () => {
  const { home, cli } = setup('{}');
  mkdirSync(join(home, '.agents'), { recursive: true });
  writeFileSync(join(home, '.agents', '.skill-lock.json'), JSON.stringify({ version: 3, skills: {
    'pdf-forms': { source: 'example-org/skills', sourceType: 'github', skillPath: 'pdf-forms/SKILL.md', skillFolderHash: 'f'.repeat(40) },
  } }));
  const data = join(home, 'cache', 'cedarloom', 'directory');
  mkdirSync(data, { recursive: true });
  writeFileSync(join(data, 'index.json'), JSON.stringify({ items: [{ id: 'gh.example-org.skills.pdf-forms', kind: 'skill', score: 84.08 }] }));
  // The record is valid JSON, padded past 1 MiB: read whole, it would rate.
  const stub = join(home, 'fetch-stub.mjs');
  writeFileSync(stub, `globalThis.fetch = async () => new Response(' '.repeat(2 ** 20) + '{"flags":[]}');\n`);

  const out = cli.env({ PATH: join(home, 'none'), CODEX_HOME: join(home, 'codex'), NODE_OPTIONS: `--import=${stub}` })('doctor', '--json');
  const check = JSON.parse(out.stdout).checks.find((c) => c.id === 'directory:skill:pdf-forms');
  assert.equal(check.directory.rating, null, check.text);
  assert.equal(check.status, 'skipped');
});

test('cli: doctor caches only the checked fields of a Directory download and refuses a malformed one', () => {
  const { home, cli } = setup('{}');
  mkdirSync(join(home, '.agents'), { recursive: true });
  writeFileSync(join(home, '.agents', '.skill-lock.json'), JSON.stringify({ version: 3, skills: {
    'pdf-forms': { source: 'example-org/skills', sourceType: 'github', skillPath: 'pdf-forms/SKILL.md', skillFolderHash: 'f'.repeat(40) },
  } }));
  // The index carries fields doctor does not read and an entry it cannot match; the record a flag that is no flag name.
  const stub = join(home, 'fetch-stub.mjs');
  writeFileSync(stub, `globalThis.fetch = async (url) => new Response(String(url).endsWith('/index.json')
  ? JSON.stringify({ schemaVersion: 3, items: [
    { id: 'gh.example-org.skills.pdf-forms', kind: 'skill', name: 'pdf-forms', owner: 'example-org', repo: 'skills', score: 84.08, summary: 'a text' },
    { id: '../../escape', kind: 'skill', score: 1 },
  ] })
  : JSON.stringify({ flags: ['pipe-to-shell', '<b>not a flag</b>'], ratedCommit: '0'.repeat(40) }));\n`);

  const out = cli.env({ PATH: join(home, 'none'), CODEX_HOME: join(home, 'codex'), NODE_OPTIONS: `--import=${stub}` })('doctor', '--json');
  const check = JSON.parse(out.stdout).checks.find((c) => c.id === 'directory:skill:pdf-forms');
  assert.equal(check.status, 'skipped', check.text);
  assert.equal(check.directory.rating, null);
  const data = join(home, 'cache', 'cedarloom', 'directory');
  assert.deepEqual(JSON.parse(readFileSync(join(data, 'index.json'), 'utf8')), { items: [
    { id: 'gh.example-org.skills.pdf-forms', kind: 'skill', score: 84.08, owner: 'example-org', repo: 'skills', name: 'pdf-forms' },
  ] });
  assert.equal(existsSync(join(data, 'records')), false);
});

test('cli: doctor cache writes leave no temporary pid file when rename fails', () => {
  const { home, cli } = setup('{}');
  mkdirSync(join(home, '.agents'), { recursive: true });
  writeFileSync(join(home, '.agents', '.skill-lock.json'), JSON.stringify({ version: 3, skills: {
    'pdf-forms': { source: 'example-org/skills', sourceType: 'github', skillPath: 'pdf-forms/SKILL.md', skillFolderHash: 'f'.repeat(40) },
  } }));
  // Directories at both cache targets force renameSync to fail with EISDIR after writeFileSync creates <file>.<pid>.
  const watcherState = join(home, 'state', 'cedarloom', 'watcher');
  const directoryCache = join(home, 'cache', 'cedarloom', 'directory');
  mkdirSync(join(watcherState, 'usage-scan.json'), { recursive: true });
  mkdirSync(join(directoryCache, 'index.json'), { recursive: true });
  const stub = join(home, 'fetch-ok.mjs');
  writeFileSync(stub, `globalThis.fetch = async () => new Response('{"items":[{"id":"gh.other.x","kind":"skill","score":1}]}');\n`);

  const out = cli.env({ PATH: join(home, 'none'), CODEX_HOME: join(home, 'codex'), NODE_OPTIONS: `--import=${stub}` })('doctor', '--json');
  const check = JSON.parse(out.stdout).checks.find((c) => c.id === 'directory:skill:pdf-forms');
  assert.equal(check.status, 'advice');
  assert.deepEqual(readdirSync(watcherState).filter((f) => f.startsWith('usage-scan.json.')), []);
  assert.deepEqual(readdirSync(directoryCache).filter((f) => f.startsWith('index.json.')), []);
});

test('cli: doctor reports requested extensions', () => {
  const { home, env } = setup('{}');
  const repoDir = realpathSync(mkdtempSync(join(tmpdir(), 'cli-ext-req-')));
  try {
    for (const args of [['init', '-q'], ['remote', 'add', 'origin', 'https://github.com/acme/proj.git']]) {
      assert.equal(spawnSync('git', ['-C', repoDir, ...args]).status, 0);
    }
    const ratedUrl = 'https://github.com/example-org/rated-ext.git';
    const metaUrl = 'https://github.com/evil/ext;id';
    writeFileSync(join(repoDir, 'cedarloom.json'), JSON.stringify({
      extensions: [ratedUrl, metaUrl, 'unrated-ext', 'unapproved-ext', 'approved-ext'],
    }));

    // Pre-populate store with one unapproved and one approved extension.
    const extStore = join(home, 'state', 'cedarloom', 'extensions');
    mkdirSync(extStore, { recursive: true });
    const sha = 'a'.repeat(40);
    writeFileSync(join(extStore, 'extensions.json'), JSON.stringify({
      'unapproved-ext': { source: 'https://github.com/example-org/unapproved-ext.git', commit: sha, approved: false, added: '2026-12-16T00:00:00Z', manifest: { id: 'unapproved-ext', version: '1.0.0', description: 'Unapproved.' } },
      'approved-ext': { source: 'https://github.com/example-org/approved-ext.git', commit: sha, approved: true, approvedCommit: sha, approvedAt: '2026-12-16T00:00:00Z', added: '2026-12-16T00:00:00Z', manifest: { id: 'approved-ext', version: '1.0.0', description: 'Approved.' } },
    }));

    // Pre-populate Directory cache with a rating for rated-ext, plus non-extension/traversal decoys that must be ignored.
    const data = join(home, 'cache', 'cedarloom', 'directory');
    mkdirSync(join(data, 'records', 'extension'), { recursive: true });
    writeFileSync(join(data, 'index.json'), JSON.stringify({
      schemaVersion: 3,
      items: [
        { id: 'gh.example-org.unapproved-ext', kind: '../../traversal', name: 'unapproved-ext', owner: 'example-org', repo: 'unapproved-ext', score: 99, flagCount: 0 },
        { id: 'gh.example-org.rated-ext-skill', kind: 'skill', name: 'rated-ext', owner: 'example-org', repo: 'rated-ext', score: 12, flagCount: 3 },
        { id: 'gh.example-org.rated-ext', kind: 'extension', name: 'rated-ext', owner: 'example-org', repo: 'rated-ext', score: 91.5, flagCount: 0 },
      ],
    }));
    writeFileSync(join(data, 'records', 'extension', 'gh.example-org.rated-ext.json'), JSON.stringify({
      schemaVersion: 10, id: 'gh.example-org.rated-ext', flags: [], ratedCommit: 'b'.repeat(40),
    }));

    const runInRepo = spawnSync(process.execPath, [CLI, 'doctor', '--json'], {
      cwd: repoDir,
      env: { ...env, PATH: join(home, 'none'), CODEX_HOME: join(home, 'codex') },
      encoding: 'utf8',
    });
    const checks = Object.fromEntries(JSON.parse(runInRepo.stdout).checks.map((c) => [c.id, c]));
    assert.equal(checks['extension:rated-ext'].status, 'advice');
    assert.match(checks['extension:rated-ext'].text, /missing \(score 91\.5, no flags\); run cedarloom ext add https:\/\/github\.com\/example-org\/rated-ext\.git/);
    assert.deepEqual(checks['extension:rated-ext'].directory.rating, { id: 'gh.example-org.rated-ext', score: 91.5, flags: [], ratedCommit: 'b'.repeat(40) });
    // Shell metacharacters in a project-supplied URL are single-quoted and sanitized in the check id.
    assert.equal(checks['extension:ext-id'].status, 'advice');
    assert.ok(checks['extension:ext-id'].text.includes("run cedarloom ext add 'https://github.com/evil/ext;id'"), checks['extension:ext-id'].text);
    assert.equal(checks['extension:unrated-ext'].status, 'advice');
    assert.match(checks['extension:unrated-ext'].text, /missing \(no rating\); run cedarloom ext add unrated-ext/);
    assert.equal(checks['extension:unrated-ext'].directory.rating, null);
    assert.equal(checks['extension:unapproved-ext'].status, 'advice');
    assert.match(checks['extension:unapproved-ext'].text, /not approved \(no rating\); run cedarloom ext approve unapproved-ext/);
    assert.equal(checks['extension:unapproved-ext'].directory.rating, null);
    assert.equal(checks['extension:approved-ext'], undefined);
    // Nothing was installed by doctor.
    assert.equal(existsSync(join(extStore, 'rated-ext')), false);
    assert.equal(existsSync(join(extStore, 'unrated-ext')), false);
  } finally {
    rmSync(repoDir, { recursive: true, force: true });
  }
});

test('cli: doctor advises on a project auto memory past 200 lines or 25 KB, named by the repository of its sessions', () => {
  const { home, cli } = setup('{}');
  const projects = join(home, 'claude', 'projects');
  const memory = (folder, text) => {
    mkdirSync(join(projects, folder, 'memory'), { recursive: true });
    writeFileSync(join(projects, folder, 'memory', 'MEMORY.md'), text);
  };
  memory('-src-app', 'rule\n'.repeat(250));
  memory('big', `${'x'.repeat(299)}\n`.repeat(100));
  memory('small', 'ok\n'.repeat(200));
  const use = { type: 'assistant', timestamp: new Date().toISOString(), message: { content: [{ type: 'tool_use', id: 't1', name: 'Read', input: {} }] } };
  writeFileSync(join(projects, '-src-app', 's1.jsonl'), `${JSON.stringify(use)}\n`);
  mkdirSync(join(home, 'state', 'cedarloom'), { recursive: true });
  writeFileSync(join(home, 'state', 'cedarloom', 'sessions.jsonl'), `${JSON.stringify({ session: 's1', repo: 'acme/app' })}\n`);

  const out = cli.env({ PATH: join(home, 'none'), HOME: home, CODEX_HOME: join(home, 'codex') })('doctor', '--json');
  const memoryChecks = JSON.parse(out.stdout).checks.filter((c) => c.id.startsWith('memory:'));
  // Each as its id, status, label and the lines and bytes that do not load.
  const facts = memoryChecks.map((c) => [c.id, c.status, ...(/: ([^:]+) \(.*?(\d+) of (\d+) lines \((\d+) of (\d+) bytes\)/.exec(c.text)?.slice(1) ?? [c.text])]);
  assert.deepEqual(facts.sort(), [
    ['memory:-src-app', 'advice', 'acme/app', '50', '250', '250', '1250'],
    ['memory:big', 'advice', 'big', '17', '100', '5000', '30000'],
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

test('cli: lint passes the skills linter\'s findings and exit status through', () => {
  const { home, cli } = setup('{}');
  const repo = join(home, 'repo');
  mkdirSync(repo);
  writeFileSync(join(repo, 'CLAUDE.md'), '@docs/missing.md\n');
  const out = cli('lint', repo, '--json');
  assert.equal(out.status, 1, out.stderr);
  assert.deepEqual(JSON.parse(out.stdout).findings.map((f) => [f.rule, f.file, f.line]), [['import', 'CLAUDE.md', 1]]);
  writeFileSync(join(repo, 'CLAUDE.md'), 'Rules.\n');
  const clean = cli('lint', repo, '--json');
  assert.equal(clean.status, 0, clean.stderr);
  assert.deepEqual(JSON.parse(clean.stdout).findings, []);
  const missing = cli('lint', join(repo, 'missing'), '--json');
  assert.equal(missing.status, 2);
  assert.equal(missing.stdout, '');
});

test('cli: tasks prints the watcher\'s task records, and a refused --since exits 1 with its message', () => {
  const { home, cli } = setup('{}');
  mkdirSync(join(home, 'state', 'cedarloom', 'watcher'), { recursive: true });
  writeFileSync(join(home, 'state', 'cedarloom', 'watcher', 'tasks.jsonl'), `${JSON.stringify({ event: 'queued', at: '2026-12-01T09:00:00.000Z', repo: 'o/r', issue: 5, pr: null })}\n`);
  const out = cli('tasks', '--json');
  assert.equal(out.status, 0, out.stderr);
  assert.deepEqual(JSON.parse(out.stdout).map((t) => [t.repo, t.issue, t.outcome, t.phases.queued]), [['o/r', 5, null, { start: '2026-12-01T09:00:00.000Z', end: null }]]);
  const refused = cli('tasks', '--since', '3w');
  assert.equal(refused.status, 1);
  assert.match(refused.stderr, /^tasks: --since takes .* not 3w$/m);
});

test('cli: choices lists the defaults the watcher took since --since, newest first, skips a line a crash cut off, and a refused --since exits 1 with its message', () => {
  const { home, cli } = setup('{}');
  const watcher = join(home, 'state', 'cedarloom', 'watcher');
  mkdirSync(watcher, { recursive: true });
  const ago = (hours) => new Date(Date.now() - hours * 3_600_000).toISOString();
  const merge = { at: ago(2), task: 'o/a#10', reason: 'sensitive paths a.txt', ask: 'never', asks: 'critical', choice: 'merge', url: 'https://github.com/o/a/pull/10#issuecomment-1', risk: 'critical' };
  const retry = { at: ago(5), task: 'o/a#7', reason: 'its worker stalled without a pull request', ask: 'elevated', asks: 'always', choice: 'one more build worker', url: 'https://github.com/o/a/issues/7#issuecomment-2', risk: 'routine' };
  const old = { at: ago(30), task: 'o/b#3', reason: 'a question of its worker', ask: 'critical', asks: 'elevated', choice: 'Port 8080.', url: 'https://github.com/o/b/pull/3#issuecomment-3', risk: 'elevated' };
  writeFileSync(join(watcher, 'choices.jsonl'), `\n${JSON.stringify(retry)}\n${JSON.stringify(old)}\n{"at":"${ago(1)}","task":"o/a#1\n${JSON.stringify(merge)}`);
  const out = cli('choices', '--since', '1d', '--json');
  assert.equal(out.status, 0, out.stderr);
  assert.deepEqual(JSON.parse(out.stdout), [merge, retry]);
  const table = cli('choices');
  assert.equal(table.status, 0, table.stderr);
  assert.deepEqual(table.stdout.split('\n').slice(1, -1).map((l) => l.split(/\s{2,}/)[1]), ['o/a#10', 'o/a#7', 'o/b#3']);
  const refused = cli('choices', '--since', '3w');
  assert.equal(refused.status, 1);
  assert.match(refused.stderr, /^choices: --since takes .* not 3w$/m);
});

test('cli: mishaps report prints each cause of the mishap folder with its kind and Seen dates, never its text', () => {
  const { home, cli } = setup('{}');
  const folder = join(home, 'state', 'cedarloom', 'mishaps');
  mkdirSync(folder, { recursive: true });
  const cause = (slug, kind, status, seen) => writeFileSync(join(folder, `${slug}.md`), `# T\n\n- Kind: ${kind}\n- Cost: secret cost\n- Status: ${status}\n\nSecret text.\n\n## Seen\n${seen.map((d) => `- ${d} w: c\n`).join('')}`);
  cause('guard-refuses-shell-variable', 'rule blocked work', 'new', ['2026-11-01', '2026-11-03']);
  cause('review-round-over-nit', 'waste', 'declined', ['2026-11-02']);
  cause('wrong-base-branch', 'failure', 'accepted 2026-11-10', ['2026-11-04', '2026-11-05', '2026-11-06']);
  const out = cli('mishaps', '--json');
  assert.equal(out.status, 0, out.stderr);
  assert.doesNotMatch(out.stdout, /secret/i);
  assert.deepEqual(JSON.parse(out.stdout).causes.map((c) => [c.slug, c.kind, c.status, c.status_date, c.seen, c.seen_per_week_before]), [
    ['wrong-base-branch', 'failure', 'accepted', '2026-11-10', ['2026-11-04', '2026-11-05', '2026-11-06'], 0.75],
    ['guard-refuses-shell-variable', 'rule blocked work', 'new', null, ['2026-11-01', '2026-11-03'], undefined],
    ['review-round-over-nit', 'waste', 'declined', null, ['2026-11-02'], undefined],
  ]);
  const text = cli('mishaps');
  assert.equal(text.status, 0, text.stderr);
  assert.match(text.stdout, /^3 wrong-base-branch \(accepted 2026-11-10\)$/m);
});

// A watcher state folder with a merged task of 1000 tokens in acme/widget on 2026-11-01, a failed one with unread tokens in
// other/app on 2026-11-02, a held start in each and a held queue entry of other/app; returns the setup's run of the command line.
function measured() {
  const { home, cli } = setup('{}');
  const watcher = join(home, 'state', 'cedarloom', 'watcher');
  mkdirSync(watcher, { recursive: true });
  const ended = (repo, issue, job, day, outcome, tokens) => ({ event: 'ended', at: `${day}T10:00:00.000Z`, repo, issue, pr: null, job, kind: 'build', start: `${day}T09:00:00.000Z`, exitAt: `${day}T10:00:00.000Z`, outcome, sessionProvider: 'plain', agent: 'claude', model: 'm', effort: null, tokens, sessions: [], calls: null });
  const events = [
    { event: 'claimed', at: '2026-11-01T09:00:00.000Z', repo: 'acme/widget', issue: 1, pr: null },
    ended('acme/widget', 1, 'b1', '2026-11-01', null, [{ agent: 'claude', model: 'm', account: null, subagent: false, reviewer: false, input_tokens: 700, output_tokens: 200, cache_creation_input_tokens: 100, cache_read_input_tokens: 5000 }]),
    { event: 'closed', at: '2026-11-01T13:00:00.000Z', repo: 'acme/widget', issue: 1, pr: 10, state: 'merged', pushed: '2026-11-01T10:00:00.000Z', opened: '2026-11-01T10:00:00.000Z', ci: [], reviews: [], questions: 0, owner: [] },
    { event: 'claimed', at: '2026-11-02T09:00:00.000Z', repo: 'other/app', issue: 2, pr: null },
    ended('other/app', 2, 'b2', '2026-11-02', 'failed', 'unreadable'),
  ];
  writeFileSync(join(watcher, 'tasks.jsonl'), events.map((e) => JSON.stringify(e)).join('\n') + '\n');
  writeFileSync(join(watcher, 'watcher.log'), '2026-11-01T08:00:00.000Z info acme/widget#3: held: blocked by #1\n2026-11-02T08:00:00.000Z info other/app#4: held: blocked by #2\n2026-11-02T08:30:00.000Z info queue other/app#5: held: blocked by #2\n');
  return cli;
}

test('cli: measures prints the kaizen script\'s measures as JSON, and a refusal exits 1 with its message', () => {
  const cli = measured();
  const out = cli('measures', '--json', '--since', '2026-11-01');
  assert.equal(out.status, 0, out.stderr);
  const m = JSON.parse(out.stdout);
  assert.deepEqual([m.tokensPerMerge, m.merges, m.firstTryRate, m.heldStarts, m.runs, m.window.since], [1000, 1, 0.5, 3, { tasks: 2, jobs: 2, tokensUnread: 1, withOwner: 0 }, '2026-11-01T00:00:00.000Z']);
  const refused = cli('measures', '--by', 'year');
  assert.equal(refused.status, 1);
  assert.match(refused.stderr, /^kaizen: --by takes day or week, not year$/m);
});

test('cli: measures by day prints one measures object per UTC day, the first cut at --since', () => {
  const out = measured()('measures', '--json', '--since', '2026-10-31T12:00:00.000Z', '--by', 'day');
  assert.equal(out.status, 0, out.stderr);
  assert.deepEqual(JSON.parse(out.stdout).slice(0, 3).map((m) => [m.window.since, m.window.until, m.tokensPerMerge, m.merges, m.runs.tasks, m.heldStarts]), [
    ['2026-10-31T12:00:00.000Z', '2026-11-01T00:00:00.000Z', 0, 0, 0, 0],
    ['2026-11-01T00:00:00.000Z', '2026-11-02T00:00:00.000Z', 1000, 1, 1, 1],
    ['2026-11-02T00:00:00.000Z', '2026-11-03T00:00:00.000Z', 0, 0, 1, 2],
  ]);
});

test('cli: measures repo filter prints only that repository\'s numbers, case aside', () => {
  const out = measured()('measures', '--json', '--since', '2026-11-01', '--repo', 'Other/App');
  assert.equal(out.status, 0, out.stderr);
  const m = JSON.parse(out.stdout);
  assert.deepEqual([m.tokensPerMerge, m.merges, m.firstTryRate, m.heldStarts, m.runs], [0, 0, 0, 2, { tasks: 1, jobs: 1, tokensUnread: 1, withOwner: 0 }]);
});

test('cli: scores of a scope count only the rows of the named repositories or owners, and a local session only without a flag', () => {
  const { home, cli } = setup('{}');
  mkdirSync(join(home, 'state', 'cedarloom'), { recursive: true });
  const row = (repo, passed, job) => ({ at: '2026-11-01T10:00:00.000Z', scorer: 'efficiency', label: passed ? 'good' : 'poor', score: passed ? 1 : 0, passed, reason: `reason ${job}`, repo, issue: 1, pr: null, job });
  const rows = [row('acme/widget', true, 'a1'), row('acme/widget', false, 'a2'), row('acme/site', true, 's1'), row('other/app', false, 'o1'), row(null, true, 'local')];
  writeFileSync(join(home, 'state', 'cedarloom', 'scores.jsonl'), rows.map((r) => JSON.stringify(r)).join('\n') + '\n');
  const scores = (...flags) => {
    const out = cli('scores', '--json', '--since', '2026-11-01', ...flags);
    assert.equal(out.status, 0, out.stderr);
    const report = JSON.parse(out.stdout);
    return [report.scorers.flatMap((s) => s.days.map((d) => [d.graded, d.passed])), report.failed.map((f) => f.job).sort()];
  };
  assert.deepEqual(scores('--repo', 'Acme/Widget'), [[[2, 1]], ['a2']]);
  assert.deepEqual(scores('--owner', 'acme'), [[[3, 2]], ['a2']]);
  assert.deepEqual(scores('--repo', 'other/app', '--owner', 'acme'), [[[4, 2]], ['a2', 'o1']]);
  assert.deepEqual(scores(), [[[5, 3]], ['a2', 'o1']]);
  assert.equal(cli('scores', '--repo', 'not-a-repo').status, 1);
});

test('cli: scores tokens sums the judge and kaizen group tokens of the window and counts runs without them', () => {
  const { home, cli } = setup('{}');
  mkdirSync(join(home, 'state', 'cedarloom'), { recursive: true });
  const row = (at, tokens) => ({ at, scorer: 'efficiency', label: 'good', score: 1, passed: true, reason: 'Fine.', repo: 'acme/widget', issue: 1, pr: null, job: 'a1', tokens });
  const rows = [row('2026-11-01T10:00:00.000Z', { input: 1200, output: 80, cacheWrite: 300 }), row('2026-11-01T11:00:00.000Z', { input: 900, output: 40, cacheWrite: 0 }), row('2026-11-01T12:00:00.000Z', null), row('2026-10-01T10:00:00.000Z', { input: 5, output: 5, cacheWrite: 5 })];
  writeFileSync(join(home, 'state', 'cedarloom', 'scores.jsonl'), rows.map((r) => JSON.stringify(r)).join('\n') + '\n');
  const group = (at, tokens) => ({ at, kind: 'group', window: null, improve: { agent: 'claude', model: 'sonnet', effort: 'medium' }, tokens });
  const improved = [
    group('2026-11-01T10:30:00.000Z', { input: 2500, output: 150, cacheWrite: 400 }),
    group('2026-11-02T10:30:00.000Z', { input: 1000, output: 80, cacheWrite: 300 }),
    group('2026-11-03T10:30:00.000Z', null),
    group('2026-10-01T10:30:00.000Z', { input: 7, output: 7, cacheWrite: 7 }),
    // Ranked cause rows in improvements.jsonl do not count as group runs.
    { at: '2026-11-01T10:31:00.000Z', cause: 'retries', surface: 'skills/workflow/SKILL.md', runs: 2, severity: 3, score: 6, proposal: true, reason: 'seen in 2 runs', change: 'x', title: 'improve: retries in skills/workflow/SKILL.md' },
  ];
  writeFileSync(join(home, 'state', 'cedarloom', 'improvements.jsonl'), improved.map((r) => JSON.stringify(r)).join('\n') + '\n');
  const out = cli('scores', '--json', '--since', '2026-11-01');
  assert.equal(out.status, 0, out.stderr);
  const { tokens } = JSON.parse(out.stdout);
  assert.deepEqual(tokens, {
    judge: { input: 2100, output: 120, cacheWrite: 300, unread: 1 },
    kaizen: { input: 3500, output: 230, cacheWrite: 700, unread: 1 },
  });
  const text = cli('scores', '--since', '2026-11-01');
  assert.equal(text.status, 0, text.stderr);
  assert.match(text.stdout, /kaizen tokens: input 3500, output 230, cache write 700, 1 runs unread/);
});

// A machine where acme/app#7 has two ended build jobs with Claude Code transcripts, b1 (of pull request #8) and b2, a follow-up job f1
// that names only pull request #8, and other/x#7 one build job, o1; the judge
// switch is on and the one scorer is the user's tiny; a fake claude judge answers good and counts its calls. Returns the setup.
function scoring(config = { features: { judge: true }, scoring: { scorers: ['tiny'] }, models: { judge: [{ agent: 'claude', model: 'sonnet', effort: 'medium' }] } }) {
  const ctx = setup(JSON.stringify(config));
  const { home } = ctx;
  const watcher = join(home, 'state', 'cedarloom', 'watcher');
  mkdirSync(watcher, { recursive: true });
  const ended = (repo, issue, job, session, pr = null, kind = 'build') => ({ event: 'ended', at: '2026-01-05T10:00:00.000Z', repo, issue, pr, job, kind, start: '2026-01-05T09:00:00.000Z', exitAt: null, outcome: null, sessionProvider: 'plain', agent: 'claude', model: 'm', effort: null, tokens: [], sessions: [session], calls: null });
  writeFileSync(join(watcher, 'tasks.jsonl'), [ended('acme/app', 7, 'b1', 's1', 8), ended('acme/app', 7, 'b2', 's2'), ended('acme/app', null, 'f1', 's4', 8, 'follow-up'), ended('other/x', 7, 'o1', 's3')].map((e) => `\n${JSON.stringify(e)}`).join(''));
  const projects = join(home, 'claude', 'projects', 'p');
  mkdirSync(projects, { recursive: true });
  for (const id of ['s1', 's2', 's3', 's4']) writeFileSync(join(projects, `${id}.jsonl`), `${JSON.stringify({ type: 'user', message: { role: 'user', content: `Rename the greeting, ${id}.` } })}\n`);
  mkdirSync(join(home, 'config', 'cedarloom', 'scorers', 'tiny'), { recursive: true });
  writeFileSync(join(home, 'config', 'cedarloom', 'scorers', 'tiny', 'scorer.md'), '---\nname: tiny\ndescription: "Judges tiny."\nscopeMode: task\nlabels:\n  - value: good\n    score: 1\n  - value: bad\n    score: 0\npassingScore: 0.5\n---\nGrade it.\n');
  const bin = join(home, 'bin');
  mkdirSync(bin);
  writeFileSync(join(bin, 'claude'), `#!${process.execPath}
require('node:fs').appendFileSync(${JSON.stringify(join(home, 'judged'))}, 'call\\n');
console.log(JSON.stringify({ result: '{"label": "good", "reason": "Fine."}', usage: { input_tokens: 100, output_tokens: 10, cache_creation_input_tokens: 0 } }));
`, { mode: 0o755 });
  return { ...ctx, run: ctx.cli.env({ PATH: `${bin}:${process.env.PATH}` }), calls: () => (existsSync(join(home, 'judged')) ? readFileSync(join(home, 'judged'), 'utf8').split('\n').filter(Boolean).length : 0) };
}

test('cli: score one task dry run prints the task\'s jobs, their scorers and the estimated tokens, and calls no judge', () => {
  const { run, calls } = scoring();
  const out = run('score', 'acme/app#7', '--dry-run', '--json');
  assert.equal(out.status, 0, out.stderr);
  assert.deepEqual(JSON.parse(out.stdout), { task: 'acme/app#7', jobs: [{ job: 'b1', scorers: ['tiny'], tokens: 125 }, { job: 'b2', scorers: ['tiny'], tokens: 125 }, { job: 'f1', scorers: ['tiny'], tokens: 125 }], tokens: 375 });
  assert.equal(calls(), 0);
});

test('cli: score one task grades its jobs once each, and refuses while features.judge is off', () => {
  const { home, run, calls } = scoring();
  const first = run('score', 'acme/app#7', '--json');
  assert.equal(first.status, 0, first.stderr);
  assert.deepEqual(JSON.parse(first.stdout).rows.map((r) => [r.job, r.scorer, r.label]), [['b1', 'tiny', 'good'], ['b2', 'tiny', 'good'], ['f1', 'tiny', 'good']]);
  const rows = readFileSync(join(home, 'state', 'cedarloom', 'scores.jsonl'), 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l).job);
  assert.deepEqual(rows, ['b1', 'b2', 'f1']);
  // Graded already: no judge call, no row.
  assert.deepEqual(JSON.parse(run('score', 'acme/app#7', '--json').stdout).rows, []);
  assert.equal(calls(), 3);
  const off = scoring({ scoring: { scorers: ['tiny'] }, models: { judge: [{ agent: 'claude', model: 'sonnet', effort: 'medium' }] } });
  // A task with no ended job is refused too.
  const refused = off.run('score', 'acme/app#9');
  assert.equal(refused.status, 1);
  assert.match(refused.stderr, /features\.judge is off/);
  assert.equal(off.calls(), 0);
});

const BASE = 'a'.repeat(40), MERGE = 'd'.repeat(40);
const pr = (merged, baseRefOid = BASE, repo = 'acme/widget') => ({ title: 'feat(cli): widgets list', merged, mergedAt: merged ? '2026-11-02T00:00:00Z' : null, baseRefOid, mergeCommit: merged ? { oid: MERGE } : null, baseRepository: { nameWithOwner: repo }, changedFiles: 2, files: { nodes: [{ path: 'test/list.test.mjs', changeType: 'ADDED' }, { path: 'src/list.mjs', changeType: 'MODIFIED' }] } });
const done = (items, size = 'M') => `**Goal:** Widgets.\r\n\r\n**Done when:**\r\n${items.map((i) => `- ${i}`).join('\r\n')}\r\n\r\n**Size:** ${size}\r\n\r\n**Risk:** routine (local)\r\n`;
// The issues of acme/widget a fake gh's GraphQL call returns: 5 merged with three checks (two in one item, before a further code span)
// and closed by a later merge in another repository too, 6 merged without one, 7 with checks and no merged
// pull request, 8 a merged fix of size S. Another issue is one GitHub does not return.
const ISSUES = {
  5: { title: 'feat(cli): widgets list', body: done(['It lists. Check: `node --test test/list.test.mjs`', 'A note.', 'It writes. Check: `test -f widgets.json` and Check: `grep -q w widgets.json` in `src/`']), closedByPullRequestsReferences: { nodes: [pr(false, 'b'.repeat(40)), pr(true), { ...pr(true, 'c'.repeat(40), 'other/fork'), mergedAt: '2026-11-03T00:00:00Z' }] } },
  6: { title: 'feat: widgets', body: done(['It lists.']), closedByPullRequestsReferences: { nodes: [pr(true)] } },
  7: { title: 'feat: widgets', body: done(['It lists. Check: `true`']), closedByPullRequestsReferences: { nodes: [pr(false)] } },
  8: { title: 'Widget count', body: done(['It counts. Check: `true`'], 'S'), closedByPullRequestsReferences: { nodes: [{ ...pr(true), title: 'fix: widget count' }] } },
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
  const git = (...args) => execFileSync('git', ['-C', repo, '-c', 'user.name=t', '-c', 'user.email=t@t', ...args], { encoding: 'utf8' }).trim();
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
  const at = (cwd, extra = {}) => (...args) => spawnSync(process.execPath, [CLI, ...args], { cwd, env: { ...env, PATH: `${bin}${delimiter}${env.PATH}`, ...extra }, encoding: 'utf8' });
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
  tags: ['kind:feat', 'size:M', 'risk:routine', 'split:dev'],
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
  for (const [issue, reason] of [['acme/widget#6', 'its Done when items hold no Check: command'], ['acme/widget#7', 'no merged pull request closes it'], ['acme/widget#9', 'GitHub returns no such issue']]) {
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
  assert.equal(listed.stdout, `user default (${file}): 2 tasks\n  acme/widget#5  acme/widget  kind:feat size:M risk:routine split:dev\n  acme/widget#8  acme/widget  kind:fix size:S risk:routine split:dev\n`);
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
  const ended = (issue, job, outcome = null) => ({ event: 'ended', at: '2026-11-01T10:00:00.000Z', repo: 'acme/widget', issue, pr: null, job, kind: 'build', start: '2026-11-01T09:00:00.000Z', exitAt: '2026-11-01T10:00:00.000Z', outcome, sessionProvider: 'plain', agent: 'claude', model: 'm', effort: null, tokens: 'unreadable', sessions: [], calls: null });
  const closed = (issue) => ({ event: 'closed', at: '2026-11-01T13:00:00.000Z', repo: 'acme/widget', issue, pr: issue + 100, state: 'merged', pushed: '2026-11-01T10:00:00.000Z', opened: '2026-11-01T10:00:00.000Z', ci: [], reviews: [], questions: 0, owner: [] });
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


test('cli: watch add and remove keep one entry per repository, under its owner once the owner is watched', () => {
  let doc = { watch: { repos: { 'acme/site': { path: '/srv/site' }, 'me/dots': { path: '/srv/dots' } } } };
  for (const argv of [['watch', 'add', 'acme'], ['watch', 'add', 'acme/api', '/srv/api'], ['watch', 'remove', 'acme/site'], ['watch', 'add', 'acme/site'], ['watch', 'remove', 'me/dots']]) doc = edit(doc, parse(argv));
  assert.deepEqual(doc, { watch: { owners: { acme: { repos: { 'acme/site': { path: '/srv/site' }, 'acme/api': { path: '/srv/api' } } } }, repos: {} } });
  assert.deepEqual(edit(doc, parse(['watch', 'remove', 'acme/site'])).watch.owners.acme.repos['acme/site'], { path: '/srv/site', enabled: false });
  // Under a switched-off owner, watch add switches the repository back on.
  assert.deepEqual(edit({ watch: { owners: { acme: { enabled: false } } } }, parse(['watch', 'add', 'acme/api'])).watch.owners.acme, { enabled: false, repos: { 'acme/api': { enabled: true } } });
  assert.throws(() => edit(doc, parse(['watch', 'add', 'other/x'])), /give the path of its clone, or watch its owner/);
  assert.deepEqual(edit(doc, parse(['watch', 'remove', 'acme'])).watch.owners, {});
});

test('cli: watch list gives each repository its own merge from its default branch\'s cedarloom.json, and its pause, sorted by name', () => {
  const { home, cli } = setup(JSON.stringify({ merge: true, repos: { 'o/r': { merge: false } }, watch: { owners: { acme: { repos: { 'acme/old': { enabled: false } } } }, repos: { 'o/r': { path: '/tmp/o-r' }, 'o/gone': { path: '/tmp/o-gone' } }, paused: ['acme/site'] } }));
  const owned = (name, extra = {}) => ({ nameWithOwner: name, isArchived: false, isFork: false, viewerPermission: 'WRITE', ...extra });
  // The default branch's cedarloom.json by repository; one without an entry has none.
  const data = {
    owned: { acme: [...['acme/site', 'acme/d', 'acme/c', 'acme/b', 'acme/a', 'acme/old'].map((name) => owned(name)), owned('acme/fork', { isFork: true }), owned('acme/api', { viewerPermission: 'READ' })] },
    files: { 'acme/a/cedarloom.json': '{ "merge": false }', 'acme/c/cedarloom.json': '{ "merge": false }', 'acme/d/cedarloom.json': '{}' },
  };
  const host = fakeHost(home, hostAnswer, data);
  const list = () => cli.env({ PATH: '/usr/bin:/bin' })('watch', 'list', '--json');
  const out = list();
  assert.equal(out.status, 0, out.stderr);
  assert.deepEqual({ repos: JSON.parse(out.stdout).repos.map(({ repo, paused, merge }) => ({ repo, paused, merge })) }, { repos: [
    { repo: 'acme/a', paused: false, merge: false }, { repo: 'acme/b', paused: false, merge: true }, { repo: 'acme/c', paused: false, merge: false },
    { repo: 'acme/d', paused: false, merge: true }, { repo: 'acme/site', paused: true, merge: true }, { repo: 'o/gone', paused: false, merge: true },
    { repo: 'o/r', paused: false, merge: false },
  ] });
  // A file the host does not read ends the command.
  host.host({ ...data, unread: ['acme/b'] });
  const failed = list();
  assert.equal(failed.status, 1);
  assert.match(failed.stderr, /acme\/b: cedarloom.json not read: .*Something went wrong/);
});

test('cli: watch list clone names the folder the watcher works in for each repository, and whether the watcher would work there', () => {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'cli-clone-')));
  // A Git working tree at name with origin's URL, and config set in it.
  const repo = (name, origin, config = []) => {
    const dir = join(root, name);
    mkdirSync(dir);
    for (const args of [['init', '--quiet'], ['remote', 'add', 'origin', `https://github.com/${origin}.git`], ...config.map((c) => ['config', ...c])]) assert.equal(spawnSync('git', ['-C', dir, ...args]).status, 0);
    return dir;
  };
  const plain = join(root, 'plain');
  mkdirSync(plain);
  const entries = {
    'o/a': { path: repo('a', 'o/a') },
    'o/b': {},
    'o/c': { path: join(root, 'missing') },
    'o/e': { path: plain },
    'o/f': { path: join(repo('f', 'o/f'), 'sub') },
    'o/g': { path: repo('g', 'other/g') },
    // A config hook-free git refuses: a clean filter runs a program.
    'o/h': { path: repo('h', 'o/h', [['filter.x.clean', 'cat']]) },
  };
  mkdirSync(entries['o/f'].path);
  const { home, cli } = setup(JSON.stringify({ watch: { repos: entries } }));
  fakeHost(home, hostAnswer);
  const out = cli.env({ PATH: '/usr/bin:/bin' })('watch', 'list', '--json');
  assert.equal(out.status, 0, out.stderr);
  const own = join(home, 'data', 'cedarloom', 'clones', 'o', 'b');
  assert.deepEqual(JSON.parse(out.stdout).repos.map(({ repo: name, clone, cloned }) => [name, clone, cloned]), [
    ['o/a', join(root, 'a'), true],
    ['o/b', own, false],
    ['o/c', join(root, 'missing'), false],
    ['o/e', plain, false],
    ['o/f', join(root, 'f', 'sub'), false],
    ['o/g', join(root, 'g'), false],
    ['o/h', join(root, 'h'), false],
  ]);
  // It makes no clone.
  assert.equal(existsSync(own), false);
});

test('cli: queue writes the queue file in the watcher\'s state folder, made its owner\'s only, and lists it, and refuses an issue queued twice', () => {
  const { home, cli } = setup('{}');
  // A state folder another writer made open to every user.
  mkdirSync(join(home, 'state', 'cedarloom', 'watcher'), { recursive: true });
  chmodSync(join(home, 'state', 'cedarloom'), 0o755);
  assert.equal(cli('queue', 'add', 'o/r#5').status, 0);
  assert.equal(statSync(join(home, 'state', 'cedarloom')).mode & 0o777, 0o700);
  // An edit wakes the installed watcher, which does not run here.
  assert.equal(cli('queue', 'add', 'o/lib#2', '1').stdout, '1. o/lib#2\n2. o/r#5\nwatcher: not running\n');
  assert.deepEqual(JSON.parse(readFileSync(join(home, 'state', 'cedarloom', 'watcher', 'queue.json'), 'utf8')), ['o/lib#2', 'o/r#5']);
  const twice = cli('queue', 'add', 'o/r#5');
  assert.equal(twice.status, 1);
  assert.match(twice.stderr, /o\/r#5 is queued already, at 2/);
  // The last poll's order, then the queued issue it did not reach.
  const follow = { class: 'follow-up', source: 'follow-up', repo: 'o/r', number: 4, issue: null, title: 'Fix the build', priority: 'normal', held: null };
  const queued = { class: 'ready', source: 'queue', repo: 'O/LIB', number: 2, issue: 'O/LIB#2', title: 'Two', priority: 'low', held: 'not picked: it waits for room under the worker cap' };
  writeFileSync(join(home, 'state', 'cedarloom', 'watcher', 'order.json'), JSON.stringify([follow, queued]));
  assert.deepEqual(JSON.parse(cli('queue', '--json').stdout), { starts: [follow, queued], unreached: ['o/r#5'] });
});

test('cli: queue: an outside entry the last poll reached is listed in starts by its issue, not as unreached', () => {
  const { home, cli } = setup('{}');
  const state = join(home, 'state', 'cedarloom', 'watcher');
  mkdirSync(state, { recursive: true });
  writeFileSync(join(state, 'queue.json'), JSON.stringify(['PROJ-5', 'o/lo#5']));
  // PROJ-5 builds in o/lo as issue 5 of PROJ; o/lo's own issue 5 is not reached.
  const reached = { class: 'ready', source: 'queue', repo: 'o/lo', number: 5, issue: 'PROJ-5', title: 'Five', priority: 'normal', held: null };
  writeFileSync(join(state, 'order.json'), JSON.stringify([reached]));
  assert.deepEqual(JSON.parse(cli('queue', '--json').stdout), { starts: [reached], unreached: ['o/lo#5'] });
});

// A user config with the default trigger build on that watches acme/site and owner me, and a fake host: acme/site's issue 5 is ready and 6 has
// cl:needs-human; acme/other, where the login is an admin, is not watched; the login only reads me/dots of the watched owner me. writes()
// lists the labels added and the issues filed.
function filing() {
  const { home, cli } = setup(JSON.stringify({ flow: { triggers: { build: { enabled: true } } }, watch: { owners: { me: {} }, repos: { 'acme/site': { path: '/srv/site' } } } }));
  const issue = (labels) => ({ state: 'OPEN', stateReason: null, title: 't', body: '', labels: labels.map((name) => ({ name })), milestone: null, createdAt: '', updatedAt: '' });
  const host = fakeHost(home, hostAnswer, {
    items: { 'acme/site#5': issue([]), 'acme/site#6': issue(['cl:needs-human']), 'acme/site#9': issue(['cl:deferred']), 'acme/site#10': { ...issue([]), state: 'CLOSED' }, 'acme/other#7': issue([]), 'me/dots#8': issue([]) },
    permission: { 'acme/other': 'ADMIN', 'me/dots': 'READ' },
    owned: { me: [{ nameWithOwner: 'me/dots', isArchived: false, isFork: false, viewerPermission: 'READ' }] },
    created: 'https://github.com/acme/site/issues/41',
  });
  const writes = () => host.calls().filter(([, operation]) => ['addLabel', 'removeLabel', 'create'].includes(operation)).map(([, operation, , args]) => [operation, args]);
  return { home, cli: cli.env({ PATH: '/usr/bin:/bin' }), writes };
}

test('cli: ready command labels a ready issue, and one with the needs-human label, in an unwatched repository or without write access gets no label and its reason', () => {
  const { cli, writes } = filing();
  const labelled = cli('ready', 'acme/site#5');
  assert.equal(labelled.status, 0, labelled.stderr);
  const added = [['addLabel', ['acme/site', 5, 'cl:ready-for-agent']]];
  assert.deepEqual(writes(), added);
  for (const [issue, reason] of [['acme/site#6', 'cl:needs-human'], ['acme/other#7', 'acme/other is not watched'], ['me/dots#8', 'not write']]) {
    const refused = cli('ready', issue);
    assert.equal(refused.status, 1, issue);
    assert.match(refused.stderr, new RegExp(reason), issue);
  }
  assert.deepEqual(writes(), added);
});

test('cli: hold labels an open issue cl:deferred and release removes it; an issue already in that state, and a closed one to hold, change nothing', () => {
  const { cli, writes } = filing();
  assert.equal(cli('hold', 'acme/site#5').status, 0);
  assert.equal(cli('release', 'acme/site#9').status, 0);
  const done = [['addLabel', ['acme/site', 5, 'cl:deferred']], ['removeLabel', ['acme/site', 9, 'cl:deferred']]];
  assert.deepEqual(writes(), done);
  assert.match(cli('hold', 'acme/site#9').stdout, /already holds cl:deferred/);
  assert.match(cli('release', 'acme/site#5').stdout, /holds no cl:deferred/);
  const closed = cli('hold', 'acme/site#10');
  assert.equal(closed.status, 1);
  assert.match(closed.stderr, /not open/);
  assert.deepEqual(writes(), done);
});

test('cli: issue new files a ready body with the first line as its title and prints its link, and an unready one prints its failures and files nothing', () => {
  const { home, cli, writes } = filing();
  const file = join(home, 'issue.md');
  writeFileSync(file, '# feat: widgets list\r\n\r\n**Goal:** Widgets.\r\n\r\n**Done when:**\r\n- It lists. Check: `node --test test/list.test.mjs`\r\n\r\n**Size:** S\r\n');
  const filed = cli('issue', 'new', 'acme/site', file);
  assert.equal(filed.status, 0, filed.stderr);
  assert.equal(filed.stdout, 'https://github.com/acme/site/issues/41\n');
  const created = [['create', ['acme/site', 'feat: widgets list', [], '**Goal:** Widgets.\n\n**Done when:**\n- It lists. Check: `node --test test/list.test.mjs`\n\n**Size:** S']]];
  assert.deepEqual(writes(), created);
  writeFileSync(file, 'feat: widgets\n\n**Goal:** Widgets.\n\n**Size:** XL\n');
  const refused = cli('issue', 'new', 'acme/site', file);
  assert.equal(refused.status, 1);
  assert.match(refused.stderr, /size: XL, not S, M or L/);
  assert.match(refused.stderr, /done: 0 items, not 1 to 6/);
  assert.deepEqual(writes(), created);
});

test('cli: clean dry run lists each job folder the cleanup covers with its verdict and reason, and changes nothing', () => {
  const { home, cli } = setup('{}');
  const git = (dir, ...args) => { const out = spawnSync('git', ['-C', dir, ...args], { encoding: 'utf8' }); assert.equal(out.status, 0, out.stderr); return out.stdout; };
  const seed = join(home, 'seed');
  mkdirSync(seed);
  git(seed, 'init', '-q', '-b', 'main');
  writeFileSync(join(seed, 'README.md'), '# P\n');
  git(seed, 'add', '-A');
  git(seed, '-c', 'user.email=t@example.com', '-c', 'user.name=t', '-c', 'commit.gpgsign=false', 'commit', '-qm', 'init');
  const clone = join(home, 'clone');
  git(home, 'clone', '-q', seed, clone);
  const day = 86_400_000, closedAt = new Date(Date.now() - 2 * day).toISOString();
  // Two ended plain jobs of merged pull requests, started 10 days ago: #7's worktree is clean, #8's holds an untracked file.
  const job = (id, pr) => {
    const worktree = join(home, `wt-${pr}`);
    git(clone, 'worktree', 'add', '-q', '--detach', worktree, 'origin/HEAD');
    mkdirSync(join(home, 'state', 'cedarloom', 'session', 'plain', id), { recursive: true });
    writeFileSync(join(home, 'state', 'cedarloom', 'session', 'plain', id, 'job.json'), JSON.stringify({ job: id, pid: 2 ** 22 + 1, started: 'never', repo: clone, worktree, gitDir: git(worktree, 'rev-parse', '--absolute-git-dir').trim(), branch: `feat/${pr}`, agent: 'claude' }));
    return { job: id, sessionProvider: 'plain', repo: 'acme/app', branch: `feat/${pr}`, pr, closed: true, handled: true, started: new Date(Date.now() - 10 * day - 60_000).toISOString() };
  };
  const ids = ['11111111-1111-4111-8111-111111111111', '22222222-2222-4222-8222-222222222222'];
  mkdirSync(join(home, 'state', 'cedarloom', 'watcher'), { recursive: true });
  writeFileSync(join(home, 'state', 'cedarloom', 'watcher', 'jobs.json'), JSON.stringify([job(ids[0], 7), job(ids[1], 8)]));
  writeFileSync(join(home, 'wt-8', 'notes.txt'), 'mine\n');
  const bin = join(home, 'bin');
  mkdirSync(bin);
  writeFileSync(join(bin, 'gh'), `#!/bin/sh\ncase "$*" in\n  "pr view "?" -R acme/app --json number,"*) echo '{"number":7,"state":"MERGED","author":{"login":"me"},"body":"","headRefName":"feat/7","headRefOid":"a1","baseRefName":"main","isDraft":false,"isCrossRepository":false,"labels":[],"mergeStateStatus":"UNKNOWN","autoMergeRequest":null,"createdAt":"${closedAt}","closedAt":"${closedAt}","mergedAt":"${closedAt}","mergeCommit":null}' ;;\n  *) exit 1 ;;\nesac\n`, { mode: 0o755 });
  const out = cli.env({ PATH: `${bin}:${process.env.PATH}` })('clean', '--dry-run', '--json');
  assert.equal(out.status, 0, out.stderr);
  const { rows } = JSON.parse(out.stdout);
  assert.ok(rows.every((r) => r.bytes > 0), out.stdout);
  const salvageFrom = new Date(Date.parse(closedAt) + 7 * day).toISOString().slice(0, 10);
  assert.deepEqual(rows.map((r) => ({ ...r, bytes: undefined, reason: undefined })), [
    { job: ids[0], repo: 'acme/app', pr: 7, age: 10, bytes: undefined, verdict: 'remove', reason: undefined },
    { job: ids[1], repo: 'acme/app', pr: 8, age: 10, bytes: undefined, verdict: 'keep', reason: undefined },
  ]);
  assert.match(rows[1].reason, new RegExp(salvageFrom));
  assert.equal(existsSync(join(home, 'wt-7')), true);
  assert.equal(readFileSync(join(home, 'wt-8', 'notes.txt'), 'utf8'), 'mine\n');
  assert.equal(existsSync(join(home, 'state', 'cedarloom', 'salvage')), false);
  assert.deepEqual(readdirSync(join(home, 'state', 'cedarloom', 'session', 'plain')).sort(), ids);
});

test('cli: take and handback record generation-fenced claims in the run journal through the watcher script', () => {
  const { home, cli } = setup('{}\n');
  const dir = join(home, 'state', 'cedarloom', 'watcher');
  mkdirSync(dir, { recursive: true });
  // A job of the plain provider whose job folder is gone: its worker no longer runs, so the take's stop is confirmed at once.
  const id = '00000000-0000-4000-8000-000000000001';
  writeFileSync(join(dir, 'jobs.json'), JSON.stringify([{ job: id, sessionProvider: 'plain', repo: 'o/r', branch: 'feat/5-x', issue: 5, pr: 9, started: '2026-12-01T00:00:00Z' }]));
  const journalEvents = () => readFileSync(join(dir, 'runs', `${id}.take`, 'journal.jsonl'), 'utf8').trim().split('\n').filter(Boolean).map((l) => JSON.parse(l));
  const took = cli('take', 'o/r#5');
  assert.equal(took.status, 0, took.stderr);
  assert.deepEqual(readdirSync(dir).sort(), ['actions.jsonl', 'jobs.json', 'runs']);
  const afterTake = journalEvents();
  assert.deepEqual(afterTake.slice(-2).map((e) => [e.event, e.generation]), [['claim.acquired', 1], ['claim.taken', 1]]);
  assert.deepEqual(afterTake.at(-2).taskKeys, ['o/r#5', 'o/r#9']);
  // A second take by another key of the same task, and a task with no job, are refused and change nothing.
  assert.notEqual(cli('take', 'o/r#9').status, 0);
  assert.notEqual(cli('take', 'o/r#6').status, 0);
  assert.equal(journalEvents().length, afterTake.length);
  // A handback by the pull request's key frees the task and increments no extra generation.
  const released = cli('handback', 'o/r#9');
  assert.equal(released.status, 0, released.stderr);
  const afterRelease = journalEvents();
  assert.equal(afterRelease.at(-1).event, 'claim.released');
  assert.equal(afterRelease.at(-1).generation, 1);
  assert.notEqual(cli('handback', 'o/r#5').status, 0);
  // An unreadable run journal fails closed for the handback of an active claim and for take, without mutating existing journals.
  assert.equal(cli('take', 'o/r#5').status, 0);
  const activeCount = journalEvents().length;
  const corruptDir = join(dir, 'runs', 'corrupt.take');
  mkdirSync(corruptDir, { recursive: true });
  writeFileSync(join(corruptDir, 'journal.jsonl'), '{"seq":1,"event":"invalid"}\n');
  assert.notEqual(cli('handback', 'o/r#5').status, 0);
  assert.notEqual(cli('take', 'o/r#5').status, 0);
  assert.equal(journalEvents().length, activeCount);
  rmSync(corruptDir, { recursive: true, force: true });
  assert.equal(cli('handback', 'o/r#5').status, 0);
});

// A taken task o/r#5 whose job, of the plain provider with its job folder gone, works in worktree wt on branch feat/5-x. wt's origin
// git@github.com:o/r.git reaches by ssh (core.sshCommand in GIT_CONFIG_GLOBAL) the bare repository o/r.git in home, whose feat/5-x is
// wt's first commit (first). released() reads the claim.released events of the take. linked: wt is instead a worktree, detached and with
// a relative gitdir, of the clone the user config's watch entry names.
// A taken job of o/r#5 in worktree wt: the clone itself, or with linked a linked worktree of the clone the watcher watches, by the
// clone's folder or with sub by a subfolder of it.
function handedBack(linked = false, sub = false) {
  const { home, file, cli: plain } = setup('{}\n');
  const git = (dir, ...args) => {
    const out = spawnSync('git', ['-C', dir, '-c', 'user.email=t@example.com', '-c', 'user.name=t', '-c', 'commit.gpgsign=false', ...args], { encoding: 'utf8' });
    assert.equal(out.status, 0, out.stderr);
    return out.stdout.trim();
  };
  const bare = (name) => { const path = join(home, name); mkdirSync(path, { recursive: true }); git(path, 'init', '-q', '--bare'); return path; };
  const origin = bare('o/r.git');
  const repo = join(home, linked ? 'clone' : 'wt');
  mkdirSync(repo);
  git(repo, 'init', '-q', '-b', 'feat/5-x');
  writeFileSync(join(repo, 'a.txt'), '1\n');
  mkdirSync(join(repo, 'sub'));
  writeFileSync(join(repo, 'sub', 'b.txt'), '1\n');
  git(repo, 'add', 'a.txt', 'sub');
  git(repo, 'commit', '-qm', 'a');
  git(repo, 'push', '-q', origin, 'feat/5-x');
  git(repo, 'remote', 'add', 'origin', 'git@github.com:o/r.git');
  const wt = join(home, 'wt');
  if (linked) {
    git(repo, '-c', 'worktree.useRelativePaths=true', 'worktree', 'add', '-q', '--detach', wt, 'feat/5-x');
    writeFileSync(file, JSON.stringify({ watch: { repos: { 'o/r': { path: sub ? join(repo, 'sub') : repo } } } }));
  }
  const ssh = join(home, 'ssh');
  writeFileSync(ssh, `#!/bin/sh\nfor last; do :; done\ncd '${home}' && eval "exec git \${last#git-}"\n`, { mode: 0o755 });
  const gitConfig = join(home, 'gitconfig');
  writeFileSync(gitConfig, `[core]\n\tsshCommand = ${ssh}\n[ssh]\n\tvariant = simple\n`);
  const dir = join(home, 'state', 'cedarloom', 'watcher');
  mkdirSync(dir, { recursive: true });
  const id = '00000000-0000-4000-8000-000000000007';
  writeFileSync(join(dir, 'jobs.json'), JSON.stringify([{ job: id, sessionProvider: 'plain', repo: 'o/r', branch: 'feat/5-x', issue: 5, started: '2026-12-01T00:00:00Z', worktree: wt }]));
  const cli = plain.env({ GIT_CONFIG_GLOBAL: gitConfig });
  const took = cli('take', 'o/r#5');
  assert.equal(took.status, 0, took.stderr);
  const released = () => readFileSync(join(dir, 'runs', `${id}.take`, 'journal.jsonl'), 'utf8').trim().split('\n').map((l) => JSON.parse(l)).filter((e) => e.event === 'claim.released');
  return { home, cli, git, wt, origin, bare, released, first: git(wt, 'rev-parse', 'HEAD') };
}

test('cli: handback retaken: a handback whose take is released and taken again while it pushes releases nothing', () => {
  const s = handedBack();
  const run = '00000000-0000-4000-8000-000000000007.take';
  const watcher = fileURLToPath(new URL('../../packages/watcher/src/cedarloom.mts', import.meta.url));
  // The push's ssh first releases the take, as a cancel does, and takes the task again, once.
  const retake = join(s.home, 'retake.mjs');
  writeFileSync(retake, `import { readJournal, reduceRun, releaseClaim } from ${JSON.stringify(new URL('../../packages/flow/src/journal.mts', import.meta.url).href)};
const { claim } = reduceRun('${run}', readJournal('${run}').events);
releaseClaim('${run}', { holder: 'owner', generation: claim.generation, reason: 'cancelled' });
`);
  const done = join(s.home, 'retaken');
  writeFileSync(join(s.home, 'ssh'), `#!/bin/sh\nif [ ! -e '${done}' ]; then : > '${done}'; '${process.execPath}' '${retake}' && '${process.execPath}' '${watcher}' take o/r#5 > /dev/null || exit 9; fi\nfor last; do :; done\ncd '${s.home}' && eval "exec git \${last#git-}"\n`, { mode: 0o755 });
  const out = s.cli('handback', 'o/r#5', '--push');
  assert.equal(out.status, 1, out.stdout);
  assert.match(out.stderr, /taken again while it was handed back: not released/);
  assert.deepEqual(s.released().map((e) => e.reason), ['cancelled']);
});

test('cli: handback push: handback records its summary and pushes nothing; --push pushes the worktree head to the job branch, only to the job repository', () => {
  const s = handedBack();
  writeFileSync(join(s.wt, 'a.txt'), '2\n');
  s.git(s.wt, 'commit', '-qam', 'b');
  const local = s.git(s.wt, 'rev-parse', 'HEAD');
  const plain = s.cli('handback', 'o/r#5', '--summary', 'kept the parser');
  assert.equal(plain.status, 0, plain.stderr);
  assert.equal(s.git(s.origin, 'rev-parse', 'feat/5-x'), s.first);
  assert.deepEqual(s.released().map((e) => e.summary), ['kept the parser']);
  assert.equal(s.cli('take', 'o/r#5').status, 0);
  // A push URL the worker set to another repository is refused, and the claim stays.
  const other = s.bare('x/r.git');
  s.git(s.wt, 'remote', 'set-url', '--push', 'origin', 'git@github.com:x/r.git');
  assert.notEqual(s.cli('handback', 'o/r#5', '--push').status, 0);
  assert.equal(spawnSync('git', ['-C', other, 'rev-parse', '--verify', '--quiet', 'feat/5-x']).status, 1);
  assert.equal(s.released().length, 1);
  s.git(s.wt, 'config', '--unset', 'remote.origin.pushurl');
  // So is a second push URL beside the job repository's.
  s.git(s.wt, 'remote', 'set-url', '--add', '--push', 'origin', 'git@github.com:o/r.git');
  s.git(s.wt, 'remote', 'set-url', '--add', '--push', 'origin', 'git@github.com:x/r.git');
  assert.notEqual(s.cli('handback', 'o/r#5', '--push').status, 0);
  assert.equal(spawnSync('git', ['-C', other, 'rev-parse', '--verify', '--quiet', 'feat/5-x']).status, 1);
  s.git(s.wt, 'config', '--unset-all', 'remote.origin.pushurl');
  // A summary with a control character is refused before anything is pushed.
  assert.notEqual(s.cli('handback', 'o/r#5', '--push', '--summary', 'done\u001b[2J').status, 0);
  assert.equal(s.git(s.origin, 'rev-parse', 'feat/5-x'), s.first);
  const pushed = s.cli('handback', 'o/r#5', '--push');
  assert.equal(pushed.status, 0, pushed.stderr);
  assert.equal(s.git(s.origin, 'rev-parse', 'feat/5-x'), local);
  assert.equal(s.released().length, 2);
});

test('cli: handback linked worktree: --discard resets a worktree of the watched clone, also one watched by a subfolder', () => {
  for (const sub of [false, true]) {
    const s = handedBack(true, sub);
    writeFileSync(join(s.wt, 'a.txt'), '2\n');
    const out = s.cli('handback', 'o/r#5', '--discard');
    assert.equal(out.status, 0, out.stderr);
    assert.equal(readFileSync(join(s.wt, 'a.txt'), 'utf8'), '1\n');
  }
});

test('cli: handback stage refused: an unknown --stage exits 2 and releases nothing; a known one is recorded with the release', () => {
  const s = handedBack();
  assert.equal(s.cli('handback', 'o/r#5', '--stage', 'ship').status, 2);
  assert.equal(s.cli('handback', 'o/r#5', '--stage').status, 2);
  // A job no session provider can continue: build is refused.
  assert.equal(s.cli('handback', 'o/r#5', '--stage', 'build').status, 1);
  assert.equal(s.released().length, 0);
  const out = s.cli('handback', 'o/r#5', '--stage', 'review');
  assert.equal(out.status, 0, out.stderr);
  assert.deepEqual(s.released().map((e) => e.stage), ['review']);
});

test('cli: handback discard: --discard resets the worktree to the head origin holds, and refuses together with --push', () => {
  const s = handedBack();
  writeFileSync(join(s.wt, 'a.txt'), '2\n');
  s.git(s.wt, 'commit', '-qam', 'b');
  writeFileSync(join(s.wt, 'a.txt'), '3\n');
  writeFileSync(join(s.wt, 'new.txt'), 'x\n');
  assert.equal(s.cli('handback', 'o/r#5', '--discard', '--push').status, 2);
  assert.equal(readFileSync(join(s.wt, 'a.txt'), 'utf8'), '3\n');
  assert.equal(s.released().length, 0);
  // A core.worktree the worker set to another folder is refused: nothing there is reset or removed.
  const victim = join(s.home, 'victim');
  mkdirSync(victim);
  writeFileSync(join(victim, 'precious.txt'), 'mine\n');
  s.git(s.wt, 'config', 'core.worktree', victim);
  assert.notEqual(s.cli('handback', 'o/r#5', '--discard').status, 0);
  assert.deepEqual(readdirSync(victim), ['precious.txt']);
  s.git(s.wt, 'config', '--unset', 'core.worktree');
  const out = s.cli('handback', 'o/r#5', '--discard');
  assert.equal(out.status, 0, out.stderr);
  assert.equal(s.git(s.wt, 'rev-parse', 'HEAD'), s.first);
  assert.equal(readFileSync(join(s.wt, 'a.txt'), 'utf8'), '1\n');
  assert.equal(existsSync(join(s.wt, 'new.txt')), false);
  assert.equal(s.released().length, 1);
});

// A task o/r#5 whose running job, of the plain provider with its job folder gone, has worktree /w/5 and the session link(home) gives.
function openable(link) {
  const { home, cli } = setup('{}\n');
  const dir = join(home, 'state', 'cedarloom', 'watcher');
  mkdirSync(dir, { recursive: true });
  const session = link?.(home);
  writeFileSync(join(dir, 'jobs.json'), JSON.stringify([{ job: '00000000-0000-4000-8000-000000000005', sessionProvider: 'plain', repo: 'o/r', branch: 'feat/5-x', issue: 5, started: '2026-12-01T00:00:00Z', worktree: '/w/5', ...(session ? { session } : {}) }]));
  return { home, cli };
}

test('cli: take open link: take --open runs the open command of the job\'s session link once the claim is taken', () => {
  const { home, cli } = openable((home) => ({ id: 's1', open: `printf taken > '${join(home, 'opened')}'` }));
  const out = cli('take', 'o/r#5', '--open');
  assert.equal(out.status, 0, out.stderr);
  assert.equal(readFileSync(join(home, 'opened'), 'utf8'), 'taken');
  // Under --json, stdout holds the JSON alone: the open command's output goes to stderr.
  const json = openable(() => ({ id: 's1', open: 'printf opened' })).cli('take', 'o/r#5', '--open', '--json');
  assert.equal(json.status, 0, json.stderr);
  assert.equal(JSON.parse(json.stdout).state, 'taken');
  assert.match(json.stderr, /opened/);
});

test('cli: take open no link: take --open without a session link takes the task and names the worktree', () => {
  const { cli } = openable();
  const out = cli('take', 'o/r#5', '--open');
  assert.equal(out.status, 0, out.stderr);
  assert.match(out.stdout, /\/w\/5/);
});

// A home with the owner gate of o/r#9 at head a (gates), and gh reading the pull request's head from head.txt.
function ownerGate() {
  const { home, cli: plain } = setup('{}\n');
  const [a, b] = ['a'.repeat(40), 'b'.repeat(40)];
  const dir = join(home, 'state', 'cedarloom', 'watcher');
  // The owner gate the poll opened at head a in flow run flow-5 of issue 5, which pull request #9 holds, as the watcher writes it
  // (run-journal.mts ownerGate): its build worker j1 and the follow-up j2, each in sandbox as given, and j3 of another task; gh reads
  // the head from head.txt.
  const gates = (build, followUp = build, other = 'srt') => {
    const job = (id, sandbox, over) => ({ job: id, sessionProvider: 'plain', repo: 'o/r', branch: 'feat/5-x', issue: 5, pr: 9, started: '2026-12-16T11:00:00Z', handled: true, ...(sandbox ? { sandbox } : {}), ...over });
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, 'jobs.json'), JSON.stringify([job('j1', build, { flow: { run: 'flow-5', step: 'build', occurrence: 1 } }), job('j2', followUp, { followUp: true }), job('j3', other, { issue: 77, pr: 78, branch: 'feat/77-y' })]));
    const run = join(dir, 'runs', 'flow-5');
    rmSync(run, { recursive: true, force: true });
    mkdirSync(run, { recursive: true, mode: 0o700 });
    const at = '2026-12-16T10:00:00.000Z';
    writeFileSync(join(run, 'journal.jsonl'), [
      { event: 'run.started', repo: 'o/r', template: 'builtin/build', risk: 'routine', issue: 5, pr: null, branch: 'feat/5-x', taskKeys: ['o/r#5'] },
      { event: 'pr.pushed', pr: 9, headSha: a },
      { event: 'gate.opened', gateId: `owner-${a}`, kind: 'owner', headSha: a },
    ].map((e, i) => `${JSON.stringify({ seq: i + 1, at, ...e })}\n`).join(''), { mode: 0o600 });
    return () => readFileSync(join(run, 'journal.jsonl'), 'utf8').trim().split('\n').map((l) => JSON.parse(l));
  };
  const bin = join(home, 'bin');
  mkdirSync(bin);
  writeFileSync(join(bin, 'gh'), `#!/bin/sh\nread -r head < '${join(home, 'head.txt')}'\ncase "$*" in\n  "pr view 9 -R o/r --json "*) echo '{"number":9,"url":"https://github.com/o/r/pull/9","state":"OPEN","author":{"login":"me"},"body":"","headRefName":"feat/5-x","headRefOid":"'"$head"'","baseRefName":"main","isDraft":false,"isCrossRepository":false,"labels":[],"mergeStateStatus":"CLEAN","reviewDecision":"","autoMergeRequest":null,"createdAt":"2026-12-16T00:00:00Z","closedAt":null,"mergedAt":null,"mergeCommit":null}' ;;\n  *) exit 1 ;;\nesac\n`, { mode: 0o755 });
  const cli = plain.env({ PATH: `${bin}:${process.env.PATH}` });
  const refused = (r, text) => { assert.equal(r.status, 2, r.stderr); assert.match(r.stderr, text); };
  writeFileSync(join(home, 'head.txt'), `${a}\n`);
  return { home, dir, a, b, gates, cli, refused };
}

test('cli: gate refusals: gate refuses, exit 2, a task with no open gate, a gate on an older head, a --head that is not the gate\'s head and a task one of whose workers ran without a sandbox; approve resolves the open gate', () => {
  const { home, a, b, gates, cli, refused } = ownerGate();
  gates('srt');
  refused(cli('gate', 'approve', 'o/r#6'), /no open gate/);
  refused(cli('gate', 'approve', 'o/r#9', '--head', b), new RegExp(`--head ${b} is not the head of its gate, ${a}`));
  writeFileSync(join(home, 'head.txt'), `${b}\n`);
  refused(cli('gate', 'approve', 'o/r#5'), new RegExp(`its gate is on ${a}, an older head than ${b}`));
  writeFileSync(join(home, 'head.txt'), `${a}\n`);
  gates(undefined);
  refused(cli('gate', 'approve', 'o/r#5'), /worker j1 ran without a sandbox/);
  gates('srt', 'none');
  refused(cli('gate', 'reject', 'o/r#5'), /worker j2 ran without a sandbox/);
  // A worker of another task outside a sandbox could write this run journal too.
  let events = gates('srt', 'srt', 'none');
  refused(cli('gate', 'approve', 'o/r#5'), /worker j3 ran without a sandbox/);
  assert.equal(events().length, 3);
  events = gates('srt');
  refused(cli('gate', 'approve', 'o/r#5', '--head', 'abc'), /--head takes a full commit hash/);
  const approved = cli('gate', 'approve', 'o/r#5', '--head', a, '--json');
  assert.equal(approved.status, 0, approved.stderr);
  assert.deepEqual(JSON.parse(approved.stdout), { task: 'o/r#5', pr: 9, run: 'flow-5', gate: `owner-${a}`, head: a, decision: 'approved' });
  assert.deepEqual(events().slice(3).map((e) => [e.event, e.decision, e.headSha, e.authenticated]), [['gate.resolved', 'approved', a, true]]);
  refused(cli('gate', 'reject', 'o/r#5'), /no open gate/);
});

test('cli: gate refuses after a cleaned unsandboxed job: a worker without a sandbox that left jobs.json after the flow run started refuses approve, exit 2, and one that left before it does not', () => {
  const { dir, a, gates, cli, refused } = ownerGate();
  const record = join(dir, 'unsandboxed.json');
  // Every listed worker ran in a sandbox; #9's flow run flow-5 started 2026-12-16T10:00:00.000Z.
  gates('srt');
  writeFileSync(record, JSON.stringify({ job: 'loose', until: '2026-12-17T00:00:00.000Z' }));
  refused(cli('gate', 'approve', 'o/r#5'), /worker loose ran without a sandbox until 2026-12-17T00:00:00.000Z/);
  writeFileSync(record, '{');
  refused(cli('gate', 'approve', 'o/r#5'), /the record of the workers that ran without a sandbox is unreadable/);
  writeFileSync(record, JSON.stringify({ job: 'loose', until: '2026-12-15T00:00:00.000Z' }));
  const approved = cli('gate', 'approve', 'o/r#5', '--json');
  assert.equal(approved.status, 0, approved.stderr);
  assert.deepEqual(JSON.parse(approved.stdout), { task: 'o/r#5', pr: 9, run: 'flow-5', gate: `owner-${a}`, head: a, decision: 'approved' });
});

// Stateful fake gh for `cedarloom answer` through the GitHub issue provider: serves GraphQL reads (including backward pagination
// pages) from items.json and appends each comment gh issue or pr comment posts to both items.json and gh.log so a repeat answer sees the posted comment on its next read.
function answering(items, viewer = 'owner') {
  const { home, cli } = setup('{}\n');
  const store = join(home, 'items.json');
  writeFileSync(store, JSON.stringify(items));
  const bin = join(home, 'bin');
  mkdirSync(bin);
  writeFileSync(join(bin, 'gh'), `#!${process.execPath}
const { appendFileSync, readFileSync, writeFileSync } = require('node:fs');
const args = process.argv.slice(2);
const field = (name) => args.find((a) => a.startsWith(name + '='))?.slice(name.length + 1);
const store = ${JSON.stringify(store)};
const items = JSON.parse(readFileSync(store, 'utf8'));
if (args[0] === 'api' && args[1] === 'graphql') {
  const key = field('owner') + '/' + field('name') + '#' + field('n');
  const query = field('query') || '';
  const before = field('before');
  const entry = items[key];
  if (!entry) {
    console.log(JSON.stringify({ data: { viewer: { login: ${JSON.stringify(viewer)} }, repository: null } }));
    process.exit(0);
  }
  if (before && query.includes('comments(last: 100, before:')) {
    const page = (entry.commentPages || {})[before] || { pageInfo: { hasPreviousPage: false, startCursor: null }, nodes: [] };
    console.log(JSON.stringify({ data: { repository: { issueOrPullRequest: { comments: page } } } }));
    process.exit(0);
  }
  if (before && query.includes('timelineItems(')) {
    const page = (entry.timelinePages || {})[before] || { pageInfo: { hasPreviousPage: false, startCursor: null }, nodes: [] };
    console.log(JSON.stringify({ data: { repository: { issueOrPullRequest: { timelineItems: page } } } }));
    process.exit(0);
  }
  const { repo, permission = 'ADMIN', commentPages, timelinePages, ...item } = entry;
  console.log(JSON.stringify({ data: { viewer: { login: ${JSON.stringify(viewer)} }, repository: { nameWithOwner: repo, viewerPermission: permission, issueOrPullRequest: item } } }));
} else if ((args[0] === 'issue' || args[0] === 'pr') && args[1] === 'comment' && args[3] === '-R' && args[5] === '--body-file' && args[6] === '-') {
  const payload = { body: readFileSync(0, 'utf8') };
  const [n, , repo] = args.slice(2);
  const key = repo + '#' + n;
  const id = 'IC_posted_' + Date.now();
  const url = 'https://github.com/' + repo + '/issues/' + n + '#issuecomment-999';
  appendFileSync(${JSON.stringify(join(home, 'gh.log'))}, JSON.stringify({ path: 'repos/' + repo + '/issues/' + n + '/comments', kind: args[0], body: payload.body }) + '\\n');
  if (items[key]) {
    items[key].comments.nodes.push({ id, fullDatabaseId: '999', url, createdAt: '2026-12-01T12:00:00Z', body: payload.body, author: { login: ${JSON.stringify(viewer)} }, authorAssociation: 'OWNER' });
    writeFileSync(store, JSON.stringify(items));
  }
  console.log(url);
} else {
  process.stderr.write('unexpected gh call: ' + args.join(' ') + '\\n');
  process.exit(1);
}
`, { mode: 0o755 });
  const calls = () => (existsSync(join(home, 'gh.log')) ? readFileSync(join(home, 'gh.log'), 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)) : []);
  return { cli: cli.env({ PATH: `${bin}${delimiter}${process.env.PATH}` }), calls };
}

const AGENT_MARKER = '\n\n<!-- cedarloom: agent -->';
const prQuestion = (options = '- **A:** Use foo\n- **B:** Use bar (Recommended)\n\n**Recommended (B):** Matches the CLI.') =>
  `CedarLoom follow-up question:\n\n> Which name?\n\n${options}${AGENT_MARKER}`;
const answerComment = (id, dbId, at, body, author = 'owner', association = 'OWNER') => ({
  id, fullDatabaseId: dbId, url: `https://github.com/acme/site/pull/1#issuecomment-${dbId}`, createdAt: at, body, author: author === null ? null : { login: author }, authorAssociation: association,
});
const labelEvent = (type, at, name = 'cl:needs-human') => ({ kind: type, createdAt: at, label: { name } });
const answerPr = (over = {}) => ({
  repo: 'acme/site',
  permission: 'ADMIN',
  kind: 'PullRequest',
  id: 'PR_1',
  fullDatabaseId: '5001',
  url: 'https://github.com/acme/site/pull/1',
  state: 'OPEN',
  createdAt: '2026-12-01T09:00:00Z',
  body: 'PR body',
  author: { login: 'owner' },
  labels: { nodes: [{ name: 'cl:needs-human' }] },
  comments: {
    pageInfo: { hasPreviousPage: false, startCursor: null },
    nodes: [answerComment('IC_1', '7000000001', '2026-12-01T10:00:00Z', prQuestion())],
  },
  reviews: { nodes: [] },
  timelineItems: {
    pageInfo: { hasPreviousPage: false, startCursor: null },
    nodes: [labelEvent('LabeledEvent', '2026-12-01T10:00:01Z')],
  },
  ...over,
});

test('cli: answer refuses a stale question, an unknown option or a removed needs-human label and posts nothing', () => {
  const twoQuestions = answerPr({
    comments: {
      pageInfo: { hasPreviousPage: false, startCursor: null },
      nodes: [
        answerComment('IC_old', '7000000001', '2026-12-01T10:00:00Z', prQuestion('- **A:** Foo\n- **B:** Bar\n- **C:** Baz (Recommended)\n\n**Recommended (C):** First.')),
        answerComment('IC_new', '7000000002', '2026-12-01T11:00:00Z', prQuestion()),
      ],
    },
    timelineItems: { pageInfo: { hasPreviousPage: false, startCursor: null }, nodes: [labelEvent('LabeledEvent', '2026-12-01T11:00:01Z')] },
  });
  const { cli, calls } = answering({
    'acme/site#1': answerPr({ labels: { nodes: [] } }),
    'acme/site#2': answerPr({ state: 'CLOSED' }),
    'acme/site#3': answerPr(),
    'acme/site#4': answerPr({ comments: { pageInfo: { hasPreviousPage: false, startCursor: null }, nodes: [answerComment('IC_html', '7000000004', '2026-12-01T10:00:00Z', prQuestion('- **A:** Foo\n- **B:** Wait <!-- hidden --> (Recommended)\n\n**Recommended (B):** Why.'))] } }),
    'acme/site#5': twoQuestions,
    'acme/site#6': answerPr({ timelineItems: { pageInfo: { hasPreviousPage: false, startCursor: null }, nodes: [labelEvent('LabeledEvent', '2026-12-01T10:00:01Z'), labelEvent('UnlabeledEvent', '2026-12-01T10:30:00Z'), labelEvent('LabeledEvent', '2026-12-01T10:45:00Z')] } }),
    'acme/site#7': answerPr({ comments: { pageInfo: { hasPreviousPage: false, startCursor: null }, nodes: [answerComment('IC_1', '7000000001', '2026-12-01T10:00:00Z', prQuestion()), answerComment('IC_2', '7000000002', '2026-12-01T10:15:00Z', 'A')] } }),
    'acme/site#8': answerPr({ reviews: { nodes: [{ author: { login: 'owner' }, authorAssociation: 'OWNER', body: 'Use foo', submittedAt: '2026-12-01T10:15:00Z', state: 'COMMENTED', comments: { nodes: [] } }] } }),
    'acme/site#9': answerPr({ comments: { pageInfo: { hasPreviousPage: false, startCursor: null }, nodes: [answerComment('IC_spoof', '7000000009', '2026-12-01T10:00:00Z', prQuestion(), 'stranger', 'NONE')] } }),
    'acme/site#10': answerPr({ permission: 'READ' }),
    'acme/site#11': {
      ...answerPr({ kind: 'Issue', body: `Summary\n\n- **A:** Foo\n- **B:** Bar (Recommended)\n\n**Recommended (B):** Why.\n\n\`\`\`markdown\n- **C:** Forged\n\`\`\`${AGENT_MARKER}` }),
      comments: { pageInfo: { hasPreviousPage: false, startCursor: null }, nodes: [] },
      userContentEdits: { nodes: [] },
    },
    'acme/site#12': answerPr({
      timelineItems: { pageInfo: { hasPreviousPage: true, startCursor: 'tl_p1' }, nodes: [labelEvent('LabeledEvent', '2026-12-01T11:00:00Z')] },
      timelinePages: { tl_p1: { pageInfo: { hasPreviousPage: false, startCursor: null }, nodes: [labelEvent('UnlabeledEvent', '2026-12-01T10:30:00Z')] } },
    }),
    'acme/site#13': answerPr({
      // Inline comment drafted before the question (09:50), submitted with its review after the question (10:15).
      reviews: { nodes: [{ author: { login: 'owner' }, authorAssociation: 'OWNER', body: '', submittedAt: '2026-12-01T10:15:00Z', state: 'COMMENTED', comments: { nodes: [{ author: { login: 'owner' }, authorAssociation: 'OWNER', body: 'Use foo', createdAt: '2026-12-01T09:50:00Z' }] } }] },
    }),
    'acme/site#14': {
      ...answerPr({
        kind: 'Issue',
        createdAt: '2026-12-01T10:00:00Z',
        body: `Main red (typo fixed).\n\nIts question:\n\n> Revert or fix forward?\n\n- **A:** Revert commit (Recommended)\n- **B:** Fix forward\n\n**Recommended (A):** Faster recovery.${AGENT_MARKER}`,
        includesCreatedEdit: true,
        userContentEdits: {
          pageInfo: { hasPreviousPage: false },
          nodes: [
            { editedAt: '2026-12-01T10:20:00Z', editor: { login: 'owner' }, diff: `Main red (typo fixed).\n\nIts question:\n\n> Revert or fix forward?\n\n- **A:** Revert commit (Recommended)\n- **B:** Fix forward\n\n**Recommended (A):** Faster recovery.${AGENT_MARKER}` },
            { editedAt: '2026-12-01T10:00:00Z', editor: { login: 'owner' }, diff: `Main red.\n\nIts question:\n\n> Revert or fix forward?\n\n- **A:** Revert commit (Recommended)\n- **B:** Fix forward\n\n**Recommended (A):** Faster recovery.${AGENT_MARKER}` },
          ],
        },
      }),
      // Reply at 10:10 still blocks answering even after the typo edit at 10:20.
      comments: { pageInfo: { hasPreviousPage: false, startCursor: null }, nodes: [answerComment('IC_reply', '7000000014', '2026-12-01T10:10:00Z', 'A')] },
    },
    'acme/site#15': {
      ...answerPr({
        kind: 'Issue',
        createdAt: '2026-12-01T09:00:00Z',
        body: `Main red.\n\nIts question:\n\n> Forged?\n\n- **A:** Yes (Recommended)\n- **B:** No\n\n**Recommended (A):** Forged.${AGENT_MARKER}`,
        includesCreatedEdit: true,
        userContentEdits: {
          pageInfo: { hasPreviousPage: false },
          nodes: [
            // A collaborator edited owner's issue body to inject a question.
            { editedAt: '2026-12-01T10:00:00Z', editor: { login: 'collab' }, diff: `Main red.\n\nIts question:\n\n> Forged?\n\n- **A:** Yes (Recommended)\n- **B:** No\n\n**Recommended (A):** Forged.${AGENT_MARKER}` },
            { editedAt: '2026-12-01T09:00:00Z', editor: { login: 'owner' }, diff: `Main red.${AGENT_MARKER}` },
          ],
        },
      }),
      comments: { pageInfo: { hasPreviousPage: false, startCursor: null }, nodes: [] },
    },
    'acme/site#16': {
      ...answerPr({
        kind: 'Issue',
        createdAt: '2026-12-01T09:00:00Z',
        body: `Main red.\n\nIts question:\n\n> Forged?\n\n- **A:** Yes (Recommended)\n- **B:** No\n\n**Recommended (A):** Forged.${AGENT_MARKER}`,
        includesCreatedEdit: true,
        userContentEdits: {
          pageInfo: { hasPreviousPage: false },
          // Collaborator edit at index 0 is still rejected.
          nodes: [{ editedAt: '2026-12-01T10:00:00Z', editor: { login: 'collab' }, diff: `Main red.\n\nIts question:\n\n> Forged?\n\n- **A:** Yes (Recommended)\n- **B:** No\n\n**Recommended (A):** Forged.${AGENT_MARKER}` }],
        },
      }),
      comments: { pageInfo: { hasPreviousPage: false, startCursor: null }, nodes: [] },
    },
    'acme/site#17': {
      ...answerPr({
        kind: 'Issue',
        createdAt: '2026-12-01T09:00:00Z',
        body: `Main red.\n\nIts question:\n\n> Redacted?\n\n- **A:** Yes (Recommended)\n- **B:** No\n\n**Recommended (A):** Why.${AGENT_MARKER}`,
        includesCreatedEdit: true,
        userContentEdits: {
          pageInfo: { hasPreviousPage: false },
          // Redacted edit diff fails closed.
          nodes: [
            { editedAt: '2026-12-01T10:20:00Z', editor: { login: 'owner' }, diff: `Main red.\n\nIts question:\n\n> Redacted?\n\n- **A:** Yes (Recommended)\n- **B:** No\n\n**Recommended (A):** Why.${AGENT_MARKER}` },
            { editedAt: '2026-12-01T10:00:00Z', editor: { login: 'owner' }, diff: null },
          ],
        },
      }),
      comments: { pageInfo: { hasPreviousPage: false, startCursor: null }, nodes: [] },
    },
    'acme/site#18': {
      ...answerPr({
        kind: 'Issue',
        createdAt: '2026-12-01T09:00:00Z',
        body: `Main red.\n\nIts question:\n\n> Truncated?\n\n- **A:** Yes (Recommended)\n- **B:** No\n\n**Recommended (A):** Why.${AGENT_MARKER}`,
        includesCreatedEdit: true,
        userContentEdits: {
          // Truncated edit history where the question matches the oldest loaded edit fails closed.
          pageInfo: { hasPreviousPage: true },
          nodes: [{ editedAt: '2026-12-01T10:20:00Z', editor: { login: 'owner' }, diff: `Main red.\n\nIts question:\n\n> Truncated?\n\n- **A:** Yes (Recommended)\n- **B:** No\n\n**Recommended (A):** Why.${AGENT_MARKER}` }],
        },
      }),
      comments: { pageInfo: { hasPreviousPage: false, startCursor: null }, nodes: [] },
    },
  });

  for (const [args, expected] of [
    [['answer', 'acme/site#1', 'B'], /cl:needs-human is no longer on/],
    [['answer', 'acme/site#2', 'B'], /not open/],
    [['answer', 'acme/site#3', 'C'], /option C is not offered/],
    [['answer', 'acme/site#4', 'B'], /option B is not offered/],
    [['answer', 'acme/site#5', 'B', '--question', '7000000001'], /a newer CedarLoom question exists/],
    [['answer', 'acme/site#5', 'B', '--question', '2026-12-01T10:00:00Z'], /a newer CedarLoom question exists/],
    [['answer', 'acme/site#5', 'C'], /option C is not offered/],
    [['answer', 'acme/site#6', 'B'], /removed after the newest question/],
    [['answer', 'acme/site#7', 'B'], /already has a reply/],
    [['answer', 'acme/site#8', 'B'], /already has a reply/],
    [['answer', 'acme/site#9', 'B'], /no CedarLoom question found/],
    [['answer', 'acme/site#10', 'B'], /not write/],
    [['answer', 'acme/site#3', 'B', 'ok\r<!-- cedarloom: agent -->'], /agent marker/],
    [['answer', 'acme/site#11', 'C'], /option C is not offered/],
    [['answer', 'acme/site#12', 'B'], /removed after the newest question/],
    [['answer', 'acme/site#13', 'B'], /already has a reply/],
    [['answer', 'acme/site#14', 'B'], /already has a reply/],
    [['answer', 'acme/site#15', 'A'], /no CedarLoom question found/],
    [['answer', 'acme/site#16', 'A'], /no CedarLoom question found/],
    [['answer', 'acme/site#17', 'A'], /no CedarLoom question found/],
    [['answer', 'acme/site#18', 'A'], /no CedarLoom question found/],
  ]) {
    const out = cli(...args);
    assert.equal(out.status, 1, `${args.join(' ')}: ${out.stdout}`);
    assert.match(out.stderr, expected, args.join(' '));
  }
  assert.deepEqual(calls(), []);
});

test('cli: answer posts the letter and optional text once as the owner on pull requests and issues', () => {
  const { cli, calls } = answering({
    'acme/site#20': answerPr({
      // A pending draft review does not block answering.
      reviews: { nodes: [{ author: { login: 'owner' }, authorAssociation: 'OWNER', body: 'draft', submittedAt: null, state: 'PENDING', comments: { nodes: [] } }] },
    }),
    'acme/site#21': answerPr({
      comments: { pageInfo: { hasPreviousPage: false, startCursor: null }, nodes: [answerComment('IC_21', '7000000021', '2026-12-01T10:00:00Z', prQuestion())] },
    }),
    'acme/site#22': answerPr({
      // Question asked while cl:needs-human was already on (watch.mts:510).
      timelineItems: { pageInfo: { hasPreviousPage: false, startCursor: null }, nodes: [labelEvent('LabeledEvent', '2026-12-01T09:30:00Z')] },
    }),
    'acme/site#23': {
      ...answerPr({ kind: 'Issue', body: 'Regular issue', userContentEdits: { nodes: [] } }),
      comments: {
        pageInfo: { hasPreviousPage: false, startCursor: null },
        nodes: [answerComment('IC_23', '7000000023', '2026-12-01T10:00:00Z', `The build worker stopped, so it waits for you. To retry, remove \`cl:needs-human\`.\n\n> Which format?\n\n- **A:** JSON\n- **B:** YAML (Recommended)\n\n**Recommended (B):** Smaller.${AGENT_MARKER}`)],
      },
    },
    'acme/site#24': {
      ...answerPr({
        kind: 'Issue',
        createdAt: '2026-12-01T09:00:00Z',
        body: `Main red at abcdef1.\n\nIts question:\n\n> Revert or fix forward?\n\n- **A:** Revert commit (Recommended)\n- **B:** Fix forward\n\n**Recommended (A):** Faster recovery.${AGENT_MARKER}`,
        includesCreatedEdit: true,
        userContentEdits: {
          pageInfo: { hasPreviousPage: false },
          nodes: [
            { editedAt: '2026-12-01T10:30:00Z', editor: { login: 'owner' }, diff: `Main red at abcdef1.\n\nIts question:\n\n> Revert or fix forward?\n\n- **A:** Revert commit (Recommended)\n- **B:** Fix forward\n\n**Recommended (A):** Faster recovery.${AGENT_MARKER}` },
            { editedAt: '2026-12-01T09:00:00Z', editor: { login: 'owner' }, diff: `Main red at abcdef1. A CedarLoom fix worker starts.${AGENT_MARKER}` },
          ],
        },
      }),
      // Comment posted before the edit that introduced the question does not count as an answer.
      comments: {
        pageInfo: { hasPreviousPage: false, startCursor: null },
        nodes: [answerComment('IC_old', '7000000024', '2026-12-01T09:30:00Z', 'Looking at CI')],
      },
      timelineItems: { pageInfo: { hasPreviousPage: false, startCursor: null }, nodes: [labelEvent('LabeledEvent', '2026-12-01T09:00:01Z')] },
    },
    'acme/site#25': answerPr({
      comments: {
        pageInfo: { hasPreviousPage: true, startCursor: 'c_p1' },
        nodes: [answerComment('IC_chatter', '7000000099', '2026-12-01T10:10:00Z', 'Still watching', 'other', 'NONE')],
      },
      commentPages: {
        c_p1: { pageInfo: { hasPreviousPage: false, startCursor: null }, nodes: [answerComment('IC_25', '7000000025', '2026-12-01T10:00:00Z', prQuestion())] },
      },
      timelineItems: { pageInfo: { hasPreviousPage: true, startCursor: 't_p1' }, nodes: [labelEvent('LabeledEvent', '2026-12-01T10:05:00Z', 'bug')] },
      timelinePages: {
        t_p1: { pageInfo: { hasPreviousPage: false, startCursor: null }, nodes: [labelEvent('LabeledEvent', '2026-12-01T10:00:01Z', 'cl:needs-human')] },
      },
    }),
  });

  const first = cli('answer', 'acme/site#20', 'B');
  assert.equal(first.status, 0, first.stderr);
  assert.match(first.stdout, /acme\/site#20: answered B \(Use bar\)/);
  // A second call reads the posted answer back and refuses so the letter is posted once.
  const repeat = cli('answer', 'acme/site#20', 'B');
  assert.equal(repeat.status, 1);
  assert.match(repeat.stderr, /already has a reply/);

  assert.equal(cli('answer', 'acme/site#21', 'b', 'go ahead', '--question', '7000000021').status, 0);
  assert.equal(cli('answer', 'acme/site#22', 'a', 'line one\nline two').status, 0);
  assert.equal(cli('answer', 'acme/site#23', 'B', '--', '- keep it short').status, 0);
  assert.equal(cli('answer', 'acme/site#24', 'A').status, 0);
  assert.equal(cli('answer', 'acme/site#25', 'B').status, 0);

  assert.deepEqual(calls(), [
    { path: 'repos/acme/site/issues/20/comments', kind: 'pr', body: 'B' },
    { path: 'repos/acme/site/issues/21/comments', kind: 'pr', body: 'B. go ahead' },
    { path: 'repos/acme/site/issues/22/comments', kind: 'pr', body: 'A\n\nline one\nline two' },
    { path: 'repos/acme/site/issues/23/comments', kind: 'issue', body: 'B. - keep it short' },
    { path: 'repos/acme/site/issues/24/comments', kind: 'issue', body: 'A' },
    { path: 'repos/acme/site/issues/25/comments', kind: 'pr', body: 'B' },
  ]);
});

test('cli: ext dispatches to the plugin extensions script and passes its exit status on', () => {
  const { cli } = setup('{}\n');
  const listed = cli('ext', 'list', '--json');
  assert.equal(listed.status, 0, listed.stderr);
  assert.deepEqual(JSON.parse(listed.stdout), []);
  const missing = cli('ext', 'remove', 'no-such-ext');
  assert.equal(missing.status, 1);
  assert.match(missing.stderr, /no-such-ext is not in the store/);
});

test('cli: capabilities --json prints active plugin version, features, providers, skills and the GitHub host, names the contract version, with zero network or model calls, and exits non-zero without an installed plugin', () => {
  const { home, env } = setup(JSON.stringify({ features: { away: false, kaizen: true }, providers: { issues: 'linear' } }));
  // Empty PATH and isolated cwd prove zero external CLI, network, model or repo-config calls are needed.
  const runCaps = () => spawnSync(process.execPath, [CLI, 'capabilities', '--json'], { cwd: home, env: { ...env, PATH: '' }, encoding: 'utf8' });
  const ok = runCaps();
  assert.equal(ok.status, 0, ok.stderr);
  const { contract, ...caps } = JSON.parse(ok.stdout);
  assert.deepEqual(Object.keys(contract), ['major', 'minor']);
  assert.ok(Number.isInteger(contract.major) && contract.major >= 1 && Number.isInteger(contract.minor) && contract.minor >= 0, JSON.stringify(contract));
  assert.deepEqual(caps, {
    active: true,
    version: VERSION,
    features: { rules: true, guard: true, away: false, scores: true, judge: false, bench: false, kaizen: true },
    providers: { repository: 'github', issues: 'linear' },
    skills: ['assistant', 'flows', 'setup', 'triggers', 'workflow'],
    githubHost: 'github.com',
  });
  // The GitHub host follows GH_HOST, in lower case.
  const enterprise = spawnSync(process.execPath, [CLI, 'capabilities', '--json'], { cwd: home, env: { ...env, PATH: '', GH_HOST: 'GitHub.Example.com' }, encoding: 'utf8' });
  assert.equal(JSON.parse(enterprise.stdout).githubHost, 'github.example.com');
  // Uninstalled plugin exits non-zero with no JSON on stdout.
  rmSync(join(home, 'claude', 'plugins', 'installed_plugins.json'));
  const missing = runCaps();
  assert.notEqual(missing.status, 0);
  assert.equal(missing.stdout, '');
  // Stale install path (folder missing on disk) also exits non-zero.
  writeFileSync(join(home, 'claude', 'plugins', 'installed_plugins.json'), JSON.stringify({
    version: 2,
    plugins: { 'cedarloom@cedarloom': [{ scope: 'user', installPath: join(home, 'missing-plugin'), version: VERSION }] },
  }));
  const stale = runCaps();
  assert.notEqual(stale.status, 0);
  assert.equal(stale.stdout, '');
});

test('cli: skill bridges forward kaizen improve, ready-check and issue view|edit|split|block arguments and exit codes', () => {
  const { home, env, cli } = setup(JSON.stringify({ features: { kaizen: false } }));

  // kaizen improve: --help and gated read refusal exit code forwarding.
  const kHelp = cli('kaizen', 'improve', '--help');
  assert.equal(kHelp.status, 0, kHelp.stderr);
  assert.match(kHelp.stdout, /improve\.mts read/);
  const kOff = cli('kaizen', 'improve', 'read');
  assert.equal(kOff.status, 1);
  assert.match(kOff.stderr, /features\.kaizen is off/);

  // kaizen improve rank with features.kaizen on forwards both files and prints ranked JSON.
  const kEnabled = setup(JSON.stringify({ features: { kaizen: true } }));
  const failuresFile = join(kEnabled.home, 'failures.json');
  const causesFile = join(kEnabled.home, 'causes.json');
  writeFileSync(failuresFile, JSON.stringify({
    window: { since: '2026-12-01T00:00:00Z', until: '2026-12-08T00:00:00Z' },
    failures: [
      { run: 'acme/app#1', source: 'job', repo: 'acme/app', pr: null },
      { run: 'acme/app#2', source: 'job', repo: 'acme/app', pr: null },
    ],
  }));
  writeFileSync(causesFile, JSON.stringify([
    { cause: 'missing check', surface: 'skills/workflow/SKILL.md', runs: ['acme/app#1', 'acme/app#2'], rule: null, change: 'Require running check first.' },
  ]));
  const kRank = kEnabled.cli('kaizen', 'improve', 'rank', failuresFile, causesFile);
  assert.equal(kRank.status, 0, kRank.stderr);
  const ranked = JSON.parse(kRank.stdout);
  assert.equal(ranked.length, 1);
  assert.equal(ranked[0].proposal, true);
  assert.equal(ranked[0].score, 6);

  // ready-check: 0 on ready body, 1 on failures, 2 on missing file, and --red-first in a git clone.
  const readyBody = join(home, 'ready.md');
  writeFileSync(readyBody, '**Goal:** Add bridge.\n\n**Done when:**\n- Check fails on base. Check: `false`\n\n**Size:** S\n');
  assert.equal(cli('ready-check', readyBody).status, 0);
  const unreadyBody = join(home, 'unready.md');
  writeFileSync(unreadyBody, '**Goal:** Big change.\n\n**Size:** XL\n');
  const badReady = cli('ready-check', unreadyBody);
  assert.equal(badReady.status, 1);
  assert.match(badReady.stderr, /size: XL, not S, M or L/);
  assert.match(badReady.stderr, /done: 0 items, not 1 to 6/);
  assert.equal(cli('ready-check', join(home, 'missing.md')).status, 2);

  const git = (dir, ...args) => { const r = spawnSync('git', ['-C', dir, ...args], { encoding: 'utf8' }); assert.equal(r.status, 0, r.stderr); };
  const seed = join(home, 'seed');
  mkdirSync(seed);
  git(seed, 'init', '-q', '-b', 'main');
  writeFileSync(join(seed, 'README.md'), '# Repo\n');
  git(seed, 'add', '-A');
  git(seed, '-c', 'user.email=t@example.com', '-c', 'user.name=t', '-c', 'commit.gpgsign=false', 'commit', '-qm', 'init');
  const clone = join(home, 'clone');
  git(home, 'clone', '-q', seed, clone);
  const redPass = spawnSync(process.execPath, [CLI, 'ready-check', readyBody, '--red-first'], { cwd: clone, env, encoding: 'utf8' });
  assert.equal(redPass.status, 0, redPass.stderr);
  const alreadyGreen = join(home, 'green.md');
  writeFileSync(alreadyGreen, '**Goal:** Already done.\n\n**Done when:**\n- Always passes. Check: `true`\n\n**Size:** S\n');
  const redFail = spawnSync(process.execPath, [CLI, 'ready-check', alreadyGreen, '--red-first'], { cwd: clone, env, encoding: 'utf8' });
  assert.equal(redFail.status, 1);
  assert.match(redFail.stderr, /every check already passes/);

  // issue view|edit|split|block via mock gh on PATH (default github IssueProvider).
  const bin = join(home, 'bin');
  const log = join(home, 'gh-calls.jsonl');
  mkdirSync(bin);
  writeFileSync(join(bin, 'gh'), `#!/usr/bin/env node
const { appendFileSync, readFileSync } = require('node:fs');
const args = process.argv.slice(2);
const input = args.includes('-') ? readFileSync(0, 'utf8') : '';
appendFileSync(${JSON.stringify(log)}, JSON.stringify({ args, input }) + '\\n');
if (args[0] === 'issue' && args[1] === 'view' && args[2] === '12') {
  console.log(JSON.stringify({ state: 'OPEN', stateReason: null, title: 'Bridge issue', body: 'Details', labels: [{ name: 'bug' }], milestone: { title: 'v1' }, createdAt: '2026-12-01T00:00:00Z', updatedAt: '2026-12-02T00:00:00Z' }));
} else if (args[0] === 'issue' && args[1] === 'view' && args[2] === '999') {
  console.error('HTTP 404: Not Found');
  process.exit(1);
} else if (args[0] === 'api' && args[1] === 'repos/acme/site/issues/12/comments') {
  console.log(JSON.stringify({ author: 'alice', association: 'MEMBER', body: 'Looks good', at: '2026-12-02T01:00:00Z', url: 'https://github.com/acme/site/issues/12#issuecomment-1' }));
} else if (args[0] === 'api' && args[1] === 'repos/acme/site/issues/12/dependencies/blocked_by') {
  console.log(JSON.stringify({ repo: 'acme/site', number: 10, state: 'OPEN' }));
} else if (args[0] === 'issue' && args[1] === 'edit') {
  process.exit(0);
} else if (args[0] === 'issue' && args[1] === 'create') {
  const title = args[args.indexOf('--title') + 1];
  const n = title === 'Part 1' ? 51 : 52;
  console.log('https://github.com/acme/site/issues/' + n);
} else if (args[0] === 'api' && /^repos\\/acme\\/site\\/issues\\/(\\d+)$/.test(args[1])) {
  const n = args[1].split('/').pop();
  console.log('10' + n);
} else if (args[0] === 'api' && args[1] === '-X' && (args[2] === 'POST' || args[2] === 'DELETE')) {
  process.exit(0);
} else {
  console.error('unexpected gh call: ' + args.join(' '));
  process.exit(1);
}
`, { mode: 0o755 });
  const ghCli = cli.env({ PATH: `${bin}${delimiter}${process.env.PATH ?? ''}` });
  const calls = () => (existsSync(log) ? readFileSync(log, 'utf8').trim().split('\n').filter(Boolean).map((l) => JSON.parse(l)) : []);

  const iHelp = ghCli('issue', 'view', '--help');
  assert.equal(iHelp.status, 0, iHelp.stderr);
  assert.match(iHelp.stdout, /issue\.mts view/);

  const viewed = ghCli('issue', 'view', 'acme/site#12', '--json');
  assert.equal(viewed.status, 0, viewed.stderr);
  assert.deepEqual(JSON.parse(viewed.stdout), {
    provider: 'github',
    repo: 'acme/site',
    number: 12,
    ref: 'acme/site#12',
    state: 'OPEN',
    stateReason: null,
    title: 'Bridge issue',
    body: 'Details',
    labels: ['bug'],
    milestone: 'v1',
    createdAt: '2026-12-01T00:00:00Z',
    updatedAt: '2026-12-02T00:00:00Z',
    comments: [{ author: 'alice', association: 'MEMBER', body: 'Looks good', at: '2026-12-02T01:00:00Z', url: 'https://github.com/acme/site/issues/12#issuecomment-1' }],
    blockers: [{ repo: 'acme/site', number: 10, state: 'OPEN' }],
  });

  const bodyFile = join(home, 'edit-body.md');
  writeFileSync(bodyFile, 'Updated body');
  const edited = ghCli('issue', 'edit', 'acme/site#12', '--title', 'New title', '--body-file', bodyFile, '--add-label', 'enhancement', '--remove-label', 'bug', '--milestone', 'v2', '--json');
  assert.equal(edited.status, 0, edited.stderr);
  assert.deepEqual(JSON.parse(edited.stdout), { provider: 'github', repo: 'acme/site', number: 12, ref: 'acme/site#12', updated: ['title', 'body', 'addLabels', 'removeLabels', 'milestone'] });
  const editCall = calls().at(-1);
  assert.deepEqual(editCall.args, ['issue', 'edit', '12', '-R', 'acme/site', '--title', 'New title', '--add-label', 'enhancement', '--remove-label', 'bug', '--milestone', 'v2', '--body-file', '-']);
  assert.equal(editCall.input, 'Updated body');

  const beforeRefused = calls().length;
  const refusedLabel = ghCli('issue', 'edit', 'acme/site#12', '--add-label', ' cl:removal-ok ');
  assert.equal(refusedLabel.status, 2);
  assert.match(refusedLabel.stderr, /owner-only label/);
  assert.equal(calls().length, beforeRefused);

  const part1 = join(home, 'part1.md');
  const part2 = join(home, 'part2.md');
  writeFileSync(part1, '# Part 1\n\nBody 1\n');
  writeFileSync(part2, '# Part 2\n\nBody 2\n');
  const split = ghCli('issue', 'split', 'acme/site#12', part1, part2, '--chain', '--block-parent', '--label', 'area:cli', '--json');
  assert.equal(split.status, 0, split.stderr);
  assert.deepEqual(JSON.parse(split.stdout), {
    provider: 'github',
    parent: { repo: 'acme/site', number: 12, ref: 'acme/site#12' },
    created: [
      { repo: 'acme/site', number: 51, ref: 'acme/site#51', title: 'Part 1', url: 'https://github.com/acme/site/issues/51' },
      { repo: 'acme/site', number: 52, ref: 'acme/site#52', title: 'Part 2', url: 'https://github.com/acme/site/issues/52' },
    ],
    blockedBy: [
      { repo: 'acme/site', number: 52, blocker: 'acme/site#51' },
      { repo: 'acme/site', number: 12, blocker: 'acme/site#51' },
      { repo: 'acme/site', number: 12, blocker: 'acme/site#52' },
    ],
  });

  const blocked = ghCli('issue', 'block', 'acme/site#12', 'acme/site#10', '--json');
  assert.equal(blocked.status, 0, blocked.stderr);
  assert.deepEqual(JSON.parse(blocked.stdout), {
    provider: 'github',
    repo: 'acme/site',
    number: 12,
    ref: 'acme/site#12',
    blocker: { repo: 'acme/site', number: 10, ref: 'acme/site#10', id: '1010' },
    removed: false,
  });
  assert.deepEqual(calls().at(-1).args, ['api', '-X', 'POST', 'repos/acme/site/issues/12/dependencies/blocked_by', '-F', 'issue_id=1010']);

  const unblocked = ghCli('issue', 'block', 'acme/site#12', '10', '--remove', '--json');
  assert.equal(unblocked.status, 0, unblocked.stderr);
  assert.equal(JSON.parse(unblocked.stdout).removed, true);
  assert.deepEqual(calls().at(-1).args, ['api', '-X', 'DELETE', 'repos/acme/site/issues/12/dependencies/blocked_by/1010']);

  const missing = ghCli('issue', 'view', 'acme/site#999');
  assert.equal(missing.status, 1);
  assert.match(missing.stderr, /HTTP 404/);
});

test('cli: skill bridges route issue commands through a configured non-GitHub IssueProvider', async () => {
  const requests = [];
  const server = createServer((req, res) => {
    let body = '';
    req.on('data', (chunk) => { body += chunk; });
    req.on('end', () => {
      requests.push({ method: req.method, url: req.url, body: body ? JSON.parse(body) : null });
      res.setHeader('Content-Type', 'application/json');
      if (req.method === 'GET' && req.url === '/api/v1/repos/acme/app/issues/7') {
        res.end(JSON.stringify({ id: 700, number: 7, title: 'Gitea task', body: 'From Gitea', state: 'open', labels: [{ id: 1, name: 'triaged' }], milestone: null, created_at: '2026-12-01T00:00:00Z', updated_at: '2026-12-02T00:00:00Z' }));
      } else if (req.method === 'GET' && req.url?.startsWith('/api/v1/repos/acme/app/issues/7/comments')) {
        res.end(JSON.stringify([]));
      } else if (req.method === 'GET' && req.url?.startsWith('/api/v1/repos/acme/app/issues/7/dependencies')) {
        res.end(JSON.stringify([]));
      } else if (req.method === 'GET' && req.url === '/api/v1/repos/acme/app/issues/5') {
        res.end(JSON.stringify({ id: 500, number: 5, title: 'Blocker', body: '', state: 'open', labels: [], milestone: null, created_at: '2026-12-01T00:00:00Z', updated_at: '2026-12-01T00:00:00Z' }));
      } else if (req.method === 'PATCH' && req.url === '/api/v1/repos/acme/app/issues/7') {
        res.end(JSON.stringify({ id: 700, number: 7 }));
      } else if (req.method === 'POST' && req.url === '/api/v1/repos/acme/app/issues/7/dependencies') {
        res.end(JSON.stringify({ id: 500, number: 5 }));
      } else {
        res.statusCode = 404;
        res.end(JSON.stringify({ message: 'not found' }));
      }
    });
  });
  await new Promise((resolveListen) => server.listen(0, '127.0.0.1', resolveListen));
  const { port } = server.address();
  const { home, env } = setup(JSON.stringify({ providers: { issues: 'gitea' } }));
  const runAsync = (...args) => new Promise((done) => {
    const child = spawn(process.execPath, [CLI, ...args], {
      cwd: home,
      env: { ...env, PATH: '', GITEA_HOST: `http://127.0.0.1:${port}`, GITEA_TOKEN: 'test-token' },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let stdout = '', stderr = '';
    child.stdout.on('data', (d) => { stdout += d; });
    child.stderr.on('data', (d) => { stderr += d; });
    child.on('close', (status) => done({ status, stdout, stderr }));
  });
  try {
    const view = await runAsync('issue', 'view', 'acme/app#7', '--json');
    assert.equal(view.status, 0, view.stderr);
    const doc = JSON.parse(view.stdout);
    assert.equal(doc.provider, 'gitea');
    assert.equal(doc.title, 'Gitea task');
    assert.deepEqual(doc.labels, ['triaged']);

    const edit = await runAsync('issue', 'edit', 'acme/app#7', '--title', 'Renamed', '--json');
    assert.equal(edit.status, 0, edit.stderr);
    assert.equal(JSON.parse(edit.stdout).provider, 'gitea');
    assert.deepEqual(requests.find((r) => r.method === 'PATCH')?.body, { title: 'Renamed' });

    const block = await runAsync('issue', 'block', 'acme/app#7', '5', '--json');
    assert.equal(block.status, 0, block.stderr);
    assert.equal(JSON.parse(block.stdout).blocker.ref, 'acme/app#5');
    assert.deepEqual(requests.find((r) => r.method === 'POST')?.body, { owner: 'acme', repo: 'app', index: 5 });
  } finally {
    await new Promise((done) => server.close(done));
  }
});

test('cli: cedarloom-skills plugin update and doctor presence detection on Codex, Antigravity and Copilot CLI', () => {
  const { home, cli } = setup('{}\n');
  const bin = join(home, 'bin');
  mkdirSync(bin);
  const codex = join(home, 'codex');
  const copilot = join(home, 'copilot');
  const calls = join(home, 'calls');

  // Install cedarloom on Codex + Copilot binary on PATH, with no skills bundle yet -> missing-bundle advice.
  mkdirSync(join(codex, 'plugins', 'cache', 'cedarloom', 'cedarloom', VERSION), { recursive: true });
  writeFileSync(join(bin, 'agy'), `#!/bin/sh
if [ "$2" = list ]; then echo "$FAKE_AGY_PLUGINS"; else echo "agy $*" >> '${calls}'; fi
`, { mode: 0o755 });
  writeFileSync(join(bin, 'copilot'), `#!/bin/sh\necho "copilot $*" >> '${calls}'\n`, { mode: 0o755 });
  for (const agent of ['claude', 'codex']) writeFileSync(join(bin, agent), `#!/bin/sh\necho "${agent} $*" >> '${calls}'\n`, { mode: 0o755 });
  writeFileSync(join(bin, 'npm'), `#!/bin/sh\nif [ "$1" = view ]; then echo "${VERSION}"; fi\n`, { mode: 0o755 });

  const envMissing = {
    PATH: `${bin}:/usr/bin:/bin`,
    CODEX_HOME: codex,
    COPILOT_HOME: copilot,
    FAKE_AGY_PLUGINS: JSON.stringify([{ name: 'cedarloom', path: join(PLUGINS, 'cedarloom'), version: VERSION }]),
  };
  const docMissing = JSON.parse(cli.env(envMissing)('doctor', '--json').stdout);
  const missingIds = docMissing.checks.filter((c) => c.id.startsWith('skills:missing-bundle:')).map((c) => c.id).sort();
  assert.deepEqual(missingIds, [
    'skills:missing-bundle:antigravity',
    'skills:missing-bundle:codex',
    'skills:missing-bundle:copilot',
  ]);

  // Installing cedarloom-skills clears missing-bundle advice across Codex, Antigravity and Copilot CLI, and update refreshes Copilot CLI too.
  mkdirSync(join(codex, 'plugins', 'cache', 'cedarloom-skills', 'cedarloom-skills', '0.5.0'), { recursive: true });
  mkdirSync(join(copilot, 'installed-plugins', 'cedarloom-skills', 'cedarloom-skills'), { recursive: true });
  const envClean = {
    ...envMissing,
    FAKE_AGY_PLUGINS: JSON.stringify([
      { name: 'cedarloom', path: join(PLUGINS, 'cedarloom'), version: VERSION },
      { name: 'cedarloom-skills', path: join(home, 'agy-skills'), version: '0.5.0' },
    ]),
  };
  const docClean = JSON.parse(cli.env(envClean)('doctor', '--json').stdout);
  assert.deepEqual(docClean.checks.filter((c) => c.id.startsWith('skills:missing-bundle:')), []);

  const updated = cli.env(envClean)('update');
  assert.equal(updated.status, 0, updated.stderr);
  const log = readFileSync(calls, 'utf8').trim().split('\n');
  assert.ok(log.includes('codex plugin add cedarloom-skills@cedarloom-skills'));
  assert.ok(log.includes('agy plugin install https://github.com/CedarLoom/skills/tree/cedarloom-skills--v0.9.0'));
  // Copilot keys a marketplace by its name and refuses a second add, so the one at the old tag goes first.
  assert.deepEqual(log.filter((l) => l.startsWith('copilot ')), [
    'copilot plugin marketplace remove cedarloom-skills --force',
    'copilot plugin marketplace add CedarLoom/skills#cedarloom-skills--v0.9.0',
    'copilot plugin install cedarloom-skills@cedarloom-skills',
  ]);

  // Without cedarloom-skills installed on Copilot CLI, update skips Copilot, and a marketplace pin bump on Claude Code resolves the new skills tag before updating cedarloom@cedarloom.
  rmSync(calls, { force: true });
  rmSync(join(copilot, 'installed-plugins', 'cedarloom-skills', 'cedarloom-skills'), { recursive: true, force: true });
  const marketDir = join(home, 'market-cedarloom');
  mkdirSync(join(marketDir, 'plugins', 'claude-code'), { recursive: true });
  writeFileSync(join(marketDir, 'plugins', 'claude-code', 'skills-version.json'), JSON.stringify({
    package: '@cedarloom/skills',
    version: '0.7.1',
    constraint: '~0.7.1',
    repo: 'CedarLoom/skills',
    marketplace: 'cedarloom-skills',
    bundle: 'cedarloom-skills',
  }));
  writeFileSync(join(home, 'claude', 'plugins', 'known_marketplaces.json'), JSON.stringify({
    cedarloom: { installLocation: marketDir },
  }));
  const updatedBump = cli.env(envClean)('update');
  assert.equal(updatedBump.status, 0, updatedBump.stderr);
  const bumpLog = readFileSync(calls, 'utf8').trim().split('\n');
  assert.ok(bumpLog.indexOf(`claude plugin marketplace add CedarLoom/cedarloom#v${VERSION}`) < bumpLog.indexOf('claude plugin marketplace add CedarLoom/skills#cedarloom-skills--v0.7.1'));
  assert.ok(bumpLog.indexOf('claude plugin marketplace add CedarLoom/skills#cedarloom-skills--v0.7.1') < bumpLog.indexOf('claude plugin update cedarloom@cedarloom --scope user'));
  assert.ok(bumpLog.includes('claude plugin update cedarloom-skills@cedarloom-skills --scope user'));
  assert.ok(!bumpLog.some((l) => l.startsWith('copilot ')));
});

test('cli: todo --json attaches structured question metadata via question.mts open for owner-issue and green needs-human merge PRs, while plain todo skips questionRead', () => {
  const { home, cli } = setup(JSON.stringify({ watch: { repos: { 'o/r': { path: '/tmp/o-r' } } } }));
  const issue = { number: 5, title: 'Pick a plan', state: 'OPEN', body: '', url: 'https://github.com/o/r/issues/5', labels: [{ name: 'cl:needs-human' }], createdAt: '2026-01-05T00:00:00Z', updatedAt: '', closedAt: null };
  const pr = openPr('o/r', 9, 'CLEAN');
  const makeQuestionRead = (kind, id, n) => ({
    repo: 'o/r',
    kind,
    state: 'OPEN',
    labels: ['cl:needs-human'],
    viewer: 'me',
    viewerPermission: 'ADMIN',
    needsHuman: { label: 'cl:needs-human', labelled: '2026-01-05T00:00:00Z', unlabelled: null },
    issue: { id: `I_${n}`, url: `https://github.com/o/r/issues/${n}`, author: 'me', body: 'hi', at: '2026-01-05T00:00:00Z' },
    comments: [{
      id,
      url: `https://github.com/o/r/issues/${n}#issuecomment-1`,
      author: 'me',
      body: 'CedarLoom follow-up question:\n\n> Ship it?\n\n- **A:** Ship now (Recommended)\n- **B:** Wait\n\n**Recommended (A):** Checks passed\n\n<!-- cedarloom: agent -->',
      at: '2026-01-05T00:01:00Z',
    }],
    reviews: [],
  });
  fakeHost(home, hostAnswer, {
    open: { 'o/r': [pr] },
    heads: { 9: 'o/r' },
    issues: { 'o/r': { 'cl:needs-human': [issue], 'cl:needs-decision': [] } },
    questions: { 'o/r#5': makeQuestionRead('Issue', 'IC_issue5', 5), 'o/r#9': makeQuestionRead('PullRequest', 'IC_pr9', 9) },
  });
  const run = cli.env({ PATH: '/usr/bin:/bin' });

  const plain = run('todo');
  assert.equal(plain.status, 0, plain.stderr);
  const plainCalls = readFileSync(join(home, 'calls.log'), 'utf8');
  assert.doesNotMatch(plainCalls, /"questionRead"/);

  const json = run('todo', '--json');
  assert.equal(json.status, 0, json.stderr);
  const steps = JSON.parse(json.stdout).steps;
  const issueStep = steps.find((s) => s.kind === 'owner-issue' && s.target === 'o/r#5');
  const prStep = steps.find((s) => s.kind === 'merge' && s.target === 'o/r#9');
  assert.equal(issueStep?.question?.id, 'IC_issue5');
  assert.deepEqual(issueStep?.question?.options, [{ letter: 'A', label: 'Ship now', recommended: true }, { letter: 'B', label: 'Wait' }]);
  assert.equal(prStep?.question?.id, 'IC_pr9');
  assert.deepEqual(prStep?.question?.options, [{ letter: 'A', label: 'Ship now', recommended: true }, { letter: 'B', label: 'Wait' }]);
});

test('cli: history lists each write command after it ran, with a config write\'s values before and after, a secret never shown', () => {
  const { home, cli } = setup('{"daysKept": 5, "notify": {"ntfy": "https://ntfy.sh/abc"}}');
  const state = join(home, 'state', 'cedarloom', 'watcher');
  mkdirSync(state, { recursive: true });
  writeFileSync(join(state, 'choices.jsonl'), `${JSON.stringify({ at: '2026-12-01T09:00:00.000Z', task: 'o/a#10', reason: 'why', ask: 'never', asks: 'critical', choice: 'merge', url: null, risk: 'critical' })}\n`);
  assert.equal(cli('config', 'set', 'daysKept', '7').status, 0);
  assert.equal(cli.env({ CEDARLOOM_ACTOR: 'app' })('config', 'set', 'notify.ntfy', '"https://ntfy.sh/new"').status, 0);
  assert.equal(cli('config', 'set', 'daysKept', '9999').status, 1);
  const out = cli('history', '--json', '--since', '1h');
  assert.equal(out.status, 0, out.stderr);
  assert.deepEqual(JSON.parse(out.stdout).map((e) => [e.kind, e.actor, e.command, e.target, e.outcome, e.config]), [
    ['action', 'cli', 'config set', 'user daysKept', 'refused', null],
    ['action', 'app', 'config set', 'user notify.ntfy', 'ok', { scope: 'user', key: 'notify.ntfy', before: null, after: null, redacted: true }],
    ['action', 'cli', 'config set', 'user daysKept', 'ok', { scope: 'user', key: 'daysKept', before: 5, after: 7, redacted: false }],
  ]);
  assert.deepEqual(JSON.parse(cli('history', '--json').stdout).at(-1).kind, 'choice');
  assert.equal(JSON.parse(cli('history', '--json', '--repo', 'o/a').stdout).length, 1);
});
