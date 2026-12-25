import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { GIT, NO_FSMONITOR, gitEnv, gitOptions } from '../lib/git.mts';
import { BadInput, Refused, parseSources, prepare, run } from '../skills/scout/scripts/scout.mts';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const SKILL_DIR = join(ROOT, 'skills/scout');
const SCOUT_SCRIPT = join(SKILL_DIR, 'scripts/scout.mts');

function gitIn(dir, ...args) {
  assert.ok(GIT, 'git binary must be available');
  return execFileSync(GIT, [...NO_FSMONITOR, '-C', dir, ...args], {
    ...gitOptions(),
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
  });
}

function withTempDirs(fn) {
  const created = [];
  const makeDir = (prefix) => {
    const dir = mkdtempSync(join(tmpdir(), prefix));
    created.push(dir);
    return dir;
  };
  const makeRepo = (bare = false) => {
    const dir = makeDir(bare ? 'scout-bare-' : 'scout-');
    gitIn(dir, 'init', '-q', ...(bare ? ['--bare'] : []));
    return dir;
  };
  try {
    return fn({ makeDir, makeRepo });
  } finally {
    for (const dir of created) rmSync(dir, { recursive: true, force: true });
  }
}

function runScoutCli(scriptPath, args, cwd) {
  // Empty PATH guarantees `cedarloom` is absent while scout.mts uses fixed absolute git paths.
  const env = { ...gitEnv(process.env), PATH: '' };
  return spawnSync(process.execPath, [scriptPath, ...args], {
    cwd,
    env,
    encoding: 'utf8',
    timeout: 30_000,
    killSignal: 'SIGKILL',
    windowsHide: true,
  });
}

test('parseSources reads the three source forms, the required marker, the watch list and the skipped items', () => {
  const parsed = parseSources([
    '## Sources',
    '- `cc-changelog` required: Claude Code changelog, `anthropics/claude-code` `CHANGELOG.md`',
    '- `orca-releases` proposed: Orca, releases, `stablyai/orca` releases',
    '- `orca-docs` required: Orca docs, https://orca.dev/docs',
    '## Watch list',
    '- Code Mode',
    '## Skipped',
    '- lsof',
  ].join('\n'));
  assert.deepEqual(parsed, {
    sources: [
      { id: 'cc-changelog', required: true, name: 'Claude Code changelog', repo: 'anthropics/claude-code', file: 'CHANGELOG.md' },
      { id: 'orca-releases', required: false, name: 'Orca, releases', releases: 'stablyai/orca' },
      { id: 'orca-docs', required: true, name: 'Orca docs', url: 'https://orca.dev/docs' },
    ],
    watch: ['Code Mode'],
    skipped: ['lsof'],
  });
  for (const marker of ['', ' optional']) {
    assert.throws(() => parseSources(`## Sources\n- \`x\`${marker}: X, \`a/b\` releases`), BadInput, marker);
  }
});

test('parseSources refuses a source a shell or a fetch could misread', () => {
  for (const where of ['`a/b` `../secret`', '`../evil` releases', '`a/..` `CHANGELOG.md`', '`./a` releases', '`a/.` releases', '`a/b; rm -rf ~` releases', 'http://example.com', 'https://localhost/x', 'https://localhost./x', 'https://127.0.0.1/x', 'https://[::1]/x', 'file:///etc/passwd']) {
    assert.throws(() => parseSources(`## Sources\n- \`x\` required: X, ${where}`), BadInput, where);
  }
});

