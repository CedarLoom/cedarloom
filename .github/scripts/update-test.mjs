// The update a user makes (docs/development.md#update-test): the last published release, installed into an empty home, writes its configs,
// the records of a finished task and the state of a running worker, then this checkout's command and plugin go over it, must read them and
// its watcher makes one round over that worker. It needs npm, git, Claude Code and the network, but no model, account or secret: what runs
// in that home gets the variables of `isolated` alone. It starts no watcher process.
// Usage: node .github/scripts/update-test.mjs
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { testFolder } from '../../packages/shared/test/temp.mts';
import { isMain } from './main.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const secret = name => ({ file: `/none/${name}` });

/**
 * The user configs the last published release writes, which together set each key, none to its default, so that `config show` tells it
 * from an unset one; <config> is the user config's folder. A key that release lacks is left out. A change that removes a key or a value
 * leaves it here until a release without it is out.
 */
export const CONFIGS = [{
  models: { build: 'frontier' },
  owners: { 'example-org': { workMode: 'off', whoseWork: 'all', maxWorkers: 2 } },
  repos: { 'example-org/site': { workMode: 'off', path: '/none/site', priority: 'high', maxOpenPullRequests: 3, areas: { web: ['web/**'] } } },
  rules: { extra: '<config>/rules/team.md' },
  autonomy: { level: 'medium', actions: { merge: { upTo: 'low' } } },
  features: { judge: true },
  guard: { rules: { 'github-merge': { reason: 'Branches are shared here.' } } },
  mode: 'away',
  reviewSpecs: 'docs/specs',
  reviewFindings: 'full',
  decisions: { target: 'repo' },
  sensitivePaths: ['billing/'],
  generated: ['gen/**'],
  ownerPaths: { ciPaths: { block: ['deploy/'] } },
  trustedAuthors: ['example-user'],
  reviewBots: { logins: ['example-bot[bot]'] },
  branchRules: { approvals: 2 },
  alerts: { enabled: false },
  resumeOnReply: false,
  stacks: false,
  daysKept: 9,
  dispatchWorkflows: ['snapshots.yml'],
  scoring: { sample: 30 },
  bench: { k: 5 },
  providers: { issueMap: { ENG: { issues: 'jira', repo: 'example-org/site' } } },
  labels: { ready: 'agent-ready' },
  flow: { followUps: 3, gates: { fixRounds: 2 }, triggers: { maintain: { enabled: true } } },
  gate: { minutes: 45 },
}, {
  // The keys of the user config alone.
  agents: ['claude', 'codex'],
  accounts: { claude: 'cswap/cswap' },
  grades: { claude: { fast: { model: 'haiku', effort: 'medium' } } },
  pluginAgent: 'claude',
  monitor: { issues: true },
  kaizen: { unusedFenceDays: 40 },
  usage: { lines: { claude: { fiveHour: 80 } } },
  caps: { waits: 48 },
  maxWorkers: 3,
  maxOpenPullRequests: 15,
  maxNeedsOwner: 8,
  maxTokensPerWeek: 50_000_000,
  mergeHours: '09:00-18:00',
  workerPermissionMode: 'acceptEdits',
  workers: { claudeToken: secret('claude-token') },
  session: 'plain',
  sandbox: 'podman',
  sandboxNetwork: 'workers',
  sandboxRuntime: 'runsc',
  terminalCommand: ['/none/terminal'],
  worktreesBesideClone: true,
  sessionHours: 3,
  watch: { cleanupTime: '04:30' },
  notify: { ntfy: secret('ntfy') },
  hooks: { port: 8791 },
  chat: { telegram: { token: secret('telegram'), account: '1' } },
  containerEngine: 'podman',
  modelServers: { local: 'example/server' },
  app: { stuckMinutes: 45 },
}, {
  // No config holds the settings of a container and of srt at once.
  sandbox: 'srt',
  sandboxDomains: ['api.example.com'],
}];

// The settings `cedarloom config migrate` moves or rewords since the last published release, by their path in `config show`: the new
// path and the value there. A migration adds its lines, and the change after its release takes them out.
const MOVED = {};

