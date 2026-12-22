// Which areas a change reaches: check.mjs --changed runs the test groups of AREAS, and the job `changes` of ci.yml decides its
// path-scoped jobs from JOBS, which add what only CI installs (the workflow, the tool pins, the app's setup action).
// Usage: node .github/scripts/changes.mjs <event> <base>  prints one `<job>=true|false` line per job of JOBS, for $GITHUB_OUTPUT:
//   pull_request  each job whose paths the change since <base> reaches
//   push          the same, for pages.yml's deploy of a site change on main
//   merge_group   the same for app, devcontainer and site; cli and srt always, since the queue is the full test of what reaches main;
//                 macos never, since a job GitHub finds no Mac for would drop the entry
//   schedule      every job but macos, on unchanged code
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { importGraph } from './e2e-affected.mjs';
import { isMain } from './main.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const GIT = '/usr/bin/git';
const TEST_ENV = ['.github/scripts/plugin-test-env.mjs', '.github/scripts/ts-strip-cache.mjs', '.github/scripts/agent-files.mjs'];
// A change to how CI picks its jobs runs them all.
const SELF = ['.github/workflows/ci.yml', '.github/scripts/changes.mjs', '.github/scripts/e2e-affected.mjs'];
// What every Node.js job installs: pnpm from .github/tools, then the workspace's packages.
const INSTALL = ['.github/tools/', 'package.json', 'pnpm-workspace.yaml', 'pnpm-lock.yaml'];

// The area of each test group of check.mjs, as path prefixes; its core group always runs.
export const AREAS = {
  plugin: ['plugins/', 'packages/', ...TEST_ENV],
  cli: ['cli/', 'plugins/', 'packages/', ...TEST_ENV],
  contract: ['cli/', 'plugins/', 'packages/', '.github/scripts/contract', '.github/scripts/main.mjs', 'package.json', 'pnpm-lock.yaml', ...TEST_ENV.slice(0, 2)],
  app: ['app/', 'cli/contract/', 'package.json', 'pnpm-workspace.yaml', 'pnpm-lock.yaml', '.github/tools/', '.github/dependency-review-config.json', '.github/scripts/check.mjs'],
};

// The live srt tests and what they import, statically or by import(), through the plugin's own files: a file they reach only as a
// spawned program or a hook of the Claude Code they start is missed here, and the merge queue, which always runs srt-linux, holds it.
// The packages, which they import by name, count whole.
const SRT_TESTS = ['plugins/cedarloom/test/sandbox.test.mjs', 'plugins/cedarloom/test/proxy.test.mjs'];
function reach(graph, from) {
  const seen = new Set();
  const walk = (f) => {
    if (seen.has(f)) return;
    seen.add(f);
    const edges = graph.get(f);
    if (edges) for (const t of [...edges.static, ...edges.dynamic]) walk(t);
  };
  from.forEach(walk);
  return [...seen].sort((a, b) => a.localeCompare(b));
}

function git(...args) {
  const r = spawnSync(GIT, args, { cwd: root, encoding: 'utf8' });
  if (r.status !== 0) throw new Error(`git ${args.join(' ')} failed: ${r.error?.message ?? r.stderr.trim()}`);
  return r.stdout.split('\0').filter(Boolean);
}

let srt;
function srtFiles() {
  const files = () => git('ls-files', '-z', '--', 'plugins/cedarloom').filter((f) => /\.m[jt]s$/.test(f));
  if (srt) return srt;
  const graph = importGraph(files(), (f) => readFileSync(join(root, f), 'utf8'));
  for (const t of SRT_TESTS) if (!graph.has(t)) throw new Error(`${t} is gone: name the live srt tests in SRT_TESTS`);
  return (srt = reach(graph, SRT_TESTS));
}

/** The path prefixes of each path-scoped job of ci.yml. */
const JOBS = {
  app: () => [...AREAS.app, '.github/actions/app-setup/', '.github/actions/playwright-browser/', ...SELF],
  cli: () => [...AREAS.cli, ...INSTALL, '.github/scripts/check.mjs', ...SELF],
  srt: () => [...srtFiles(), 'packages/', ...TEST_ENV, ...INSTALL, '.github/srt/', '.github/claude-code/', ...SELF],
  // The dev container and container sandbox engine tests and the code they build, start and clean up.
  devcontainer: () => [
    ...['sandbox/devcontainer.mts', 'sandbox/container.mts', 'sandbox/contract.mts', 'sandbox/registry.mts', 'sandbox/srt.mts', 'session/plain.mts', 'session/worker-env.mts', 'session/containers.mts', 'session/process.mts', 'session/worker-files.mts'].map((f) => `plugins/cedarloom/providers/${f}`),
    ...['test/devcontainer-engine.test.mjs', 'test/container-engine.test.mjs', 'test/git-repo.mjs', 'core/git.mts', 'core/lock.mts'].map((f) => `plugins/cedarloom/${f}`),
    '.github/scripts/agent-files.mjs', ...INSTALL, ...SELF,
  ],
  // The plugin tests on macOS: the job itself, and the tests that only a Mac runs in full.
  macos: () => ['.github/workflows/ci.yml', 'plugins/cedarloom/test/sandbox.test.mjs', 'plugins/cedarloom/test/watcher-merge.test.mjs'],
  // What the site in site/ renders: its own sources, the pages it publishes from the repository, the skill front matter of the
  // Skills page (skills-doc.mjs reads plugins/) and the app screenshots the app pages bundle.
  site: () => [
    'site/', 'README.md', 'SECURITY.md', 'docs/', 'cli/README.md', 'app/docs/screenshots/', 'plugins/', '.claude-plugin/', 'LICENSE', 'LICENSES/', 'REUSE.toml',
    '.github/scripts/skills-doc.mjs', '.github/scripts/main.mjs', '.github/workflows/pages.yml', ...INSTALL, ...SELF,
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