test('prepare keeps the folder out of git and refuses a link or tracked files', () => {
  withTempDirs(({ makeRepo }) => {
    const root = makeRepo();
    prepare(root);
    assert.match(readFileSync(join(root, '.git/info/exclude'), 'utf8'), /^\.cedarloom\/scout\/$/m);

    const negated = makeRepo();
    writeFileSync(join(negated, '.gitignore'), '.cedarloom/scout/*\n!.cedarloom/scout/report-2026*.md\n');
    prepare(negated);
    assert.match(readFileSync(join(negated, '.git/info/exclude'), 'utf8'), /^\.cedarloom\/scout\/$/m);

    const linked = makeRepo();
    mkdirSync(join(linked, '.cedarloom'));
    symlinkSync(tmpdir(), join(linked, '.cedarloom/scout'));
    assert.throws(() => prepare(linked), Refused);

    const tracked = makeRepo();
    mkdirSync(join(tracked, '.cedarloom/scout'), { recursive: true });
    writeFileSync(join(tracked, '.cedarloom/scout/sources.md'), '## Sources\n');
    gitIn(tracked, 'add', '-f', '.cedarloom/scout/sources.md');
    assert.throws(() => prepare(tracked), Refused);

    const otherCase = makeRepo();
    mkdirSync(join(otherCase, '.CedarLoom/Scout'), { recursive: true });
    writeFileSync(join(otherCase, '.CedarLoom/Scout/sources.md'), '## Sources\n');
    gitIn(otherCase, 'add', '-f', '.CedarLoom/Scout/sources.md');
    assert.throws(() => prepare(otherCase), /\.CedarLoom\/Scout\/sources\.md is tracked/);

    const submodule = makeRepo();
    gitIn(submodule, 'update-index', '--add', '--cacheinfo', `160000,${'a'.repeat(40)},.cedarloom`);
    assert.throws(() => prepare(submodule), /\.cedarloom is tracked/);

    const linkExclude = makeRepo();
    const target = join(linkExclude, 'target.txt');
    writeFileSync(target, 'keep\n');
    const exclude = join(linkExclude, '.git/info/exclude');
    rmSync(exclude, { force: true });
    symlinkSync(target, exclude);
    assert.throws(() => prepare(linkExclude), { code: 'ELOOP' });
    assert.equal(readFileSync(target, 'utf8'), 'keep\n');
  });
});

test('run lists each dependency, action, image and program no source covers, from any worktree of the clone', () => {
  withTempDirs(({ makeDir, makeRepo }) => {
    const root = makeRepo();
    const files = {
      'package.json': JSON.stringify({ dependencies: { '@lhci/cli': '1', '@docusaurus/core': '3', 'chart.js': '4' }, devDependencies: { typescript: '5', '@types/node': '22' } }),
      'empty/package.json': 'null',
      'test/fixtures/package.json': JSON.stringify({ dependencies: { fixture: '1' } }),
      'requirements.txt': '# tools\nrequests>=2\n-r dev.txt\ngit+https://example.com/tool.git\n',
      'pyproject.toml': `[project]\ndependencies = [\n  "tomli>=1.1; python_version < '3.11'",\n  # "old>=1",\n] # core\n`,
      'go.mod': 'module x\nrequire (\n\tgithub.com/spf13/cobra/v2 v2.0.0\n\tgolang.org/x/sys v0.1.0 // indirect\n)\n',
      '.github/workflows/ci.yml': 'steps:\n  - uses: actions/checkout@abc # v4\n  - uses: github/codeql-action/init@def\n  - uses: ./local\n',
      'Dockerfile': '\uFEFFFROM node:22-slim AS build\nFROM build\nFROM ghcr.io/org/base@sha256:00\n',
      'src/main.mjs': "spawnSync('gh', ['pr']);\nexecFileSync('/usr/bin/podman', []);\nconst rows = db.exec('SELECT 1');\n",
      'src/main.test.mjs': "spawnSync('mkfifo', []);\n",
    };
    for (const [file, text] of Object.entries(files)) {
      mkdirSync(join(root, file, '..'), { recursive: true });
      writeFileSync(join(root, file), text);
    }
    gitIn(root, 'add', '.');
    gitIn(root, '-c', 'user.name=t', '-c', 'user.email=t@example.com', '-c', 'commit.gpgsign=false', 'commit', '-qm', 'files');
    const worktree = join(makeDir('scout-wt-'), 'wt');
    gitIn(root, 'worktree', 'add', '-q', '--detach', worktree);
    mkdirSync(join(root, '.cedarloom/scout'), { recursive: true });
    writeFileSync(join(root, '.cedarloom/scout/sources.md'), [
      '## Sources',
      '- `typescript-eslint` required: typescript-eslint, `typescript-eslint/typescript-eslint` releases',
      '- `gh-docs` proposed: GitHub CLI manual, https://cli.github.com/manual',
      '- `gh` required: GitHub CLI, `cli/cli` releases',
      '- `checkout` required: checkout, `actions/checkout` releases',
      '- `docusaurus` required: Docusaurus, `facebook/docusaurus` releases',
      '- `chartjs` proposed: Chart.js, `chartjs/Chart.js` releases',
      '- `cobra-releases` required: Cobra, `spf13/cobra` releases',
      '## Skipped',
      '- requests',
    ].join('\n'));

    const out = JSON.parse(run(worktree));
    assert.equal(out.folder, join(realpathSync.native(root), '.cedarloom/scout'));
    assert.deepEqual(out.sources.map((s) => [s.id, s.required]), [['typescript-eslint', true], ['gh-docs', false], ['gh', true], ['checkout', true], ['docusaurus', true], ['chartjs', false], ['cobra-releases', true]]);
    assert.deepEqual(out.missing.map((i) => `${i.kind} ${i.name}`).sort(), [
      'action github/codeql-action',
      'dependency @lhci/cli',
      'dependency tomli',
      'dependency typescript',
      'image ghcr.io/org/base',
      'image node',
      'program podman',
    ]);
  });
});