// The variables of a program in home: no token, account or setting of the caller reaches it.
const isolated = home => ({
  PATH: process.env.PATH, TMPDIR: tmpdir(), HOME: home, CLAUDE_CONFIG_DIR: join(home, '.claude'), DISABLE_AUTOUPDATER: '1',
});

// The output of a program that exits 0, else an error with what it printed.
function run(program, args, { cwd, env }) {
  return new Promise((done, failed) => {
    const child = spawn(program, args, { cwd, env, stdio: ['ignore', 'pipe', 'pipe'] });
    let out = '', err = '';
    child.stdout.setEncoding('utf8').on('data', text => { out += text; });
    child.stderr.setEncoding('utf8').on('data', text => { err += text; });
    child.on('error', failed);
    child.on('close', code => (code === 0 ? done(out) : failed(new Error(`${program} ${args.join(' ')} exited ${code}\n${err}${out}`.trim()))));
  });
}

// The values of a JSON document by path, each list as one value.
function leaves(value, path = '', found = new Map()) {
  if (value === null || typeof value !== 'object' || Array.isArray(value) || !Object.keys(value).length) return found.set(path, JSON.stringify(value));
  for (const [key, inner] of Object.entries(value)) leaves(inner, path ? `${path}.${key}` : key, found);
  return found;
}
// The values `config show` prints at another path than the config writes them, by the written path. A new such value takes a line.
const SHOWN = {
  'models.build': 'models.build.grade',
  'accounts.claude': 'accounts.claude.provider',
  'branchRules.approvals': 'branchRules.add.approvals',
  'providers.issueMap.ENG.issues': 'issueMap.ENG.issues',
  'providers.issueMap.ENG.repo': 'issueMap.ENG.repo',
  'rules.extra': 'instructions.organization.file',
};

// The leaves of what `config show` prints, with the file of the organization's rules out of its list.
function printed(shown) {
  const found = leaves(shown), rules = shown.instructions?.find(one => one.name === 'organization');
  return rules ? found.set('instructions.organization.file', JSON.stringify(rules.file)) : found;
}

// The settings of config in what `config show` prints, by path: its own values, and each place that names the user config as what sets it.
// What a release derives from them, such as the models of a grade, may change with an update. An action's upTo prints as its answers alone.
// shortcut: `config show` prints no value of notify.ntfy, so its source alone is compared; compare the value once it is printed.
function settings(shown, config) {
  const own = new Map([...leaves(config)].map(([path, value]) => [SHOWN[path] ?? path, value]));
  const answered = Object.keys(config.autonomy?.actions ?? {}).map(action => `answers.${action}.`);
  return new Map([...printed(shown)].filter(([path, value]) => value === '"user"' || own.get(path) === value || answered.some(start => path.startsWith(start))));
}

// Runs in the installed plugin of the last release, whose own code writes the records: the job's end through its run journal, then the
// merge of its pull request (packages/watcher/src/starts.mts and tasks.mts).
const FINISHED = `
const [folder, extension] = process.argv.slice(1);
const load = module => import(folder + '/' + module + extension);
const { ended } = await load('starts');
const { runStarted } = await load('run-journal');
const { readActiveTakes } = await load('records/takes');
const { closing } = await load('tasks');
const { task } = await load('common');
const at = minutes => new Date(Date.now() - minutes * 60_000).toISOString();
const job = { job: 'update-test', sessionProvider: 'plain', repo: 'example-org/site', branch: 'feat/5-x', issue: 5, pr: 9, started: at(60), agent: 'claude', model: 'opus' };
runStarted(job, 'build', [job], readActiveTakes());
ended(job, null, null, true);
task(closing({ needsHuman: 'cl:needs-human', repo: job.repo, issue: job.issue, pr: job.pr, state: 'merged', mergeCommit: 'a'.repeat(40), opened: at(30), at: at(0), runs: [], texts: [], labels: [] }));
`;

