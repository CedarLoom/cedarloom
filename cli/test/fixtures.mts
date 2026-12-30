// The CLI tests' fixtures: a home with this repository's plugin installed, a faked repository and issue provider, and a faked latest release.
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readdirSync, readFileSync, realpathSync, renameSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { Usage } from '../src/arguments.mts';
import { parse } from '../src/commands.mts';
import { copyPlugin, SKILLS } from '../../packages/shared/test/bundled.mts';
import { testFolder } from '../../packages/shared/test/temp.mts';

// CL_TEST_CLI: the packed command in its place, which CI runs a test of doctor against.
export const CLI = process.env['CL_TEST_CLI'] ?? fileURLToPath(new URL('../src/cedarloom.mts', import.meta.url));
export const PLUGINS = fileURLToPath(new URL('../../plugins/', import.meta.url));
// The installed plugin's version in the fixtures: the command's own, which it requires.
export const VERSION = (JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')) as { version: string }).version;

// A Claude Code config whose installed plugin list names this repository's cedarloom plugin, a user config holding user,
// and an empty watcher state, where CedarLoom's latest release is v0.0.0 (released); returns a run of the command line.
export function setup(user: string) {
  const home = testFolder('cli-');
  const list = { version: 2, plugins: { 'cedarloom@cedarloom': [{ scope: 'user', installPath: join(PLUGINS, 'cedarloom'), version: VERSION }] } };
  mkdirSync(join(home, 'claude', 'plugins'), { recursive: true });
  writeFileSync(join(home, 'claude', 'plugins', 'installed_plugins.json'), JSON.stringify(list));
  const file = join(home, 'config', 'cedarloom', 'cedarloom.json');
  mkdirSync(join(home, 'config', 'cedarloom'), { recursive: true });
  writeFileSync(file, user);
  const env: NodeJS.ProcessEnv = { ...process.env, HOME: home, CLAUDE_CONFIG_DIR: join(home, 'claude'), XDG_CONFIG_HOME: join(home, 'config'), XDG_STATE_HOME: join(home, 'state'), XDG_DATA_HOME: join(home, 'data'), CODEX_HOME: join(home, 'codex'), CEDARLOOM_SKILLS_DIR: SKILLS, ...released(home, 'v0.0.0') };
  delete env['CLAUDE_CODE_PLUGIN_CACHE_DIR'];
  const run = (extra: NodeJS.ProcessEnv) => (...args: string[]) => spawnSync(process.execPath, [CLI, ...args], { env: { ...env, ...extra }, encoding: 'utf8', maxBuffer: 2 ** 30 });
  return { home, file, env, cli: Object.assign(run({}), { env: run }) };
}

// A copy of this repository's plugin as version in Codex's cache, since Codex loads no linked version folder, with its packages where a
// checkout has them; returns its folder.
export function codexPlugin(codex: string, version: string) {
  const cache = join(codex, 'plugins', 'cache', 'cedarloom'), folder = join(cache, 'cedarloom', version);
  mkdirSync(join(cache, 'cedarloom'), { recursive: true });
  const copy = copyPlugin(cache);
  renameSync(copy, folder);
  symlinkSync(folder, copy);
  return folder;
}

// An answer of fakeHost, whose source it writes into the faked call.mts, so it reads nothing outside its parameters.
type Answer<D> = (capability: string, operation: string, repo: string, args: unknown[], data: D) => unknown;
type Call = [capability: string, operation: string, repo: string, args: unknown[]];

// Points setup's install at a plugin folder whose packages/providers/src/call.mts answers each repository and issue provider call by
// answer(capability, operation, repo, args, data), data from host.json: a value, an Error as the call's error, undefined as one not
// faked. It logs each call to calls.log; the rest of the checkout links to this one. host(data) writes host.json,
// calls() reads the log. What an addLabel answer changes in data stays.
export function fakeHost<D extends object>(home: string, answer: Answer<D>, data: D = {} as D) {
  const plugin = join(home, 'host', 'plugins', 'cedarloom');
  const own = fileURLToPath(new URL('../../packages/', import.meta.url)), packages = join(home, 'host', 'packages');
  mkdirSync(join(home, 'host', 'plugins'), { recursive: true });
  symlinkSync(join(PLUGINS, 'cedarloom'), plugin);
  mkdirSync(join(packages, 'providers', 'src'), { recursive: true });
  for (const entry of readdirSync(own)) if (entry !== 'providers') symlinkSync(join(own, entry), join(packages, entry));
  for (const entry of readdirSync(join(own, 'providers', 'src'))) if (entry !== 'call.mts') symlinkSync(join(own, 'providers', 'src', entry), join(packages, 'providers', 'src', entry));
  const file = join(home, 'host.json'), log = join(home, 'calls.log');
  writeFileSync(join(packages, 'providers', 'src', 'call.mts'), `import { appendFileSync, readFileSync, writeFileSync } from 'node:fs';
const [capability, operation] = process.argv.slice(2);
const data = JSON.parse(readFileSync(${JSON.stringify(file)}, 'utf8'));
const answer = ${answer.toString()};
const answers = JSON.parse(readFileSync(0, 'utf8')).map(({ repo, args }) => {
  appendFileSync(${JSON.stringify(log)}, JSON.stringify([capability, operation, repo, args]) + '\\n');
  const value = answer(capability, operation, repo, args, data);
  return value instanceof Error ? { error: value.message } : value === undefined ? { error: capability + ' ' + operation + ' not faked' } : { value };
});
if (operation === 'addLabel') writeFileSync(${JSON.stringify(file)}, JSON.stringify(data));
console.log(JSON.stringify(answers));
`);
  const list = join(home, 'claude', 'plugins', 'installed_plugins.json');
  const installed = JSON.parse(readFileSync(list, 'utf8'));
  installed.plugins['cedarloom@cedarloom'][0].installPath = plugin;
  writeFileSync(list, JSON.stringify(installed));
  const host = (d: D) => writeFileSync(file, JSON.stringify(d));
  host(data);
  const calls = (): Call[] => (existsSync(log) ? readFileSync(log, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l) as Call) : []);
  return { host, calls };
}

