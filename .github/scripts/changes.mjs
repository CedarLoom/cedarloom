// Which areas a change reaches: check.mjs --changed names or, in CI, runs the test groups of AREAS, and the job `changes` of ci.yml decides its
// path-scoped jobs from JOBS, which add what only CI installs (the workflow, the tool pins, the actions).
// Usage: node .github/scripts/changes.mjs <event> <base>  prints one `<job>=true|false` line per job of JOBS, for $GITHUB_OUTPUT:
//   pull_request  each job whose paths the change since <base> reaches
//   push          the same, for pages.yml's deploy of a site change on main
//   merge_group   the same for plugin, app, devcontainer and site; cli and srt always, since the queue is the full test of what reaches main;
//                 macos never, since a job GitHub finds no Mac for would drop the entry
//   schedule      every job but macos, on unchanged code
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, posix, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { importGraph } from './e2e-affected.mjs';
import { isMain } from './main.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const GIT = '/usr/bin/git';
const TEST_ENV = ['.github/scripts/plugin-test-env.mjs', '.github/scripts/ts-strip-cache.mjs', '.github/scripts/agent-files.mjs'];
// A change to how CI picks its jobs runs them all.
const SELF = ['.github/workflows/ci.yml', '.github/scripts/changes.mjs', '.github/scripts/e2e-affected.mjs'];
// What every Node.js job installs, and the action that does it: pnpm from ci/tools, then the workspace's packages.
const SETUP = '.github/actions/setup/';
const INSTALL = [SETUP, 'ci/tools/', 'package.json', 'pnpm-workspace.yaml', 'pnpm-lock.yaml'];

function git(...args) {
  const r = spawnSync(GIT, args, { cwd: root, encoding: 'utf8' });
  if (r.status !== 0) throw new Error(`git ${args.join(' ')} failed: ${r.error?.message ?? r.stderr.trim()}`);
  return r.stdout.split('\0').filter(Boolean);
}

