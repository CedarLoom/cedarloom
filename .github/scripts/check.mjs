// The repository's check, the one command before a push and the steps checks.yml runs: the checks-core steps that need no
// container, the TypeScript check, and the plugin and CLI tests, which are held to the coverage floors of .github/coverage.json.
// It prints one line per step, the tail of a failed step's output (in CI each step's whole output), and exits 1 on a failure.
// actionlint, REUSE and zizmor run in checks.yml only.
// Usage: node .github/scripts/check.mjs [--changed <base>] [--only core|plugin|cli]
//   --changed <base>  the core group, and the plugin and CLI tests only when the change since the merge base with <base>
//                     (commits, uncommitted and untracked files) touches their area; their changed lines are held to the
//                     changed-line floor, and no floor may be lower than at the merge base.
//   --only <group>    one group, run even when --changed finds no change in its area: what one job of checks.yml runs.
import { spawnSync } from 'node:child_process';
import { closeSync, existsSync, fstatSync, mkdtempSync, openSync, readdirSync, readFileSync, readSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const GIT = '/usr/bin/git';
const CI = Boolean(process.env.CI);
const node = (...args) => [process.execPath, ...args];
// Vitest under this Node.js, with vitest.config.mjs; it needs the root install, which each group runs before its tests.
const vitest = (...args) => node('node_modules/vitest/vitest.mjs', 'run', ...args);
const install = ['pnpm', 'install', '--frozen-lockfile', '--ignore-scripts'];
// Per test group, line, branch and function floors in percent; changedLines is the floor of a change's lines.
const FLOORS = '.github/coverage.json';
const floors = JSON.parse(readFileSync(join(root, FLOORS), 'utf8'));
const tmp = mkdtempSync(join(tmpdir(), 'cl-check-'));
process.on('exit', () => rmSync(tmp, { recursive: true, force: true }));
// git grep: 0 match, 1 no match, anything else an error (for example a pattern PCRE rejects, as in a non-UTF-8 locale).
const noMatch = (pattern, pathspecs, scope = ['.']) => ({ argv: [GIT, 'grep', '-nIP', pattern, '--', ...scope, ...pathspecs], pass: 1, env: { LC_ALL: 'C.UTF-8' } });
// The test files in the given folders, with the coverage of the package's own scripts (in the test processes and the processes they
// start), tests, their helpers and the vendored charts apart, held to the group's floors (the CLI tests also run plugin scripts)
// and written as lcov for changedLines; a step with none fails rather than passing with no test run.
function tests(group, pkg, ...dirs) {
  const files = dirs.flatMap(d => (existsSync(join(root, d)) ? readdirSync(join(root, d)).filter(f => f.endsWith('.test.mjs')).map(f => `${d}/${f}`) : []));
  if (!files.length) return { error: `no test files in ${dirs.join(', ')}` };
  const { lines, branches, functions } = floors[group];
  return vitest('--coverage.enabled', '--coverage.autoAttachSubprocess', `--coverage.include=${pkg}/**/*.{mjs,mts}`, '--coverage.exclude=**/test/**',
    '--coverage.exclude=**/*.d.mts', '--coverage.exclude=**/vendor/**', `--coverage.thresholds.lines=${lines}`, `--coverage.thresholds.branches=${branches}`,
    `--coverage.thresholds.functions=${functions}`, '--coverage.reporter=text-summary', '--coverage.reporter=lcovonly', `--coverage.reportsDirectory=${join(tmp, group)}`, ...files);
}

// With --changed: the group's floors are no lower than at the merge base, and the changed lines of the package's scripts are
// covered at least to the changed-line floor, blank lines apart. A script the tests never load counts each changed line as uncovered.
function changedLines(group, prefix) {
  if (!files) return { ok: true, text: '' };
  const base = values.changed;
  const errors = [];
  const mergeBase = git('merge-base', base, 'HEAD')[0].trim();
  if (git('ls-tree', '-z', '--name-only', mergeBase, '--', FLOORS).length) {
    const old = JSON.parse(git('show', `${mergeBase}:${FLOORS}`).join(''));
    const pairs = [...Object.entries(old[group] ?? {}).map(([k, was]) => [`${group}.${k}`, was, floors[group]?.[k]]), ['changedLines', old.changedLines, floors.changedLines]];
    for (const [name, was, now] of pairs) if (!(now >= was)) errors.push(`${FLOORS}: ${name} is ${now}, below ${was} at the merge base; a floor only rises`);
  }
  // lcov: SF:<path> opens a file, DA:<line>,<hits> is one executable line.
  const report = new Map();
  let current;
  for (const line of readFileSync(join(tmp, group, 'lcov.info'), 'utf8').split('\n')) {
    if (line.startsWith('SF:')) report.set(line.slice(3), (current = new Map()));
    else if (line.startsWith('DA:')) {
      const [n, hits] = line.slice(3).split(',');
      current.set(Number(n), Number(hits));
    }
  }
  // Per changed file of the package: its added or edited lines. Rename detection keeps a moved
  // script to its edited lines; a header line counts only before the file's first hunk.
  const changed = new Map();
  let entry;
  let header = false;
  // Unquoted paths with fixed prefixes, whatever the user's diff config; git ends a path that holds a space with a tab.
  for (const line of git('-c', 'core.quotePath=false', 'diff', '-U0', '-M', '--no-color', '--no-ext-diff', '--src-prefix=a/', '--dst-prefix=b/', '--merge-base', base, '--', prefix).join('').split('\n')) {
    const hunk = /^@@ -\S+ \+(\d+)(?:,(\d+))? @@/.exec(line);
    if (line.startsWith('diff --git ')) [entry, header] = [[], true];
    else if (header && line.startsWith('+++ b/')) changed.set(line.slice(6).replace(/\t$/, ''), entry);
    else if (hunk) {
      header = false;
      for (let i = 0; i < Number(hunk[2] ?? 1); i++) entry.push(Number(hunk[1]) + i);
    }
  }
  // shortcut: an uncommitted move counts as a new file; commit it for a rename-aware count.
  for (const f of git('ls-files', '-z', '--others', '--exclude-standard')) if (f.startsWith(prefix)) changed.set(f, null);
  let total = 0;
  let covered = 0;
  const uncovered = [];
  for (const [f, lines] of changed) {
    const hits = report.get(f);
    if (!hits && !(/\.m[jt]s$/.test(f) && !f.endsWith('.d.mts') && !f.includes('/test/'))) continue;
    const text = readFileSync(join(root, f), 'utf8').split('\n');
    const missed = [];
    for (const n of lines ?? text.map((_, i) => i + 1)) {
      const h = hits ? hits.get(n) : 0;
      if (h === undefined || !text[n - 1]?.trim()) continue;
      total++;
      if (h === 0) missed.push(n);
      else covered++;
    }
    if (missed.length) uncovered.push(`${f}:${missed.join(',')}`);
  }
  const summary = `changed lines: ${covered} of ${total} covered, floor ${floors.changedLines}%`;
  if (total && (covered / total) * 100 < floors.changedLines) errors.push(`${summary}; uncovered: ${uncovered.join(' ')}`);
  return { ok: !errors.length, text: `${errors.length ? errors.join('\n') : summary}\n` };
}

const GROUPS = {
  core: [
    // Em dash and emoji in tracked text files; lockfiles, PNG files and the generated changelogs (release-please's breaking-changes heading has U+26A0) excluded.
    ['Forbidden characters', [noMatch('\\x{2014}|[\\x{1F000}-\\x{1FAFF}\\x{2300}-\\x{23FF}\\x{2600}-\\x{27BF}\\x{2B00}-\\x{2BFF}]|\\x{FE0F}', [':!*pnpm-lock.yaml', ':!*.png', ':!*CHANGELOG.md'])]],
    // One minimum Claude Code version, stated in the README's Requirements: any other 2.1.x version fails. Changelogs, tests, package manifests and lockfiles, workflows (action pin comments), the CI pin and the bench README (the version its isolation was tried on) are exempt.
    ['Claude Code version', [noMatch('(?<![\\d.])2\\.1\\.(?!330(?!\\d))\\d+', [':!*CHANGELOG.md', ':!.github/claude-code', ':!*.test.*', ':!*/test/*', ':!.github/workflows', ':!*pnpm-lock.yaml', ':!*package.json', ':!*pnpm-workspace.yaml', ':!bench/README.md'])]],
    // The rules, skills, agents and hook lines every host loads hold on every host: a host's command prefix (Antigravity's bare slash apart), tool or built-in command belongs in its notes, plugins/*/hosts/<host>.md. OpenCode's tools are common words, so they count as tools in code form before "tool". The host hook files are exempt; the generated host folders lie outside the scope.
    ['Host-neutral text', [noMatch('/cedarloom:|\\$cedarloom:|@cedarloom-|AskUserQuestion|EnterPlanMode|ask_question|run_command|`(?:question|shell|subagent|skill|webfetch|websearch)` tool|/code-review|/security-review|/skill-doctor|(?<![\\w.-])/(?:clear|compact)\\b', [':!plugins/*/hooks/claude-code.json', ':!plugins/*/hooks/codex.json', ':!plugins/*/hooks/antigravity.mts', ':!plugins/*/hooks/opencode.mts'], [':(glob)plugins/*/instructions/**', ':(glob)plugins/*/skills/**', ':(glob)plugins/*/claude-code/agents/**', ':(glob)plugins/*/hooks/**'])]],
    // tsc type-checks the .mts sources Node runs as they are (noEmit), Oxlint lints the plugin's .mts sources by .oxlintrc.json;
    // every plugin script outside the unconverted list is a .mts.
    ['TypeScript check', [install, node('node_modules/typescript/bin/tsc', '-p', '.'), ['pnpm', 'exec', 'oxlint', 'plugins'], node('.github/scripts/typescript-sources.mjs')]],
    // The chart libraries the usage report inlines into its page equal the installed root devDependencies.
    ['Vendored charts', [node('.github/scripts/vendor-charts.mjs', '--check')]],
    // Own skills: front matter, name, quoted description, size, link targets, Codex policy; then the instruction lint every
    // repository gets (plugins/cedarloom/lint.mts), which fails on an error and prints its warnings.
    ['Skill lint', [vitest('.github/scripts/skill-lint.test.mjs'), node('.github/scripts/skill-lint.mjs'), node('plugins/cedarloom/lint.mts')]],
    ['PR title pattern', [vitest('.github/scripts/pr-title.test.mjs')]],
    // The CedarLoom Directory reads brand/capabilities.json at a pinned commit.
    ['Brand capabilities', [vitest('.github/scripts/brand-capabilities.test.mjs')]],
    // A plugin installs as its folder alone: paths outside it, imports of other packages and another plugin's matcher prefix fail, and Orca text fails outside the orchestration parts (adapters, watcher, coordinate and assistant skills, worker rules, tests).
    ['Plugin boundary', [vitest('.github/scripts/plugin-boundary.test.mjs'), node('.github/scripts/plugin-boundary.mjs')]],
    // release.yml never lets a later push cancel the release job.
    ['Release workflows', [vitest('.github/scripts/release-workflows.test.mjs')]],
    // The docs/skills.md table is generated from the skills' front matter.
    ['Skills page', [vitest('.github/scripts/skills-doc.test.mjs'), node('.github/scripts/skills-doc.mjs', '--check')]],
    // The Codex, Antigravity and OpenCode files of the plugin are generated from its Claude Code hooks, agents, skills and manifest.
    ['Host files', [node('.github/scripts/host-files.mjs', '--check')]],
    // The site's pages link repository files by relative path, so a release build links them at its tag.
    ['Site links', [node('.github/scripts/site-links.mjs')]],
    // The bench campaign stops at the watcher's usage lines; the baseline counts the watcher's recorded runs.
    ['Bench', [vitest('bench/lib.test.mjs', 'bench/baseline.test.mjs')]],
    // brand/sites.json, the top bar every CedarLoom site shares.
    ['Site list', [vitest('brand/sites.test.mjs')]],
    // The budget in .github/token-budget.json binds here, a required check; token-budget.yml only reports the change.
    ['Token budget', [vitest('.github/scripts/token-budget-block.test.mjs'), node('plugins/cedarloom/skills/audit/token-budget.mts', 'check', '--budget-only')]],
  ],
  // The plugin's scripts and hooks as Node.js runs them, with no app; the root install brings only the test runner.
  plugin: [['Plugin tests', [install, tests('plugin', 'plugins', ...readdirSync(join(root, 'plugins')).map(p => `plugins/${p}/test`)), () => changedLines('plugin', 'plugins/')]]],
  // The CLI runs the plugin's scripts, so a plugin change reaches its tests too.
  cli: [['CLI tests', [install, tests('cli', 'cli', 'cli/test'), () => changedLines('cli', 'cli/')]]],
};
// The area of each test group, as path prefixes; the core group always runs.
const AREAS = {
  plugin: ['plugins/', '.github/scripts/plugin-test-env.mjs', 'vitest.config.mjs', 'pnpm-lock.yaml', FLOORS],
  cli: ['cli/', 'plugins/', '.github/scripts/plugin-test-env.mjs', 'vitest.config.mjs', 'pnpm-lock.yaml', FLOORS],
};

function fail(message) {
  console.error(`check: ${message}`);
  process.exit(1);
}

function git(...args) {
  const r = spawnSync(GIT, args, { cwd: root, encoding: 'utf8' });
  if (r.status !== 0) fail(`git ${args.join(' ')} failed: ${r.error?.message ?? r.stderr.trim()}`);
  return r.stdout.split('\0').filter(Boolean);
}

// -z keeps paths unquoted; --no-renames lists a moved file's old path too.
function changedFiles(base) {
  if (base.startsWith('-')) fail(`--changed takes a base ref, not ${base}`);
  return [...git('diff', '-z', '--name-only', '--no-renames', '--merge-base', base), ...git('ls-files', '-z', '--others', '--exclude-standard')];
}

// Runs the step's commands in order up to the first failure; stdout and stderr share one file, so the output keeps their order.
function run(commands, out) {
  let text = '';
  for (const command of commands) {
    if (typeof command === 'function') {
      const r = command();
      text += r.text;
      if (!r.ok) return { ok: false, text };
      continue;
    }
    if ('error' in command) return { ok: false, text: command.error };
    const { argv: [program, ...args], pass = 0, env = {} } = Array.isArray(command) ? { argv: command } : command;
    // Read back through the same descriptor, never by path again.
    const fd = openSync(out, 'w+');
    const r = spawnSync(program, args, { cwd: root, env: { ...process.env, ...env }, stdio: ['ignore', fd, fd] });
    const buf = Buffer.alloc(fstatSync(fd).size);
    readSync(fd, buf, 0, buf.length, 0);
    closeSync(fd);
    text += buf.toString('utf8');
    if (r.status !== pass) return { ok: false, text: r.error?.message ?? (text || `exit ${r.status ?? r.signal}`) };
  }
  return { ok: true, text };
}

const { values } = parseArgs({ options: { changed: { type: 'string' }, only: { type: 'string' } } });
if (values.only !== undefined && !Object.hasOwn(GROUPS, values.only)) fail(`--only takes one of ${Object.keys(GROUPS).join(', ')}`);
const files = values.changed === undefined ? null : changedFiles(values.changed);
let failed = false;
for (const [group, steps] of Object.entries(GROUPS)) {
  if (values.only !== undefined && group !== values.only) continue;
  if (group === 'core' && !CI) console.log('SKIP  actionlint, REUSE, zizmor: they run in checks.yml');
  const area = AREAS[group];
  if (files && area && values.only === undefined && !files.some(f => area.some(p => f.startsWith(p)))) {
    for (const [name] of steps) console.log(`SKIP  ${name}: no change under ${area.join(', ')}`);
    continue;
  }
  for (const [name, commands] of steps) {
    const start = Date.now();
    const { ok, text } = run(commands, join(tmp, 'out'));
    failed ||= !ok;
    console.log(`${ok ? 'PASS' : 'FAIL'}  ${name} (${((Date.now() - start) / 1000).toFixed(1)}s)`);
    // CI prints each step's whole output unindented, so its ::warning:: and ::error:: lines become annotations.
    if (CI) {
      if (text.trim()) console.log(text.trimEnd());
      if (!ok) console.log(`::error::${name} failed`);
    } else if (!ok) {
      for (const line of text.trimEnd().split('\n').slice(-40)) console.log(`      ${line}`);
    }
  }
}
process.exit(failed ? 1 : 0);