// The environment in which a fetch of CedarLoom's latest release answers tag, and any other fetch goes out as usual, or fails offline.
export function released(home: string, tag: string, offline = false) {
  const stub = join(home, `release-${tag}${offline ? '-offline' : ''}.mjs`);
  writeFileSync(stub, `const real = globalThis.fetch;
globalThis.fetch = async (url, init) => {
  if (!String(url).endsWith('/repos/CedarLoom/cedarloom/releases/latest')) return ${offline ? "Promise.reject(new TypeError('fetch failed: offline'))" : 'real(url, init)'};
  return new Response(JSON.stringify({ tag_name: ${JSON.stringify(tag)} }));
};
`);
  return { NODE_OPTIONS: `${process.env['NODE_OPTIONS'] ?? ''} --import=${stub}` };
}

// The environment in which the ccusage beside the command prints sessions[agent] as its sessions, or with null is not installed. It fails
// unless it runs offline with its telemetry off.
export function fakeCcusage(home: string, sessions: Record<string, object[]> | null): NodeJS.ProcessEnv {
  const script = join(home, 'ccusage.mjs'), hook = join(home, 'ccusage-hook.mjs');
  writeFileSync(script, `const [agent, command, ...options] = process.argv.slice(2);
if (command !== 'session' || !options.includes('--json') || !options.includes('--offline') || process.env.DO_NOT_TRACK !== '1') process.exit(9);
console.log(JSON.stringify({ sessions: (${JSON.stringify(sessions)})[agent] ?? [] }));
`);
  writeFileSync(hook, `import { registerHooks } from 'node:module';
registerHooks({ resolve(specifier, context, next) {
  if (!specifier.startsWith('ccusage/')) return next(specifier, context);
  return { url: ${JSON.stringify(pathToFileURL(sessions ? script : join(home, 'none', 'ccusage.mjs')).href)}, shortCircuit: true };
} });
`);
  return { NODE_OPTIONS: `${released(home, 'v0.0.0').NODE_OPTIONS} --import=${hook}` };
}

