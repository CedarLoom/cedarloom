// Which areas a change reaches: check.mjs --changed names or, in CI, runs the test groups of AREAS, and the job `changes` of ci.yml decides its
// path-scoped jobs from JOBS, which add what only CI installs (the workflow, the tool pins, the actions).
// Usage: node .github/scripts/changes.mjs <event> <base>  prints one `<job>=true|false` line per job of JOBS, for $GITHUB_OUTPUT:
//   pull_request  each job whose paths the change since <base> reaches
//   push          the same, for pages.yml's deploy of a site change on main
//   merge_group   the same, but cli always
//   schedule      every job, on unchanged code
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
// The files of packages/ the app imports or runs, with the package.json that exports each.
function appImports() {
  // The app's tests run config.mts for the config schema.
  const files = reach([...sourceGraph().keys()].filter((f) => f.startsWith('app/') || f === 'packages/config/src/config.mts')).filter((f) => f.startsWith('packages/'));
  return [...files, ...new Set(files.map((f) => `${f.split('/', 2).join('/')}/package.json`))];
}
// The files of cli/ the packages, the plugin and their tests import.
const cliImports = () => reach([...sourceGraph().keys()].filter((f) => /^(?:packages|plugins)\//.test(f))).filter((f) => f.startsWith('cli/'));

// The app's readers of the --json documents, which contract.test.mjs checks each document against, with the files of app/ they import.
const READERS = ['app/packages/use-cases/scripts/contract-readers.ts', 'app/packages/core/src/contract/', 'app/packages/use-cases/src/contract/'];
const readerFiles = () => [...READERS, ...reach([...sourceGraph().keys()].filter((f) => READERS.some((p) => f.startsWith(p)))).filter((f) => f.startsWith('app/'))];

// The area of each test group of check.mjs, as path prefixes; its core group always runs.
export const AREAS = {
  // hosts.test.mts reads this repository's own config, export.test.mts docs/cli/export.md, and that one, session-orca.test.mts and
  // detect.test.mjs schemas of cli/contract/, format-schemas.test.mts the page of the file formats, their schemas and the example extension.
  get plugin() { return ['plugins/', 'packages/', 'extensions/', ...cliImports(), 'cli/contract/', 'docs/cli/export.md', 'cedarloom.json', 'site/docs/file-formats.mdx', 'site/schema/', 'site/extension-example/', ...TEST_ENV]; },
  // doctor.test.mts builds the plugin.
  cli: ['cli/', 'plugins/', 'packages/', 'extensions/', '.github/scripts/build.mjs', ...TEST_ENV],
  get contract() { return ['cli/', 'plugins/', 'packages/', 'extensions/', ...readerFiles(), 'site/schema/', '.github/scripts/contract', '.github/scripts/main.mjs', 'package.json', 'pnpm-lock.yaml', ...TEST_ENV.slice(0, 2)]; },
  // The graph reads no .js file, such as the app's bin and the version check it imports.
  get app() { return ['app/', 'packages/config/src/', ...appImports(), 'packages/shared/src/node-range.js', 'cli/contract/', 'package.json', 'pnpm-workspace.yaml', 'pnpm-lock.yaml', 'ci/tools/', '.github/dependency-review-config.json', '.github/scripts/check.mjs']; },
};

// The live srt tests and what they import, statically or by import(), through the packages and the plugin's own files. What they reach only
// as a spawned program, a file read or the plugin the Claude Code they start loads is named in JOBS.srt.
const SRT_TESTS = ['packages/providers/test/sandbox.test.mts', 'packages/providers/test/proxy.test.mts'];
function srtFiles() {
  for (const t of SRT_TESTS) if (!sourceGraph().has(t)) throw new Error(`${t} is gone: name the live srt tests in SRT_TESTS`);
  return reach(SRT_TESTS);
}

/** The path prefixes of each path-scoped job of ci.yml. */
const JOBS = {
  // Scopes plugin-tests on a pull request: the release pull request runs them whatever the change, the merge queue in plugin-tests-queue.
  plugin: () => [...AREAS.plugin, ...INSTALL, '.github/scripts/check.mjs', ...SELF],
  app: () => [...AREAS.app, SETUP, '.github/actions/playwright-browser/', ...SELF],
  cli: () => [...AREAS.cli, ...INSTALL, '.github/scripts/check.mjs', ...SELF],
  // Scopes the step `Contract` of `static` on a pull request: the merge queue and the weekly run always have it.
  contract: () => [...AREAS.contract, ...INSTALL, '.github/scripts/check.mjs', ...SELF],
  srt: () => [...srtFiles(), 'packages/providers/src/', 'packages/config/src/', ...['.claude-plugin/', 'hooks/', 'release.json'].map((f) => `plugins/cedarloom/${f}`), ...TEST_ENV, ...INSTALL, 'ci/srt/', '.github/claude-code/', ...SELF],
  // The dev container and container sandbox engine tests and the code they build, start and clean up.
  devcontainer: () => [
    ...['sandbox/devcontainer.mts', 'sandbox/container.mts', 'sandbox/registry.mts', 'sandbox/srt.mts', 'session/'].map((f) => `packages/providers/src/${f}`),
    ...['antigravity', 'claude', 'codex', 'copilot', 'opencode'].map((host) => `packages/hosts/src/${host}.mts`),
    'packages/contracts/src/sandbox.mts', 'packages/providers/test/devcontainer-engine.test.mts', 'packages/providers/test/container-engine.test.mts', 'packages/shared/test/git-repo.mts', 'packages/shared/src/git.mts', 'packages/shared/src/lock.mts',
    '.github/scripts/agent-files.mjs', ...INSTALL, ...SELF,
  ],
  // What the build of this repository's own dev container image reads.
  image: () => ['.devcontainer/', '.dockerignore', 'app/tools/uv-requirements.txt', 'ci/tools/', SETUP, ...SELF],
  // What the site in site/ renders: its own sources, the pages it publishes from the repository, the skill front matter of the
  // Skills page (skills-doc.mjs reads plugins/), the config schema of the Settings page, the steps, gates and levels of the flow picker (packages/config, packages/flow, packages/shared), the agents' names, the extension contract
  // and schemas of the extension reference (extension-docs.mjs), and the app screenshots the pages bundle.
  site: () => [
    'site/', 'README.md', 'SECURITY.md', 'docs/', 'cli/README.md', 'app/docs/screenshots/', 'plugins/', 'packages/config/src/', 'packages/flow/src/', 'packages/shared/src/', 'packages/hosts/src/', 'packages/contracts/src/', 'packages/extensions/src/', 'cli/contract/', 'app/packages/app/openapi.json', '.claude-plugin/', 'LICENSE', 'LICENSES/', 'REUSE.toml',
    '.github/scripts/skills-doc.mjs', '.github/scripts/extension-docs.mjs', '.github/scripts/main.mjs', '.github/workflows/pages.yml', ...INSTALL, ...SELF,
  ],
};

/** Whether these changed files reach the paths of a job of JOBS. */
export function jobReaches(job, changed) {
  const prefixes = JOBS[job]();
  return changed.some((f) => prefixes.some((p) => f.startsWith(p)));
}

/** Each job of JOBS: whether it runs for this event and these changed files. */
export function decide(event, changed) {
  return Object.fromEntries(Object.keys(JOBS).map((job) => {
    if (event === 'schedule' || (event === 'merge_group' && job === 'cli')) return [job, true];
    return [job, jobReaches(job, changed)];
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
