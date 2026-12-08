// The repository's check, the one command before a push and the steps checks.yml runs: the checks-core steps that need no
// container, the TypeScript check, the plugin tests and the CLI tests. It prints one line per step, the tail of a failed
// step's output, and exits 1 on a failure. actionlint, REUSE and zizmor run in checks.yml only.
// Usage: node .github/scripts/check.mjs [--changed <base>] [--only core|plugin|cli]
//   --changed <base>  the core group, and the plugin and CLI tests only when the change since the merge base with <base>
//                     (commits, uncommitted and untracked files) touches their area.
//   --only <group>    one group: what one job of checks.yml runs.
import { spawnSync } from 'node:child_process';
import { mkdtempSync, openSync, closeSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const GIT = '/usr/bin/git';
// The lines of a failed step's output it prints: all of them in CI, whose log is read once the run ends.
const TAIL = process.env.CI ? Infinity : 40;
const node = (...args) => [process.execPath, ...args];
const testEnv = ['--import', './.github/scripts/plugin-test-env.mjs', '--test'];
// git grep: 0 match, 1 no match, anything else an error (for example a pattern PCRE rejects).
const noMatch = (pattern, pathspecs) => ({ argv: [GIT, 'grep', '-nIP', pattern, '--', '.', ...pathspecs], pass: 1 });

const GROUPS = {
  core: [
    // Em dash and emoji in tracked text files; lockfiles, PNG files and the generated changelogs (release-please's breaking-changes heading has U+26A0) excluded.
    ['Forbidden characters', [noMatch('\\x{2014}|[\\x{1F000}-\\x{1FAFF}\\x{2300}-\\x{23FF}\\x{2600}-\\x{27BF}\\x{2B00}-\\x{2BFF}]|\\x{FE0F}', [':!*package-lock.json', ':!*.png', ':!*CHANGELOG.md'])]],
    // One minimum Claude Code version, stated in the README's Requirements: any other 2.1.x version fails. Changelogs, tests, package manifests and lockfiles, workflows (action pin comments), the CI pin and the bench README (the version its isolation was tried on) are exempt.
    ['Claude Code version', [noMatch('(?<![\\d.])2\\.1\\.(?!330(?!\\d))\\d+', [':!*CHANGELOG.md', ':!.github/claude-code', ':!*.test.*', ':!*/test/*', ':!.github/workflows', ':!*package-lock.json', ':!*package.json', ':!bench/README.md'])]],
    // tsc type-checks the .mts sources Node runs as they are (noEmit); every plugin script outside the unconverted list is a .mts.
    ['TypeScript check', [['npm', 'ci', '--ignore-scripts', '--no-audit', '--no-fund'], node('node_modules/typescript/bin/tsc', '-p', '.'), node('.github/scripts/typescript-sources.mjs')]],
    // The chart libraries the usage report inlines into its page equal the installed root devDependencies.
    ['Vendored charts', [node('.github/scripts/vendor-charts.mjs', '--check')]],
    // Own skills: front matter, name, quoted description, size, link targets, Codex policy.
    ['Skill lint', [node('--test', '.github/scripts/skill-lint.test.mjs'), node('.github/scripts/skill-lint.mjs')]],
    ['PR title pattern', [node('--test', '.github/scripts/pr-title.test.mjs')]],
    // The CedarLoom Directory reads brand/capabilities.json at a pinned commit.
    ['Brand capabilities', [node('--test', '.github/scripts/brand-capabilities.test.mjs')]],
    // A plugin installs as its folder alone: paths outside it, imports of other packages and another plugin's matcher prefix fail, and Orca text fails outside the orchestration parts (adapters, watcher, coordinate and assistant skills, worker rules, tests).
    ['Plugin boundary', [node('--test', '.github/scripts/plugin-boundary.test.mjs'), node('.github/scripts/plugin-boundary.mjs')]],
    // release.yml never lets a later push cancel the release job.
    ['Release workflows', [node('--test', '.github/scripts/release-workflows.test.mjs')]],
    // The docs/skills.md table is generated from the skills' front matter.
    ['Skills page', [node('--test', '.github/scripts/skills-doc.test.mjs'), node('.github/scripts/skills-doc.mjs', '--check')]],
    // The Codex and Antigravity files of the plugin are generated from its Claude Code hooks, agents and manifest.
    ['Host files', [node('.github/scripts/host-files.mjs', '--check')]],
    // The site's pages link repository files by relative path, so a release build links them at its tag.
    ['Site links', [node('.github/scripts/site-links.mjs')]],
    // brand/sites.json, the top bar every CedarLoom site shares.
    ['Site list', [node('--test', 'brand/sites.test.mjs')]],
    // The budget in .github/token-budget.json binds here, a required check; token-budget.yml only reports the change.
    ['Token budget', [node('--test', '.github/scripts/token-budget-block.test.mjs'), node('plugins/cedarloom/skills/debloat/token-budget.mjs', 'check', '--budget-only')]],
  ],
  // The plugin's scripts and hooks under Node.js alone: no app and no install.
  plugin: [['Plugin tests', [node(...testEnv, 'plugins/cedarloom/test/*.test.mjs')]]],
  // The CLI runs the plugin's scripts, so a plugin change reaches its tests too.
  cli: [['CLI tests', [node(...testEnv, 'cli/test/*.test.mjs')]]],
};
// The area of each test group, as path prefixes; the core group always runs.
const AREAS = {
  plugin: ['plugins/', '.github/scripts/plugin-test-env.mjs'],
  cli: ['cli/', 'plugins/', '.github/scripts/plugin-test-env.mjs'],
};

function fail(message) {
  console.error(`check: ${message}`);
  process.exit(1);
}

function git(...args) {
  const r = spawnSync(GIT, args, { cwd: root, encoding: 'utf8' });
  if (r.status !== 0) fail(`git ${args.join(' ')} failed: ${r.error?.message ?? r.stderr.trim()}`);
  return r.stdout.split('\n').filter(Boolean);
}

function changedFiles(base) {
  if (base.startsWith('-')) fail(`--changed takes a base ref, not ${base}`);
  return [...git('diff', '--name-only', '--merge-base', base), ...git('ls-files', '--others', '--exclude-standard')];
}

// Runs the step's commands in order up to the first failure; stdout and stderr share one file, so the tail keeps their order.
function run(commands, out) {
  for (const { argv: [program, ...args], pass = 0 } of commands.map(c => (Array.isArray(c) ? { argv: c } : c))) {
    const fd = openSync(out, 'w');
    const r = spawnSync(program, args, { cwd: root, stdio: ['ignore', fd, fd] });
    closeSync(fd);
    if (r.status !== pass) return r.error ? `${r.error.message}` : readFileSync(out, 'utf8') || `exit ${r.status ?? r.signal}`;
  }
  return null;
}

const { values } = parseArgs({ options: { changed: { type: 'string' }, only: { type: 'string' } } });
if (values.only !== undefined && !Object.hasOwn(GROUPS, values.only)) fail(`--only takes one of ${Object.keys(GROUPS).join(', ')}`);
const files = values.changed === undefined ? null : changedFiles(values.changed);
const tmp = mkdtempSync(join(tmpdir(), 'cl-check-'));
let failed = false;
try {
  for (const [group, steps] of Object.entries(GROUPS)) {
    if (values.only !== undefined && group !== values.only) continue;
    if (group === 'core') console.log('SKIP  actionlint, REUSE, zizmor: they run in checks.yml');
    const area = AREAS[group];
    if (files && area && !files.some(f => area.some(p => f.startsWith(p)))) {
      for (const [name] of steps) console.log(`SKIP  ${name}: no change under ${area.join(', ')}`);
      continue;
    }
    for (const [name, commands] of steps) {
      const start = Date.now();
      const error = run(commands, join(tmp, 'out'));
      const time = `${((Date.now() - start) / 1000).toFixed(1)}s`;
      if (error === null) {
        console.log(`PASS  ${name} (${time})`);
        continue;
      }
      failed = true;
      console.log(`FAIL  ${name} (${time})`);
      for (const line of error.trimEnd().split('\n').slice(-TAIL)) console.log(`      ${line}`);
    }
  }
} finally {
  rmSync(tmp, { recursive: true, force: true });
}
process.exit(failed ? 1 : 0);