// A git repository whose origin is Acme/Site on GitHub, and config set run in it.
export function inRepository(env: NodeJS.ProcessEnv) {
  const folder = realpathSync(testFolder('cli-repo-'));
  for (const args of [['init', '--quiet'], ['remote', 'add', 'origin', 'https://github.com/Acme/Site.git']]) assert.equal(spawnSync('git', ['-C', folder, ...args]).status, 0);
  return { folder, project: join(folder, 'cedarloom.json'), set: (...args: string[]) => spawnSync(process.execPath, [CLI, 'config', 'set', ...args], { cwd: folder, env, encoding: 'utf8' }) };
}

// A check of a CI run of repo's workflow w, as the repository provider gives it.
export const ranCheck = (repo: string, run: number, conclusion = 'SUCCESS', startedAt = '2026-01-01T00:00:00Z') => ({ name: 'ci', workflow: 'w', state: 'completed', conclusion, runId: run, startedAt, completedAt: '', url: `https://github.com/${repo}/actions/runs/${run}/job/1` });

// An open pull request of repo labelled cl:needs-human, its check run n green, as the repository provider lists it; paths: its changed files.
export const openPr = (repo: string, n: number, mergeStateStatus: string, more: object = {}) => ({
  number: n, url: `https://github.com/${repo}/pull/${n}`, title: `p${n}`, headRefName: `b${n}`, headRefOid: `abc${n}`, baseRefName: 'main', isDraft: false, isCrossRepository: false,
  labels: [{ name: 'cl:needs-human' }], mergeable: 'MERGEABLE', mergeStateStatus, checks: [ranCheck(repo, n)], createdAt: '2026-01-01T00:00:00Z', updatedAt: '2026-01-01T00:00:00Z',
  reviewDecision: '', author: { login: 'me' }, paths: [] as string[], ...more,
});

type ByRepo<T> = Record<string, T>;
export type HostData = {
  open?: ByRepo<ReturnType<typeof openPr>[]>; state?: ByRepo<string>; heads?: Record<number, string>; files?: ByRepo<string>; closing?: ByRepo<object[]>; blocking?: ByRepo<object[]>;
  issues?: ByRepo<Record<string, object[]>>; items?: ByRepo<object>; merged?: ByRepo<object[]>; comments?: ByRepo<object[]>; branch?: ByRepo<string>;
  owned?: ByRepo<object[]>; permission?: ByRepo<string>; created?: string; autoMergeStays?: boolean; questions?: ByRepo<object>; loggedOut?: boolean; unread?: string[]; offline?: boolean; gone?: string[]; archived?: string[];
};

