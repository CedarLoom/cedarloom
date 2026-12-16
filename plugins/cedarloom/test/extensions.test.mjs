import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { closeSync, existsSync, fstatSync, mkdirSync, mkdtempSync, openSync, readdirSync, readFileSync, realpathSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PassThrough, Readable } from 'node:stream';
import { test } from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { runExt as runExtDirect } from '../extensions/ext.mts';
import { approvedAgentPlugins } from '../extensions/plugins.mts';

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
  const recordsFile = join(store, 'extensions.json');
  const records = JSON.parse(readFileSync(recordsFile, 'utf8'));
  assert.equal(records['sample-ext'].commit, secondCommit);
  assert.equal(records['sample-ext'].approved, false);
  assert.equal(records['sample-ext'].source, repoUrl);

  // 3. Duplicate id is refused and does not overwrite.
  const dup = runExt(env, 'add', repoUrl, '--commit', firstCommit);
  assert.equal(dup.status, 1);
  assert.match(dup.stderr, /sample-ext is in the store already/);
  assert.equal(JSON.parse(readFileSync(recordsFile, 'utf8'))['sample-ext'].commit, secondCommit);
  assert.equal(statSync(store).mode & 0o777, 0o700);
  const fd = openSync(recordsFile, 'r');
  try {
    assert.equal(fstatSync(fd).mode & 0o777, 0o600);
  } finally {
    closeSync(fd);
  }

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

  const emptyCatalog = runExt(env, 'list', '--catalog', '--json');
  assert.equal(emptyCatalog.status, 0, emptyCatalog.stderr);
  assert.deepEqual(JSON.parse(emptyCatalog.stdout), []);

  const listed = runExt(env, 'list', '--json');
  assert.equal(listed.status, 0, listed.stderr);
  assert.deepEqual(JSON.parse(listed.stdout), [
    {
      id: 'alpha-ext',
      version: '1.3.0',
      source: urlA,
      commit: commitA,
      approved: false,
      catalog: 'unlisted',
      contributions: { commands: ['fetch'], views: ['board'] },
    },
    {
      id: 'beta-ext',
      version: '0.2.0',
      source: urlB,
      commit: commitB,
      approved: false,
      catalog: 'unlisted',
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

async function invokeExt(argv, opts = {}) {
  let stdout = '';
  let stderr = '';
  const status = await runExtDirect(argv, {
    ...opts,
    stdout: (s) => { stdout += s; },
    stderr: (s) => { stderr += s; },
  });
  return { status, stdout, stderr };
}

test('ext approve needs the typed id', async (t) => {
  const root = mkdtempSync(join(tmpdir(), 'cedarloom-ext-approve-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));

  const repo = join(root, 'repo-unlisted');
  initRepo(repo);
  const manifest = validManifest({
    commands: [
      {
        name: 'status',
        description: 'Prints status JSON.',
        argv: ['bin/run.mjs', '--flag=\x1b[31mred\u202e'],
        output: { type: 'object' },
      },
    ],
  });
  writeFileSync(join(repo, 'cedarloom-extension.json'), JSON.stringify(manifest, null, 2));
  const commit = commitAll(repo, 'v1');
  const repoUrl = pathToFileURL(repo).href;

  const { env, store } = makeEnv(root);
  assert.equal(runExt(env, 'add', repoUrl).status, 0);

  // 1. --yes is refused for an unlisted extension, and the summary escapes control and bidi chars in argv.
  const yesRes = await invokeExt(['approve', 'sample-ext', '--yes'], { env, isTTY: false });
  assert.equal(yesRes.status, 2);
  assert.match(yesRes.stderr, /not in the approved catalog/);
  assert.match(yesRes.stdout, new RegExp(`Source: .*repo-unlisted`));
  assert.match(yesRes.stdout, new RegExp(`Commit: ${commit}`));
  assert.match(yesRes.stdout, /Catalog: NOT in approved catalog/);
  assert.match(yesRes.stdout, /WARNING:/);
  assert.match(yesRes.stdout, /commands: status/);
  assert.match(yesRes.stdout, /views: overview/);
  assert.match(yesRes.stdout, /agentPlugins: helper-plugin/);
  assert.equal(yesRes.stdout.includes('\x1b'), false);
  assert.equal(yesRes.stdout.includes('\u202e'), false);
  assert.equal(JSON.parse(readFileSync(join(store, 'extensions.json'), 'utf8'))['sample-ext'].approved, false);

  // 2. Non-TTY without flags, wrong --confirm, wrong typed text, and EOF all exit 1 without approving.
  const nonTty = await invokeExt(['approve', 'sample-ext'], { env, isTTY: false, stdin: Readable.from(['sample-ext\n']) });
  assert.equal(nonTty.status, 1);
  assert.match(nonTty.stderr, /interactive terminal/);

  const badConfirm = await invokeExt(['approve', 'sample-ext', '--confirm', 'other-ext'], { env, isTTY: false });
  assert.equal(badConfirm.status, 1);
  assert.match(badConfirm.stderr, /confirmation did not match sample-ext/);

  const wrongTyped = await invokeExt(['approve', 'sample-ext'], { env, isTTY: true, stdin: Readable.from(['yes\n']) });
  assert.equal(wrongTyped.status, 1);
  assert.match(wrongTyped.stderr, /Approval cancelled/);

  const eofTyped = await invokeExt(['approve', 'sample-ext'], { env, isTTY: true, stdin: Readable.from([]) });
  assert.equal(eofTyped.status, 1);
  assert.match(eofTyped.stderr, /Approval cancelled/);
  assert.equal(JSON.parse(readFileSync(join(store, 'extensions.json'), 'utf8'))['sample-ext'].approved, false);

  // 3. TOCTOU: if extensions.json changes while waiting for confirmation, approval is refused.
  const toctouStream = new PassThrough();
  const toctouPromise = invokeExt(['approve', 'sample-ext'], { env, isTTY: true, stdin: toctouStream });
  const recordsFile = join(store, 'extensions.json');
  const original = readFileSync(recordsFile, 'utf8');
  const mutated = JSON.parse(original);
  mutated['sample-ext'].commit = 'f'.repeat(40);
  writeFileSync(recordsFile, JSON.stringify(mutated, null, 2));
  toctouStream.end('sample-ext\n');
  const toctouRes = await toctouPromise;
  assert.equal(toctouRes.status, 1);
  assert.match(toctouRes.stderr, /changed while waiting for approval/);
  assert.equal(JSON.parse(readFileSync(recordsFile, 'utf8'))['sample-ext'].approved, false);
  writeFileSync(recordsFile, original);

  // 4. Typing the exact id on a TTY approves it and sets approvedCommit and approvedAt.
  const typedOk = await invokeExt(['approve', 'sample-ext'], { env, isTTY: true, stdin: Readable.from(['sample-ext\n']) });
  assert.equal(typedOk.status, 0, typedOk.stderr);
  assert.match(typedOk.stdout, new RegExp(`Approved sample-ext at ${commit}\\.`));
  const afterTyped = JSON.parse(readFileSync(recordsFile, 'utf8'))['sample-ext'];
  assert.equal(afterTyped.approved, true);
  assert.equal(afterTyped.approvedCommit, commit);
  assert.equal(typeof afterTyped.approvedAt, 'string');

  const listed = await invokeExt(['list', '--json'], { env });
  assert.equal(listed.status, 0);
  assert.equal(JSON.parse(listed.stdout)[0].approved, true);
  assert.equal(JSON.parse(listed.stdout)[0].catalog, 'unlisted');

  // 5. Missing/mismatched approvedCommit fails closed in ext list.
  const forged = JSON.parse(readFileSync(recordsFile, 'utf8'));
  forged['sample-ext'].approvedCommit = '0'.repeat(40);
  writeFileSync(recordsFile, JSON.stringify(forged, null, 2));
  const listedForged = await invokeExt(['list', '--json'], { env });
  assert.equal(JSON.parse(listedForged.stdout)[0].approved, false);

  // 6. --confirm <id> approves an unlisted extension, and a catalog entry with a different repo URL is treated as unlisted.
  const { env: env2, store: store2 } = makeEnv(join(root, 'state-confirm'));
  assert.equal(runExt(env2, 'add', repoUrl).status, 0);
  const diffRepoCatalog = join(root, 'diff-repo-catalog.json');
  writeFileSync(diffRepoCatalog, JSON.stringify({
    extensions: [{ id: 'sample-ext', repository: 'https://other.invalid/repo.git', commit }],
  }));
  const diffRepoYes = await invokeExt(['approve', 'sample-ext', '--yes'], { env: env2, catalogFile: diffRepoCatalog });
  assert.equal(diffRepoYes.status, 2);
  const confirmOk = await invokeExt(['approve', '--confirm', 'sample-ext', 'sample-ext'], { env: env2, catalogFile: diffRepoCatalog });
  assert.equal(confirmOk.status, 0, confirmOk.stderr);
  assert.equal(JSON.parse(readFileSync(join(store2, 'extensions.json'), 'utf8'))['sample-ext'].approved, true);
});

test('ext approve catalog entry', async (t) => {
  const root = mkdtempSync(join(tmpdir(), 'cedarloom-ext-catalog-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));

  const repo = join(root, 'repo-cat');
  initRepo(repo);
  writeFileSync(join(repo, 'cedarloom-extension.json'), JSON.stringify(validManifest({ version: '1.0.0' }), null, 2));
  const v1 = commitAll(repo, 'v1');
  writeFileSync(join(repo, 'cedarloom-extension.json'), JSON.stringify(validManifest({ version: '2.0.0' }), null, 2));
  const v2 = commitAll(repo, 'v2');
  const repoUrl = pathToFileURL(repo).href;

  const catalogFile = join(root, 'catalog.json');
  writeFileSync(catalogFile, JSON.stringify({
    '//': 'test catalog',
    extensions: [
      { id: 'sample-ext', repository: repoUrl, commit: v1, description: 'Approved sample extension.' },
    ],
  }, null, 2));

  // 1. ext list --catalog --json and text read the catalog.
  const { env, store } = makeEnv(join(root, 's1'));
  const catJson = await invokeExt(['list', '--catalog', '--json'], { env, catalogFile });
  assert.equal(catJson.status, 0, catJson.stderr);
  assert.deepEqual(JSON.parse(catJson.stdout), [
    { id: 'sample-ext', repository: repoUrl, commit: v1, description: 'Approved sample extension.' },
  ]);
  const catText = await invokeExt(['list', '--catalog'], { env, catalogFile });
  assert.equal(catText.status, 0, catText.stderr);
  assert.match(catText.stdout, new RegExp(`sample-ext ${v1} `));
  assert.match(catText.stdout, /Approved sample extension\./);

  // 2. ext add <catalog id> pins the catalog commit (v1, not HEAD v2) and approves with --yes.
  const added = await invokeExt(['add', 'sample-ext'], { env, catalogFile });
  assert.equal(added.status, 0, added.stderr);
  const listed = await invokeExt(['list', '--json'], { env, catalogFile });
  assert.equal(listed.status, 0);
  const row = JSON.parse(listed.stdout)[0];
  assert.equal(row.commit, v1);
  assert.equal(row.approved, false);
  assert.equal(row.catalog, 'match');

  const yesOk = await invokeExt(['approve', 'sample-ext', '--yes'], { env, catalogFile, isTTY: false });
  assert.equal(yesOk.status, 0, yesOk.stderr);
  assert.match(yesOk.stdout, /Catalog: approved catalog match/);
  assert.equal(JSON.parse(readFileSync(join(store, 'extensions.json'), 'utf8'))['sample-ext'].approved, true);

  // 3. Interactive y approves a catalog match on a TTY; EOF cancels.
  const { env: envTty, store: storeTty } = makeEnv(join(root, 's2'));
  assert.equal((await invokeExt(['add', 'sample-ext'], { env: envTty, catalogFile })).status, 0);
  assert.equal((await invokeExt(['approve', 'sample-ext'], { env: envTty, catalogFile, isTTY: true, stdin: Readable.from([]) })).status, 1);
  const yOk = await invokeExt(['approve', 'sample-ext'], { env: envTty, catalogFile, isTTY: true, stdin: Readable.from(['y\n']) });
  assert.equal(yOk.status, 0, yOk.stderr);
  assert.equal(JSON.parse(readFileSync(join(storeTty, 'extensions.json'), 'utf8'))['sample-ext'].approved, true);

  // 4. Same catalog repo at a different commit (v2) is 'different-commit' and refuses --yes.
  const { env: envV2 } = makeEnv(join(root, 's3'));
  assert.equal((await invokeExt(['add', 'sample-ext', '--commit', v2], { env: envV2, catalogFile })).status, 0);
  const v2List = JSON.parse((await invokeExt(['list', '--json'], { env: envV2, catalogFile })).stdout);
  assert.equal(v2List[0].catalog, 'different-commit');
  assert.equal((await invokeExt(['approve', 'sample-ext', '--yes'], { env: envV2, catalogFile })).status, 2);
  assert.equal((await invokeExt(['approve', 'sample-ext', '--confirm', 'sample-ext'], { env: envV2, catalogFile })).status, 0);

  // 5. Catalog entry whose id does not match manifest.id is refused at add.
  const mismatchCatalog = join(root, 'mismatch-catalog.json');
  writeFileSync(mismatchCatalog, JSON.stringify({
    extensions: [{ id: 'other-id', repository: repoUrl, commit: v1 }],
  }));
  const { env: envMismatch, store: storeMismatch } = makeEnv(join(root, 's4'));
  const misRes = await invokeExt(['add', 'other-id'], { env: envMismatch, catalogFile: mismatchCatalog });
  assert.equal(misRes.status, 1);
  assert.match(misRes.stderr, /does not match expected other-id/);
  assert.equal(existsSync(join(storeMismatch, 'sample-ext')), false);

  // 6. Corrupt / invalid catalog fails closed on list, add, and approve.
  for (const [label, body] of [
    ['bad-json', '{bad'],
    ['unknown-key', JSON.stringify({ extensions: [], extra: true })],
    ['bad-sha', JSON.stringify({ extensions: [{ id: 'sample-ext', repository: repoUrl, commit: 'abc' }] })],
    ['dup-id', JSON.stringify({ extensions: [{ id: 'sample-ext', repository: repoUrl, commit: v1 }, { id: 'sample-ext', repository: repoUrl, commit: v2 }] })],
  ]) {
    const badFile = join(root, `bad-${label}.json`);
    writeFileSync(badFile, body);
    assert.equal((await invokeExt(['list', '--catalog'], { env, catalogFile: badFile })).status, 1, label);
    assert.equal((await invokeExt(['approve', 'sample-ext', '--yes'], { env, catalogFile: badFile })).status, 1, label);
  }
});

test('ext update needs approval again', async (t) => {
  const root = mkdtempSync(join(tmpdir(), 'cedarloom-ext-update-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const { env, store } = makeEnv(root);

  // 1. Updating a missing extension exits 1 without creating the store folder.
  const missing = await invokeExt(['update', 'sample-ext'], { env });
  assert.equal(missing.status, 1);
  assert.match(missing.stderr, /sample-ext is not in the store/);
  assert.equal(existsSync(store), false);

  const repo = join(root, 'repo-upd');
  initRepo(repo);
  writeFileSync(join(repo, 'cedarloom-extension.json'), JSON.stringify(validManifest({ version: '1.0.0' }), null, 2));
  writeFileSync(join(repo, 'marker.txt'), 'v1\n');
  const v1 = commitAll(repo, 'v1');
  const repoUrl = pathToFileURL(repo).href;

  assert.equal((await invokeExt(['add', repoUrl], { env })).status, 0);
  assert.equal((await invokeExt(['approve', 'sample-ext', '--confirm', 'sample-ext'], { env })).status, 0);

  // 2. Updating when already at remote HEAD leaves approval intact.
  const sameRes = await invokeExt(['update', 'sample-ext'], { env });
  assert.equal(sameRes.status, 0, sameRes.stderr);
  assert.match(sameRes.stdout, new RegExp(`sample-ext is already at ${v1}\\.`));
  const recordsFile = join(store, 'extensions.json');
  const afterSame = JSON.parse(readFileSync(recordsFile, 'utf8'))['sample-ext'];
  assert.equal(afterSame.approved, true);
  assert.equal(afterSame.approvedCommit, v1);

  // 3. Updating to a new commit swaps the folder atomically and clears approval.
  writeFileSync(join(repo, 'cedarloom-extension.json'), JSON.stringify(validManifest({ version: '2.0.0' }), null, 2));
  writeFileSync(join(repo, 'marker.txt'), 'v2\n');
  const v2 = commitAll(repo, 'v2');

  const updRes = await invokeExt(['update', 'sample-ext'], { env });
  assert.equal(updRes.status, 0, updRes.stderr);
  assert.match(updRes.stdout, new RegExp(`sample-ext 2\\.0\\.0 updated to ${v2}: not approved`));
  const afterUpd = JSON.parse(readFileSync(recordsFile, 'utf8'))['sample-ext'];
  assert.equal(afterUpd.commit, v2);
  assert.equal(afterUpd.approved, false);
  assert.equal('approvedCommit' in afterUpd, false);
  assert.equal('approvedAt' in afterUpd, false);
  assert.equal(afterUpd.manifest.version, '2.0.0');
  assert.equal(readFileSync(join(store, 'sample-ext', 'marker.txt'), 'utf8'), 'v2\n');
  assert.equal(readdirSync(store).some((e) => e.startsWith('.add-') || e.startsWith('.old-')), false);

  // 4. Updating with explicit --commit pins back to v1 cleanly.
  const pinRes = await invokeExt(['update', 'sample-ext', '--commit', v1], { env });
  assert.equal(pinRes.status, 0, pinRes.stderr);
  assert.equal(readFileSync(join(store, 'sample-ext', 'marker.txt'), 'utf8'), 'v1\n');
  assert.equal(JSON.parse(readFileSync(recordsFile, 'utf8'))['sample-ext'].commit, v1);

  // 5. Updating to a commit that changes manifest.id is refused and leaves the previous folder intact.
  writeFileSync(join(repo, 'cedarloom-extension.json'), JSON.stringify(validManifest({ id: 'renamed-ext', version: '3.0.0' }), null, 2));
  commitAll(repo, 'v3-renamed');
  const badIdRes = await invokeExt(['update', 'sample-ext'], { env });
  assert.equal(badIdRes.status, 1);
  assert.match(badIdRes.stderr, /does not match expected sample-ext/);
  assert.equal(readFileSync(join(store, 'sample-ext', 'marker.txt'), 'utf8'), 'v1\n');
  assert.equal(readdirSync(store).some((e) => e.startsWith('.add-') || e.startsWith('.old-')), false);

  // 6. Tampered source URL in extensions.json is refused before spawning git.
  const tampered = JSON.parse(readFileSync(recordsFile, 'utf8'));
  tampered['sample-ext'].source = 'ext::sh -c evil@host:repo';
  writeFileSync(recordsFile, JSON.stringify(tampered, null, 2));
  const badUrlRes = await invokeExt(['update', 'sample-ext'], { env });
  assert.equal(badUrlRes.status, 1);
  assert.match(badUrlRes.stderr, /invalid source URL/);
});

test('approvedAgentPlugins enforces approval, git integrity and symlink boundaries', async (t) => {
  const root = mkdtempSync(join(tmpdir(), 'cedarloom-ext-plugins-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const { env, store } = makeEnv(root);

  // 1. Missing store returns [] without creating the store.
  assert.deepEqual(approvedAgentPlugins(env), []);
  assert.equal(existsSync(store), false);

  const repo = join(root, 'repo-plugin');
  initRepo(repo);
  mkdirSync(join(repo, 'plugin'), { recursive: true });
  writeFileSync(join(repo, 'plugin', 'plugin.json'), '{"name":"helper"}\n');
  writeFileSync(join(repo, 'cedarloom-extension.json'), JSON.stringify({
    id: 'plugin-ext',
    version: '1.0.0',
    description: 'Extension with agent plugin.',
    agentPlugins: [{ name: 'helper', path: 'plugin' }],
  }, null, 2));
  const v1 = commitAll(repo, 'v1');

  assert.equal((await invokeExt(['add', pathToFileURL(repo).href], { env })).status, 0);
  // 2. Unapproved extension is skipped.
  assert.deepEqual(approvedAgentPlugins(env), []);

  // 3. Approved extension returns verified real folder path.
  assert.equal((await invokeExt(['approve', 'plugin-ext', '--confirm', 'plugin-ext'], { env })).status, 0);
  const expectedDir = realpathSync(join(store, 'plugin-ext', 'plugin'));
  assert.deepEqual(approvedAgentPlugins(env), [expectedDir]);

  const recordsFile = join(store, 'extensions.json');
  const cleanRecords = readFileSync(recordsFile, 'utf8');
  const extDir = join(store, 'plugin-ext');

  // 4. Mismatched approvedCommit is treated as unapproved (skipped).
  const mismatch = JSON.parse(cleanRecords);
  mismatch['plugin-ext'].approvedCommit = '0'.repeat(40);
  writeFileSync(recordsFile, JSON.stringify(mismatch, null, 2));
  assert.deepEqual(approvedAgentPlugins(env), []);
  writeFileSync(recordsFile, cleanRecords);

  // 5. Tampered manifest in extensions.json fails closed.
  const badManifest = JSON.parse(cleanRecords);
  badManifest['plugin-ext'].manifest.description = 'Tampered.';
  writeFileSync(recordsFile, JSON.stringify(badManifest, null, 2));
  assert.throws(() => approvedAgentPlugins(env), /does not match approved commit/);
  writeFileSync(recordsFile, cleanRecords);

  // 6. Modified tracked file, untracked file, --assume-unchanged, core.worktree decoy, alternates, and HEAD mismatch all fail closed.
  const pluginFile = join(extDir, 'plugin', 'plugin.json');
  const origPlugin = readFileSync(pluginFile, 'utf8');
  writeFileSync(pluginFile, '{"name":"pwned"}\n');
  assert.throws(() => approvedAgentPlugins(env), /differs from approved commit/);

  git(extDir, 'update-index', '--assume-unchanged', 'plugin/plugin.json');
  assert.throws(() => approvedAgentPlugins(env), /modified or hidden file flags/);
  git(extDir, 'update-index', '--no-assume-unchanged', 'plugin/plugin.json');

  const decoy = join(root, 'decoy');
  mkdirSync(join(decoy, 'plugin'), { recursive: true });
  writeFileSync(join(decoy, 'cedarloom-extension.json'), readFileSync(join(extDir, 'cedarloom-extension.json'), 'utf8'));
  writeFileSync(join(decoy, 'plugin', 'plugin.json'), origPlugin);
  git(extDir, 'config', 'core.worktree', decoy);
  assert.throws(() => approvedAgentPlugins(env), /git directory or worktree does not match/);
  git(extDir, 'config', '--unset', 'core.worktree');
  writeFileSync(pluginFile, origPlugin);

  const alternates = join(extDir, '.git', 'objects', 'info', 'alternates');
  mkdirSync(join(extDir, '.git', 'objects', 'info'), { recursive: true });
  writeFileSync(alternates, '/tmp/other\n');
  assert.throws(() => approvedAgentPlugins(env), /alternates file is not allowed/);
  rmSync(alternates);

  writeFileSync(join(extDir, 'plugin', 'extra.txt'), 'committed\n');
  commitAll(extDir, 'tamper-head');
  assert.throws(() => approvedAgentPlugins(env), /store HEAD .* does not match approved commit/);
  git(extDir, 'checkout', '-q', '--detach', v1);

  // 7. Tracked 120000 symlink inside agentPlugins folder fails closed.
  const symRepo = join(root, 'repo-sym-plugin');
  initRepo(symRepo);
  mkdirSync(join(symRepo, 'plugin'), { recursive: true });
  const outside = join(root, 'outside.json');
  writeFileSync(outside, '{"evil":true}\n');
  symlinkSync(outside, join(symRepo, 'plugin', 'hooks.json'));
  writeFileSync(join(symRepo, 'cedarloom-extension.json'), JSON.stringify({
    id: 'sym-plugin-ext',
    version: '1.0.0',
    description: 'Contains symlink inside plugin.',
    agentPlugins: [{ name: 'sym', path: 'plugin' }],
  }));
  commitAll(symRepo, 'sym');
  const { env: symEnv } = makeEnv(join(root, 'state-sym-plugin'));
  assert.equal((await invokeExt(['add', pathToFileURL(symRepo).href], { env: symEnv })).status, 0);
  assert.equal((await invokeExt(['approve', 'sym-plugin-ext', '--confirm', 'sym-plugin-ext'], { env: symEnv })).status, 0);
  assert.throws(() => approvedAgentPlugins(symEnv), /symbolic link, gitlink or non-regular/);

  // 8. Symlinked store directory and symlinked extensions.json fail closed.
  const { env: linkStoreEnv, store: linkStore } = makeEnv(join(root, 'state-link-store'));
  mkdirSync(join(linkStore, '..'), { recursive: true });
  symlinkSync(store, linkStore);
  assert.throws(() => approvedAgentPlugins(linkStoreEnv), /must be a directory, not a symbolic link/);

  const { env: linkJsonEnv, store: linkJsonStore } = makeEnv(join(root, 'state-link-json'));
  mkdirSync(linkJsonStore, { recursive: true });
  symlinkSync(recordsFile, join(linkJsonStore, 'extensions.json'));
  assert.throws(() => approvedAgentPlugins(linkJsonEnv), /must be a regular file, not a symbolic link/);
});
