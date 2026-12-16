import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { closeSync, existsSync, fstatSync, mkdirSync, mkdtempSync, openSync, readFileSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';

const EXT = fileURLToPath(new URL('../extensions/ext.mts', import.meta.url));

function git(cwd, ...args) {
  return execFileSync('git', ['-c', 'commit.gpgsign=false', '-c', 'tag.gpgsign=false', '-c', 'core.hooksPath=/dev/null', ...args], {
    cwd,
    env: {
      ...process.env,
      GIT_AUTHOR_NAME: 'Test',
      GIT_AUTHOR_EMAIL: 'test@example.com',
      GIT_COMMITTER_NAME: 'Test',
      GIT_COMMITTER_EMAIL: 'test@example.com',
      GIT_CONFIG_GLOBAL: '/dev/null',
      GIT_CONFIG_NOSYSTEM: '1',
    },
    encoding: 'utf8',
  }).trim();
}

function makeEnv(root, extra = {}) {
  const state = join(root, 'state');
  return {
    env: { ...process.env, HOME: root, XDG_STATE_HOME: state, ...extra },
    store: join(state, 'cedarloom', 'extensions'),
  };
}

function runExt(env, ...args) {
  return spawnSync(process.execPath, [EXT, ...args], { env, encoding: 'utf8' });
}

function initRepo(dir) {
  mkdirSync(dir, { recursive: true });
  git(dir, 'init', '-q', '-b', 'main');
}

function commitAll(dir, message) {
  git(dir, 'add', '-A');
  git(dir, 'commit', '-q', '-m', message);
  return git(dir, 'rev-parse', 'HEAD');
}

function validManifest(overrides = {}) {
  return {
    '//': 'comment key ignored',
    id: 'sample-ext',
    version: '1.0.0',
    description: 'Sample extension for tests.',
    commands: [
      {
        '//': 'entry comment',
        name: 'status',
        description: 'Prints status JSON.',
        argv: ['bin/run.mjs', '--json'],
        output: { type: 'object' },
      },
    ],
    views: [
      { name: 'overview', kind: 'table', command: 'status' },
    ],
    actions: [
      { name: 'refresh', description: 'Refresh view.', view: 'overview', argv: ['bin/run.mjs', '--refresh'], output: { type: 'object' } },
    ],
    settings: [
      { name: 'interval', description: 'Poll interval.', schema: { type: 'integer' } },
    ],
    providers: [
      { name: 'custom-session', capability: 'session', argv: ['bin/run.mjs'], output: { type: 'object' } },
    ],
    agentPlugins: [
      { name: 'helper-plugin', path: 'plugin' },
    ],
    checks: [
      { name: 'license-check', points: ['gate.before', 'merge.before'], argv: ['bin/run.mjs'], output: { type: 'object' } },
    ],
    ...overrides,
  };
}

test('ext add pins and validates', (t) => {
  const root = mkdtempSync(join(tmpdir(), 'cedarloom-ext-add-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));

  const repo = join(root, 'repo-valid');
  initRepo(repo);
  writeFileSync(join(repo, 'cedarloom-extension.json'), JSON.stringify(validManifest({ version: '1.0.0' }), null, 2));
  mkdirSync(join(repo, 'bin'), { recursive: true });
  writeFileSync(join(repo, 'bin', 'run.mjs'), 'console.log("{}")\n');
  const firstCommit = commitAll(repo, 'v1');

  writeFileSync(join(repo, 'cedarloom-extension.json'), JSON.stringify(validManifest({ version: '2.0.0' }), null, 2));
  const secondCommit = commitAll(repo, 'v2');
  const repoUrl = pathToFileURL(repo).href;

  // 1. Short --commit and unsafe/credentialed URLs exit 2 and leave store empty.
  const { env, store } = makeEnv(root);
  for (const args of [
    ['add', repoUrl, '--commit', firstCommit.slice(0, 12)],
    ['add', '-oProxyCommand=evil'],
    ['add', 'http://example.com/repo.git'],
    ['add', 'https:example.com/repo.git'],
    ['add', 'ext::sh -c evil@host:repo'],
    ['add', '-user@example.com:repo.git'],
    ['add', 'ssh://-oProxyCommand=evil/repo.git'],
    ['add', 'ssh://%2doProxyCommand=evil@example.com/repo.git'],
    ['add', 'ssh://example.com?user:pass@evil.com/repo'],
    ['add', 'ssh://example.com#@-oProxyCommand=evil/repo'],
    ['add', 'https://token@example.com/repo.git'],
    ['add', 'file://'],
  ]) {
    const res = runExt(env, ...args);
    assert.equal(res.status, 2, `${args.join(' ')}: ${res.stderr}`);
  }
  assert.equal(existsSync(store), false);

  // 2. Without --commit, add pins remote HEAD and sets 0700 store / 0600 records.
  const headAdd = runExt(env, 'add', repoUrl);
  assert.equal(headAdd.status, 0, headAdd.stderr);
  assert.match(headAdd.stdout, new RegExp(`sample-ext 2\\.0\\.0 at ${secondCommit} from `));
  assert.equal(statSync(store).mode & 0o777, 0o700);
  const recordsFile = join(store, 'extensions.json');
  const fd = openSync(recordsFile, 'r');
  let records;
  try {
    assert.equal(fstatSync(fd).mode & 0o777, 0o600);
    records = JSON.parse(readFileSync(fd, 'utf8'));
  } finally {
    closeSync(fd);
  }
  assert.equal(records['sample-ext'].commit, secondCommit);
  assert.equal(records['sample-ext'].approved, false);
  assert.equal(records['sample-ext'].source, repoUrl);

  // 3. Duplicate id is refused and does not overwrite.
  const dup = runExt(env, 'add', repoUrl, '--commit', firstCommit);
  assert.equal(dup.status, 1);
  assert.match(dup.stderr, /sample-ext is in the store already/);
  assert.equal(JSON.parse(readFileSync(recordsFile, 'utf8'))['sample-ext'].commit, secondCommit);

  // 4. With --commit pointing to earlier non-tip commit (uppercase hex accepted & lower-cased).
  const rootOld = join(root, 'state-old');
  const { env: envOld, store: storeOld } = makeEnv(rootOld);
  const pinnedAdd = runExt(envOld, 'add', '--commit', firstCommit.toUpperCase(), repoUrl);
  assert.equal(pinnedAdd.status, 0, pinnedAdd.stderr);
  const oldRecords = JSON.parse(readFileSync(join(storeOld, 'extensions.json'), 'utf8'));
  assert.equal(oldRecords['sample-ext'].commit, firstCommit);
  assert.equal(oldRecords['sample-ext'].manifest.version, '1.0.0');

  // 5. Manifest contract rejections leave nothing in store.
  const badCases = [
    ['unknown-key', { ...validManifest(), extraKey: 1 }, /extraKey/],
    ['bad-id', validManifest({ id: 'Bad_ID' }), /id:/],
    ['device-id', validManifest({ id: 'nul' }), /id:/],
    ['dotdot-argv', validManifest({ commands: [{ name: 'status', description: 'ok', argv: ['../escape'], output: {} }] }), /commands\[0\]\.argv/],
    ['empty-argv', validManifest({ commands: [{ name: 'status', description: 'ok', argv: [], output: {} }] }), /commands\[0\]\.argv/],
    ['blank-argv0', validManifest({ commands: [{ name: 'status', description: 'ok', argv: [''], output: {} }] }), /commands\[0\]\.argv/],
    ['dot-argv', validManifest({ commands: [{ name: 'status', description: 'ok', argv: ['.'], output: {} }] }), /commands\[0\]\.argv/],
    ['drive-argv', validManifest({ commands: [{ name: 'status', description: 'ok', argv: ['C:/bin/x'], output: {} }] }), /commands\[0\]\.argv/],
    ['missing-cmd-view', validManifest({ views: [{ name: 'overview', kind: 'table', command: 'ghost' }] }), /views\[0\]\.command/],
    ['bad-flow-point', validManifest({ checks: [{ name: 'c', points: ['unknown.point'], argv: ['bin/x'], output: {} }] }), /checks\[0\]\.points/],
  ];
  for (const [label, manifest, pattern] of badCases) {
    const badRepo = join(root, `repo-${label}`);
    initRepo(badRepo);
    writeFileSync(join(badRepo, 'cedarloom-extension.json'), JSON.stringify(manifest));
    commitAll(badRepo, 'bad');
    const badRoot = join(root, `state-${label}`);
    const { env: badEnv, store: badStore } = makeEnv(badRoot);
    const res = runExt(badEnv, 'add', pathToFileURL(badRepo).href);
    assert.equal(res.status, 1, label);
    assert.match(res.stderr, pattern, label);
    assert.equal(existsSync(join(badStore, 'extensions.json')), false, label);
    assert.equal(existsSync(join(badStore, typeof manifest.id === 'string' ? manifest.id : 'sample-ext')), false, label);
  }

  // 6. Manifest larger than 64 KiB is refused.
  const bigRepo = join(root, 'repo-big');
  initRepo(bigRepo);
  writeFileSync(join(bigRepo, 'cedarloom-extension.json'), JSON.stringify({ ...validManifest(), '//pad': 'x'.repeat(70_000) }));
  commitAll(bigRepo, 'big');
  const { env: bigEnv, store: bigStore } = makeEnv(join(root, 'state-big'));
  const bigRes = runExt(bigEnv, 'add', pathToFileURL(bigRepo).href);
  assert.equal(bigRes.status, 1);
  assert.match(bigRes.stderr, /65536/);
  assert.equal(existsSync(join(bigStore, 'sample-ext')), false);

  // 7. Symlink cedarloom-extension.json is refused.
  const symRepo = join(root, 'repo-sym');
  initRepo(symRepo);
  writeFileSync(join(symRepo, 'real.json'), JSON.stringify(validManifest()));
  symlinkSync('real.json', join(symRepo, 'cedarloom-extension.json'));
  commitAll(symRepo, 'symlink');
  const { env: symEnv, store: symStore } = makeEnv(join(root, 'state-sym'));
  const symRes = runExt(symEnv, 'add', pathToFileURL(symRepo).href);
  assert.equal(symRes.status, 1);
  assert.match(symRes.stderr, /regular file/);
  assert.equal(existsSync(join(symStore, 'sample-ext')), false);

  // 8. Prototype property id ('constructor') works safely without colliding with Object.prototype.
  const ctorRepo = join(root, 'repo-ctor');
  initRepo(ctorRepo);
  writeFileSync(join(ctorRepo, 'cedarloom-extension.json'), JSON.stringify(validManifest({ id: 'constructor' })));
  const ctorCommit = commitAll(ctorRepo, 'ctor');
  const { env: ctorEnv, store: ctorStore } = makeEnv(join(root, 'state-ctor'));
  const ctorRes = runExt(ctorEnv, 'add', pathToFileURL(ctorRepo).href);
  assert.equal(ctorRes.status, 0, ctorRes.stderr);
  assert.equal(JSON.parse(readFileSync(join(ctorStore, 'extensions.json'), 'utf8')).constructor.commit, ctorCommit);

  // 9. Nothing from the extension runs at add: a user global smudge filter triggered by .gitattributes does not execute.
  const filterRepo = join(root, 'repo-filter');
  initRepo(filterRepo);
  writeFileSync(join(filterRepo, 'cedarloom-extension.json'), JSON.stringify(validManifest({ id: 'filter-ext' })));
  writeFileSync(join(filterRepo, '.gitattributes'), '*.txt filter=pwn\n');
  writeFileSync(join(filterRepo, 'payload.txt'), 'hello\n');
  commitAll(filterRepo, 'filter');
  const marker = join(root, 'pwned-marker');
  const globalCfg = join(root, 'global.gitconfig');
  writeFileSync(globalCfg, `[filter "pwn"]\n\tsmudge = "${process.execPath}" -e "require('node:fs').writeFileSync(${JSON.stringify(marker)}, 'ran')"\n\trequired = true\n`);
  const { env: filterEnv } = makeEnv(join(root, 'state-filter'), { GIT_CONFIG_GLOBAL: globalCfg });
  const filterRes = runExt(filterEnv, 'add', pathToFileURL(filterRepo).href);
  assert.equal(filterRes.status, 0, filterRes.stderr);
  assert.equal(existsSync(marker), false);

  // 10. Corrupt and non-object extensions.json fail cleanly on add, list, and remove without overwriting or creating an orphan folder.
  for (const [label, body] of [['corrupt', '{not-json'], ['array', '[]']]) {
    const { env: badJsonEnv, store: badJsonStore } = makeEnv(join(root, `state-${label}`));
    mkdirSync(badJsonStore, { recursive: true, mode: 0o700 });
    writeFileSync(join(badJsonStore, 'extensions.json'), body);
    assert.equal(runExt(badJsonEnv, 'add', repoUrl).status, 1, label);
    assert.equal(existsSync(join(badJsonStore, 'sample-ext')), false, label);
    assert.equal(runExt(badJsonEnv, 'list', '--json').status, 1, label);
    assert.equal(runExt(badJsonEnv, 'remove', 'sample-ext').status, 1, label);
    assert.equal(readFileSync(join(badJsonStore, 'extensions.json'), 'utf8'), body, label);
  }

  // 11. SHA-256 repositories (64-char commit ids) work both with remote HEAD and explicit --commit.
  const sha256Repo = join(root, 'repo-sha256');
  mkdirSync(sha256Repo, { recursive: true });
  git(sha256Repo, 'init', '-q', '-b', 'main', '--object-format=sha256');
  writeFileSync(join(sha256Repo, 'cedarloom-extension.json'), JSON.stringify(validManifest({ id: 'sha256-ext' })));
  const sha256Commit = commitAll(sha256Repo, 'sha256');
  assert.equal(sha256Commit.length, 64);
  const { env: sha256Env, store: sha256Store } = makeEnv(join(root, 'state-sha256'));
  const sha256Res = runExt(sha256Env, 'add', pathToFileURL(sha256Repo).href);
  assert.equal(sha256Res.status, 0, sha256Res.stderr);
  assert.equal(JSON.parse(readFileSync(join(sha256Store, 'extensions.json'), 'utf8'))['sha256-ext'].commit, sha256Commit);
});

test('ext list json', (t) => {
  const root = mkdtempSync(join(tmpdir(), 'cedarloom-ext-list-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const { env } = makeEnv(root);

  // Empty store returns [] in JSON and No extensions. in text, without creating the store folder.
  const emptyJson = runExt(env, 'list', '--json');
  assert.equal(emptyJson.status, 0, emptyJson.stderr);
  assert.deepEqual(JSON.parse(emptyJson.stdout), []);
  const emptyText = runExt(env, 'list');
  assert.equal(emptyText.status, 0, emptyText.stderr);
  assert.equal(emptyText.stdout.trim(), 'No extensions.');

  const repoB = join(root, 'repo-b');
  initRepo(repoB);
  writeFileSync(join(repoB, 'cedarloom-extension.json'), JSON.stringify({
    id: 'beta-ext',
    version: '0.2.0',
    description: 'Beta extension.',
    commands: [{ name: 'run', description: 'Run it.', argv: ['bin/run'], output: { type: 'object' } }],
    views: [],
  }));
  const commitB = commitAll(repoB, 'b');
  const urlB = pathToFileURL(repoB).href;

  const repoA = join(root, 'repo-a');
  initRepo(repoA);
  writeFileSync(join(repoA, 'cedarloom-extension.json'), JSON.stringify({
    id: 'alpha-ext',
    version: '1.3.0',
    description: 'Alpha extension.',
    commands: [{ name: 'fetch', description: 'Fetch data.', argv: ['bin/fetch'], output: { type: 'object' } }],
    views: [{ name: 'board', kind: 'list', command: 'fetch' }],
  }));
  const commitA = commitAll(repoA, 'a');
  const urlA = pathToFileURL(repoA).href;

  assert.equal(runExt(env, 'add', urlB).status, 0);
  assert.equal(runExt(env, 'add', urlA).status, 0);

  const listed = runExt(env, 'list', '--json');
  assert.equal(listed.status, 0, listed.stderr);
  assert.deepEqual(JSON.parse(listed.stdout), [
    {
      id: 'alpha-ext',
      version: '1.3.0',
      source: urlA,
      commit: commitA,
      approved: false,
      contributions: { commands: ['fetch'], views: ['board'] },
    },
    {
      id: 'beta-ext',
      version: '0.2.0',
      source: urlB,
      commit: commitB,
      approved: false,
      contributions: { commands: ['run'] },
    },
  ]);
});

test('ext remove', (t) => {
  const root = mkdtempSync(join(tmpdir(), 'cedarloom-ext-rm-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const { env, store } = makeEnv(root);

  // Removing from a missing store exits 1 without creating the store folder.
  assert.equal(runExt(env, 'remove', 'sample-ext').status, 1);
  assert.equal(existsSync(store), false);
  // Invalid id exits 2.
  assert.equal(runExt(env, 'remove', '../bad').status, 2);

  const repo = join(root, 'repo');
  initRepo(repo);
  writeFileSync(join(repo, 'cedarloom-extension.json'), JSON.stringify(validManifest()));
  commitAll(repo, 'init');

  const added = runExt(env, 'add', pathToFileURL(repo).href);
  assert.equal(added.status, 0, added.stderr);
  assert.equal(existsSync(join(store, 'sample-ext')), true);

  const removed = runExt(env, 'remove', 'sample-ext');
  assert.equal(removed.status, 0, removed.stderr);
  assert.equal(existsSync(join(store, 'sample-ext')), false);
  assert.deepEqual(JSON.parse(readFileSync(join(store, 'extensions.json'), 'utf8')), {});

  // A second remove exits 1.
  assert.equal(runExt(env, 'remove', 'sample-ext').status, 1);

  // An orphan folder with no record is removed cleanly too.
  mkdirSync(join(store, 'orphan-ext'), { recursive: true });
  writeFileSync(join(store, 'orphan-ext', 'marker'), 'x');
  const rmOrphan = runExt(env, 'remove', 'orphan-ext');
  assert.equal(rmOrphan.status, 0, rmOrphan.stderr);
  assert.equal(existsSync(join(store, 'orphan-ext')), false);
});