// Has the host-rules.mts of fakeHost's plugin answer with answers, by repository; one without an answer gets none.
export function fakeHostRules(home: string, answers: Record<string, object>) {
  const watcher = join(home, 'host', 'packages', 'watcher'), own = realpathSync(watcher);
  rmSync(watcher);
  mkdirSync(join(watcher, 'src'), { recursive: true });
  for (const entry of readdirSync(join(own, 'src'))) if (entry !== 'host-rules.mts') symlinkSync(join(own, 'src', entry), join(watcher, 'src', entry));
  writeFileSync(join(watcher, 'src', 'host-rules.mts'), `const answers = ${JSON.stringify(answers)};\nfor (const repo of process.argv.slice(2)) if (answers[repo]) console.log(JSON.stringify({ repo, ...answers[repo] }));\n`);
}
// Has the app-check.mts of fakeHost's plugin say that the user config's GitHub App is login.
export function fakeApp(home: string, login: string) {
  const session = join(home, 'host', 'packages', 'providers', 'src', 'session'), own = realpathSync(session);
  rmSync(session);
  mkdirSync(session);
  for (const entry of readdirSync(own)) if (entry !== 'app-check.mts') symlinkSync(join(own, entry), join(session, entry));
  writeFileSync(join(session, 'app-check.mts'), `console.log(JSON.stringify(${JSON.stringify({ login, permissions: {}, repos: {} })}));\n`);
}
// A user config that watches o/r with whoseWork and names a GitHub App.
export const teamConfig = (whoseWork: string) => JSON.stringify({ workers: { tokens: { github: { app: { client: 'Iv23liEXAMPLE', key: { file: '/none/key.pem' } } } } }, repos: { 'o/r': { path: '/tmp/o-r', whoseWork } } });
// A fakeHost answer from data: the open pull requests by repository (open), with a later state by owner/repo#n (state); each run's
// head repository (heads); a default branch's file by repo/path (files); the issues a pull request closes (closing) and those an issue
// blocks (blocking) by owner/repo#n; the open issues of a repository by label (issues) and an issue read alone by owner/repo#n (items);
// the merged pull requests by
// repository (merged), the comments by owner/repo#n (comments) and the checks state of a default branch's head by repository (branch).
// The repositories of an owner (owned), the login's permission by repository (permission, else WRITE), and the link of a filed issue
// (created). autoMergeStays fails the turning off of auto-merge, loggedOut the login, unread each call on its repositories, offline every call.
export function hostAnswer(_capability: string, operation: string, repo: string, args: unknown[], data: HostData) {
  if (data.offline || data.unread?.includes(repo)) return new Error('gh: GraphQL: Something went wrong');
  const open = (r: string) => data.open?.[r] ?? [];
  if (data.gone?.includes(repo) && operation !== 'openPullRequests') return new Error(operation === 'defaultBranch' ? 'repository not found on the host' : 'gh: Could not resolve to a Repository');
  const old = (r: string) => (data.archived?.includes(r) ? { archived: true } : {});
  const pr = (n: unknown) => open(repo).find((p) => p.number === Number(n));
  const kinds: Record<string, 'closing' | 'blocking' | 'items' | 'comments'> = { closingIssues: 'closing', blocking: 'blocking', read: 'items', view: 'items', comments: 'comments' };
  const at = (n: unknown) => data[kinds[operation] ?? 'items']?.[`${repo}#${String(n)}`];
  switch (operation) {
    case 'login': return data.loggedOut ? new Error('gh: To get started with GitHub CLI, please run:  gh auth login') : 'me';
    case 'openPullRequests': return (args[0] as { repo: string }[]).map((ask) => (data.gone?.includes(ask.repo) ? null : { ...old(ask.repo), count: open(ask.repo).length, prs: open(ask.repo), head: null }));
    case 'defaultBranch': return { ...old(repo), name: 'main', head: data.branch?.[repo] ? { oid: 'head', state: data.branch[repo], history: [] } : null, files: (args[1] as string[]).map((path) => data.files?.[`${repo}/${path}`] ?? null) };
    case 'pullRequest': return pr(args[1]) ? { body: '', autoMerge: false, closedAt: null, mergedAt: null, mergeCommit: null, ...pr(args[1]), state: data.state?.[`${repo}#${String(args[1])}`] ?? 'OPEN' } : new Error('gh: not found');
    case 'commitChecks': return open(repo).find((p) => p.headRefOid === args[1])?.checks ?? new Error('gh: not found');
    case 'pullRequestFiles': return pr(args[1])?.paths ?? new Error('gh: not found');
    case 'runHeadRepository': return data.heads?.[Number(args[1])] ?? new Error('gh: not found');
    case 'issue': return at(args[1]) ?? null;
    case 'list': return data.issues?.[repo]?.[(args[1] as { label: string }).label] ?? [];
    case 'pullRequests': return data.merged?.[repo] ?? [];
    case 'closingIssues': case 'blocking': case 'comments': return at(args[1]) ?? [];
    case 'read': case 'view': return at(args[1]) ?? new Error('gh: not found');
    case 'ownerRepositories': return data.owned?.[String(args[0])] ?? [];
    case 'viewerPermission': return data.permission?.[repo] ?? 'WRITE';
    // Issue 13 of filing() keeps a label it is given, and the host refuses it the ready label; it refuses 14 any.
    case 'addLabel':
      if (args[1] === 14) return new Error('gh: HTTP 502');
      if (args[1] !== 13) return null;
      if (args[2] === 'cl:ready-for-agent') return new Error('gh: HTTP 502');
      (at(13) as { labels: { name: string }[] }).labels.push({ name: String(args[2]) });
      return null;
    case 'removeLabel': case 'mergePullRequest': return null;
    case 'disableAutoMerge': return data.autoMergeStays ? new Error('gh: HTTP 502') : null;
    case 'create': return data.created;
    case 'questionRead': return data.questions?.[`${repo}#${String(args[1])}`] ?? new Error('gh: not found');
    default: return undefined;
  }
}