// Runs in the installed plugin of the last release, whose own code writes what an update can find in the middle: a running follow-up
// (jobs.json and its session provider's job.json, the process of pid as its worker), its open run journal, and the files that count
// retries and restarts (retries.json, restarts.json, reruns.json, no-tries.json).
const RUNNING = `
const [folder, extension, worktree, pid] = process.argv.slice(1);
const load = module => import(folder + '/' + module + extension);
const { DIR, writeJobs, rerunRecorded, noTried } = await load('common');
const { runStarted } = await load('run-journal');
const { readActiveTakes } = await load('records/takes');
const { recordRetry } = await load('records/retries');
const { restarted } = await load('records/restarts');
const { startTime } = await load('../../shared/src/lock');
const { writeJob } = await load('../../providers/src/session/process');
const { jobsDir } = await load('../../providers/src/session/status');
const { mkdirSync } = await import('node:fs');
const id = '00000000-0000-4000-8000-000000000001', repo = 'example-org/site', branch = 'feat/6-y', head = 'a'.repeat(40);
const job = { job: id, sessionProvider: 'plain', repo, branch, issue: 6, pr: 10, followUp: true, started: new Date(Date.now() - 60_000).toISOString(), agent: 'claude', model: 'opus', worktree };
for (const folder of [DIR, jobsDir() + '/' + id]) mkdirSync(folder, { recursive: true });
writeJob(jobsDir(), { job: id, pid: Number(pid), started: startTime(Number(pid)), repo: worktree, worktree, gitDir: worktree, branch, agent: 'claude', sandbox: 'none' });
writeJobs([job]);
runStarted(job, 'follow-up', [job], readActiveTakes());
recordRetry(repo, 6, 'issue', { branch, head, note: 'hint' });
recordRetry(repo, 10, 'pull request', { note: 'hint' });
restarted(repo, 10, { head, green: true });
rerunRecorded(repo, 10, head);
noTried(repo, 10, id, 'comment-1');
`;

// One round of the installed watcher, as its loop starts it (poll/loop.mts). Prints the workers it counts as at work.
const ROUND = `
const [folder, extension] = process.argv.slice(1);
const { cycle } = await import(folder + '/poll/cycle' + extension);
const maps = ['scoped', 'seen', 'green', 'alerted', 'issuesRead', 'discovered', 'unanswered', 'labelers', 'retried', 'red', 'reviewsAsked', 'prFiles', 'readyWaits', 'refused', 'sessionSeen'];
const memory = { ...Object.fromEntries(maps.map(name => [name, new Map()])), labelled: new Set(), readyLabelled: new Set(), empty: new Set(), machine: { incident: null } };
const { workers } = await cycle(memory);
process.stdout.write('\\n' + JSON.stringify(workers), () => process.exit());
`;

// What the installed watcher reads of that state, by what it is.
const READ = `
const [folder, extension] = process.argv.slice(1);
const load = module => import(folder + '/' + module + extension);
const { readJobs, rerunsOf, noTriesOf } = await load('common');
const { retryOf } = await load('records/retries');
const { restartsOf } = await load('records/restarts');
const { provider } = await load('starts');
const { readJournal, reduceRun } = await load('../../flow/src/journal');
const id = '00000000-0000-4000-8000-000000000001', repo = 'example-org/site';
const run = reduceRun(id, readJournal(id).events);
// The round counts a worker whose status it cannot read as running, so the session provider is asked itself.
let worker;
try { worker = provider('plain', 'status', id).status; } catch (e) { worker = e.message.split('\\n')[0]; }
process.stdout.write('\\n' + JSON.stringify({
  job: readJobs().jobs.map(({ job, sessionProvider, repo, branch, issue, pr, followUp, started, agent, model, handled }) => ({ job, sessionProvider, repo, branch, issue, pr, followUp, started, agent, model, handled })),
  run: { status: run.status, steps: run.steps.map(({ step, status }) => ({ step, status })) },
  'retry of the issue': retryOf(repo, 6, 'issue'),
  'retry of the pull request': retryOf(repo, 10, 'pull request'),
  restarts: restartsOf(repo, 10),
  reruns: rerunsOf(repo, 10, 'a'.repeat(40)),
  'quick ends': noTriesOf(repo, 10),
  'worker status': worker,
}));
`;

