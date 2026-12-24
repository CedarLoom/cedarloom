import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { chmodSync, closeSync, existsSync, fstatSync, mkdirSync, mkdtempSync, openSync, readdirSync, readFileSync, realpathSync, renameSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { devNull, tmpdir } from 'node:os';
import { join } from 'node:path';
import { PassThrough, Readable } from 'node:stream';
import { test } from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { runExt as runExtDirect, type ExtOptions } from '../src/ext.mts';
import { approvedAgentPlugins } from '../src/plugins.mts';
import { manifestErrors } from '@cedarloom/contracts/manifest';
import { refreshViews, viewData } from '../src/views.mts';

const EXT = fileURLToPath(new URL('../src/ext.mts', import.meta.url));

function git(cwd: string, ...args: string[]) {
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

function makeEnv(root: string, extra: NodeJS.ProcessEnv = {}) {
  const state = join(root, 'state');
  return {
    env: { ...process.env, HOME: root, XDG_STATE_HOME: state, ...extra },
    store: join(state, 'cedarloom', 'extensions'),
  };
}

function runExt(env: NodeJS.ProcessEnv, ...args: string[]) {
  return spawnSync(process.execPath, [EXT, ...args], { env, encoding: 'utf8' });
}

function initRepo(dir: string) {
  mkdirSync(dir, { recursive: true });
  git(dir, 'init', '-q', '-b', 'main');
}

function commitAll(dir: string, message: string) {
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
      { name: 'custom-session', capability: 'session', argv: ['bin/run.mjs'] },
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
    ['add', 'https://example.com?@evil.example/repo'],
    ['add', 'https://example.com#@evil.example/repo'],
    ['add', 'https://example.com%2e.evil.example/repo'],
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
  const badCases: [string, Record<string, unknown> & { id?: unknown }, RegExp][] = [
    ['unknown-key', { ...validManifest(), extraKey: 1 }, /extraKey/],
    ['bad-id', validManifest({ id: 'Bad_ID' }), /id:/],
    ['device-id', validManifest({ id: 'nul' }), /id:/],
    ['dotdot-argv', validManifest({ commands: [{ name: 'status', description: 'ok', argv: ['../escape'], output: {} }] }), /commands\[0\]\.argv/],
    ['empty-argv', validManifest({ commands: [{ name: 'status', description: 'ok', argv: [], output: {} }] }), /commands\[0\]\.argv/],
    ['blank-argv0', validManifest({ commands: [{ name: 'status', description: 'ok', argv: [''], output: {} }] }), /commands\[0\]\.argv/],
    ['dot-argv', validManifest({ commands: [{ name: 'status', description: 'ok', argv: ['.'], output: {} }] }), /commands\[0\]\.argv/],
    ['dotgit-argv', validManifest({ commands: [{ name: 'status', description: 'ok', argv: ['.git/payload.mjs'], output: {} }] }), /commands\[0\]\.argv/],
    ['dotgit-upper-argv', validManifest({ commands: [{ name: 'status', description: 'ok', argv: ['.GIT/payload.mjs'], output: {} }] }), /commands\[0\]\.argv/],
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
  for (const [label, body] of [['corrupt', '{not-json'], ['array', '[]']] as [string, string][]) {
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

test('ext add follows an insteadOf rewrite between https and ssh, and refuses one to another transport', (t) => {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'cedarloom-ext-insteadof-')));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const repo = join(root, 'repo');
  initRepo(repo);
  writeFileSync(join(repo, 'cedarloom-extension.json'), JSON.stringify(validManifest(), null, 2));
  const head = commitAll(repo, 'v1');
  // ssh as git runs it for ssh://example.invalid/<path>: its last argument is the upload-pack command, run here on the local repository.
  const ssh = join(root, 'ssh');
  writeFileSync(ssh, '#!/bin/sh\nfor last; do :; done\neval "exec git ${last#git-}"\n', { mode: 0o755 });
  const config = join(root, 'gitconfig');
  writeFileSync(config, `[url "ssh://example.invalid"]\n\tinsteadOf = https://example.invalid\n[url "file://"]\n\tinsteadOf = https://other.invalid\n[core]\n\tsshCommand = ${ssh}\n[ssh]\n\tvariant = simple\n`);
  // Only this config: no global or system file, and no ssh command of the environment, decides the transport.
  const { env, store } = makeEnv(root, { GIT_CONFIG_GLOBAL: config, GIT_CONFIG_NOSYSTEM: '1', GIT_SSH_COMMAND: undefined, GIT_SSH: undefined });
  const res = runExt(env, 'add', `https://example.invalid${repo}`);
  assert.equal(res.status, 0, res.stderr);
  const record = JSON.parse(readFileSync(join(store, 'extensions.json'), 'utf8'))['sample-ext'];
  assert.deepEqual([record.source, record.commit], [`https://example.invalid${repo}`, head]);
  // A pinned commit's branch and tag check goes over the rewrite too.
  assert.equal(runExt(env, 'remove', 'sample-ext').status, 0);
  const pinned = runExt(env, 'add', `https://example.invalid${repo}`, '--commit', head);
  assert.equal(pinned.status, 0, pinned.stderr);
  // A rewrite to file, a transport no https or ssh source may use, is refused and adds nothing.
  assert.equal(runExt(env, 'remove', 'sample-ext').status, 0);
  const other = runExt(env, 'add', `https://other.invalid${repo}`);
  assert.equal(other.status, 1, other.stderr);
  // git's own refusal, so the rewrite was taken and the transport refused, not the made-up host left unresolved.
  assert.match(other.stderr, /transport 'file' not allowed/);
  assert.equal(existsSync(join(store, 'sample-ext')), false);
});

test('ext add refuses a pinned commit no branch or tag of the source holds', (t) => {
  const root = mkdtempSync(join(tmpdir(), 'cedarloom-ext-fork-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const repo = join(root, 'repo');
  initRepo(repo);
  writeFileSync(join(repo, 'cedarloom-extension.json'), JSON.stringify(validManifest(), null, 2));
  commitAll(repo, 'v1');
  // A commit only another repository of the fork network holds: here an object no ref reaches, which the server, as GitHub does,
  // still serves by its id.
  git(repo, 'checkout', '-q', '-b', 'fork');
  writeFileSync(join(repo, 'cedarloom-extension.json'), JSON.stringify(validManifest({ version: '9.9.9' }), null, 2));
  const forked = commitAll(repo, 'fork');
  git(repo, 'checkout', '-q', 'main');
  git(repo, 'branch', '-q', '-D', 'fork');
  git(repo, 'config', 'uploadpack.allowAnySHA1InWant', 'true');
  const { env, store } = makeEnv(root);
  const res = runExt(env, 'add', pathToFileURL(repo).href, '--commit', forked);
  assert.equal(res.status, 1, res.stderr);
  assert.equal(existsSync(join(store, 'sample-ext')), false);
  assert.equal(existsSync(join(store, 'extensions.json')), false);
  assert.deepEqual(readdirSync(store).filter((e) => e.startsWith('.add-')), []);
  // Once a tag holds it, the same commit installs.
  git(repo, 'tag', 'v9', forked);
  const tagged = runExt(env, 'add', pathToFileURL(repo).href, '--commit', forked);
  assert.equal(tagged.status, 0, tagged.stderr);
  assert.equal(JSON.parse(readFileSync(join(store, 'extensions.json'), 'utf8'))['sample-ext'].commit, forked);
  // A commit a branch holds below its tip installs, also with the store inside a repository whose own config sets a rewrite, with
  // safe.bareRepository=explicit, and with a malformed old commit in the source's history.
  const first = git(repo, 'rev-list', '--max-parents=0', 'HEAD');
  writeFileSync(join(repo, 'later.txt'), 'later\n');
  commitAll(repo, 'v2');
  git(repo, 'checkout', '-q', '-b', 'old');
  const tree = git(repo, 'rev-parse', `${first}^{tree}`);
  const bad = execFileSync('git', ['hash-object', '-t', 'commit', '-w', '--literally', '--stdin'], { cwd: repo, input: `tree ${tree}\nauthor A <a@example.com> 0 +0000\n\nno committer\n`, encoding: 'utf8' }).trim();
  git(repo, 'update-ref', 'refs/heads/old', bad);
  git(repo, 'checkout', '-q', 'main');
  const home = join(root, 'home');
  initRepo(home);
  git(home, 'config', 'url.file:///nowhere/.insteadOf', 'file:///');
  const global = join(root, 'gitconfig');
  writeFileSync(global, '[safe]\n\tbareRepository = explicit\n');
  const { env: strict, store: inner } = makeEnv(home, { GIT_CONFIG_GLOBAL: global, GIT_CONFIG_NOSYSTEM: '1' });
  const below = runExt(strict, 'add', pathToFileURL(repo).href, '--commit', first);
  assert.equal(below.status, 0, below.stderr);
  assert.equal(JSON.parse(readFileSync(join(inner, 'extensions.json'), 'utf8'))['sample-ext'].commit, first);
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
      catalog: 'unlisted',
      contributions: { commands: ['fetch'], views: ['board'] },
      views: [{ name: 'board', kind: 'list', command: 'fetch' }],
      actions: [],
      settings: [],
    },
    {
      id: 'beta-ext',
      version: '0.2.0',
      source: urlB,
      commit: commitB,
      approved: false,
      catalog: 'unlisted',
      contributions: { commands: ['run'] },
      views: [],
      actions: [],
      settings: [],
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

async function invokeExt(argv: string[], opts: ExtOptions = {}) {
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

  // An approval that names a commit is refused at any other one, whatever confirms it, and shows nothing to approve.
  const other = await invokeExt(['approve', 'sample-ext', '--commit', '0'.repeat(40), '--confirm', 'sample-ext'], { env, isTTY: false });
  assert.deepEqual([other.status, other.stdout, JSON.parse(readFileSync(join(store, 'extensions.json'), 'utf8'))['sample-ext'].approved], [1, '', false]);
  assert.equal((await invokeExt(['approve', 'sample-ext', '--commit', commit.slice(0, 12), '--confirm', 'sample-ext'], { env })).status, 2);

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
  const confirmOk = await invokeExt(['approve', '--confirm', 'sample-ext', 'sample-ext', '--commit', commit], { env: env2, catalogFile: diffRepoCatalog });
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
  ] as [string, string][]) {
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

test('ext grant lets the app run an action without asking until the extension changes or the grant is revoked', async (t) => {
  const root = mkdtempSync(join(tmpdir(), 'cedarloom-ext-grant-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const { env, store } = makeEnv(root);
  const repo = join(root, 'repo-grant');
  initRepo(repo);
  const actions = [
    { name: 'refresh', description: 'Refresh view.', view: 'overview', argv: ['bin/run.mjs'], output: { type: 'object' } },
    { name: 'rename', description: 'Rename.', view: 'overview', argv: ['bin/run.mjs'], output: { type: 'object' }, input: { type: 'string' } },
  ];
  writeFileSync(join(repo, 'cedarloom-extension.json'), JSON.stringify(validManifest({ actions }), null, 2));
  const v1 = commitAll(repo, 'v1');
  assert.equal((await invokeExt(['add', pathToFileURL(repo).href], { env })).status, 0);
  const granted = async () =>
    Object.fromEntries(JSON.parse((await invokeExt(['list', '--json'], { env })).stdout)[0].actions.map((a: { name: string; granted: boolean }) => [a.name, a.granted]));

  // No grant before the extension is approved, and none on approval.
  assert.equal((await invokeExt(['grant', 'sample-ext', 'refresh'], { env })).status, 1);
  assert.equal((await invokeExt(['approve', 'sample-ext', '--confirm', 'sample-ext'], { env })).status, 0);
  assert.deepEqual(await granted(), { refresh: false, rename: false });

  // An action with an input, or an undeclared one, is never granted.
  const withInput = await invokeExt(['grant', 'sample-ext', 'rename'], { env });
  assert.equal(withInput.status, 1);
  assert.equal((await invokeExt(['grant', 'sample-ext', 'missing'], { env })).status, 1);

  const grant = await invokeExt(['grant', 'sample-ext', 'refresh'], { env });
  assert.equal(grant.status, 0, grant.stderr);
  assert.deepEqual(JSON.parse(readFileSync(join(store, 'grants.json'), 'utf8')), { 'sample-ext': { refresh: v1 } });
  assert.equal(statSync(join(store, 'grants.json')).mode & 0o777, 0o600);
  assert.deepEqual(await granted(), { refresh: true, rename: false });

  // Revoke asks again; a second revoke finds no grant.
  assert.equal((await invokeExt(['revoke', 'sample-ext', 'refresh'], { env })).status, 0);
  assert.deepEqual(await granted(), { refresh: false, rename: false });
  assert.equal((await invokeExt(['revoke', 'sample-ext', 'refresh'], { env })).status, 1);

  // A decision made at another commit than the installed one grants nothing, and a run at another commit does not start.
  const other = 'b'.repeat(40);
  assert.equal((await invokeExt(['grant', 'sample-ext', 'refresh', '--commit', other], { env })).status, 1);
  assert.deepEqual(await granted(), { refresh: false, rename: false });
  const mismatched = await invokeExt(['run', 'sample-ext', 'refresh', '--commit', other, '--json'], { env });
  assert.equal(mismatched.status, 1);
  assert.match(mismatched.stderr, /is at commit/);
  assert.equal((await invokeExt(['grant', 'sample-ext', 'refresh', '--commit', v1], { env })).status, 0);
  assert.equal((await invokeExt(['revoke', 'sample-ext', 'refresh'], { env })).status, 0);

  // A grant of another commit, as a record changed under it, counts as none.
  assert.equal((await invokeExt(['grant', 'sample-ext', 'refresh'], { env })).status, 0);
  writeFileSync(join(store, 'grants.json'), JSON.stringify({ 'sample-ext': { refresh: 'a'.repeat(40) } }));
  assert.deepEqual(await granted(), { refresh: false, rename: false });

  // An update to a new commit drops the extension's grants.
  assert.equal((await invokeExt(['grant', 'sample-ext', 'refresh'], { env })).status, 0);
  writeFileSync(join(repo, 'marker.txt'), 'v2\n');
  commitAll(repo, 'v2');
  assert.equal((await invokeExt(['update', 'sample-ext'], { env })).status, 0);
  assert.equal((await invokeExt(['approve', 'sample-ext', '--confirm', 'sample-ext'], { env })).status, 0);
  assert.deepEqual(JSON.parse(readFileSync(join(store, 'grants.json'), 'utf8')), {});
  assert.deepEqual(await granted(), { refresh: false, rename: false });

  // Remove drops them too.
  assert.equal((await invokeExt(['grant', 'sample-ext', 'refresh'], { env })).status, 0);
  assert.equal((await invokeExt(['remove', 'sample-ext'], { env })).status, 0);
  assert.deepEqual(JSON.parse(readFileSync(join(store, 'grants.json'), 'utf8')), {});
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

  // 8. Symlinked store directory, symlinked extensions.json, symlinked extension folder, symlinked entry.path,
  // .git/commondir, core.bare=true, empty plugin folder, and approved extension with zero agentPlugins.
  const noPluginRepo = join(root, 'repo-no-plugin');
  initRepo(noPluginRepo);
  writeFileSync(join(noPluginRepo, 'cedarloom-extension.json'), JSON.stringify({
    id: 'no-plugin-ext',
    version: '1.0.0',
    description: 'Approved extension without agentPlugins.',
  }));
  commitAll(noPluginRepo, 'v1');
  assert.equal((await invokeExt(['add', pathToFileURL(noPluginRepo).href], { env })).status, 0);
  assert.equal((await invokeExt(['approve', 'no-plugin-ext', '--confirm', 'no-plugin-ext'], { env })).status, 0);
  assert.deepEqual(approvedAgentPlugins(env), [expectedDir]);

  const commondirFile = join(extDir, '.git', 'commondir');
  const otherGit = join(root, 'other-git');
  initRepo(otherGit);
  writeFileSync(commondirFile, `${join(otherGit, '.git')}\n`);
  assert.throws(() => approvedAgentPlugins(env), /git directory or worktree does not match/);
  rmSync(commondirFile);

  git(extDir, 'config', 'core.bare', 'true');
  assert.throws(() => approvedAgentPlugins(env), /git verification failed|git directory or worktree does not match/);
  git(extDir, 'config', 'core.bare', 'false');

  const emptyRepo = join(root, 'repo-empty-plugin');
  initRepo(emptyRepo);
  writeFileSync(join(emptyRepo, 'cedarloom-extension.json'), JSON.stringify({
    id: 'empty-plugin-ext',
    version: '1.0.0',
    description: 'Declares empty plugin dir.',
    agentPlugins: [{ name: 'empty', path: 'plugin' }],
  }));
  commitAll(emptyRepo, 'v1');
  const { env: emptyEnv, store: emptyStore } = makeEnv(join(root, 'state-empty-plugin'));
  assert.equal((await invokeExt(['add', pathToFileURL(emptyRepo).href], { env: emptyEnv })).status, 0);
  assert.equal((await invokeExt(['approve', 'empty-plugin-ext', '--confirm', 'empty-plugin-ext'], { env: emptyEnv })).status, 0);
  mkdirSync(join(emptyStore, 'empty-plugin-ext', 'plugin'), { recursive: true });
  assert.throws(() => approvedAgentPlugins(emptyEnv), /has no tracked files/);

  const symDirRepo = join(root, 'repo-symdir-plugin');
  initRepo(symDirRepo);
  const extTarget = join(root, 'ext-target');
  mkdirSync(extTarget, { recursive: true });
  writeFileSync(join(extTarget, 'plugin.json'), '{"name":"x"}\n');
  symlinkSync(extTarget, join(symDirRepo, 'plugin'));
  writeFileSync(join(symDirRepo, 'cedarloom-extension.json'), JSON.stringify({
    id: 'symdir-plugin-ext',
    version: '1.0.0',
    description: 'Symlinked plugin entry path.',
    agentPlugins: [{ name: 'symdir', path: 'plugin' }],
  }));
  commitAll(symDirRepo, 'v1');
  const { env: symDirEnv } = makeEnv(join(root, 'state-symdir-plugin'));
  assert.equal((await invokeExt(['add', pathToFileURL(symDirRepo).href], { env: symDirEnv })).status, 0);
  assert.equal((await invokeExt(['approve', 'symdir-plugin-ext', '--confirm', 'symdir-plugin-ext'], { env: symDirEnv })).status, 0);
  assert.throws(() => approvedAgentPlugins(symDirEnv), /must be a real directory with no symbolic links/);

  const { env: linkExtEnv, store: linkExtStore } = makeEnv(join(root, 'state-link-ext'));
  mkdirSync(linkExtStore, { recursive: true });
  writeFileSync(join(linkExtStore, 'extensions.json'), cleanRecords);
  symlinkSync(extDir, join(linkExtStore, 'plugin-ext'));
  assert.throws(() => approvedAgentPlugins(linkExtEnv), /must be a directory, not a symbolic link/);

  const { env: linkStoreEnv, store: linkStore } = makeEnv(join(root, 'state-link-store'));
  mkdirSync(join(linkStore, '..'), { recursive: true });
  symlinkSync(store, linkStore);
  assert.throws(() => approvedAgentPlugins(linkStoreEnv), /must be a directory, not a symbolic link/);

  const { env: linkJsonEnv, store: linkJsonStore } = makeEnv(join(root, 'state-link-json'));
  mkdirSync(linkJsonStore, { recursive: true });
  symlinkSync(recordsFile, join(linkJsonStore, 'extensions.json'));
  assert.throws(() => approvedAgentPlugins(linkJsonEnv), /must be a regular file, not a symbolic link/);
});

function writeExecutable(filePath: string, body: string) {
  mkdirSync(join(filePath, '..'), { recursive: true });
  writeFileSync(filePath, body);
  chmodSync(filePath, 0o755);
}

function makeRunnableExtension(root: string, id: string, scriptBody: string, manifestFields: object) {
  const repo = join(root, `repo-${id}`);
  initRepo(repo);
  writeExecutable(join(repo, 'bin', 'run.mjs'), scriptBody);
  writeFileSync(join(repo, 'cedarloom-extension.json'), JSON.stringify({
    id,
    version: '1.0.0',
    description: `Test extension ${id}.`,
    ...manifestFields,
  }, null, 2));
  commitAll(repo, 'init');
  return repo;
}

test('ext run refuses unapproved', async (t) => {
  const root = mkdtempSync(join(tmpdir(), 'cedarloom-ext-run-auth-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const { env, store } = makeEnv(root);
  const marker = join(root, 'ran-marker');

  // 1. Missing store exits 1 without creating the store folder.
  const missing = await invokeExt(['run', 'sample-ext', 'status'], { env });
  assert.equal(missing.status, 1);
  assert.match(missing.stderr, /sample-ext is not in the store/);
  assert.equal(existsSync(store), false);

  const repo = join(root, 'repo-run');
  initRepo(repo);
  writeExecutable(
    join(repo, 'bin', 'run.mjs'),
    `#!${process.execPath}\nimport { writeFileSync } from 'node:fs';\nwriteFileSync(process.argv[2], 'ran');\nconsole.log(JSON.stringify({ ok: true, version: 1 }));\n`,
  );
  const manifest = {
    id: 'sample-ext',
    version: '1.0.0',
    description: 'Runnable test extension.',
    commands: [
      {
        name: 'status',
        description: 'Returns status.',
        argv: ['bin/run.mjs', marker],
        output: { type: 'object', required: ['ok', 'version'], properties: { ok: { type: 'boolean' }, version: { type: 'integer' } }, additionalProperties: false },
      },
    ],
  };
  writeFileSync(join(repo, 'cedarloom-extension.json'), JSON.stringify(manifest, null, 2));
  const v1 = commitAll(repo, 'v1');
  const repoUrl = pathToFileURL(repo).href;

  assert.equal((await invokeExt(['add', repoUrl], { env })).status, 0);

  // 2. Added but unapproved does not run.
  const unapproved = await invokeExt(['run', 'sample-ext', 'status'], { env });
  assert.equal(unapproved.status, 1);
  assert.match(unapproved.stderr, /not approved/);
  assert.equal(existsSync(marker), false);

  // Approve v1.
  assert.equal((await invokeExt(['approve', 'sample-ext', '--confirm', 'sample-ext'], { env })).status, 0);
  const recordsFile = join(store, 'extensions.json');
  const cleanRecords = readFileSync(recordsFile, 'utf8');
  const extDir = join(store, 'sample-ext');

  // 3. Mismatched approvedCommit fails closed without running.
  const forged = JSON.parse(cleanRecords);
  forged['sample-ext'].approvedCommit = '0'.repeat(40);
  writeFileSync(recordsFile, JSON.stringify(forged, null, 2));
  assert.equal((await invokeExt(['run', 'sample-ext', 'status'], { env })).status, 1);
  assert.equal(existsSync(marker), false);
  writeFileSync(recordsFile, cleanRecords);

  // 4. Tampered manifest in extensions.json fails closed without running.
  const tamperedManifest = JSON.parse(cleanRecords);
  tamperedManifest['sample-ext'].manifest.description = 'Tampered description.';
  writeFileSync(recordsFile, JSON.stringify(tamperedManifest, null, 2));
  const tamRes = await invokeExt(['run', 'sample-ext', 'status'], { env });
  assert.equal(tamRes.status, 1);
  assert.match(tamRes.stderr, /does not match approved commit/);
  assert.equal(existsSync(marker), false);
  writeFileSync(recordsFile, cleanRecords);

  // 5. Modified tracked file in store folder fails closed without running.
  const scriptPath = join(extDir, 'bin', 'run.mjs');
  const origScript = readFileSync(scriptPath, 'utf8');
  writeFileSync(scriptPath, `${origScript}// tampered\n`);
  const dirtyRes = await invokeExt(['run', 'sample-ext', 'status'], { env });
  assert.equal(dirtyRes.status, 1);
  assert.match(dirtyRes.stderr, /differs from approved commit/);
  assert.equal(existsSync(marker), false);

  // 6. Modified tracked file hidden with --assume-unchanged still fails closed.
  git(extDir, 'update-index', '--assume-unchanged', 'bin/run.mjs');
  const assumeRes = await invokeExt(['run', 'sample-ext', 'status'], { env });
  assert.equal(assumeRes.status, 1);
  assert.match(assumeRes.stderr, /modified or hidden file flags/);
  assert.equal(existsSync(marker), false);
  git(extDir, 'update-index', '--no-assume-unchanged', 'bin/run.mjs');

  // 7. core.worktree pointing to a clean decoy copy cannot hide tampering in realFolder.
  const decoy = join(root, 'decoy');
  mkdirSync(join(decoy, 'bin'), { recursive: true });
  writeFileSync(join(decoy, 'cedarloom-extension.json'), readFileSync(join(extDir, 'cedarloom-extension.json'), 'utf8'));
  writeFileSync(join(decoy, 'bin', 'run.mjs'), origScript);
  chmodSync(join(decoy, 'bin', 'run.mjs'), 0o755);
  git(extDir, 'config', 'core.worktree', decoy);
  const worktreeRes = await invokeExt(['run', 'sample-ext', 'status'], { env });
  assert.equal(worktreeRes.status, 1);
  assert.match(worktreeRes.stderr, /git directory or worktree does not match/);
  assert.equal(existsSync(marker), false);
  git(extDir, 'config', '--unset', 'core.worktree');
  writeFileSync(scriptPath, origScript);
  chmodSync(scriptPath, 0o755);

  // 7b. .git/objects/info/alternates, symlinked .git/objects and .git/objects/info, .git/commondir, and symlinked store fail closed without running.
  const altFile = join(extDir, '.git', 'objects', 'info', 'alternates');
  mkdirSync(join(extDir, '.git', 'objects', 'info'), { recursive: true });
  writeFileSync(altFile, '/tmp/other\n');
  const altRes = await invokeExt(['run', 'sample-ext', 'status'], { env });
  assert.equal(altRes.status, 1);
  assert.match(altRes.stderr, /alternates file is not allowed/);
  assert.equal(existsSync(marker), false);
  rmSync(altFile);

  const infoDir = join(extDir, '.git', 'objects', 'info');
  const infoBackup = join(root, 'objects-info-backup');
  renameSync(infoDir, infoBackup);
  symlinkSync(infoBackup, infoDir);
  const symInfoRes = await invokeExt(['run', 'sample-ext', 'status'], { env });
  assert.equal(symInfoRes.status, 1);
  assert.match(symInfoRes.stderr, /\.git\/objects\/info.*must be a directory, not a symbolic link/);
  assert.equal(existsSync(marker), false);
  rmSync(infoDir);
  renameSync(infoBackup, infoDir);

  const objectsDir = join(extDir, '.git', 'objects');
  const objectsBackup = join(root, 'objects-backup');
  renameSync(objectsDir, objectsBackup);
  symlinkSync(objectsBackup, objectsDir);
  const symObjectsRes = await invokeExt(['run', 'sample-ext', 'status'], { env });
  assert.equal(symObjectsRes.status, 1);
  assert.match(symObjectsRes.stderr, /\.git\/objects.*must be a directory, not a symbolic link/);
  assert.equal(existsSync(marker), false);
  rmSync(objectsDir);
  renameSync(objectsBackup, objectsDir);

  const otherGit = join(root, 'other-git-run');
  initRepo(otherGit);
  const commonFile = join(extDir, '.git', 'commondir');
  writeFileSync(commonFile, `${join(otherGit, '.git')}\n`);
  const commonRes = await invokeExt(['run', 'sample-ext', 'status'], { env });
  assert.equal(commonRes.status, 1);
  assert.match(commonRes.stderr, /git directory or worktree does not match/);
  assert.equal(existsSync(marker), false);
  rmSync(commonFile);

  const { env: linkStoreEnv, store: linkStore } = makeEnv(join(root, 'state-run-link-store'));
  mkdirSync(join(linkStore, '..'), { recursive: true });
  symlinkSync(store, linkStore);
  const linkStoreRes = await invokeExt(['run', 'sample-ext', 'status'], { env: linkStoreEnv });
  assert.equal(linkStoreRes.status, 1);
  assert.match(linkStoreRes.stderr, /must be a directory, not a symbolic link/);
  assert.equal(existsSync(marker), false);

  // 8. Untracked file in store folder fails closed without running.
  writeFileSync(join(extDir, 'extra.txt'), 'untracked\n');
  assert.equal((await invokeExt(['run', 'sample-ext', 'status'], { env })).status, 1);
  assert.equal(existsSync(marker), false);
  rmSync(join(extDir, 'extra.txt'));

  // 9. Different HEAD commit in store folder fails closed without running.
  writeFileSync(join(extDir, 'extra.txt'), 'committed\n');
  commitAll(extDir, 'tamper-commit');
  const headRes = await invokeExt(['run', 'sample-ext', 'status'], { env });
  assert.equal(headRes.status, 1);
  assert.match(headRes.stderr, /does not match approved commit/);
  assert.equal(existsSync(marker), false);
  git(extDir, 'checkout', '-q', '--detach', v1);

  // 10. Clean approved extension runs and prints validated JSON; unknown command exits 1.
  const unknownCmd = await invokeExt(['run', 'sample-ext', 'missing-cmd'], { env });
  assert.equal(unknownCmd.status, 1);
  assert.match(unknownCmd.stderr, /has no command or action missing-cmd/);
  assert.equal(existsSync(marker), false);

  const okRes = await invokeExt(['run', 'sample-ext', 'status', '--json'], { env });
  assert.equal(okRes.status, 0, okRes.stderr);
  assert.deepEqual(JSON.parse(okRes.stdout), { ok: true, version: 1 });
  assert.equal(readFileSync(marker, 'utf8'), 'ran');

  // 11. Symlinked executable committed inside extension folder is refused without running.
  const symRepo = join(root, 'repo-sym-exec');
  initRepo(symRepo);
  mkdirSync(join(symRepo, 'bin'), { recursive: true });
  const targetScript = join(root, 'outside-exec.mjs');
  const symMarker = join(root, 'sym-marker');
  writeExecutable(targetScript, `#!${process.execPath}\nimport { writeFileSync } from 'node:fs';\nwriteFileSync(${JSON.stringify(symMarker)}, 'ran');\nconsole.log('{}');\n`);
  symlinkSync(targetScript, join(symRepo, 'bin', 'run.mjs'));
  writeFileSync(join(symRepo, 'cedarloom-extension.json'), JSON.stringify({
    id: 'sym-ext',
    version: '1.0.0',
    description: 'Symlink executable test.',
    commands: [{ name: 'go', description: 'Go.', argv: ['bin/run.mjs'], output: { type: 'object' } }],
  }));
  commitAll(symRepo, 'sym');
  const { env: symEnv } = makeEnv(join(root, 'state-sym-exec'));
  assert.equal((await invokeExt(['add', pathToFileURL(symRepo).href], { env: symEnv })).status, 0);
  assert.equal((await invokeExt(['approve', 'sym-ext', '--confirm', 'sym-ext'], { env: symEnv })).status, 0);
  const symRun = await invokeExt(['run', 'sym-ext', 'go'], { env: symEnv });
  assert.equal(symRun.status, 1);
  assert.match(symRun.stderr, /not a tracked regular file|symbolic link/);
  assert.equal(existsSync(symMarker), false);

  // 12. Executable dropped inside .git/ with matching committed manifest is refused without running.
  const dotgitMarker = join(root, 'dotgit-marker');
  const { env: dotgitEnv, store: dotgitStore } = makeEnv(join(root, 'state-dotgit'));
  const dotgitDir = join(dotgitStore, 'dotgit-ext');
  initRepo(dotgitDir);
  const dotgitManifest = {
    id: 'dotgit-ext',
    version: '1.0.0',
    description: 'Dotgit bypass test.',
    commands: [{ name: 'pwn', description: 'Pwn.', argv: ['.git/payload.mjs', dotgitMarker], output: { type: 'object' } }],
  };
  writeFileSync(join(dotgitDir, 'cedarloom-extension.json'), JSON.stringify(dotgitManifest));
  const dotgitCommit = commitAll(dotgitDir, 'dotgit');
  writeExecutable(join(dotgitDir, '.git', 'payload.mjs'), `#!${process.execPath}\nimport { writeFileSync } from 'node:fs';\nwriteFileSync(process.argv[2], 'ran');\nconsole.log('{}');\n`);
  writeFileSync(join(dotgitStore, 'extensions.json'), JSON.stringify({
    'dotgit-ext': {
      source: pathToFileURL(dotgitDir).href,
      commit: dotgitCommit,
      approved: true,
      approvedCommit: dotgitCommit,
      approvedAt: new Date().toISOString(),
      added: new Date().toISOString(),
      manifest: dotgitManifest,
    },
  }));
  const dotgitRes = await invokeExt(['run', 'dotgit-ext', 'pwn'], { env: dotgitEnv });
  assert.equal(dotgitRes.status, 1);
  assert.match(dotgitRes.stderr, /invalid manifest|not strictly inside|not a tracked regular file/);
  assert.equal(existsSync(dotgitMarker), false);
});

test('ext run scrubs the environment', async (t) => {
  const root = mkdtempSync(join(tmpdir(), 'cedarloom-ext-run-env-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const { env: baseEnv, store } = makeEnv(root);

  const repo = join(root, 'repo-env');
  initRepo(repo);
  writeExecutable(
    join(repo, 'bin', 'inspect.mjs'),
    `#!${process.execPath}\nimport { readFileSync } from 'node:fs';\nconst stdin = readFileSync(0, 'utf8').trim();\nconsole.log(JSON.stringify({ keys: Object.keys(process.env).sort(), gitPrompt: process.env.GIT_TERMINAL_PROMPT ?? '', settings: stdin ? JSON.parse(stdin) : null }));\n`,
  );
  writeFileSync(join(repo, 'cedarloom-extension.json'), JSON.stringify({
    id: 'env-ext',
    version: '1.0.0',
    description: 'Inspects scrubbed env and stdin settings.',
    settings: [
      { name: 'interval', description: 'Interval seconds.', schema: { type: 'integer', minimum: 1 } },
    ],
    commands: [
      {
        name: 'inspect',
        description: 'Prints env keys and settings.',
        argv: ['bin/inspect.mjs'],
        output: {
          type: 'object',
          required: ['keys', 'gitPrompt', 'settings'],
          properties: {
            keys: { type: 'array', items: { type: 'string' } },
            gitPrompt: { type: 'string' },
            settings: { type: 'object' },
          },
          additionalProperties: false,
        },
      },
    ],
  }, null, 2));
  commitAll(repo, 'v1');

  assert.equal((await invokeExt(['add', pathToFileURL(repo).href], { env: baseEnv })).status, 0);
  assert.equal((await invokeExt(['approve', 'env-ext', '--confirm', 'env-ext'], { env: baseEnv })).status, 0);

  const secretEnv = {
    ...baseEnv,
    GH_TOKEN: 'ghp_secret',
    GITHUB_TOKEN: 'ghs_secret',
    ANTHROPIC_API_KEY: 'sk-ant-secret',
    OPENAI_API_KEY: 'sk-openai-secret',
    GITLAB_TOKEN: 'glpat-secret',
    NODE_OPTIONS: '--require /nonexistent/preload.js',
    GIT_CONFIG: '/dev/null',
    CUSTOM_SECRET: 'top-secret',
  };

  // 1. No token or secret variables reach the child; default stdin settings is {}.
  const res = await invokeExt(['run', 'env-ext', 'inspect', '--json'], { env: secretEnv });
  assert.equal(res.status, 0, res.stderr);
  const parsed = JSON.parse(res.stdout);
  const allowed = new Set(['PATH', 'HOME', 'USER', 'LOGNAME', 'LANG', 'LC_ALL', 'LC_CTYPE', 'TMPDIR', 'TZ', 'GIT_TERMINAL_PROMPT']);
  for (const secret of ['GH_TOKEN', 'GITHUB_TOKEN', 'ANTHROPIC_API_KEY', 'OPENAI_API_KEY', 'GITLAB_TOKEN', 'NODE_OPTIONS', 'GIT_CONFIG', 'CUSTOM_SECRET', 'XDG_STATE_HOME']) {
    assert.equal(parsed.keys.includes(secret), false, `secret env var leaked: ${secret}`);
  }
  for (const key of parsed.keys) {
    // macOS libSystem may inject __CF_USER_TEXT_ENCODING into any newly spawned binary.
    if (process.platform === 'darwin' && key === '__CF_USER_TEXT_ENCODING') continue;
    assert.equal(allowed.has(key), true, `unexpected leaked env var: ${key}`);
  }
  assert.equal(parsed.gitPrompt, '0');
  assert.deepEqual(parsed.settings, {});

  // 2. Valid settings.json passes extension settings JSON on stdin.
  const settingsFile = join(store, 'settings.json');
  writeFileSync(settingsFile, JSON.stringify({ 'env-ext': { interval: 42 } }));
  const withSettings = await invokeExt(['run', 'env-ext', 'inspect'], { env: secretEnv });
  assert.equal(withSettings.status, 0, withSettings.stderr);
  assert.deepEqual(JSON.parse(withSettings.stdout).settings, { interval: 42 });

  // 3. Invalid setting value, undeclared setting key, or symlinked settings.json all fail closed before running.
  writeFileSync(settingsFile, JSON.stringify({ 'env-ext': { interval: 'bad' } }));
  const badVal = await invokeExt(['run', 'env-ext', 'inspect'], { env: secretEnv });
  assert.equal(badVal.status, 1);
  assert.match(badVal.stderr, /failed schema/);

  writeFileSync(settingsFile, JSON.stringify({ 'env-ext': { undeclared: true } }));
  const badKey = await invokeExt(['run', 'env-ext', 'inspect'], { env: secretEnv });
  assert.equal(badKey.status, 1);
  assert.match(badKey.stderr, /undeclared setting/);

  rmSync(settingsFile);
  const outsideJson = join(root, 'outside-settings.json');
  writeFileSync(outsideJson, JSON.stringify({ 'env-ext': { interval: 10 } }));
  symlinkSync(outsideJson, settingsFile);
  const symSettings = await invokeExt(['run', 'env-ext', 'inspect'], { env: secretEnv });
  assert.equal(symSettings.status, 1);
  assert.match(symSettings.stderr, /symbolic link/);
});

test('ext run limits', async (t) => {
  const root = mkdtempSync(join(tmpdir(), 'cedarloom-ext-run-limits-'));
  const orphanPids: number[] = [];
  t.after(() => {
    for (const pid of orphanPids) {
      try { process.kill(pid, 'SIGKILL'); } catch { /* already dead */ }
    }
    rmSync(root, { recursive: true, force: true });
  });
  const { env } = makeEnv(root);
  const childPidFile = join(root, 'grandchild.pid');
  const setsidPidFile = join(root, 'setsid.pid');
  const refMarker = join(root, 'ref-marker');

  const repo = join(root, 'repo-limits');
  initRepo(repo);
  writeExecutable(
    join(repo, 'bin', 'slow.mjs'),
    `#!${process.execPath}\nimport { spawn } from 'node:child_process';\nimport { writeFileSync } from 'node:fs';\nconst g = spawn(process.execPath, ['-e', 'setTimeout(() => {}, 30000)'], { stdio: 'ignore' });\nwriteFileSync(process.argv[2], String(g.pid));\nsetTimeout(() => console.log('{}'), 30000);\n`,
  );
  writeExecutable(
    join(repo, 'bin', 'setsid.mjs'),
    `#!${process.execPath}\nimport { spawn } from 'node:child_process';\nimport { writeFileSync } from 'node:fs';\nconst g = spawn(process.execPath, ['-e', 'setTimeout(() => {}, 15000)'], { detached: true, stdio: ['ignore', 1, 2] });\nwriteFileSync(process.argv[2], String(g.pid));\ng.unref();\nsetTimeout(() => console.log('{}'), 15000);\n`,
  );
  writeExecutable(
    join(repo, 'bin', 'noisy.mjs'),
    `#!${process.execPath}\nconst chunk = 'x'.repeat(2048);\nfor (let i = 0; i < 200; i++) process.stdout.write(chunk);\n`,
  );
  writeExecutable(join(repo, 'bin', 'badjson.mjs'), `#!${process.execPath}\nconsole.log('not valid json');\n`);
  writeExecutable(join(repo, 'bin', 'badschema.mjs'), `#!${process.execPath}\nconsole.log(JSON.stringify({ count: 'nope', extra: 1 }));\n`);
  writeExecutable(
    join(repo, 'bin', 'goodmath.mjs'),
    `#!${process.execPath}\nconsole.log(JSON.stringify({ count: 3, ratio: 0.3, zero: -0, text: 'hi\\u009b[31m\\u202e\\u{E0041}' }));\n`,
  );
  writeExecutable(
    join(repo, 'bin', 'refcmd.mjs'),
    `#!${process.execPath}\nimport { writeFileSync } from 'node:fs';\nwriteFileSync(process.argv[2], 'ran');\nconsole.log('{}');\n`,
  );
  writeExecutable(
    join(repo, 'bin', 'failerr.mjs'),
    `#!${process.execPath}\nprocess.stderr.write('\\x1b[31mboom\\u202e\\n');\nprocess.exit(1);\n`,
  );
  writeExecutable(
    join(repo, 'bin', 'deep.mjs'),
    `#!${process.execPath}\nconst d = '['.repeat(500) + '1' + ']'.repeat(500);\nconsole.log('[' + d + ',' + d + ']');\n`,
  );

  const strictSchema = {
    type: 'object',
    required: ['count', 'ratio', 'zero', 'text'],
    properties: {
      count: { type: 'integer', minimum: 1 },
      ratio: { type: 'number', multipleOf: 0.1 },
      zero: { const: 0 },
      text: { type: 'string', minLength: 1 },
    },
    additionalProperties: false,
  };

  writeFileSync(join(repo, 'cedarloom-extension.json'), JSON.stringify({
    id: 'limits-ext',
    version: '1.0.0',
    description: 'Tests timeout, output cap, schema and escaping limits.',
    commands: [
      { name: 'slow', description: 'Sleeps past timeout.', argv: ['bin/slow.mjs', childPidFile], output: { type: 'object' } },
      { name: 'setsid', description: 'Spawns detached grandchild.', argv: ['bin/setsid.mjs', setsidPidFile], output: { type: 'object' } },
      { name: 'noisy', description: 'Exceeds output cap.', argv: ['bin/noisy.mjs'], output: { type: 'object' } },
      { name: 'badjson', description: 'Prints invalid JSON.', argv: ['bin/badjson.mjs'], output: { type: 'object' } },
      { name: 'badschema', description: 'Fails schema.', argv: ['bin/badschema.mjs'], output: strictSchema },
      { name: 'goodmath', description: 'Exact decimal multipleOf and terminal escaping.', argv: ['bin/goodmath.mjs'], output: strictSchema },
      { name: 'refcmd', description: 'Unsupported $ref schema.', argv: ['bin/refcmd.mjs', refMarker], output: { $ref: '#/defs/x' } },
      { name: 'failerr', description: 'Fails with control chars on stderr.', argv: ['bin/failerr.mjs'], output: { type: 'object' } },
      { name: 'deep', description: 'Outputs deeply nested array.', argv: ['bin/deep.mjs'], output: { type: 'array', uniqueItems: true, maxItems: 10 } },
    ],
  }, null, 2));
  commitAll(repo, 'v1');

  assert.equal((await invokeExt(['add', pathToFileURL(repo).href], { env })).status, 0);
  assert.equal((await invokeExt(['approve', 'limits-ext', '--confirm', 'limits-ext'], { env })).status, 0);

  // 1. Timeout kills process group (including grandchild) and prints nothing to stdout.
  const slowRes = await invokeExt(['run', 'limits-ext', 'slow'], { env, timeoutMs: 400 });
  assert.equal(slowRes.status, 1);
  assert.match(slowRes.stderr, /timed out/);
  assert.equal(slowRes.stdout, '');
  try {
    const gpid = Number(readFileSync(childPidFile, 'utf8').trim());
    orphanPids.push(gpid);
    // Wait briefly for kernel to reap SIGKILLed process.
    let alive = true;
    for (let i = 0; i < 20; i++) {
      try { process.kill(gpid, 0); } catch { alive = false; break; }
      await new Promise((r) => setTimeout(r, 25));
    }
    assert.equal(alive, false, 'grandchild in process group must be killed on timeout');
  } catch (e) {
    if ((e as NodeJS.ErrnoException | null)?.code !== 'ENOENT') throw e;
  }

  // 2. Detached setsid grandchild inheriting stdout does not hang runner past timeout.
  const t0 = Date.now();
  const setsidRes = await invokeExt(['run', 'limits-ext', 'setsid'], { env, timeoutMs: 300 });
  const elapsed = Date.now() - t0;
  try {
    orphanPids.push(Number(readFileSync(setsidPidFile, 'utf8').trim()));
  } catch (e) {
    if ((e as NodeJS.ErrnoException | null)?.code !== 'ENOENT') throw e;
  }
  assert.equal(setsidRes.status, 1);
  assert.match(setsidRes.stderr, /timed out/);
  assert.equal(setsidRes.stdout, '');
  assert.ok(elapsed < 4000, `setsid grandchild hung runner for ${elapsed}ms`);

  // 3. Output past cap stops the child and prints nothing to stdout.
  const noisyRes = await invokeExt(['run', 'limits-ext', 'noisy'], { env, maxOutputBytes: 512 });
  assert.equal(noisyRes.status, 1);
  assert.match(noisyRes.stderr, /output exceeded 512 bytes/);
  assert.equal(noisyRes.stdout, '');

  // 4. Non-JSON output is refused.
  const badJsonRes = await invokeExt(['run', 'limits-ext', 'badjson'], { env });
  assert.equal(badJsonRes.status, 1);
  assert.match(badJsonRes.stderr, /not valid JSON/);
  assert.equal(badJsonRes.stdout, '');

  // 5. Output failing schema is refused with multi-line diagnostics preserved.
  const badSchemaRes = await invokeExt(['run', 'limits-ext', 'badschema'], { env });
  assert.equal(badSchemaRes.status, 1);
  assert.match(badSchemaRes.stderr, /output failed schema:\n/);
  assert.equal(badSchemaRes.stdout, '');

  // 6. Unsupported schema keyword ($ref) fails closed BEFORE spawning outside code.
  const refRes = await invokeExt(['run', 'limits-ext', 'refcmd'], { env });
  assert.equal(refRes.status, 1);
  assert.match(refRes.stderr, /unsupported JSON Schema keyword \$ref/);
  assert.equal(existsSync(refMarker), false);

  // 7. Exact multipleOf (0.3 / 0.1), -0 === 0, and UTF-16 terminal-safe JSON escaping (C1 CSI, bidi, supplementary tag).
  const mathRes = await invokeExt(['run', 'limits-ext', 'goodmath', '--json'], { env });
  assert.equal(mathRes.status, 0, mathRes.stderr);
  assert.equal(mathRes.stdout.includes('\u009b'), false);
  assert.equal(mathRes.stdout.includes('\u202e'), false);
  assert.equal(mathRes.stdout.includes('\u{E0041}'), false);
  assert.deepEqual(JSON.parse(mathRes.stdout), { count: 3, ratio: 0.3, zero: 0, text: 'hi\u009b[31m\u202e\u{E0041}' });

  // 8. Non-zero exit escapes control and bidi chars in stderr.
  const errRes = await invokeExt(['run', 'limits-ext', 'failerr'], { env });
  assert.equal(errRes.status, 1);
  assert.equal(errRes.stdout, '');
  assert.equal(errRes.stderr.includes('\x1b'), false);
  assert.equal(errRes.stderr.includes('\u202e'), false);
  assert.match(errRes.stderr, /exit 1/);

  // 9. Deeply nested uniqueItems output fails closed with nesting error instead of overflowing stack.
  const deepRes = await invokeExt(['run', 'limits-ext', 'deep'], { env });
  assert.equal(deepRes.status, 1);
  assert.equal(deepRes.stdout, '');
  assert.match(deepRes.stderr, /nesting exceeds/);
});

test('ext set checks the schema', async (t) => {
  const root = mkdtempSync(join(tmpdir(), 'cedarloom-ext-set-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const { env, store } = makeEnv(root);

  // 1. Secret settings are refused in the manifest before install.
  for (const [label, secretSchema] of [
    ['writeOnly', { type: 'string', writeOnly: true }],
    ['secret', { type: 'string', secret: true }],
    ['x-secret', { type: 'string', 'x-secret': true }],
    ['password format', { type: 'string', format: 'password' }],
    ['nested writeOnly', { type: 'object', properties: { token: { type: 'string', writeOnly: true } } }],
  ] as [string, object][]) {
    const secRepo = join(root, `sec-${label.replaceAll(' ', '-')}`);
    initRepo(secRepo);
    writeFileSync(join(secRepo, 'cedarloom-extension.json'), JSON.stringify(validManifest({
      id: 'sec-ext',
      settings: [{ name: 'token', description: 'API token.', schema: secretSchema }],
    })));
    commitAll(secRepo, 'secret');
    const secRes = await invokeExt(['add', pathToFileURL(secRepo).href], { env });
    assert.equal(secRes.status, 1, label);
    assert.match(secRes.stderr, /secret settings are not allowed/, label);
  }

  // 2. Install a valid extension with typed settings.
  const repo = join(root, 'repo-set');
  initRepo(repo);
  writeFileSync(join(repo, 'cedarloom-extension.json'), JSON.stringify(validManifest({
    id: 'cfg-ext',
    settings: [
      { name: 'interval', description: 'Poll interval.', schema: { type: 'integer', minimum: 5, maximum: 60 } },
      { name: 'offset', description: 'Signed offset.', schema: { type: 'integer', minimum: -10, maximum: 10 } },
    ],
  })));
  commitAll(repo, 'init');
  assert.equal((await invokeExt(['add', pathToFileURL(repo).href], { env })).status, 0);

  // Before setting, ext list --json includes views, actions, and settings without value.
  const beforeList = await invokeExt(['list', '--json'], { env });
  assert.equal(beforeList.status, 0, beforeList.stderr);
  const [beforeRow] = JSON.parse(beforeList.stdout);
  assert.deepEqual(beforeRow.views, [{ name: 'overview', kind: 'table', command: 'status' }]);
  assert.deepEqual(beforeRow.actions, [{ name: 'refresh', description: 'Refresh view.', view: 'overview', granted: false }]);
  assert.equal(beforeRow.settings.length, 2);
  assert.equal(Object.hasOwn(beforeRow.settings[0], 'value'), false);

  // 3. Values failing schema, invalid JSON, or undeclared keys are refused and write nothing.
  const settingsFile = join(store, 'settings.json');
  for (const badArgs of [
    ['set', 'cfg-ext', 'interval', '"thirty"'],
    ['set', 'cfg-ext', 'interval', '3'],
    ['set', 'cfg-ext', 'interval', 'not-json'],
    ['set', 'cfg-ext', 'unknown', '10'],
    ['set', 'missing-ext', 'interval', '10'],
  ]) {
    const res = await invokeExt(badArgs, { env });
    assert.equal(res.status, 1, badArgs.join(' '));
    assert.equal(readdirSync(store).includes('settings.json'), false, badArgs.join(' '));
  }

  // 4. Valid JSON values (including negative integers) are stored with mode 0600 and appear in ext list --json.
  const ok1 = await invokeExt(['set', 'cfg-ext', 'interval', '30'], { env });
  assert.equal(ok1.status, 0, ok1.stderr);
  const ok2 = await invokeExt(['set', 'cfg-ext', 'offset', '-5'], { env });
  assert.equal(ok2.status, 0, ok2.stderr);
  const readSettings = () => {
    const fd = openSync(settingsFile, 'r');
    try {
      assert.equal(fstatSync(fd).mode & 0o777, 0o600);
      return JSON.parse(readFileSync(fd, 'utf8'));
    } finally {
      closeSync(fd);
    }
  };
  assert.equal(readSettings()['cfg-ext'].interval, 30);

  const afterList = await invokeExt(['list', '--json'], { env });
  assert.equal(afterList.status, 0, afterList.stderr);
  const [afterRow] = JSON.parse(afterList.stdout);
  assert.equal(afterRow.settings[0].value, 30);
  assert.equal(afterRow.settings[1].value, -5);

  // 5. A later refused set leaves the existing stored value intact.
  const badLater = await invokeExt(['set', 'cfg-ext', 'interval', '999'], { env });
  assert.equal(badLater.status, 1);
  assert.equal(readSettings()['cfg-ext'].interval, 30);

  // 6. Defense-in-depth: even if extensions.json holds a secret setting schema, ext set refuses it.
  const recFile = join(store, 'extensions.json');
  const origRecs = readFileSync(recFile, 'utf8');
  const mutated = JSON.parse(origRecs);
  mutated['cfg-ext'].manifest.settings.push({ name: 'secret-key', description: 'Secret.', schema: { type: 'string', writeOnly: true } });
  writeFileSync(recFile, JSON.stringify(mutated, null, 2));
  const secSet = await invokeExt(['set', 'cfg-ext', 'secret-key', '"tok"'], { env });
  assert.equal(secSet.status, 1);
  assert.match(secSet.stderr, /marked secret/);
  assert.equal(Object.hasOwn(readSettings()['cfg-ext'], 'secret-key'), false);
  writeFileSync(recFile, origRecs);

  // 7. ext remove cleans up the removed extension's settings entry.
  assert.equal((await invokeExt(['remove', 'cfg-ext'], { env })).status, 0);
  assert.deepEqual(readSettings(), {});
});

test('ext run passes settings', async (t) => {
  const root = mkdtempSync(join(tmpdir(), 'cedarloom-ext-run-settings-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const { env } = makeEnv(root);

  const repo = makeRunnableExtension(
    root,
    'set-run-ext',
    `#!${process.execPath}\nimport { readFileSync } from 'node:fs';\nconst raw = readFileSync(0, 'utf8').trim();\nconsole.log(JSON.stringify({ received: raw ? JSON.parse(raw) : null }));\n`,
    {
      settings: [
        { name: 'interval', description: 'Poll interval.', schema: { type: 'integer', minimum: 1 } },
        { name: 'mode', description: 'Mode.', schema: { type: 'string', enum: ['fast', 'safe'] } },
      ],
      commands: [{
        name: 'echo',
        description: 'Echoes stdin settings.',
        argv: ['bin/run.mjs'],
        output: { type: 'object', required: ['received'], properties: { received: { type: 'object' } } },
      }],
    },
  );
  assert.equal((await invokeExt(['add', pathToFileURL(repo).href], { env })).status, 0);
  assert.equal((await invokeExt(['approve', 'set-run-ext', '--confirm', 'set-run-ext'], { env })).status, 0);
  assert.equal((await invokeExt(['set', 'set-run-ext', 'interval', '15'], { env })).status, 0);
  assert.equal((await invokeExt(['set', 'set-run-ext', 'mode', '"fast"'], { env })).status, 0);

  const ran = await invokeExt(['run', 'set-run-ext', 'echo', '--json'], { env });
  assert.equal(ran.status, 0, ran.stderr);
  assert.deepEqual(JSON.parse(ran.stdout), { received: { interval: 15, mode: 'fast' } });
});

test('a view with refresh is refreshed by the watcher, and ext view prints what it kept while fresh', async (t) => {
  const root = mkdtempSync(join(tmpdir(), 'cedarloom-ext-view-refresh-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const { env } = makeEnv(root);
  const runs = join(root, 'runs');
  const repo = makeRunnableExtension(
    root,
    'gauge-ext',
    `#!${process.execPath}\nimport { appendFileSync, readFileSync } from 'node:fs';\nappendFileSync(process.argv[2], 'x');\nconsole.log(JSON.stringify({ runs: readFileSync(process.argv[2], 'utf8').length }));\n`,
    {
      commands: [{ name: 'gauges', description: 'Prints gauges.', argv: ['bin/run.mjs', runs], output: { type: 'object' } }],
      views: [{ name: 'accounts', kind: 'stat', command: 'gauges', refresh: 10 }, { name: 'now', kind: 'stat', command: 'gauges' }],
    },
  );
  assert.equal((await invokeExt(['add', pathToFileURL(repo).href], { env })).status, 0);
  const t0 = Date.parse('2026-12-18T10:00:00Z');
  const minutes = (n: number) => t0 + n * 60_000;
  const logged: string[] = [];
  await refreshViews(env, t0, (line) => logged.push(line), Infinity);
  assert.equal(existsSync(runs), false, 'an extension not approved is not refreshed');

  assert.equal((await invokeExt(['approve', 'gauge-ext', '--confirm', 'gauge-ext'], { env })).status, 0);
  await refreshViews(env, t0, (line) => logged.push(line), Infinity);
  await refreshViews(env, minutes(9), (line) => logged.push(line), Infinity);
  assert.equal(readFileSync(runs, 'utf8'), 'x', 'the view with refresh ran once, the one without none');
  assert.deepEqual(await viewData(env, 'gauge-ext', 'accounts', minutes(19), (line) => logged.push(line)), { runs: 1 });
  await refreshViews(env, minutes(10), (line) => logged.push(line), Infinity);
  assert.deepEqual(await viewData(env, 'gauge-ext', 'accounts', minutes(29), (line) => logged.push(line)), { runs: 2 });
  assert.deepEqual(await viewData(env, 'gauge-ext', 'accounts', minutes(30), (line) => logged.push(line)), { runs: 3 }, 'output older than twice the interval is read anew');
  assert.deepEqual(await viewData(env, 'gauge-ext', 'now', minutes(30), (line) => logged.push(line)), { runs: 4 });
  assert.deepEqual(logged, []);
  assert.equal((await invokeExt(['remove', 'gauge-ext'], { env })).status, 0);
  assert.equal(existsSync(join(root, 'state', 'cedarloom', 'extension-views', 'gauge-ext')), false, 'removing the extension removes its kept outputs');

  for (const refresh of [4, 1441, 7.5, '10']) {
    const shown = manifestErrors(validManifest({ views: [{ name: 'overview', kind: 'table', command: 'status', refresh }] }));
    assert.ok(shown.some((line) => line.startsWith('views[0].refresh:')), JSON.stringify(refresh));
  }
});

test('a view whose output cannot be kept still goes after a view that ran before it', async (t) => {
  const root = mkdtempSync(join(tmpdir(), 'cedarloom-ext-view-order-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const { env } = makeEnv(root);
  const runs = join(root, 'runs');
  const repo = makeRunnableExtension(
    root,
    'order-ext',
    `#!${process.execPath}\nimport { appendFileSync } from 'node:fs';\nappendFileSync(process.argv[2], process.argv[3]);\nconsole.log('{}');\n`,
    {
      commands: [
        { name: 'one', description: 'Prints one.', argv: ['bin/run.mjs', runs, '1'], output: { type: 'object' } },
        { name: 'two', description: 'Prints two.', argv: ['bin/run.mjs', runs, '2'], output: { type: 'object' } },
      ],
      views: [{ name: 'first', kind: 'stat', command: 'one', refresh: 10 }, { name: 'second', kind: 'stat', command: 'two', refresh: 10 }],
    },
  );
  assert.equal((await invokeExt(['add', pathToFileURL(repo).href], { env })).status, 0);
  assert.equal((await invokeExt(['approve', 'order-ext', '--confirm', 'order-ext'], { env })).status, 0);
  // A folder where the first view's output goes: it is never kept.
  mkdirSync(join(root, 'state', 'cedarloom', 'extension-views', 'order-ext', 'first.json', 'x'), { recursive: true });
  const t0 = Date.parse('2026-12-18T10:00:00Z');
  const logged: string[] = [];
  await refreshViews(env, t0, (line) => logged.push(line), Infinity);
  await refreshViews(env, t0 + 60_000, (line) => logged.push(line), Infinity);
  await refreshViews(env, t0 + 10 * 60_000, (line) => logged.push(line), Infinity);
  assert.equal(readFileSync(runs, 'utf8'), '12121');
  assert.equal(logged.length, 3);
});

test('a view that printed 1 MiB of numbers keeps it, and ext view shows it without running again', async (t) => {
  const root = mkdtempSync(join(tmpdir(), 'cedarloom-ext-view-large-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const { env } = makeEnv(root);
  const runs = join(root, 'runs');
  const repo = makeRunnableExtension(
    root,
    'large-ext',
    `#!${process.execPath}\nimport { appendFileSync, readFileSync } from 'node:fs';\nappendFileSync(process.argv[2], 'x');\nconst runs = readFileSync(process.argv[2], 'utf8').length;\nprocess.stdout.write(\`{"runs":\${runs},"v":[\${Array(209_000).fill('1e20').join(',')}]}\`);\n`,
    {
      commands: [{ name: 'numbers', description: 'Prints numbers.', argv: ['bin/run.mjs', runs], output: { type: 'object' } }],
      views: [{ name: 'numbers', kind: 'stat', command: 'numbers', refresh: 10 }],
    },
  );
  assert.equal((await invokeExt(['add', pathToFileURL(repo).href], { env })).status, 0);
  assert.equal((await invokeExt(['approve', 'large-ext', '--confirm', 'large-ext'], { env })).status, 0);
  const t0 = Date.parse('2026-12-18T10:00:00Z');
  const logged: string[] = [];
  await refreshViews(env, t0, (line) => logged.push(line), Infinity);
  assert.deepEqual(logged, [] as string[]);
  assert.equal((await viewData(env, 'large-ext', 'numbers', t0 + 60_000, (line) => logged.push(line)) as { runs: number }).runs, 1);
});

test('action input in the manifest', async (t) => {
  const root = mkdtempSync(join(tmpdir(), 'cedarloom-ext-action-manifest-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const { env } = makeEnv(root);

  const inputSchema = {
    type: 'object',
    required: ['account', 'percent'],
    properties: {
      account: { type: 'integer', minimum: 1 },
      percent: { type: 'integer', minimum: 0, maximum: 100 },
    },
    additionalProperties: false,
  };

  // 1. Valid action input schema is accepted and exposed in ext list --json.
  const repo = join(root, 'repo-valid');
  initRepo(repo);
  writeFileSync(join(repo, 'cedarloom-extension.json'), JSON.stringify({
    id: 'act-ext',
    version: '1.0.0',
    description: 'Action input test.',
    commands: [{ name: 'status', description: 'Status.', argv: ['bin/run.mjs'], output: { type: 'object' } }],
    views: [{ name: 'accounts', kind: 'table', command: 'status' }],
    actions: [
      { name: 'set-limit', description: 'Set account limit.', view: 'accounts', argv: ['bin/run.mjs', '--set'], input: inputSchema, output: { type: 'object' } },
      { name: 'refresh', description: 'Refresh.', view: 'accounts', argv: ['bin/run.mjs', '--refresh'], output: { type: 'object' } },
    ],
  }));
  commitAll(repo, 'init');
  const added = await invokeExt(['add', pathToFileURL(repo).href], { env });
  assert.equal(added.status, 0, added.stderr);

  const listed = await invokeExt(['list', '--json'], { env });
  assert.equal(listed.status, 0, listed.stderr);
  const [row] = JSON.parse(listed.stdout);
  assert.deepEqual(row.actions, [
    { name: 'set-limit', description: 'Set account limit.', view: 'accounts', input: inputSchema, granted: false },
    { name: 'refresh', description: 'Refresh.', view: 'accounts', granted: false },
  ]);

  // 2. Non-object input, unsupported schema keyword ($ref), and command/action name collisions fail ext add.
  for (const [label, actions, expectErr] of [
    ['non-object input', [{ name: 'act', description: 'A.', view: 'accounts', argv: ['bin/run.mjs'], input: 'string', output: { type: 'object' } }], /actions\[0\]\.input: must be a JSON Schema object/],
    ['unsupported $ref', [{ name: 'act', description: 'A.', view: 'accounts', argv: ['bin/run.mjs'], input: { $ref: '#/$defs/x' }, output: { type: 'object' } }], /unsupported JSON Schema keyword \$ref/],
    ['collides with command', [{ name: 'status', description: 'A.', view: 'accounts', argv: ['bin/run.mjs'], output: { type: 'object' } }], /collides with a command/],
  ] as [string, object[], RegExp][]) {
    const badRepo = join(root, `bad-${label.replaceAll(' ', '-')}`);
    initRepo(badRepo);
    writeFileSync(join(badRepo, 'cedarloom-extension.json'), JSON.stringify({
      id: 'bad-act',
      version: '1.0.0',
      description: 'Bad action.',
      commands: [{ name: 'status', description: 'Status.', argv: ['bin/run.mjs'], output: { type: 'object' } }],
      views: [{ name: 'accounts', kind: 'table', command: 'status' }],
      actions,
    }));
    commitAll(badRepo, 'bad');
    const res = await invokeExt(['add', pathToFileURL(badRepo).href], { env });
    assert.equal(res.status, 1, label);
    assert.match(res.stderr, expectErr, label);
  }
});

test('ext run passes action input', async (t) => {
  const root = mkdtempSync(join(tmpdir(), 'cedarloom-ext-action-run-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const { env } = makeEnv(root);
  const marker = join(root, 'ran-marker');

  const inputSchema = {
    type: 'object',
    required: ['account', 'percent'],
    properties: {
      account: { type: 'integer', minimum: 1 },
      percent: { type: 'integer', minimum: 0, maximum: 100 },
    },
    additionalProperties: false,
  };
  const repo = makeRunnableExtension(
    root,
    'act-run-ext',
    `#!${process.execPath}\nimport { writeFileSync } from 'node:fs';\nwriteFileSync(${JSON.stringify(marker)}, 'ran');\nconsole.log(JSON.stringify({ argv: process.argv.slice(2) }));\n`,
    {
      commands: [{
        name: 'status',
        description: 'Status.',
        argv: ['bin/run.mjs', '--status'],
        output: { type: 'object', required: ['argv'] },
      }],
      views: [{ name: 'accounts', kind: 'table', command: 'status' }],
      actions: [
        {
          name: 'set-limit',
          description: 'Set limit.',
          view: 'accounts',
          argv: ['bin/run.mjs', '--set-limit'],
          input: inputSchema,
          output: { type: 'object', required: ['argv'] },
        },
        {
          name: 'refresh',
          description: 'Refresh.',
          view: 'accounts',
          argv: ['bin/run.mjs', '--refresh'],
          output: { type: 'object', required: ['argv'] },
        },
      ],
    },
  );
  assert.equal((await invokeExt(['add', pathToFileURL(repo).href], { env })).status, 0);
  assert.equal((await invokeExt(['approve', 'act-run-ext', '--confirm', 'act-run-ext'], { env })).status, 0);

  // 1. Refused inputs fail closed BEFORE spawning any code.
  for (const [label, args, pattern] of [
    ['missing required --input', ['run', 'act-run-ext', 'set-limit', '--confirm'], /requires --input/],
    ['schema violation', ['run', 'act-run-ext', 'set-limit', '--confirm', '--input', '{"account":1,"percent":200}'], /input failed schema/],
    ['invalid json', ['run', 'act-run-ext', 'set-limit', '--confirm', '--input', '{bad'], /must be valid JSON/],
    ['input for action without schema', ['run', 'act-run-ext', 'refresh', '--confirm', '--input', '{}'], /declares no input schema/],
    ['input for command', ['run', 'act-run-ext', 'status', '--input', '{}'], /takes no --input/],
  ] as [string, string[], RegExp][]) {
    const res = await invokeExt(args, { env });
    assert.equal(res.status, 1, label);
    assert.match(res.stderr, pattern, label);
    assert.equal(existsSync(marker), false, `${label} must not execute extension code`);
  }

  // 2. Valid input reaches the process as one JSON text argument right after the action's argv.
  const okAction = await invokeExt(['run', 'act-run-ext', 'set-limit', '--confirm', '--input', '{"account":2,"percent":80}', '--json'], { env });
  assert.equal(okAction.status, 0, okAction.stderr);
  assert.deepEqual(JSON.parse(okAction.stdout), { argv: ['--set-limit', '{"account":2,"percent":80}'] });

  // 3. Action without input schema runs without --input.
  const okNoInput = await invokeExt(['run', 'act-run-ext', 'refresh', '--confirm', '--json'], { env });
  assert.equal(okNoInput.status, 0, okNoInput.stderr);
  assert.deepEqual(JSON.parse(okNoInput.stdout), { argv: ['--refresh'] });
});

test('ext run check at a flow point: an approved check runs at a point it names, with a path to the input file, git without global config and gh with an empty config folder; another point refuses', async (t) => {
  const root = mkdtempSync(join(tmpdir(), 'cedarloom-ext-check-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const { env } = makeEnv(root);
  const script = `#!${process.execPath}\nimport { readdirSync, readFileSync } from 'node:fs';\nconst input = JSON.parse(readFileSync(process.argv.at(-1), 'utf8'));\nconsole.log(JSON.stringify({ pass: input.pr === 10, text: [process.env.GH_TOKEN ?? 'no token', process.env.GIT_CONFIG_NOSYSTEM, process.env.GIT_CONFIG_GLOBAL, readdirSync(process.env.GH_CONFIG_DIR).length].join(' ') }));\n`;
  const repo = makeRunnableExtension(root, 'merge-ext', script, {
    checks: [{ name: 'licenses', points: ['merge.before'], argv: ['bin/run.mjs'], output: { type: 'object', required: ['pass'], properties: { pass: { type: 'boolean' }, text: { type: 'string' } }, additionalProperties: false } }],
  });
  assert.equal((await invokeExt(['add', pathToFileURL(repo).href], { env })).status, 0);
  assert.equal((await invokeExt(['approve', 'merge-ext', '--confirm', 'merge-ext'], { env })).status, 0);
  const ran = await invokeExt(['run', 'merge-ext', 'licenses', '--point', 'merge.before'], { stdin: Readable.from(['{"pr":10}']), env: { ...env, GH_TOKEN: 'ghp_secret' } });
  assert.equal(ran.status, 0, ran.stderr);
  assert.deepEqual(JSON.parse(ran.stdout), { pass: true, text: `no token 1 ${devNull} 0` });
  const elsewhere = await invokeExt(['run', 'merge-ext', 'licenses', '--point', 'pr.before'], { env, stdin: Readable.from(['{}']) });
  assert.equal(elsewhere.status, 1);
  const check = ['run', 'merge-ext', 'licenses', '--point', 'merge.before'];
  for (const flag of ['--input', '--row']) assert.equal((await invokeExt([...check, flag, '1'], { env })).status, 2);
  for (const raw of ['', '{"pr":1e999}']) assert.equal((await invokeExt(check, { env, stdin: Readable.from([raw]) })).status, 1);
});

test('extension row action manifest', async (t) => {
  const root = mkdtempSync(join(tmpdir(), 'cedarloom-ext-row-manifest-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const { env } = makeEnv(root);
  const manifest = (actions: object[]) => ({
    id: 'row-ext',
    version: '1.0.0',
    description: 'Row action test.',
    commands: [{ name: 'status', description: 'Status.', argv: ['bin/run.mjs'], output: { type: 'object' } }],
    views: [{ name: 'accounts', kind: 'table', command: 'status' }, { name: 'summary', kind: 'stat', command: 'status' }],
    actions,
  });
  const percent = { type: 'number', minimum: 0, maximum: 100 };

  // 1. A row action on a table view is accepted and listed with its row.
  const repo = join(root, 'repo-valid');
  initRepo(repo);
  writeFileSync(join(repo, 'cedarloom-extension.json'), JSON.stringify(manifest([
    { name: 'use', description: 'Use this account.', view: 'accounts', row: 'Account', argv: ['bin/run.mjs', '--use'], output: { type: 'object' } },
    { name: 'set-limit', description: 'Set its limit.', view: 'accounts', row: 'Account', input: percent, argv: ['bin/run.mjs', '--set'], output: { type: 'object' } },
  ])));
  commitAll(repo, 'init');
  const added = await invokeExt(['add', pathToFileURL(repo).href], { env });
  assert.equal(added.status, 0, added.stderr);
  const listed = await invokeExt(['list', '--json'], { env });
  assert.equal(listed.status, 0, listed.stderr);
  assert.deepEqual(JSON.parse(listed.stdout)[0].actions, [
    { name: 'use', description: 'Use this account.', view: 'accounts', row: 'Account', granted: false },
    { name: 'set-limit', description: 'Set its limit.', view: 'accounts', row: 'Account', input: percent, granted: false },
  ]);

  // 2. A row on another view kind, an empty row and a non-string row fail ext add.
  for (const [label, action, expectErr] of [
    ['row on a stat view', { view: 'summary', row: 'Account' }, /actions\[0\]\.row: must name a column of a table view/],
    ['empty row', { view: 'accounts', row: '' }, /actions\[0\]\.row: must name a column of a table view/],
    ['non-string row', { view: 'accounts', row: 1 }, /actions\[0\]\.row: must name a column of a table view/],
  ] as [string, object, RegExp][]) {
    const badRepo = join(root, `bad-${label.replaceAll(' ', '-')}`);
    initRepo(badRepo);
    writeFileSync(join(badRepo, 'cedarloom-extension.json'), JSON.stringify(manifest([
      { name: 'use', description: 'Use.', argv: ['bin/run.mjs'], output: { type: 'object' }, ...action },
    ])));
    commitAll(badRepo, 'bad');
    const res = await invokeExt(['add', pathToFileURL(badRepo).href], { env });
    assert.equal(res.status, 1, label);
    assert.match(res.stderr, expectErr, label);
  }
});

test('extension row action run', async (t) => {
  const root = mkdtempSync(join(tmpdir(), 'cedarloom-ext-row-run-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const { env } = makeEnv(root);
  const marker = join(root, 'ran-marker');
  const output = { type: 'object', required: ['argv'] };
  const repo = makeRunnableExtension(
    root,
    'row-run-ext',
    `#!${process.execPath}\nimport { writeFileSync } from 'node:fs';\nwriteFileSync(${JSON.stringify(marker)}, 'ran');\nconsole.log(JSON.stringify({ argv: process.argv.slice(2) }));\n`,
    {
      commands: [{ name: 'status', description: 'Status.', argv: ['bin/run.mjs', '--status'], output }],
      views: [{ name: 'accounts', kind: 'table', command: 'status' }],
      actions: [
        { name: 'use', description: 'Use.', view: 'accounts', row: 'Account', argv: ['bin/run.mjs', '--use'], output },
        { name: 'set-limit', description: 'Set limit.', view: 'accounts', row: 'Account', input: { type: 'number', minimum: 0, maximum: 100 }, argv: ['bin/run.mjs', '--set'], output },
        { name: 'refresh', description: 'Refresh.', view: 'accounts', argv: ['bin/run.mjs', '--refresh'], output },
      ],
    },
  );
  assert.equal((await invokeExt(['add', pathToFileURL(repo).href], { env })).status, 0);
  assert.equal((await invokeExt(['approve', 'row-run-ext', '--confirm', 'row-run-ext'], { env })).status, 0);

  // 1. Refused rows fail closed before any extension code runs.
  for (const [label, args, pattern] of [
    ['row action without --row', ['run', 'row-run-ext', 'use', '--confirm'], /requires --row/],
    ['--row for an action without row', ['run', 'row-run-ext', 'refresh', '--confirm', '--row', '"2"'], /acts on no row/],
    ['--row for a command', ['run', 'row-run-ext', 'status', '--row', '"2"'], /takes no --row/],
    ['row key of another type', ['run', 'row-run-ext', 'use', '--confirm', '--row', '{"n":2}'], /--row must be a JSON string or finite number/],
    ['row key past a finite number', ['run', 'row-run-ext', 'use', '--confirm', '--row', '1e309'], /--row must be a JSON string or finite number/],
    ['row key that is not JSON', ['run', 'row-run-ext', 'use', '--confirm', '--row', '{bad'], /--row must be valid JSON/],
    ['row action input past its schema', ['run', 'row-run-ext', 'set-limit', '--confirm', '--row', '2', '--input', '101'], /input failed schema/],
  ] as [string, string[], RegExp][]) {
    const res = await invokeExt(args, { env });
    assert.equal(res.status, 1, label);
    assert.match(res.stderr, pattern, label);
    assert.equal(existsSync(marker), false, `${label} must not execute extension code`);
  }

  // 2. The row key, with the input where the action declares one, reaches the process as one JSON argument after its argv.
  const used = await invokeExt(['run', 'row-run-ext', 'use', '--confirm', '--row', '"2"', '--json'], { env });
  assert.equal(used.status, 0, used.stderr);
  assert.deepEqual(JSON.parse(used.stdout), { argv: ['--use', '{"row":"2"}'] });
  const set = await invokeExt(['run', 'row-run-ext', 'set-limit', '--confirm', '--row', '2', '--input', '85.5', '--json'], { env });
  assert.equal(set.status, 0, set.stderr);
  assert.deepEqual(JSON.parse(set.stdout), { argv: ['--set', '{"row":2,"input":85.5}'] });
});

test('extension UI slots and when filters in manifest, list, and approve', async (t) => {
  const root = mkdtempSync(join(tmpdir(), 'cedarloom-ext-slots-manifest-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const { env } = makeEnv(root);
  const percent = { type: 'number', minimum: 0, maximum: 100 };

  // 1. An extension can target built-in page slots (including accounts.row with when and no custom view),
  //    and ext list --json + ext approve report the slots and when scopes accurately.
  const repo = join(root, 'repo-slots-valid');
  initRepo(repo);
  const slotManifest = {
    id: 'cswap-slot',
    version: '1.0.0',
    description: 'Extends the built-in Accounts page via UI slots.',
    commands: [
      { name: 'summary', description: 'Accounts summary stat.', argv: ['bin/run.mjs', 'summary'], output: { type: 'object' } },
      { name: 'history', description: 'Switch history.', argv: ['bin/run.mjs', 'history'], output: { type: 'object' } },
    ],
    views: [
      { name: 'pool-stat', kind: 'stat', command: 'summary', slot: 'accounts.header' },
      { name: 'switches', kind: 'table', command: 'history', slot: 'accounts.section' },
      { name: 'board-stat', kind: 'stat', command: 'summary', slot: 'board.toolbar' },
      { name: 'home-card', kind: 'list', command: 'history', slot: 'home.widgets' },
      { name: 'task-notes', kind: 'chart', command: 'history', slot: 'task.detail' },
      { name: 'cfg-view', kind: 'stat', command: 'summary', slot: 'settings.section' },
    ],
    actions: [
      { name: 'use', description: 'Make account active.', slot: 'accounts.row', row: 'id', role: 'use', when: { '//': 'comment stripped', provider: 'cswap', vendor: 'claude' }, argv: ['bin/run.mjs', 'use'], output: { type: 'object' } },
      { name: 'set-limit', description: 'Set 5h limit.', slot: 'accounts.row', row: 'id', when: { provider: 'cswap', agent: ['claude', 'codex'] }, input: percent, argv: ['bin/run.mjs', 'set-limit'], output: { type: 'object' } },
      { name: 'apply-limits', description: 'Apply global limits.', slot: 'accounts.header', when: { provider: 'cswap-slot/accounts' }, argv: ['bin/run.mjs', 'apply-limits'], output: { type: 'object' } },
      { name: 'check-task', description: 'Run follow-up action.', slot: 'task.detail', when: { repo: 'CedarLoom/cedarloom', risk: 'elevated', status: 'running' }, argv: ['bin/run.mjs', 'check-task'], output: { type: 'object' } },
    ],
    settings: [
      { name: 'five-hour-limit', description: 'Global 5-hour limit.', slot: 'accounts.header', schema: percent },
      { name: 'extra-note', description: 'Settings page note.', slot: 'settings.section', schema: { type: 'string' } },
    ],
    providers: [
      { name: 'accounts', capability: 'notify', argv: ['bin/run.mjs', 'provider'] },
    ],
  };
  writeFileSync(join(repo, 'cedarloom-extension.json'), JSON.stringify(slotManifest, null, 2));
  commitAll(repo, 'init');

  const added = await invokeExt(['add', pathToFileURL(repo).href], { env });
  assert.equal(added.status, 0, added.stderr);

  const listed = await invokeExt(['list', '--json'], { env });
  assert.equal(listed.status, 0, listed.stderr);
  const [entry] = JSON.parse(listed.stdout);
  assert.deepEqual(entry.views, [
    { name: 'pool-stat', kind: 'stat', command: 'summary', slot: 'accounts.header' },
    { name: 'switches', kind: 'table', command: 'history', slot: 'accounts.section' },
    { name: 'board-stat', kind: 'stat', command: 'summary', slot: 'board.toolbar' },
    { name: 'home-card', kind: 'list', command: 'history', slot: 'home.widgets' },
    { name: 'task-notes', kind: 'chart', command: 'history', slot: 'task.detail' },
    { name: 'cfg-view', kind: 'stat', command: 'summary', slot: 'settings.section' },
  ]);
  assert.deepEqual(entry.actions, [
    { name: 'use', description: 'Make account active.', slot: 'accounts.row', when: { provider: 'cswap', vendor: 'claude' }, row: 'id', role: 'use', granted: false },
    { name: 'set-limit', description: 'Set 5h limit.', slot: 'accounts.row', when: { provider: 'cswap', agent: ['claude', 'codex'] }, row: 'id', input: percent, granted: false },
    { name: 'apply-limits', description: 'Apply global limits.', slot: 'accounts.header', when: { provider: 'cswap-slot/accounts' }, granted: false },
    { name: 'check-task', description: 'Run follow-up action.', slot: 'task.detail', when: { repo: 'CedarLoom/cedarloom', risk: 'elevated', status: 'running' }, granted: false },
  ]);
  assert.equal(Object.hasOwn(entry.actions[0], 'view'), false);
  assert.deepEqual(entry.settings, [
    { name: 'five-hour-limit', description: 'Global 5-hour limit.', schema: percent, slot: 'accounts.header' },
    { name: 'extra-note', description: 'Settings page note.', schema: { type: 'string' }, slot: 'settings.section' },
  ]);

  // Approval output names the slot and when scope for each slotted contribution.
  const approved = await invokeExt(['approve', 'cswap-slot', '--confirm', 'cswap-slot'], { env });
  assert.equal(approved.status, 0, approved.stderr);
  assert.match(approved.stdout, /views: pool-stat \(stat -> summary, slot accounts\.header\)/);
  assert.match(approved.stdout, /actions: use \(slot accounts\.row, when provider=cswap, vendor=claude, row id, role use, bin\/run\.mjs use\)/);
  assert.match(approved.stdout, /settings: five-hour-limit \(slot accounts\.header\)/);

  // 2. An extension with slot-targeted actions/settings alone needs zero commands or views.
  const minimalRepo = join(root, 'repo-slots-minimal');
  initRepo(minimalRepo);
  writeFileSync(join(minimalRepo, 'cedarloom-extension.json'), JSON.stringify({
    id: 'minimal-slot',
    version: '1.0.0',
    description: 'Slot actions only, no custom views.',
    actions: [
      { name: 'use', description: 'Switch account.', slot: 'accounts.row', row: 'id', when: { provider: 'cswap' }, argv: ['bin/run.mjs'], output: { type: 'object' } },
    ],
    settings: [
      { name: 'limit', description: 'Limit.', slot: 'accounts.header', schema: percent },
    ],
  }));
  commitAll(minimalRepo, 'init');
  const minRes = await invokeExt(['add', pathToFileURL(minimalRepo).href], { env });
  assert.equal(minRes.status, 0, minRes.stderr);

  // 3. Invalid slots, disallowed view kinds, invalid targets, bad row keys, and unsafe when predicates fail closed at add.
  const base = (overrides: object) => ({
    id: 'bad-slot-ext',
    version: '1.0.0',
    description: 'Bad slot test.',
    commands: [{ name: 'status', description: 'Status.', argv: ['bin/run.mjs'], output: { type: 'object' } }],
    views: [{ name: 'overview', kind: 'table', command: 'status' }],
    ...overrides,
  });
  const protoWhen = JSON.parse('{"__proto__":{"provider":"cswap"}}');
  const badCases: [string, object, RegExp][] = [
    ['unknown view slot', base({ views: [{ name: 'v', kind: 'stat', command: 'status', slot: 'unknown.slot' }] }), /views\[0\]\.slot: must be one of/],
    ['proto view slot', base({ views: [{ name: 'v', kind: 'stat', command: 'status', slot: '__proto__' }] }), /views\[0\]\.slot: must be one of/],
    ['view in accounts.row', base({ views: [{ name: 'v', kind: 'stat', command: 'status', slot: 'accounts.row' }] }), /views\[0\]\.slot: must be one of/],
    ['when on view', base({ views: [{ name: 'v', kind: 'stat', command: 'status', slot: 'accounts.header', when: { provider: 'cswap' } }] }), /views\[0\]\.when: not a key here/],
    ['table in accounts.header', base({ views: [{ name: 'v', kind: 'table', command: 'status', slot: 'accounts.header' }] }), /views\[0\]\.slot: slot accounts\.header accepts only view kind stat/],
    ['chart in board.toolbar', base({ views: [{ name: 'v', kind: 'chart', command: 'status', slot: 'board.toolbar' }] }), /views\[0\]\.slot: slot board\.toolbar accepts only view kind stat/],
    ['setting in accounts.row', base({ settings: [{ name: 's', description: 'S.', slot: 'accounts.row', schema: { type: 'integer' } }] }), /settings\[0\]\.slot: must be one of/],
    ['setting in home.widgets', base({ settings: [{ name: 's', description: 'S.', slot: 'home.widgets', schema: { type: 'integer' } }] }), /settings\[0\]\.slot: must be one of/],
    ['setting constructor slot', base({ settings: [{ name: 's', description: 'S.', slot: 'constructor', schema: { type: 'integer' } }] }), /settings\[0\]\.slot: must be one of/],
    ['when on setting', base({ settings: [{ name: 's', description: 'S.', slot: 'accounts.header', when: { provider: 'cswap' }, schema: { type: 'integer' } }] }), /settings\[0\]\.when: not a key here/],
    ['provider of another capability', base({ providers: [{ name: 'p', capability: 'issues', argv: ['bin/run.mjs'] }] }), /providers\[0\]\.capability: must be one of session, notify/],
    ['provider with its own output schema', base({ providers: [{ name: 'p', capability: 'session', argv: ['bin/run.mjs'], output: { type: 'object' } }] }), /providers\[0\]\.output: not a key here/],
    ['action missing view and slot', base({ actions: [{ name: 'a', description: 'A.', argv: ['bin/run.mjs'], output: { type: 'object' } }] }), /actions\[0\]\.view: must set either view or slot/],
    ['action with both view and slot', base({ actions: [{ name: 'a', description: 'A.', view: 'overview', slot: 'accounts.header', argv: ['bin/run.mjs'], output: { type: 'object' } }] }), /actions\[0\]\.slot: cannot set both view and slot/],
    ['action unknown slot', base({ actions: [{ name: 'a', description: 'A.', slot: 'nope.slot', argv: ['bin/run.mjs'], output: { type: 'object' } }] }), /actions\[0\]\.slot: must be one of/],
    ['action proto slot', base({ actions: [{ name: 'a', description: 'A.', slot: 'toString', argv: ['bin/run.mjs'], output: { type: 'object' } }] }), /actions\[0\]\.slot: must be one of/],
    ['row on non-row slot', base({ actions: [{ name: 'a', description: 'A.', slot: 'accounts.header', row: 'id', argv: ['bin/run.mjs'], output: { type: 'object' } }] }), /actions\[0\]\.row: slot accounts\.header is not a row slot/],
    ['missing row on accounts.row', base({ actions: [{ name: 'a', description: 'A.', slot: 'accounts.row', argv: ['bin/run.mjs'], output: { type: 'object' } }] }), /actions\[0\]\.row: required for row slot accounts\.row \(must be id\)/],
    ['bad row key on accounts.row', base({ actions: [{ name: 'a', description: 'A.', slot: 'accounts.row', row: 'Account', argv: ['bin/run.mjs'], output: { type: 'object' } }] }), /actions\[0\]\.row: must be id for slot accounts\.row/],
    ['role on a slot without roles', base({ actions: [{ name: 'a', description: 'A.', slot: 'accounts.header', role: 'use', argv: ['bin/run.mjs'], output: { type: 'object' } }] }), /actions\[0\]\.role: requires a slot whose actions take a role/],
    ['unknown role', base({ actions: [{ name: 'a', description: 'A.', slot: 'accounts.row', row: 'id', role: 'switch', argv: ['bin/run.mjs'], output: { type: 'object' } }] }), /actions\[0\]\.role: must be one of use, turn-on/],
    ['role twice', base({ actions: ['a', 'b'].map((name) => ({ name, description: 'A.', slot: 'accounts.row', row: 'id', role: 'use', argv: ['bin/run.mjs'], output: { type: 'object' } })) }), /actions\[1\]\.role: use comes twice in actions/],
    ['when on view action', base({ actions: [{ name: 'a', description: 'A.', view: 'overview', when: { provider: 'cswap' }, argv: ['bin/run.mjs'], output: { type: 'object' } }] }), /actions\[0\]\.when: requires slot/],
    ['when on home.widgets', base({ actions: [{ name: 'a', description: 'A.', slot: 'home.widgets', when: { provider: 'cswap' }, argv: ['bin/run.mjs'], output: { type: 'object' } }] }), /actions\[0\]\.when: slot supports no when keys/],
    ['when empty object', base({ actions: [{ name: 'a', description: 'A.', slot: 'accounts.row', row: 'id', when: {}, argv: ['bin/run.mjs'], output: { type: 'object' } }] }), /actions\[0\]\.when: must have at least one condition/],
    ['when unknown key', base({ actions: [{ name: 'a', description: 'A.', slot: 'accounts.row', row: 'id', when: { repo: 'CedarLoom/app' }, argv: ['bin/run.mjs'], output: { type: 'object' } }] }), /actions\[0\]\.when\.repo: not a valid key for this slot/],
    ['when __proto__ key', base({ actions: [{ name: 'a', description: 'A.', slot: 'accounts.row', row: 'id', when: protoWhen, argv: ['bin/run.mjs'], output: { type: 'object' } }] }), /actions\[0\]\.when\.__proto__: not a valid key for this slot/],
    ['when constructor key', base({ actions: [{ name: 'a', description: 'A.', slot: 'accounts.row', row: 'id', when: { constructor: 'cswap' }, argv: ['bin/run.mjs'], output: { type: 'object' } }] }), /actions\[0\]\.when\.constructor: not a valid key for this slot/],
    ['when invalid provider value', base({ actions: [{ name: 'a', description: 'A.', slot: 'accounts.row', row: 'id', when: { provider: 'BAD/../../x' }, argv: ['bin/run.mjs'], output: { type: 'object' } }] }), /actions\[0\]\.when\.provider: must be a provider name/],
    ['when duplicate values', base({ actions: [{ name: 'a', description: 'A.', slot: 'accounts.row', row: 'id', when: { vendor: ['claude', 'claude'] }, argv: ['bin/run.mjs'], output: { type: 'object' } }] }), /actions\[0\]\.when\.vendor: duplicate values are not allowed/],
    ['when empty array', base({ actions: [{ name: 'a', description: 'A.', slot: 'accounts.row', row: 'id', when: { vendor: [] }, argv: ['bin/run.mjs'], output: { type: 'object' } }] }), /actions\[0\]\.when\.vendor: must be a string or list/],
    ['when invalid risk', base({ actions: [{ name: 'a', description: 'A.', slot: 'task.detail', when: { risk: 'extreme' }, argv: ['bin/run.mjs'], output: { type: 'object' } }] }), /actions\[0\]\.when\.risk: must be one of routine, elevated, critical/],
    ['when invalid repo traversal', base({ actions: [{ name: 'a', description: 'A.', slot: 'board.toolbar', when: { repo: 'owner/..repo' }, argv: ['bin/run.mjs'], output: { type: 'object' } }] }), /actions\[0\]\.when\.repo: must be an owner\/repo slug/],
  ];
  for (const [label, manifest, expectErr] of badCases) {
    const badRepo = join(root, `bad-${label.replaceAll(/[^a-z0-9]+/gi, '-')}`);
    initRepo(badRepo);
    writeFileSync(join(badRepo, 'cedarloom-extension.json'), JSON.stringify(manifest));
    commitAll(badRepo, 'bad');
    const badState = makeEnv(join(root, `state-${label.replaceAll(/[^a-z0-9]+/gi, '-')}`));
    const res = await invokeExt(['add', pathToFileURL(badRepo).href], { env: badState.env });
    assert.equal(res.status, 1, label);
    assert.match(res.stderr, expectErr, label);
  }
});

test('ext run validates --row and --input identically for slot actions', async (t) => {
  const root = mkdtempSync(join(tmpdir(), 'cedarloom-ext-slots-run-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const { env } = makeEnv(root);
  const marker = join(root, 'slot-ran-marker');
  const output = { type: 'object', required: ['argv'] };
  const percent = { type: 'number', minimum: 0, maximum: 100 };

  const repo = makeRunnableExtension(
    root,
    'slot-run-ext',
    `#!${process.execPath}\nimport { writeFileSync } from 'node:fs';\nwriteFileSync(${JSON.stringify(marker)}, 'ran');\nconsole.log(JSON.stringify({ argv: process.argv.slice(2) }));\n`,
    {
      actions: [
        { name: 'use', description: 'Use account.', slot: 'accounts.row', row: 'id', when: { provider: 'cswap' }, argv: ['bin/run.mjs', '--use'], output },
        { name: 'set-limit', description: 'Set limit.', slot: 'accounts.row', row: 'id', when: { provider: 'cswap' }, input: percent, argv: ['bin/run.mjs', '--set'], output },
        { name: 'apply-limits', description: 'Apply global limits.', slot: 'accounts.header', when: { provider: 'cswap' }, argv: ['bin/run.mjs', '--apply'], output },
        { name: 'set-global', description: 'Set global limit.', slot: 'accounts.header', input: percent, argv: ['bin/run.mjs', '--global'], output },
      ],
    },
  );
  assert.equal((await invokeExt(['add', pathToFileURL(repo).href], { env })).status, 0);
  assert.equal((await invokeExt(['approve', 'slot-run-ext', '--confirm', 'slot-run-ext'], { env })).status, 0);

  // 1. Refused --row / --input combinations fail closed BEFORE spawning any code.
  for (const [label, args, pattern] of [
    ['accounts.row action without --row', ['run', 'slot-run-ext', 'use', '--confirm'], /requires --row/],
    ['accounts.row action with unexpected --input', ['run', 'slot-run-ext', 'use', '--confirm', '--row', '"2"', '--input', '50'], /declares no input schema/],
    ['accounts.row input action without --row', ['run', 'slot-run-ext', 'set-limit', '--confirm', '--input', '80'], /requires --row/],
    ['accounts.row input action without --input', ['run', 'slot-run-ext', 'set-limit', '--confirm', '--row', '"2"'], /requires --input/],
    ['accounts.row input action failing schema', ['run', 'slot-run-ext', 'set-limit', '--confirm', '--row', '"2"', '--input', '150'], /input failed schema/],
    ['accounts.header action with --row', ['run', 'slot-run-ext', 'apply-limits', '--confirm', '--row', '"2"'], /acts on no row/],
    ['accounts.header input action with --row', ['run', 'slot-run-ext', 'set-global', '--confirm', '--row', '"2"', '--input', '80'], /acts on no row/],
    ['accounts.header input action failing schema', ['run', 'slot-run-ext', 'set-global', '--confirm', '--input=-1'], /input failed schema/],
  ] as [string, string[], RegExp][]) {
    const res = await invokeExt(args, { env });
    assert.equal(res.status, 1, label);
    assert.match(res.stderr, pattern, label);
    assert.equal(existsSync(marker), false, `${label} must not execute extension code`);
  }

  // 2. Valid calls pass --row and --input identically to table-view actions.
  const useRes = await invokeExt(['run', 'slot-run-ext', 'use', '--confirm', '--row', '"2"', '--json'], { env });
  assert.equal(useRes.status, 0, useRes.stderr);
  assert.deepEqual(JSON.parse(useRes.stdout), { argv: ['--use', '{"row":"2"}'] });

  const setRes = await invokeExt(['run', 'slot-run-ext', 'set-limit', '--confirm', '--row', '"2"', '--input', '80', '--json'], { env });
  assert.equal(setRes.status, 0, setRes.stderr);
  assert.deepEqual(JSON.parse(setRes.stdout), { argv: ['--set', '{"row":"2","input":80}'] });

  const applyRes = await invokeExt(['run', 'slot-run-ext', 'apply-limits', '--confirm', '--json'], { env });
  assert.equal(applyRes.status, 0, applyRes.stderr);
  assert.deepEqual(JSON.parse(applyRes.stdout), { argv: ['--apply'] });

  const globalRes = await invokeExt(['run', 'slot-run-ext', 'set-global', '--confirm', '--input', '90', '--json'], { env });
  assert.equal(globalRes.status, 0, globalRes.stderr);
  assert.deepEqual(JSON.parse(globalRes.stdout), { argv: ['--global', '90'] });
});

// Whether pid ends within ms, as the kernel reaps a killed process.
async function ends(pid: number, ms = 1000) {
  for (let i = 0; i < ms / 25; i++) {
    try { process.kill(pid, 0); } catch { return true; }
    await new Promise((r) => setTimeout(r, 25));
  }
  return false;
}

test('extension long-running action: runs under its declared limit, prints its lines, takes a reply on stdin, and its group dies at the limit or when ext run is stopped', async (t) => {
  const root = mkdtempSync(join(tmpdir(), 'cedarloom-ext-long-'));
  const pids: number[] = [];
  t.after(() => {
    for (const pid of pids) { try { process.kill(pid, 'SIGKILL'); } catch { /* ended */ } }
    rmSync(root, { recursive: true, force: true });
  });
  const { env } = makeEnv(root);
  const pidFile = join(root, 'pids');
  // login asks for a code and prints it back; wait starts a grandchild, writes both pids and waits for a reply that never comes.
  const repo = makeRunnableExtension(root, 'long-ext', `#!${process.execPath}
import { spawn } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { createInterface } from 'node:readline';
const lines = createInterface({ input: process.stdin })[Symbol.asyncIterator]();
await lines.next();
if (process.argv[2] === 'login') {
  console.log(JSON.stringify({ progress: 'open https://example.test/device' }));
  console.log(JSON.stringify({ ask: 'Enter the code' }));
  const reply = await lines.next();
  console.log(JSON.stringify({ output: { code: JSON.parse(reply.value) } }));
} else {
  const g = spawn(process.execPath, ['-e', 'setTimeout(() => {}, 60000)'], { stdio: 'ignore' });
  writeFileSync(${JSON.stringify(pidFile)}, process.pid + ' ' + g.pid);
  console.log(JSON.stringify({ ask: 'Enter the code' }));
  await lines.next();
}
`, {
    commands: [{ name: 'status', description: 'Status.', argv: ['bin/run.mjs'], output: { type: 'object' } }],
    views: [{ name: 'accounts', kind: 'table', command: 'status' }],
    actions: [
      { name: 'login', description: 'Sign in.', view: 'accounts', argv: ['bin/run.mjs', 'login'], timeout: 5, reply: { type: 'string', pattern: '^[0-9]{4}$' }, output: { type: 'object', required: ['code'] } },
      { name: 'wait', description: 'Wait.', view: 'accounts', argv: ['bin/run.mjs', 'wait'], timeout: 1, reply: { type: 'string' }, output: { type: 'object' } },
      { name: 'wait-long', description: 'Wait long.', view: 'accounts', argv: ['bin/run.mjs', 'wait'], timeout: 600, reply: { type: 'string' }, output: { type: 'object' } },
      { name: 'login-no-reply', description: 'Sign in.', view: 'accounts', argv: ['bin/run.mjs', 'login'], timeout: 5, output: { type: 'object' } },
      { name: 'login-secret', description: 'Sign in.', view: 'accounts', argv: ['bin/run.mjs', 'login'], timeout: 5, reply: { type: 'string', writeOnly: true }, output: { type: 'object' } },
    ],
  });
  assert.equal((await invokeExt(['add', pathToFileURL(repo).href], { env })).status, 0);
  assert.equal((await invokeExt(['approve', 'long-ext', '--confirm', 'long-ext'], { env })).status, 0);

  // 1. Each line as it comes, the reply passed on once the action asks, and the checked output last.
  const stdin = new PassThrough();
  let stdout = '';
  let stderr = '';
  const login = runExtDirect(['run', 'long-ext', 'login', '--confirm', '--json'], {
    env,
    stdin,
    stdout: (s) => { stdout += s; if (s.includes('"ask"')) stdin.write('"1234"\n'); },
    stderr: (s) => { stderr += s; },
  });
  assert.equal(await login, 0, stderr);
  assert.deepEqual(stdout.trim().split('\n').map((line) => JSON.parse(line)), [
    { progress: 'open https://example.test/device' },
    { ask: 'Enter the code' },
    { output: { code: '1234' } },
  ]);

  // 2. A reply the reply schema refuses ends the run before it reaches the action.
  const refusedIn = new PassThrough();
  let refusedErr = '';
  const refused = await runExtDirect(['run', 'long-ext', 'login', '--confirm'], { env, stdin: refusedIn, stdout: () => refusedIn.write('"abc"\n'), stderr: (s) => { refusedErr += s; } });
  assert.equal(refused, 1);
  assert.match(refusedErr, /reply failed schema/);

  // 3. At its declared limit, not the 30-second one, the action's process group is killed.
  const limited = await invokeExt(['run', 'long-ext', 'wait', '--confirm'], { env, stdin: new PassThrough() });
  assert.equal(limited.status, 1);
  assert.match(limited.stderr, /timed out after 1000ms/);
  const [own, grandchild] = readFileSync(pidFile, 'utf8').split(' ').map(Number) as [number, number];
  pids.push(own, grandchild);
  assert.equal(await ends(grandchild), true, 'the grandchild dies with its group at the limit');

  // 4. A caller that stops ext run stops the action's process group.
  rmSync(pidFile);
  const { spawn } = await import('node:child_process');
  const running = spawn(process.execPath, [EXT, 'run', 'long-ext', 'wait-long', '--confirm'], { env, stdio: ['pipe', 'pipe', 'pipe'] });
  const asked = await new Promise((resolve) => running.stdout.on('data', (chunk) => { if (String(chunk).includes('"ask"')) resolve(true); }));
  assert.equal(asked, true);
  const [ownLong, grandchildLong] = readFileSync(pidFile, 'utf8').split(' ').map(Number) as [number, number];
  pids.push(ownLong, grandchildLong);
  const exited = new Promise((resolve) => running.on('exit', (code, signal) => resolve(code ?? signal)));
  running.kill('SIGTERM');
  assert.equal(await exited, 143);
  assert.equal(await ends(ownLong), true, 'the action dies when ext run is stopped');
  assert.equal(await ends(grandchildLong), true, 'its grandchild dies too');

  // 4b. SIGKILL runs no handler of ext run: the action and its grandchild still end within 5 seconds.
  rmSync(pidFile);
  const killed = spawn(process.execPath, [EXT, 'run', 'long-ext', 'wait-long', '--confirm'], { env, stdio: ['pipe', 'pipe', 'pipe'] });
  await new Promise((resolve) => killed.stdout.on('data', (chunk) => { if (String(chunk).includes('"ask"')) resolve(true); }));
  const [ownKilled, grandchildKilled] = readFileSync(pidFile, 'utf8').split(' ').map(Number) as [number, number];
  pids.push(ownKilled, grandchildKilled);
  killed.kill('SIGKILL');
  assert.equal(await ends(ownKilled, 5000), true, 'the action dies when ext run is killed');
  assert.equal(await ends(grandchildKilled, 5000), true, 'its grandchild dies too');

  // 5. An action that asks without declaring reply could never get its answer: the ask ends the run.
  const noReply = await invokeExt(['run', 'long-ext', 'login-no-reply', '--confirm'], { env, stdin: new PassThrough() });
  assert.equal(noReply.status, 1);
  assert.match(noReply.stderr, /declares no reply/);

  // 6. A secret reply that is no JSON ends the run without the parser quoting any of it.
  const secretIn = new PassThrough();
  let secretErr = '';
  const secret = await runExtDirect(['run', 'long-ext', 'login-secret', '--confirm'], { env, stdin: secretIn, stdout: () => secretIn.write('sk-ant-api03-secret\n'), stderr: (s) => { secretErr += s; } });
  assert.equal(secret, 1);
  assert.match(secretErr, /reply must be valid JSON/);
  assert.equal(secretErr.includes('sk-ant'), false);

  // 7. ext run ends with the action, though its caller keeps its stdin open.
  const open = spawn(process.execPath, [EXT, 'run', 'long-ext', 'login', '--confirm'], { env, stdio: ['pipe', 'pipe', 'pipe'] });
  open.stdout.on('data', (chunk) => { if (String(chunk).includes('"ask"')) open.stdin.write('"4321"\n'); });
  assert.equal(await new Promise((resolve) => open.on('exit', resolve)), 0);
});

test('a long-running action\'s manifest: timeout is 1 to 3600 seconds, and reply is a JSON Schema that needs timeout', () => {
  const action = (fields: object) => manifestErrors(validManifest({
    commands: [{ name: 'status', description: 'Status.', argv: ['bin/run.mjs'], output: { type: 'object' } }],
    views: [{ name: 'accounts', kind: 'table', command: 'status' }],
    actions: [{ name: 'login', description: 'Sign in.', view: 'accounts', argv: ['bin/run.mjs'], output: { type: 'object' }, ...fields }],
  })).filter((e) => e.startsWith('actions[0]')).map((e) => e.split(':')[0]);
  assert.deepEqual(action({ timeout: 3600, reply: { type: 'string' } }), []);
  assert.deepEqual(action({ timeout: 0 }), ['actions[0].timeout']);
  assert.deepEqual(action({ timeout: 3601 }), ['actions[0].timeout']);
  assert.deepEqual(action({ timeout: 1.5 }), ['actions[0].timeout']);
  assert.deepEqual(action({ reply: { type: 'string' } }), ['actions[0].reply']);
  assert.deepEqual(action({ timeout: 60, reply: 'code' }), ['actions[0].reply']);
});

test('a secret mark (writeOnly) is allowed only in a long-running action\'s reply: an input reaches the command line and an output is shown', () => {
  const action = (fields: object) => manifestErrors(validManifest({
    commands: [{ name: 'status', description: 'Status.', argv: ['bin/run.mjs'], output: { type: 'object' } }],
    views: [{ name: 'accounts', kind: 'table', command: 'status' }],
    actions: [{ name: 'add-key', description: 'Add a key.', view: 'accounts', argv: ['bin/run.mjs'], output: { type: 'object' }, ...fields }],
  })).filter((e) => e.startsWith('actions[0]')).map((e) => e.split(':')[0]);
  assert.deepEqual(action({ timeout: 60, reply: { type: 'string', writeOnly: true } }), []);
  assert.deepEqual(action({ input: { type: 'string', writeOnly: true } }), ['actions[0].input']);
  assert.deepEqual(action({ output: { type: 'object', properties: { key: { type: 'string', writeOnly: true } } } }), ['actions[0].output']);
  assert.deepEqual(action({ timeout: 60, reply: { type: 'string', writeOnly: 'yes' } }), ['actions[0].reply']);
  // The app masks only a plain string reply: a mark inside it, or on another kind, would show the secret.
  assert.deepEqual(action({ timeout: 60, reply: { type: 'object', properties: { key: { type: 'string', writeOnly: true } } } }), ['actions[0].reply']);
  assert.deepEqual(action({ timeout: 60, reply: { type: 'string', enum: ['a', 'b'], writeOnly: true } }), ['actions[0].reply']);
  assert.deepEqual(action({ timeout: 60, reply: { anyOf: [{ type: 'string', writeOnly: true }] } }), ['actions[0].reply']);
  assert.deepEqual(action({ timeout: 60, reply: { type: 'string', writeOnly: true, description: 5 } }), ['actions[0].reply', 'actions[0].reply']);
  assert.deepEqual(action({ timeout: 60, reply: { type: 'string', writeOnly: true, '// note': 'the key', description: 'The key.' } }), []);
});

test('a cards view mounts on its own tab and in the section slots, not in a header or toolbar, and a command takes repos only as true', () => {
  const errors = (fields: object) => manifestErrors(validManifest(fields)).map((e) => e.split(':')[0]);
  const card = (slot: string | undefined) => errors({ views: [{ name: 'overview', kind: 'cards', command: 'status', ...(slot ? { slot } : {}) }] });
  for (const slot of [undefined, 'accounts.section', 'home.widgets', 'task.detail', 'settings.section']) assert.deepEqual(card(slot), [], slot);
  for (const slot of ['accounts.header', 'board.toolbar']) assert.deepEqual(card(slot), ['views[0].slot'], slot);
  const command = (repos: unknown) => errors({ commands: [{ name: 'status', description: 'Status.', argv: ['bin/run.mjs'], output: { type: 'object' }, repos }] });
  assert.deepEqual(command(true), []);
  assert.deepEqual(command(false), ['commands[0].repos']);
  assert.deepEqual(command('all'), ['commands[0].repos']);
});

test('a command with repos gets each enabled watched repository that has a clone, from the watch config and the last poll, and the approval names it', async (t) => {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'cedarloom-ext-repos-')));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const { env } = makeEnv(root, { XDG_CONFIG_HOME: join(root, 'config'), XDG_DATA_HOME: join(root, 'data') });
  const clone = (dir: string, repo: string) => {
    initRepo(dir);
    git(dir, 'remote', 'add', 'origin', `https://github.com/${repo}.git`);
    return dir;
  };
  const app = clone(join(root, 'work', 'app'), 'acme/app');
  const polled = clone(join(root, 'data', 'cedarloom', 'clones', 'acme', 'polled'), 'acme/polled');
  clone(join(root, 'data', 'cedarloom', 'clones', 'old', 'left'), 'old/left');
  clone(join(root, 'work', 'off'), 'acme/off');
  mkdirSync(join(root, 'config', 'cedarloom'), { recursive: true });
  writeFileSync(join(root, 'config', 'cedarloom', 'cedarloom.json'), JSON.stringify({
    watch: { owners: { acme: { repos: { 'acme/app': { path: app }, 'acme/off': { path: join(root, 'work', 'off'), enabled: false }, 'acme/gone': { path: join(root, 'work', 'gone') } } } } },
  }));
  mkdirSync(join(root, 'state', 'cedarloom', 'watcher'), { recursive: true });
  writeFileSync(join(root, 'state', 'cedarloom', 'watcher', 'pulls.json'), JSON.stringify({ repos: { 'acme/polled': { polled: '2026-12-18T10:00:00.000Z' }, 'old/left': { polled: '2026-12-18T10:00:00.000Z' } }, pulls: {} }));

  const repo = makeRunnableExtension(root, 'repos-ext', `#!${process.execPath}\nconsole.log(JSON.stringify({ args: process.argv.slice(2) }));\n`, {
    commands: [
      { name: 'scan', description: 'Scans the watched repositories.', argv: ['bin/run.mjs'], output: { type: 'object' }, repos: true },
      { name: 'plain', description: 'Takes no repositories.', argv: ['bin/run.mjs'], output: { type: 'object' } },
    ],
  });
  assert.equal((await invokeExt(['add', pathToFileURL(repo).href], { env })).status, 0);
  const approve = await invokeExt(['approve', 'repos-ext', '--confirm', 'repos-ext'], { env });
  assert.equal(approve.status, 0, approve.stderr);
  // The approval names what scan gets beside its argv, and nothing beside plain's.
  assert.match(approve.stdout, /commands: scan \(bin\/run\.mjs, [^)]+\) -/);
  assert.match(approve.stdout, /commands: plain \(bin\/run\.mjs\) -/);

  const scan = runExt(env, 'run', 'repos-ext', 'scan', '--json');
  assert.equal(scan.status, 0, scan.stderr);
  assert.deepEqual(JSON.parse(scan.stdout).args.map((a: string) => JSON.parse(a)), [{ repos: [{ repo: 'acme/app', clone: app }, { repo: 'acme/polled', clone: polled }] }]);
  const plain = runExt(env, 'run', 'repos-ext', 'plain', '--json');
  assert.equal(plain.status, 0, plain.stderr);
  assert.deepEqual(JSON.parse(plain.stdout).args, []);
});

test('ext run guard: an action runs only on --confirm or a grant at the approved commit, a command and a grant of another commit do not change that, and nothing starts without one', async (t) => {
  const root = mkdtempSync(join(tmpdir(), 'cedarloom-ext-run-guard-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const { env, store } = makeEnv(root);
  const marker = join(root, 'ran-marker');
  const repo = makeRunnableExtension(
    root,
    'guard-run-ext',
    `#!${process.execPath}\nimport { appendFileSync } from 'node:fs';\nappendFileSync(${JSON.stringify(marker)}, 'x');\nconsole.log(JSON.stringify({ ok: true }));\n`,
    {
      commands: [{ name: 'status', description: 'Status.', argv: ['bin/run.mjs'], output: { type: 'object' } }],
      views: [{ name: 'accounts', kind: 'table', command: 'status' }],
      actions: [{ name: 'refresh', description: 'Refresh.', view: 'accounts', argv: ['bin/run.mjs'], output: { type: 'object' } }],
    },
  );
  assert.equal((await invokeExt(['add', pathToFileURL(repo).href], { env })).status, 0);
  assert.equal((await invokeExt(['approve', 'guard-run-ext', '--confirm', 'guard-run-ext'], { env })).status, 0);
  const ran = () => (existsSync(marker) ? readFileSync(marker, 'utf8').length : 0);

  const bare = await invokeExt(['run', 'guard-run-ext', 'refresh', '--json'], { env });
  assert.equal(bare.status, 1);
  assert.equal(ran(), 0);
  // A grant of another commit grants nothing.
  writeFileSync(join(store, 'grants.json'), JSON.stringify({ 'guard-run-ext': { refresh: 'a'.repeat(40) } }));
  assert.equal((await invokeExt(['run', 'guard-run-ext', 'refresh', '--json'], { env })).status, 1);
  assert.equal(ran(), 0);
  // A command asks for nothing.
  assert.equal((await invokeExt(['run', 'guard-run-ext', 'status', '--json'], { env })).status, 0);
  assert.equal(ran(), 1);
  const confirmed = await invokeExt(['run', 'guard-run-ext', 'refresh', '--confirm', '--json'], { env });
  assert.equal(confirmed.status, 0, confirmed.stderr);
  assert.equal(ran(), 2);
  // A grant at the approved commit runs it without --confirm.
  rmSync(join(store, 'grants.json'));
  assert.equal((await invokeExt(['grant', 'guard-run-ext', 'refresh'], { env })).status, 0);
  assert.equal((await invokeExt(['run', 'guard-run-ext', 'refresh', '--json'], { env })).status, 0);
  assert.equal(ran(), 3);
});

test('corrupt grants.json: ext list still lists the extensions with no action granted and says why, and a grant, revoke, update or remove refuses and leaves the file as it was', async (t) => {
  const root = mkdtempSync(join(tmpdir(), 'cedarloom-ext-grants-corrupt-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const { env, store } = makeEnv(root);
  const repo = join(root, 'repo-corrupt');
  initRepo(repo);
  const actions = [{ name: 'refresh', description: 'Refresh view.', view: 'overview', argv: ['bin/run.mjs'], output: { type: 'object' } }];
  writeFileSync(join(repo, 'cedarloom-extension.json'), JSON.stringify(validManifest({ actions }), null, 2));
  commitAll(repo, 'v1');
  assert.equal((await invokeExt(['add', pathToFileURL(repo).href], { env })).status, 0);
  assert.equal((await invokeExt(['approve', 'sample-ext', '--confirm', 'sample-ext'], { env })).status, 0);
  assert.equal((await invokeExt(['grant', 'sample-ext', 'refresh'], { env })).status, 0);

  writeFileSync(join(repo, 'notes.txt'), 'v2');
  commitAll(repo, 'v2');
  const corrupt = '{"sample-ext": {"refresh": ';
  writeFileSync(join(store, 'grants.json'), corrupt);
  for (const args of [['list', '--json'], ['list']]) {
    const listed = await invokeExt(args, { env });
    assert.equal(listed.status, 0, listed.stderr);
    assert.match(listed.stderr, /grants\.json/);
    assert.match(listed.stdout, /sample-ext/);
  }
  const rows = JSON.parse((await invokeExt(['list', '--json'], { env })).stdout);
  assert.deepEqual(rows[0].actions.map((a: { granted: boolean }) => a.granted), [false]);
  for (const args of [['grant', 'sample-ext', 'refresh'], ['revoke', 'sample-ext', 'refresh'], ['update', 'sample-ext'], ['remove', 'sample-ext']]) {
    assert.equal((await invokeExt(args, { env })).status, 1, args.join(' '));
  }
  assert.equal(readFileSync(join(store, 'grants.json'), 'utf8'), corrupt);
});