test('run skips non-matching tracked files before opening them while keeping every matched file kind', () => {
  withTempDirs(({ makeRepo }) => {
    const root = makeRepo();
    const files = {
      'Gemfile': "gem 'rails'\n",
      'action.yml': 'runs:\n  steps:\n    - uses: actions/setup-node@v4\n',
      'Containerfile': 'FROM alpine:3.20\n',
      'app.dockerfile': 'FROM python:3.12-slim\n',
      '.devcontainer/devcontainer.json': '{"image": "mcr.microsoft.com/devcontainers/base:ubuntu"}\n',
      '.github/docker-compose.yml': '  - uses: docker/login-action@v3\n  image: redis:7\n',
      'src/tool.py': "subprocess.run(['jq', '.'])\n",
      'blocked/README.md': '# docs\n',
      'blocked/logo.png': 'not-a-png',
      'blocked/config.yml': 'image: nginx:1\n',
      'blocked/tsconfig.json': '{"compilerOptions": {}}\n',
      'blocked/.github/CODEOWNERS': '* @org/team\n',
      'blocked/test/fixtures/package.json': '{"dependencies": {"fixture": "1"}}\n',
      'blocked/tests/Dockerfile': 'FROM ubuntu:24.04\n',
      'blocked/__tests__/app.ts': "spawnSync('curl', [])\n",
      'blocked/fixtures/compose.yml': 'image: postgres:16\n',
      'blocked/src/main.test.mjs': "spawnSync('sed', [])\n",
      'blocked/src/main_spec.py': "subprocess.run(['awk'])\n",
    };
    for (const [file, text] of Object.entries(files)) {
      mkdirSync(join(root, file, '..'), { recursive: true });
      writeFileSync(join(root, file), text);
    }
    gitIn(root, 'add', '.');
    // Replacing the tracked folder with a regular file makes openSync throw ENOTDIR if scout opens any blocked/* path.
    rmSync(join(root, 'blocked'), { recursive: true, force: true });
    writeFileSync(join(root, 'blocked'), 'not a directory\n');

    const out = JSON.parse(run(root));
    assert.deepEqual(out.missing, [
      { kind: 'image', name: 'mcr.microsoft.com/devcontainers/base', file: '.devcontainer/devcontainer.json' },
      { kind: 'action', name: 'docker/login-action', file: '.github/docker-compose.yml' },
      { kind: 'image', name: 'redis', file: '.github/docker-compose.yml' },
      { kind: 'image', name: 'alpine', file: 'Containerfile' },
      { kind: 'dependency', name: 'rails', file: 'Gemfile' },
      { kind: 'action', name: 'actions/setup-node', file: 'action.yml' },
      { kind: 'image', name: 'python', file: 'app.dockerfile' },
      { kind: 'program', name: 'jq', file: 'src/tool.py' },
    ]);
  });
});