// What of a task `cedarloom tasks` shows must stay.
const shownTask = ({ repo, issue, pr, outcome, start, end, jobs }) => ({ repo, issue, pr, outcome, start, end, jobs: jobs.map(({ job, kind, agent, model }) => ({ job, kind, agent, model })) });

// A script above in the installed plugin, and the JSON of its last line.
const inPlugin = async (home, script, at, ...args) => {
  const out = await run(process.execPath, ['--input-type=module', '--eval', script, ...watcherOf(home), ...args], at);
  return JSON.parse(out.trim().split('\n').at(-1) || 'null');
};

/**
 * Has the release `old` installs write each of configs, a finished task and a running worker's state, puts what `next` installs over it,
 * and returns what is lost: one line per setting, task or part of that state that differs. Throws where a command fails. Each installer
 * gets home and returns how to call its command.
 */
export async function updated(home, { old, next, configs = CONFIGS }) {
  // The programs stay in home, the config and the state lie in a folder of their own.
  const place = name => {
    const folder = join(home, name);
    mkdirSync(folder);
    return { cwd: folder, env: { ...isolated(home), XDG_CONFIG_HOME: join(folder, 'config'), XDG_STATE_HOME: join(folder, 'state'), XDG_DATA_HOME: join(folder, 'data') } };
  };
  const homes = configs.map((config, i) => ({ config, ...place(String(i)) }));
  // No config there, so the round polls no repository; a proxy nobody serves keeps what it still calls off the network.
  const live = place('running');
  Object.assign(live.env, { HTTP_PROXY: 'http://127.0.0.1:9', HTTPS_PROXY: 'http://127.0.0.1:9' });
  const worker = spawn(process.execPath, ['--eval', 'setInterval(() => {}, 1000)'], { stdio: 'ignore' });
  try {
    return await compared(home, { old, next, homes, live, pid: String(worker.pid) });
  } finally {
    worker.kill('SIGKILL');
  }
}

async function compared(home, { old, next, homes, live, pid }) {
  const reads = async (cedarloom, at) => JSON.parse(await cedarloom(at, 'config', 'show', '--json', '--local'));
  const tasks = async (cedarloom, at) => JSON.parse(await cedarloom(at, 'tasks', '--json')).map(shownTask);
  const command = ([program, ...lead]) => (at, ...args) => run(program, [...lead, ...args], at);

  const before = command(await old(home));
  await inPlugin(home, RUNNING.concat('console.log(null);'), live, live.cwd, pid);
  const state = await inPlugin(home, READ, live);
  const written = await Promise.all(homes.map(async at => {
    const folder = join(at.env.XDG_CONFIG_HOME, 'cedarloom');
    const known = JSON.parse(await before(at, 'config', 'schema', '--json')).properties;
    const config = JSON.parse(JSON.stringify(at.config).replaceAll('<config>', folder));
    // `config show` names the organization's rules only where their file is there.
    if (config.rules) {
      mkdirSync(dirname(config.rules.extra), { recursive: true });
      writeFileSync(config.rules.extra, '# Team\n');
    }
    for (const [key, value] of Object.entries(config)) if (known[key]) await before(at, 'config', 'set', key, JSON.stringify(value));
    await run(process.execPath, ['--input-type=module', '--eval', FINISHED, ...watcherOf(home)], at);
    return { ...at, set: settings(await reads(before, at), config), tasks: await tasks(before, at) };
  }));

  const after = command(await next(home));
  const lost = await Promise.all(written.map(async at => {
    const shown = await reads(after, at).catch(async refusal => {
      await after(at, 'config', 'migrate').catch(error => { throw new Error(`the config of the last release is refused and not migrated:\n${refusal.message}\n${error.message}`); });
      return reads(after, at);
    });
    const now = printed(shown);
    await after(at, 'config', 'show');
    // Without --local it asks the hosts for each watched repository's counts, which takes an account.
    await after(at, 'status', '--local');
    const kept = await tasks(after, at);
    return [
      ...[...at.set].flatMap(([path, value]) => {
        const [to, as] = Object.hasOwn(MOVED, path) ? [MOVED[path][0], JSON.stringify(MOVED[path][1])] : [path, value];
        return now.get(to) === as ? [] : [`${to}: was ${value}, now ${now.get(to) ?? 'gone'}`];
      }),
      ...at.tasks.filter(task => !kept.some(one => JSON.stringify(one) === JSON.stringify(task))).map(task => `tasks: ${JSON.stringify(task)} is gone, now ${JSON.stringify(kept)}`),
    ];
  }));
  const workers = await inPlugin(home, ROUND, live);
  const read = await inPlugin(home, READ, live);
  const gone = Object.entries(state).flatMap(([name, was]) => (JSON.stringify(read[name]) === JSON.stringify(was) ? [] : [`${name}: was ${JSON.stringify(was)}, now ${JSON.stringify(read[name])}`]));
  if (workers.claude !== 1) gone.push(`running worker: the round counts ${JSON.stringify(workers)}, not its one`);
  return { written, state, lost: [...lost.flat(), ...gone] };
}

