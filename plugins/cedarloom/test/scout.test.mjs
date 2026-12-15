import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { BadInput, Refused, parseSources, prepare, run } from '../skills/scout/scripts/scout.mts';
import { GIT } from '../skills/audit/scripts/token-budget.mts';

const repo = () => {
  const root = mkdtempSync(join(tmpdir(), 'scout-'));
  execFileSync(GIT, ['init', '-q', root]);
  return root;
};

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
  for (const where of ['`a/b` `../secret`', '`a/b; rm -rf ~` releases', 'http://example.com', 'https://localhost/x', 'https://localhost./x', 'https://127.0.0.1/x', 'https://[::1]/x', 'file:///etc/passwd']) {
    assert.throws(() => parseSources(`## Sources\n- \`x\` required: X, ${where}`), BadInput, where);
  }
});

test('prepare keeps the folder out of git and refuses a link or tracked files', () => {
  const root = repo();
  prepare(root);
  assert.match(readFileSync(join(root, '.git/info/exclude'), 'utf8'), /^\.cedarloom\/scout\/$/m);

  const negated = repo();
  writeFileSync(join(negated, '.gitignore'), '.cedarloom/scout/*\n!.cedarloom/scout/report-2026*.md\n');
  prepare(negated);
  assert.match(readFileSync(join(negated, '.git/info/exclude'), 'utf8'), /^\.cedarloom\/scout\/$/m);

  const linked = repo();
  mkdirSync(join(linked, '.cedarloom'));
  symlinkSync(tmpdir(), join(linked, '.cedarloom/scout'));
  assert.throws(() => prepare(linked), Refused);

  const tracked = repo();
  mkdirSync(join(tracked, '.cedarloom/scout'), { recursive: true });
  writeFileSync(join(tracked, '.cedarloom/scout/sources.md'), '## Sources\n');
  execFileSync(GIT, ['-C', tracked, 'add', '-f', '.cedarloom/scout/sources.md']);
  assert.throws(() => prepare(tracked), Refused);

  const otherCase = repo();
  mkdirSync(join(otherCase, '.CedarLoom/Scout'), { recursive: true });
  writeFileSync(join(otherCase, '.CedarLoom/Scout/sources.md'), '## Sources\n');
  execFileSync(GIT, ['-C', otherCase, 'add', '-f', '.CedarLoom/Scout/sources.md']);
  assert.throws(() => prepare(otherCase), /\.CedarLoom\/Scout\/sources\.md is tracked/);

  const submodule = repo();
  execFileSync(GIT, ['-C', submodule, 'update-index', '--add', '--cacheinfo', `160000,${'a'.repeat(40)},.cedarloom`]);
  assert.throws(() => prepare(submodule), /\.cedarloom is tracked/);

  const linkExclude = repo();
  const target = join(linkExclude, 'target.txt');
  writeFileSync(target, 'keep\n');
  const exclude = join(linkExclude, '.git/info/exclude');
  rmSync(exclude, { force: true });
  symlinkSync(target, exclude);
  assert.throws(() => prepare(linkExclude), { code: 'ELOOP' });
  assert.equal(readFileSync(target, 'utf8'), 'keep\n');
});

test('the run lists each dependency, action, image and program no source covers, from any worktree of the clone', () => {
  const root = repo();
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
  const git = (...args) => execFileSync(GIT, ['-C', root, '-c', 'user.name=t', '-c', 'user.email=t@example.com', '-c', 'commit.gpgsign=false', ...args]);
  git('add', '.');
  git('commit', '-qm', 'files');
  const worktree = join(mkdtempSync(join(tmpdir(), 'scout-wt-')), 'wt');
  git('worktree', 'add', '-q', '--detach', worktree);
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
  assert.equal(out.folder, join(realpathSync(root), '.cedarloom/scout'));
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

test('the run refuses a bare clone', () => {
  const bare = mkdtempSync(join(tmpdir(), 'scout-bare-'));
  execFileSync(GIT, ['init', '-q', '--bare', bare]);
  assert.throws(() => run(bare), Refused);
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
  const r = spawnSync(process.execPath, ['--input-type=module'], { input: script, timeout: 60_000, killSignal: 'SIGKILL', encoding: 'utf8' });
  assert.equal(r.signal, null);
  assert.equal(r.status, 0, r.stderr);
});