test('run refuses a bare clone', () => {
  withTempDirs(({ makeRepo }) => {
    const bare = makeRepo(true);
    assert.throws(() => run(bare), Refused);
  });
});

test('scout.mts CLI --help and standalone run work without cedarloom on PATH', () => {
  withTempDirs(({ makeDir, makeRepo }) => {
    const helpRes = runScoutCli(SCOUT_SCRIPT, ['--help'], makeDir('scout-help-'));
    assert.equal(helpRes.status, 0, helpRes.stderr);
    assert.match(helpRes.stdout, /Usage.*node scout\.mts/);

    const repoDir = makeRepo();
    writeFileSync(join(repoDir, 'package.json'), JSON.stringify({ dependencies: { zod: '3' } }));
    gitIn(repoDir, 'add', 'package.json');
    gitIn(repoDir, '-c', 'user.name=t', '-c', 'user.email=t@example.com', '-c', 'commit.gpgsign=false', 'commit', '-qm', 'init');

    const res = runScoutCli(SCOUT_SCRIPT, [], repoDir);
    assert.equal(res.status, 0, res.stderr);
    const out = JSON.parse(res.stdout);
    assert.equal(out.folder, join(realpathSync.native(repoDir), '.cedarloom/scout'));
    assert.deepEqual(out.sources, []);
    assert.deepEqual(out.watch, []);
    assert.deepEqual(out.skipped, []);
    assert.deepEqual(out.missing, [{ kind: 'dependency', name: 'zod', file: 'package.json' }]);
    assert.match(readFileSync(join(repoDir, '.git/info/exclude'), 'utf8'), /^\.cedarloom\/scout\/$/m);

    const bare = makeRepo(true);
    assert.equal(runScoutCli(SCOUT_SCRIPT, [], bare).status, 1);

    writeFileSync(join(repoDir, '.cedarloom/scout/sources.md'), '## Sources\n- bad line\n');
    assert.equal(runScoutCli(SCOUT_SCRIPT, [], repoDir).status, 2);
  });
});

test('reading a tracked file of 1 MiB built to make its patterns backtrack ends', () => {
  const MiB = 1 << 20;
  const files = [
    ['.github/workflows/a.yml', '\n'.repeat(MiB)],
    ['.github/workflows/b.yml', ' '.repeat(MiB)],
    ['Gemfile', '\n'.repeat(MiB)],
    ['Dockerfile', '\n'.repeat(MiB)],
    ['compose.yml', '\n'.repeat(MiB)],
    ['devcontainer.json', `{"image": "${'@'.repeat(MiB)}\n"}`],
    ['go.mod', 'a.b/'.repeat(MiB / 4)],
    ['pyproject.toml', `dependencies = [${'\n'.repeat(MiB)}]`],
    ['pyproject.toml', 'dependencies=[\n'.repeat(MiB / 16)],
    ['src/a.mjs', 'a'.repeat(MiB)],
    ['src/b.mjs', `a(${' '.repeat(MiB)}`],
  ];
  const script = `import { items } from ${JSON.stringify(new URL('../skills/scout/scripts/scout.mts', import.meta.url).href)};
for (const [path, text] of ${JSON.stringify(files)}) items(path, text);`;
  // A hang guard, not a measurement: each file takes milliseconds, a backtracking pattern hours.
  const r = spawnSync(process.execPath, ['--input-type=module'], { input: script, timeout: 60_000, killSignal: 'SIGKILL', windowsHide: true, encoding: 'utf8' });
  assert.equal(r.signal, null);
  assert.equal(r.status, 0, r.stderr);
});