// The watcher's scripts in the installed plugin and their extension: a release holds JavaScript, a checkout TypeScript.
function watcherOf(home) {
  const list = JSON.parse(readFileSync(join(home, '.claude', 'plugins', 'installed_plugins.json'), 'utf8'));
  const folder = list.plugins['cedarloom@cedarloom'][0].installPath;
  const built = join(folder, 'node_modules', '@cedarloom', 'watcher', 'src');
  return existsSync(built) ? [built, '.mjs'] : [join(folder, '../../packages/watcher/src'), '.mts'];
}

// Installs the plugin from a marketplace as a user does, over the one that is there, and the command from an npm package.
async function install(home, marketplace, npmPackage) {
  const at = { cwd: home, env: isolated(home) };
  // Claude Code refuses a second source for a marketplace it has.
  if (existsSync(join(home, '.claude', 'plugins', 'installed_plugins.json'))) await run('claude', ['plugin', 'marketplace', 'remove', 'cedarloom'], at);
  await run('claude', ['plugin', 'marketplace', 'add', marketplace], at);
  await run('claude', ['plugin', 'install', 'cedarloom@cedarloom'], at);
  await run('npm', ['install', '--global', '--prefix', join(home, 'npm'), '--ignore-scripts', '--no-audit', '--no-fund', npmPackage], at);
  return [join(home, 'npm', 'bin', 'cedarloom')];
}

// This checkout as its release ships it: the marketplace with the plugin of each host, and the packed command.
async function built(folder) {
  const here = { cwd: root, env: process.env };
  if (!existsSync(join(root, 'ci/tools/node_modules/esbuild'))) await run('npm', ['ci', '--prefix', 'ci/tools', '--ignore-scripts', '--no-audit', '--no-fund'], here);
  await Promise.all([
    run(process.execPath, ['.github/scripts/build.mjs', '--out', join(folder, 'plugins')], here),
    run('npm', ['pack', './cli', '--pack-destination', folder], here),
  ]);
  return [join(folder, 'plugins'), join(folder, readdirSync(folder).find(name => name.endsWith('.tgz')))];
}

if (isMain(import.meta.url)) {
  const home = testFolder('update-test-'), build = testFolder('update-test-build-');
  const versionOf = () => JSON.parse(readFileSync(join(home, 'npm/lib/node_modules/@cedarloom/cli/package.json'), 'utf8')).version;
  // Beside the release's part; its failure shows where it is awaited.
  const building = built(build);
  building.catch(() => {});
  let from;
  const { written, lost } = await updated(home, {
    old: async () => { const command = await install(home, 'CedarLoom/cedarloom#stable', '@cedarloom/cli@latest'); from = versionOf(); return command; },
    next: async () => install(home, ...await building),
  });
  for (const line of lost) console.error(line);
  const settingCount = written.reduce((sum, { set }) => sum + set.size, 0);
  console.log(`${lost.length ? 'FAIL' : 'PASS'}  from the published ${from} to this checkout (${versionOf()}): ${settingCount} settings and the finished task of ${written.length} configs and a running worker, ${lost.length} lost`);
  process.exitCode = lost.length ? 1 : 0;
}