// A fake claude that records its arguments, and whose plugin update installs the plugin at folder, a new version's.
export function updatingClaude(home: string, folder: string) {
  const bin = join(home, 'bin');
  mkdirSync(bin);
  const calls = join(home, 'calls');
  const list = { version: 2, plugins: { 'cedarloom@cedarloom': [{ scope: 'user', installPath: folder, version: VERSION }] } };
  writeFileSync(join(bin, 'gh'), '#!/bin/sh\necho "[]"\n', { mode: 0o755 });
  writeFileSync(join(bin, 'npm'), `#!/bin/sh
if [ "$1" = view ]; then echo '${VERSION}'; fi
`, { mode: 0o755 });
  writeFileSync(join(bin, 'claude'), `#!/bin/sh
echo "claude $*" >> '${calls}'
if [ "$2" = update ]; then echo '${JSON.stringify(list)}' > '${join(home, 'claude', 'plugins', 'installed_plugins.json')}'; fi
`, { mode: 0o755 });
  // No service manager answers, so start runs the supervisor itself.
  for (const name of ['launchctl', 'systemctl']) writeFileSync(join(bin, name), '#!/bin/sh\nexit 1\n', { mode: 0o755 });
  return { bin, calls };
}

// A user config with the default trigger implement on that watches acme/site and owner me, and a fake host: acme/site's issue 5 is ready and 6 has
// cl:needs-human, as ACME-5 and ACME-6 of the Jira project whose issues build there; acme/other, where the login is an admin, is not watched; the login only reads me/dots of the watched owner me. writes()
// lists the labels added and the issues filed. entry: more of acme/site's entry; refine: the switch of the default trigger; filed: the
// number of a new issue.
export function filing({ entry = {}, refine = true, filed = 41 }: { entry?: object; refine?: boolean; filed?: number } = {}) {
  const { home, cli } = setup(JSON.stringify({ providers: { issueMap: { ACME: { issues: 'jira', repo: 'acme/site' } } }, flow: { triggers: { implement: { enabled: true }, refine: { enabled: refine } } }, owners: { me: { workMode: 'maintain' } }, repos: { 'acme/site': { path: '/srv/site', ...entry } } }));
  const issue = (labels: string[], assignees: string[] = []) => ({ assignees, state: 'OPEN', stateReason: null, title: 't', body: '', labels: labels.map((name) => ({ name })), milestone: null, createdAt: '', updatedAt: '' });
  const host = fakeHost(home, hostAnswer, {
    items: { 'ACME#5': issue([]), 'ACME#6': issue(['cl:needs-human']), 'acme/site#5': issue([]), 'acme/site#6': issue(['cl:needs-human']), 'acme/site#9': issue(['cl:deferred']), 'acme/site#10': { ...issue([]), state: 'CLOSED' }, 'acme/site#11': issue(['cl:refine', 'cl:ready-for-agent']), 'acme/site#12': issue(['cl:ready-for-agent', 'cl:session']), 'acme/site#13': issue([]), 'acme/site#16': issue([], ['kim']), 'acme/site#15': issue([], ['kim', 'Me']), 'acme/other#7': issue([]), 'me/dots#8': issue([]) },
    permission: { 'acme/other': 'ADMIN', 'me/dots': 'READ' },
    owned: { me: [{ nameWithOwner: 'me/dots', isArchived: false, isFork: false, viewerPermission: 'READ' }] },
    created: `https://github.com/acme/site/issues/${filed}`,
  });
  const writes = () => host.calls().filter(([, operation]) => ['addLabel', 'removeLabel', 'create'].includes(operation)).map(([, operation, , args]) => [operation, args]);
  return { home, cli: cli.env({ PATH: '/usr/bin:/bin' }), writes };
}

// Each argument list of taken parses to its command, and each of refused is a usage error.
export async function parses(taken: [argv: string[], command: object][], refused: string[][]) {
  for (const [argv, command] of taken) assert.deepEqual((await parse(argv)).command, command, argv.join(' '));
  for (const argv of refused) await assert.rejects(parse(argv), Usage, argv.join(' '));
}