let graph;
// The imports of the packages, the plugin, the CLI and the app. A file that is gone stays in it without imports, tracked or only named by one
// that imports it: its removal is a change to what imports it.
function sourceGraph() {
  if (graph) return graph;
  const files = new Set(git('ls-files', '-z', '--', 'packages', 'plugins/cedarloom', 'cli/src', 'app/packages').filter((f) => /\.(?:mts|tsx?)$/.test(f)));
  const texts = new Map();
  for (const f of files) {
    // The graph reads relative imports, so a package's name becomes the path from the file.
    const byPath = (whole, name, module) => {
      if (!existsSync(join(root, 'packages', name))) return whole;
      const target = `packages/${name}/src/${module}.mts`;
      files.add(target);
      return posix.relative(posix.dirname(f), target);
    };
    if (existsSync(join(root, f))) texts.set(f, readFileSync(join(root, f), 'utf8').replace(/@cedarloom\/([\w-]+)\/([\w/-]+)/g, byPath));
  }
  return (graph = importGraph([...files], (f) => texts.get(f) ?? ''));
}
function reach(from) {
  const seen = new Set();
  const walk = (f) => {
    if (seen.has(f)) return;
    seen.add(f);
    const edges = sourceGraph().get(f);
    if (edges) for (const t of [...edges.static, ...edges.dynamic]) walk(t);
  };
  from.forEach(walk);
  return [...seen].sort((a, b) => a.localeCompare(b));
}
// The files of packages/ the app imports, with the package.json that exports each.
function appImports() {
  const files = reach([...sourceGraph().keys()].filter((f) => f.startsWith('app/'))).filter((f) => f.startsWith('packages/'));
  return [...files, ...new Set(files.map((f) => `${f.split('/', 2).join('/')}/package.json`))];
}
// The files of cli/ the packages, the plugin and their tests import.
const cliImports = () => reach([...sourceGraph().keys()].filter((f) => /^(?:packages|plugins)\//.test(f))).filter((f) => f.startsWith('cli/'));

// The app's readers of the --json documents, which contract.test.mjs checks each document against, with the files of app/ they import.
const READERS = ['app/packages/use-cases/scripts/contract-readers.ts', 'app/packages/core/src/contract/', 'app/packages/use-cases/src/contract/'];
const readerFiles = () => [...READERS, ...reach([...sourceGraph().keys()].filter((f) => READERS.some((p) => f.startsWith(p)))).filter((f) => f.startsWith('app/'))];

// The area of each test group of check.mjs, as path prefixes; its core group always runs.
export const AREAS = {
  // hosts.test.mts reads this repository's own config.
  get plugin() { return ['plugins/', 'packages/', 'extensions/', ...cliImports(), 'cedarloom.json', ...TEST_ENV]; },
  // doctor.test.mts builds the plugin.
  cli: ['cli/', 'plugins/', 'packages/', 'extensions/', '.github/scripts/build.mjs', ...TEST_ENV],
  get contract() { return ['cli/', 'plugins/', 'packages/', 'extensions/', ...readerFiles(), '.github/scripts/contract', '.github/scripts/main.mjs', 'package.json', 'pnpm-lock.yaml', ...TEST_ENV.slice(0, 2)]; },
  get app() { return ['app/', ...appImports(), 'cli/contract/', 'package.json', 'pnpm-workspace.yaml', 'pnpm-lock.yaml', 'ci/tools/', '.github/dependency-review-config.json', '.github/scripts/check.mjs']; },
};

// The live srt tests and what they import, statically or by import(), through the packages and the plugin's own files: a file they reach only as a
// spawned program or a hook of the Claude Code they start is missed here, and the merge queue, which always runs srt-linux, holds it.
const SRT_TESTS = ['packages/providers/test/sandbox.test.mts', 'packages/providers/test/proxy.test.mts'];
function srtFiles() {
  for (const t of SRT_TESTS) if (!sourceGraph().has(t)) throw new Error(`${t} is gone: name the live srt tests in SRT_TESTS`);
  return reach(SRT_TESTS);
}

/** The plugin tests that only a Mac runs in full: what plugin-tests-macos of ci.yml runs off the release pull request. */
const MAC_TESTS = ['packages/providers/test/sandbox.test.mts', 'packages/watcher/test/watcher-merge.test.mts'];

/** The path prefixes of each path-scoped job of ci.yml. */
const JOBS = {
  // Scopes plugin-tests on a draft alone: every other run has them.
  plugin: () => [...AREAS.plugin, ...INSTALL, '.github/scripts/check.mjs', ...SELF],
  app: () => [...AREAS.app, SETUP, '.github/actions/playwright-browser/', ...SELF],
  cli: () => [...AREAS.cli, ...INSTALL, '.github/scripts/check.mjs', ...SELF],
  srt: () => [...srtFiles(), 'packages/providers/src/session/', ...TEST_ENV, ...INSTALL, 'ci/srt/', '.github/claude-code/', ...SELF],
  // The dev container and container sandbox engine tests and the code they build, start and clean up.
  devcontainer: () => [
    ...['sandbox/devcontainer.mts', 'sandbox/container.mts', 'sandbox/registry.mts', 'sandbox/srt.mts', 'session/'].map((f) => `packages/providers/src/${f}`),
    ...['antigravity', 'claude', 'codex', 'copilot', 'opencode'].map((host) => `packages/hosts/src/${host}.mts`),
    'packages/contracts/src/sandbox.mts', 'packages/providers/test/devcontainer-engine.test.mts', 'packages/providers/test/container-engine.test.mts', 'packages/shared/test/git-repo.mts', 'packages/shared/src/git.mts', 'packages/shared/src/lock.mts',
    '.github/scripts/agent-files.mjs', ...INSTALL, ...SELF,
  ],
  // The plugin tests on macOS: the job itself with its setup, and MAC_TESTS.
  macos: () => ['.github/workflows/ci.yml', SETUP, ...MAC_TESTS],
  // What the site in site/ renders: its own sources, the pages it publishes from the repository, the skill front matter of the
  // Skills page (skills-doc.mjs reads plugins/), the config schema of the Settings page, the steps, gates and levels of the flow picker (packages/config, packages/flow, packages/shared), the agents' names, the extension contract
  // and schemas of the extension reference (extension-docs.mjs), and the app screenshots the pages bundle.
  site: () => [
    'site/', 'README.md', 'SECURITY.md', 'docs/', 'cli/README.md', 'app/docs/screenshots/', 'plugins/', 'packages/config/src/', 'packages/flow/src/', 'packages/shared/src/', 'packages/hosts/src/', 'packages/contracts/src/', 'packages/extensions/src/', 'cli/contract/', 'app/packages/app/openapi.json', '.claude-plugin/', 'LICENSE', 'LICENSES/', 'REUSE.toml',
    '.github/scripts/skills-doc.mjs', '.github/scripts/extension-docs.mjs', '.github/scripts/main.mjs', '.github/workflows/pages.yml', ...INSTALL, ...SELF,
  ],
};
// The jobs the merge queue runs whatever the change.
const QUEUE_ALWAYS = new Set(['cli', 'srt']);

/** Each job of JOBS: whether it runs for this event and these changed files. */
export function decide(event, changed) {
  return Object.fromEntries(Object.entries(JOBS).map(([job, paths]) => {
    if (event === 'schedule') return [job, job !== 'macos'];
    if (event === 'merge_group' && job === 'macos') return [job, false];
    if (event === 'merge_group' && QUEUE_ALWAYS.has(job)) return [job, true];
    const prefixes = paths();
    return [job, changed.some((f) => prefixes.some((p) => f.startsWith(p)))];
  }));
}

if (isMain(import.meta.url)) {
  const [event, base] = process.argv.slice(2);
  if (!['pull_request', 'push', 'merge_group', 'schedule'].includes(event) || (event !== 'schedule' && (!base || base.startsWith('-')))) {
    console.error('Usage: changes.mjs pull_request|push|merge_group <base> | changes.mjs schedule');
    process.exit(2);
  }
  // -z keeps paths unquoted; --no-renames lists a moved file's old path too.
  const changed = event === 'schedule' ? [] : git('diff', '-z', '--name-only', '--no-renames', base, 'HEAD');
  for (const [job, runs] of Object.entries(decide(event, changed))) console.log(`${job}=${runs}`);
}
