// Starts a plain worker: start, continue and regenerate, with the start (startJob), the sandbox (sandboxOf) and its probe that the
// terminal provider shares.
import { spawn, spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { appendFileSync, closeSync, mkdirSync, openSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { isAbsolute, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { configHome, containerLine, programLine } from '@cedarloom/config/config';
import { MAX_STEPS } from '@cedarloom/config/flow';
import type { SandboxJob, SandboxProvider, Tokens } from '@cedarloom/contracts/sandbox';
import type { RegenerateSpec } from '@cedarloom/contracts/session';
import { agent } from '@cedarloom/hosts/agent/contract';
import { HOSTS, workerOf, type Worker } from '@cedarloom/hosts/registry';
import { executable } from '@cedarloom/shared/git';
import { running, startTime } from '@cedarloom/shared/lock';
import { PLUGIN } from '@cedarloom/shared/plugin-folder';
import { signalGroup } from '@cedarloom/shared/process-group';
import { claudeDependencyPluginDirs } from '@cedarloom/shared/skills';
import { DEV_CONFIGS, ENGINE_VARS } from '../sandbox/container.mts';
import { proxyThread } from '../sandbox/proxy.mts';
import { runsAgent, sandbox } from '../sandbox/registry.mts';
import { PROVIDER_HOSTS } from '../sandbox/srt.mts';
import { createdSince, jobContainers, removeContainers } from './containers.mts';
import { credentialsInput, credentialsOf, scrubbed, stageKey, workerModelKeys, type Credentials } from './credentials.mts';
import { credentialed } from './origin.mts';
import { mainCheckout } from './pinned-env.mts';
import { readJob, writeJob } from './process.mts';
import { accountOf, accountPlugins, inBox, pluginDirs, pluginFolders, pluginsOf, prepareClaude, refuseHooksOff, refuseOldCli, workerPlugin } from './settings.mts';
import { ANY_SESSION, endLeft, jobsDir, tempOf, type Job } from './status.mts';
import { agentCli, checkReads, COMMIT, composeProject, continuedBrief, git, inside, mergeArg, refusal, refuseFallback, workerEnv, wrapped, type WorkerAccount } from './worker.mts';
import { EXCLUDED, readBrief, setAside, writeBrief } from './worker-files.mts';
import { adoptJob, cloned, foreignGit, prepareJob } from './worktree.mts';

// The command whose run subcommand is a job's own process.
const COMMAND = fileURLToPath(new URL('plain.mts', import.meta.url));

// What a provider's launch gets: the job, its folder and worktree, the checked arguments, the worker they name, the other options
// and the brief's text.
// reads: the folders start --read names, each a real folder: the outputs of earlier flow steps, which the worker reads and never writes.
export type Started = { job: string; dir: string; worktree: string; gitDir: string; repo: string; branch: string; worker: Worker; brief: string; values: Record<string, string | undefined>; given: string | undefined; reads: string[] };

// A provider's start: checks the arguments, refuses a Codex worker that could run hooks unreviewed, and prepares the job (prepareJob,
// or adoptJob for a worktree its caller made, --worktree) with launch, which starts the worker and writes job.json.
// options: the provider's own string options. refuse: the provider's own refusals of the worker and options, before any git work; it
// answers whether the job gets a clone of its own ({ clone: true, provider }) or a linked worktree (false).
export function startJob(argv: string[], root: string, excluded: string[], launch: (s: Started) => void, options: string[] = [], refuse: (worker: Worker, values: Record<string, string | undefined>) => false | { clone: true; provider: string } = () => false) {
  const strings = Object.fromEntries(['repo', 'branch', 'base', 'merge', 'worktree', 'brief-file', 'agent', 'permission-mode', 'model', 'effort', ...options].map((o) => [o, { type: 'string' as const }]));
  const { values: parsed } = parseArgs({ args: argv, options: { ...strings, 'worktrees-beside-clone': { type: 'boolean' }, read: { type: 'string', multiple: true } }, strict: true });
  const { 'worktrees-beside-clone': beside, read: reads = [], ...rest } = parsed;
  checkReads(reads);
  const values = rest as Record<string, string | undefined>;
  const { repo, branch, base, merge, worktree: given, 'brief-file': briefFile } = values;
  if (!repo || !isAbsolute(repo)) throw new Error('usage: --repo must be an absolute path');
  if (!branch || !briefFile) throw new Error('usage: --branch and --brief-file are required');
  if (values['permission-mode'] === undefined) throw new Error('usage: --permission-mode is required');
  if (given !== undefined && (!isAbsolute(given) || base !== undefined || merge !== undefined || beside)) throw new Error('usage: --worktree takes an absolute path, without --base, --merge or --worktrees-beside-clone');
  mergeArg(merge);
  const worker = workerOf(values);
  refuseHooksOff(worker, values['sandbox']);
  const clone = refuse(worker, values);
  // check-ref-format refuses a name that starts with "-", so no name below becomes an option.
  for (const name of [branch, base]) if (name !== undefined) git(repo, 'check-ref-format', '--branch', name);
  // An existing branch starts at its remote head; a new one at its base's. The worker pushes HEAD:refs/heads/<branch> either way.
  const from = base ?? branch;
  // Read before git, so a missing or blank file leaves no worktree.
  const brief = readBrief(briefFile);
  const started = (job: string, dir: string, worktree: string, gitDir: string) => {
    agent(worker.agent).refuseBranchHooks(worktree, mainCheckout(repo));
    launch({ job, dir, worktree, gitDir, repo, branch, worker, brief, values, given: given === undefined ? undefined : new Date().toISOString(), reads });
  };
  const { job, worktree } = given === undefined ? prepareJob({ repo, from, merge, beside, root, excluded, clone }, started) : adoptJob({ repo, worktree: given, root, excluded, clone }, started);
  return { job, worktree, branch };
}

// The sandbox a start or continue names, which it must name, with the worker's credentials, the install folder of each of its other
// Claude Code plugins and the sandbox's own program, refused before any worktree is made or moved: srt runs Claude Code workers only
// (Codex and Antigravity start a sandbox of their own, which srt cannot nest, and OpenCode's worker is untested inside one), a container
// sandbox each agent with a token of its own; either on the credentials the user config names (credentialsOf), as it reaches no other,
// each plugin needs its install folder, and the sandbox must pass its check here, out of every worker's reach. The none sandbox reads
// no credential but the keys of the open-model routes (models), for a worker that runs those.
export function sandboxOf(worker: Worker, name: string | undefined, plugins: string[], repo: string, bound?: string): { box: SandboxProvider; plugin: string; dirs: string[]; credentials: Credentials | null; models?: Record<string, string>; program?: string } {
  if (name === undefined) throw new Error('usage: --sandbox is required');
  const box = sandbox(name), host = HOSTS[worker.agent];
  // Under none, a worker on an account loads its plugin by --plugin-dir; other workers load their host's install themselves.
  if (box.name === 'none') return { box, plugin: host.workerSettings ? workerPlugin(worker.agent) : PLUGIN, dirs: host.workerSettings ? pluginDirs(plugins) : [], credentials: null, models: workerModelKeys(worker) };
  if (!box.engine && !runsAgent(box, host)) throw refusal(`refused start: ${box.name}: runs Claude Code workers only, and ${host.ownSandbox ? `${worker.agent} starts a sandbox of its own, which ${box.name} cannot nest` : `an ${host.name} worker is untested inside it`}`);
  const plugin = workerPlugin(worker.agent);
  const dirs = host.workerSettings ? [...new Set([...pluginDirs(plugins, box.name), ...claudeDependencyPluginDirs()])] : [];
  const cli = executable(agent(worker.agent).program);
  // A container runs the pinned CLI the host's names.
  if (box.engine && !cli) throw refusal(`refused start: ${box.name}: ${agent(worker.agent).program} is in no absolute folder of PATH, and it names the CLI the container runs`);
  // An agent without a token of its own runs in no sandbox but none, refused before any credential is read.
  const own = agent(worker.agent).token;
  if (!own) throw refusal(`refused start: ${box.name}: runs no ${worker.agent} worker`);
  const credentials = credentialsOf(box, own, repo, cli ? [cli] : [], [plugin, ...dirs], bound);
  const checked = box.check(credentials.writable, credentials.runtime);
  if ('refused' in checked) throw refusal(`refused start: ${box.name}: ${checked.refused}`);
  return { box, plugin, dirs, credentials, ...(checked.program ? { program: checked.program } : {}) };
}

// The watcher kills a start or continue at 120 s (packages/watcher/src/common.mts exec). The timed calls of a sandboxed one: the
// credentials, 20 s together (COMMANDS_MS); ssh -G for an SSH origin rewrite, 10 s (origin.mts SSH_MS); srt's version, 10 s; claude
// --version, VERSION_MS; both claude plugin lists (prepareClaude), 20 s together (PLUGINS_MS); in a continue the end of what the old job
// left, 29 s and some short ps calls (status.mts endLeft); on macOS the sandbox's end, 10 s (seatbelt.mts RUN_MS); and the probe, 15 s
// twice. The probe runs only until START_MS from this process's start, and the calls before it take about 109 s at most, so its rollback,
// with one more sandbox's end, runs before the kill, with git's own calls in the rest. Under none, which runs none of the others, the
// Claude calls keep their own timeouts.
const VERSION_MS = 10_000;
const BEGUN = Date.now();
const START_MS = 100_000;
const PROBE_MS = 15_000;
// A sandbox's run of /usr/bin/true for job, with run's environment and the worker's folder, before the worker starts: srt's exit code
// tells none of its own failures from the worker's. A container sandbox (engine) runs none, as its image may take minutes to build. A proxied job's probe gets a proxy of its own for that time, in a thread that
// serves while spawnSync blocks. One retry, as srt may abort once at startup. A wrap that throws or a run that does not exit 0 throws
// a refusal with srt's output, each token replaced. The caller's catch rolls the worktree back: prepareJob removes it with the job
// folder, and continueJob puts the old run's brief and result back. First the CLI itself is wrapped, so a CLI whose real file no rule
// may open (one in the home folder) refuses here, before a job id is out.
export function probe(box: SandboxProvider, boxJob: SandboxJob, cli: string, tokens: Tokens, env: NodeJS.ProcessEnv) {
  let proxy: ReturnType<typeof proxyThread> | null = null;
  try { proxy = box.proxied?.(boxJob) ? proxyThread() : null; } catch (e) { throw refusal(`refused start: ${box.name}: ${(e as Error).message}`); }
  try {
    const job = proxy ? { ...boxJob, port: proxy.port } : boxJob;
    // A host on which the sandbox could not end what the worker leaves (SandboxProvider end) starts none.
    try { box.wrap({ file: cli, args: [], env }, job, tokens); box.end?.(job.dir); } catch (e) { throw refusal(`refused start: ${box.name}: ${(e as Error).message}`); }
    if (!box.engine) probeWith(box, job, tokens, env);
  } finally { proxy?.close(); }
}
function probeWith(box: SandboxProvider, job: SandboxJob, tokens: Tokens, env: NodeJS.ProcessEnv) {
  const hidden = [tokens.agent.value, ...Object.values(tokens.providers)];
  let why = '';
  for (let tries = 0; tries < 2; tries++) {
    const left = BEGUN + START_MS - Date.now();
    if (left < 1_000) { why ||= 'no time was left for it before the watcher\'s limit'; break; }
    let c: ReturnType<SandboxProvider['wrap']>;
    try { c = box.wrap({ file: '/usr/bin/true', args: [], env }, job, tokens); } catch (e) { throw refusal(`refused start: ${box.name}: ${(e as Error).message}`); }
    const ran = spawnSync(c.file, c.args, { cwd: job.worktree, env: c.env, stdio: ['ignore', 'pipe', 'pipe'], encoding: 'utf8', timeout: Math.min(PROBE_MS, left), killSignal: 'SIGKILL', windowsHide: true });
    if (ran.status === 0) return;
    // Scrubbed before the cut, which could split a token and leave its end unmatched.
    const out = scrubbed(`${ran.stderr ?? ''}${ran.stdout ?? ''}`.trim(), hidden);
    why = `${ran.error ? ran.error.message : ran.signal ? `signal ${ran.signal}` : `exit code ${ran.status}`}${out ? `: ${out.slice(-1000)}` : ''}`;
  }
  throw refusal(scrubbed(`refused start: ${box.name}: the sandbox did not start for this job, ${why}`, hidden));
}

// The variables a sandboxed job's run gets, which its sandbox picks from (srt.mts srtEnv): these, those a container engine needs
// (container.mts ENGINE_VARS), each repository and issue provider's host and extra variables, and none that changes how Node.js
// starts, as NODE_OPTIONS does.
const RUN_VARS = /^(PATH|HOME|USER|LOGNAME|LANG|LC_[A-Z_]+|TERM|TMPDIR|COMPOSE_PROJECT_NAME|XDG_STATE_HOME|CEDARLOOM_STATE_DIR|XDG_CONFIG_HOME)$/;
export const runEnv = (k: string) => RUN_VARS.test(k) || ENGINE_VARS.has(k) || PROVIDER_HOSTS.has(k);

// The sandbox job of a job in folder dir, its worktree and clone (repo), with what sandboxOf gave for it. It holds no token.
export const boxJobOf = (dir: string, worktree: string, repo: string, { plugin, dirs, credentials, program: boxProgram }: Pick<ReturnType<typeof sandboxOf>, 'plugin' | 'dirs' | 'credentials' | 'program'>, reads: string[] = []): SandboxJob =>
  ({ dir, worktree, repo, plugin, scripts: PLUGIN, plugins: dirs, read: [process.execPath], ...(reads.length ? { outputs: reads } : {}), configHome: configHome(process.env), domains: credentials?.domains ?? [], ...(credentials?.network ? { network: credentials.network } : {}), ...(credentials?.runtime ? { runtime: credentials.runtime } : {}), ...(boxProgram ? { program: boxProgram } : {}), ...(credentials ? { git: credentials.git } : {}) });

// Runs the worker's CLI for job in worktree under a detached run of its own, with TMPDIR in the job's folder, a Claude Code worker
// with workerSettings in the job's settings.json, inside box (sandboxOf) with its credentials, and writes job.json. The signing key is
// staged first. A sandboxed run starts in the job folder with the variables runEnv takes and no Node.js options, and gets the tokens,
// and a GitHub App's renewal input, on its stdin, never in its argv or env. A sandbox that does not start for this job (probe) refuses
// the start.
function launch(job: string, dir: string, worktree: string, gitDir: string, repo: string, branch: string, worker: Worker, { box, plugin, dirs, credentials, models, program: boxProgram }: ReturnType<typeof sandboxOf>, account: WorkerAccount | undefined, given: string | undefined, reads: string[]) {
  const cli = agentCli(worker.agent);
  const folders = pluginFolders(plugin, dirs, account, credentials !== null);
  const note = HOSTS[worker.agent].workerSettings ? prepareClaude(worktree, join(dir, 'settings.json'), folders, account, credentials ? { name: box.name, tokens: credentials.tokens } : undefined, reads) : null;
  if (note) appendFileSync(join(dir, 'worker.log'), `${note}\n`, { mode: 0o600 });
  if (credentials) stageKey(dir, credentials.key);
  const open = account && wrapped(account, agent(worker.agent).session?.open(ANY_SESSION) ?? [], true);
  // Under none the runner passes the folders checked above: a lookup of its own would miss the skills plugin, which its environment names.
  const boxJob = boxJobOf(dir, worktree, repo, { plugin, dirs: credentials ? dirs : folders, credentials, ...(boxProgram ? { program: boxProgram } : {}) }, reads);
  mkdirSync(tempOf(job), { recursive: true, mode: 0o700 });
  const env: NodeJS.ProcessEnv = { ...workerEnv(), ...models, ...(account ? accountPlugins(plugin) : {}), COMPOSE_PROJECT_NAME: composeProject(repo, job), TMPDIR: tempOf(job) };
  for (const name of agent(worker.agent).unset ?? []) delete env[name];
  const boxEnv = Object.fromEntries(Object.entries(env).filter(([k]) => runEnv(k)));
  if (credentials) probe(box, boxJob, cli, credentials.tokens, boxEnv);
  // Detached: the worker outlives this call in its own process group.
  const log = openSync(join(dir, 'worker.log'), 'a', 0o600);
  // The CLI's JSON output, with the run's token usage.
  const output = openSync(join(dir, 'output.jsonl'), 'a', 0o600);
  const args = [COMMAND, 'run', join(dir, 'output.jsonl'), cli, JSON.stringify(worker), box.name, JSON.stringify(boxJob), ...(account ? [account.id, account.provider] : [])];
  const child = credentials
    ? spawn(process.execPath, args, { cwd: dir, env: boxEnv, detached: true, stdio: ['pipe', output, log], windowsHide: true })
    : spawn(process.execPath, [...process.execArgv, ...args], { cwd: worktree, env, detached: true, stdio: ['ignore', output, log], windowsHide: true });
  // A spawn that fails emits 'error' later; the missing pid below reports it now.
  child.on('error', () => {});
  child.stdin?.on('error', () => {});
  if (credentials) child.stdin?.end(credentialsInput(credentials));
  closeSync(log);
  closeSync(output);
  if (child.pid === undefined) throw new Error(`${agent(worker.agent).program} did not start`);
  const pid = child.pid;
  child.unref();
  try {
    // A worker that already ended has no start time and reads as ended, which status reports.
    writeJob(jobsDir(), { job, pid, started: startTime(pid) ?? '', repo, worktree, gitDir, branch, ...(given ? { given } : {}), agent: worker.agent, sandbox: box.name, ...(account && open ? { account: account.id, accountsProvider: account.provider, resume: [open.file, ...open.args] } : {}), ...(credentials?.app ? { app: credentials.app.repo } : {}), ...(reads.length ? { reads } : {}) } satisfies Job);
  } catch (e) {
    signalGroup(pid, 'SIGKILL');
    throw e;
  }
}

export function start(argv: string[]) {
  let boxed: ReturnType<typeof sandboxOf> | undefined;
  let account: WorkerAccount | undefined;
  const excluded = [...EXCLUDED];
  return startJob(argv, jobsDir(), excluded, ({ job, dir, worktree, gitDir, repo, branch, worker, brief, given, reads }) => {
    refuseOldCli(agentCli(worker.agent), worker, dir, boxed?.credentials ? VERSION_MS : undefined);
    refuseFallback(agentCli(worker.agent), inBox(worker, boxed?.box), dir);
    writeBrief(worktree, brief);
    // The job's own copy, out of the worker's reach, which continue runs again.
    writeFileSync(join(dir, 'brief.md'), brief, { flag: 'wx' });
    try {
      launch(job, dir, worktree, gitDir, repo, branch, worker, boxed as ReturnType<typeof sandboxOf>, account, given, reads);
    } catch (e) {
      // The probe's wrap may have made what the sandbox keeps outside the job folder; the launch's error is the one thrown.
      try { boxed?.box.remove?.(dir); } catch { /* the launch's error says more */ }
      throw e;
    }
  }, ['plugins', 'sandbox', 'account', 'accounts-provider'], (worker, values) => {
    const plugins = pluginsOf(values['plugins']);
    if (values['sandbox'] === undefined) throw new Error('usage: --sandbox is required');
    const boxName = sandbox(values['sandbox']).name;
    account = accountOf(worker, values['account'], values['accounts-provider'], boxName);
    boxed = sandboxOf(worker, values['sandbox'], plugins, values['repo'] as string);
    // The sandbox's own leftovers stay out of the worker's commits and the salvage, as the result and brief do.
    excluded.push(...(boxed.box.excluded ?? []));
    return cloned({ sandbox: boxed.box.name }) ? { clone: true, provider: boxed.credentials!.git.provider } : false;
  });
}

const PATH = /^(?!-)[^\0\n]{1,4096}$/;
const REGENERATE = fileURLToPath(new URL('regenerate.mts', import.meta.url));

// The spec in text, checked: anything else throws.
export function regenerateSpec(text: string): RegenerateSpec {
  const v = JSON.parse(text) as Record<string, unknown>;
  const lines = (a: unknown, max: number, ok: (x: unknown) => boolean) => Array.isArray(a) && a.length >= 1 && a.length <= max && a.every(ok);
  const only = (keys: string[]) => typeof v === 'object' && v !== null && !Array.isArray(v) && Object.keys(v).every((k) => keys.includes(k));
  const fix = only(['files', 'run', 'input', 'message', 'signed', 'head']);
  if (!fix && !only(['files', 'commands', 'gate', 'base', 'head', 'config', 'engine'])) throw new Error('usage: the spec must be { files, commands, gate, base, head, config, engine } or { files, run, input, message, signed, head }');
  const none = fix && Array.isArray(v['files']) && v['files'].length === 0;
  if (!none && !lines(v['files'], 1000, (x) => typeof x === 'string' && PATH.test(x))) throw new Error('usage: the spec\'s files must be 1 to 1000 paths');
  if (typeof v['head'] !== 'string' || !COMMIT.test(v['head'])) throw new Error('usage: the spec\'s head must be a full commit id');
  if (fix) {
    // Each config layer sets at most MAX_STEPS.
    if (!lines(v['run'], MAX_STEPS * 3, programLine)) throw new Error(`usage: the spec's run must be 1 to ${MAX_STEPS * 3} lists of a program and its arguments`);
    if (typeof v['input'] !== 'object' || v['input'] === null || typeof v['message'] !== 'string' || !v['message'] || typeof v['signed'] !== 'boolean') throw new Error('usage: the spec\'s input must be an object, its message a text and signed true or false');
    return v as RegenerateSpec;
  }
  if (!lines(v['commands'], MAX_STEPS, containerLine)) throw new Error(`usage: the spec's commands must be 1 to ${MAX_STEPS} command lines`);
  if (!(containerLine(v['gate']))) throw new Error('usage: the spec\'s gate must be a command line');
  if (typeof v['base'] !== 'string' || !v['base']) throw new Error('usage: the spec\'s base must be a branch name');
  if (!DEV_CONFIGS.includes(v['config'] as string)) throw new Error(`usage: the spec's config must be one of ${DEV_CONFIGS.join(', ')}`);
  if (!(v['engine'] === null || (typeof v['engine'] === 'string' && /^[A-Za-z0-9_./-]{1,4096}$/.test(v['engine']) && !v['engine'].startsWith('-')))) throw new Error('usage: the spec\'s engine must be a program or null');
  return v as RegenerateSpec;
}

// A regenerate job: the branch's worktree with --merge, which a spec with files needs, merged in (prepareJob), then regenerate.mts run there, detached in its own
// process group, with the spec copied to the job folder as spec.json; no agent runs. job.json marks it a script job.
export function regenerate(argv: string[]) {
  const { values } = parseArgs({ args: argv, options: { repo: { type: 'string' }, branch: { type: 'string' }, merge: { type: 'string' }, 'spec-file': { type: 'string' }, 'worktrees-beside-clone': { type: 'boolean' } }, strict: true });
  const { repo, branch, merge, 'spec-file': specFile, 'worktrees-beside-clone': beside } = values;
  if (!repo || !isAbsolute(repo)) throw new Error('usage: --repo must be an absolute path');
  if (!branch || !specFile) throw new Error('usage: --branch and --spec-file are required');
  mergeArg(merge);
  const spec = regenerateSpec(readFileSync(specFile, 'utf8'));
  if ((merge === undefined) !== (spec.files.length === 0)) throw new Error('usage: --merge goes with a spec that names files, and only with one');
  for (const name of [branch, ...('base' in spec ? [spec.base] : [])]) git(repo, 'check-ref-format', '--branch', name);
  const { job, worktree } = prepareJob({ repo, from: branch, merge, beside, root: jobsDir(), excluded: [], clone: false }, (job, dir, worktree, gitDir) => {
    // The job runs at the head the watcher checked, or not at all.
    const head = git(worktree, 'rev-parse', 'HEAD');
    if (head !== spec.head) throw new Error(`${branch} moved to ${head} since the watcher checked ${spec.head}`);
    writeFileSync(join(dir, 'spec.json'), `${JSON.stringify(spec, null, 2)}\n`, { flag: 'wx' });
    const log = openSync(join(dir, 'regenerate.log'), 'a', 0o600);
    mkdirSync(tempOf(job), { mode: 0o700 });
    const child = spawn(process.execPath, [REGENERATE, dir, branch], { cwd: worktree, env: { ...workerEnv(), COMPOSE_PROJECT_NAME: composeProject(repo, job), TMPDIR: tempOf(job) }, detached: true, stdio: ['ignore', log, log], windowsHide: true });
    child.on('error', () => {});
    closeSync(log);
    if (child.pid === undefined) throw new Error('regenerate.mts did not start');
    const pid = child.pid;
    child.unref();
    try {
      writeJob(jobsDir(), { job, pid, started: startTime(pid) ?? '', repo, worktree, gitDir, branch, script: true } satisfies Job);
    } catch (e) {
      signalGroup(pid, 'SIGKILL');
      throw e;
    }
  });
  return { job, worktree, branch };
}

// A new run of an ended job on another agent, model or effort, after its run stopped at its usage limit or its usage cap or a take
// stopped it: the new job
// takes over the worktree in its slot and the branch as they are, uncommitted edits included, and the old job's folder goes, so no
// later call reaches the worktree through it. Its brief is the --brief-file's text, else the old job's copy with CONTINUE added, then the --note-file's. The
// containers of the old job go first, as a cleanup removes them. A launch that fails leaves the old job as it was; nothing here
// removes a worktree. An old folder that cannot go stays, named in left.
export function continueJob(id: string, argv: string[]) {
  const old = readJob<Job>(jobsDir(), id);
  if ('script' in old) throw new Error('a regenerate job runs no agent to continue');
  if (running(old)) throw new Error('the worker is running; stop it first');
  endLeft(id, old);
  // Before anything moves: a clone that cleanup keeps (foreignGit) takes no new run.
  const foreign = cloned(old) ? foreignGit(old.worktree) : null;
  if (foreign) throw new Error(`the job's clone is kept: ${foreign}`);
  const { values } = parseArgs({ args: argv, options: Object.fromEntries(['agent', 'permission-mode', 'model', 'effort', 'plugins', 'account', 'accounts-provider', 'sandbox', 'brief-file', 'note-file'].map((o) => [o, { type: 'string' as const }])), strict: true });
  if (values['permission-mode'] === undefined) throw new Error('usage: --permission-mode is required');
  const worker = workerOf(values);
  const plugins = pluginsOf(values['plugins']);
  // Before anything moves or goes, so a refused continue leaves the old job as it was. The sandbox is the one given, not the old job's.
  refuseHooksOff(worker, values['sandbox']);
  if (values['sandbox'] === undefined) throw new Error('usage: --sandbox is required');
  const account = accountOf(worker, values['account'], values['accounts-provider'], sandbox(values['sandbox']).name);
  const boxed = sandboxOf(worker, values['sandbox'], plugins, old.repo, old.app);
  // A sandbox runs in a clone of its own, which a linked worktree is not: a job continues in the form it started in.
  const clone = cloned(old);
  // A job's own clone keeps the origin URL it started with in its config, which its worker reads.
  if (clone && credentialed(git(old.worktree, 'remote', 'get-url', 'origin'))) throw refusal('refused start: the origin URL of the job\'s clone carries a user name or password, which the sandboxed worker would read: start a new worker');
  if (clone !== cloned({ sandbox: boxed.box.name })) throw new Error(`the job's worktree is ${clone ? 'a clone of its own' : 'a linked worktree of the clone'}, and sandbox ${boxed.box.name} runs in ${clone ? 'a linked worktree' : 'a clone of its own'}: continue it with its own sandbox, or start a new worker`);
  refuseOldCli(agentCli(worker.agent), worker, join(jobsDir(), id), boxed.credentials ? VERSION_MS : undefined);
  refuseFallback(agentCli(worker.agent), inBox(worker, boxed.box), join(jobsDir(), id));
  const next = continuedBrief(values['brief-file'], join(jobsDir(), id, 'brief.md'), values['note-file']);
  // The old job's folder goes below, with anything in it.
  if (inside(resolve(old.worktree), join(jobsDir(), id))) throw new Error('the job\'s worktree lies in its job folder, which continue removes: start a new worker');
  const job = randomUUID();
  const dir = join(jobsDir(), job);
  const worktree = old.worktree;
  agent(worker.agent).refuseBranchHooks(worktree, mainCheckout(old.repo));
  const found = jobContainers([worktree], undefined, () => id);
  const containers = removeContainers(old.given ? createdSince(found, old.given) : found);
  mkdirSync(dir, { mode: 0o700 });
  // The old run's brief, result and review command's answer, set aside for the launch.
  let aside: ReturnType<typeof setAside> | undefined;
  try {
    // A result file the stopped run left (one stopped at its usage cap may have written it) would be read as the new run's.
    aside = setAside(worktree);
    writeBrief(worktree, next);
    writeFileSync(join(dir, 'brief.md'), next, { flag: 'wx' });
    // A linked worktree's git folder is the clone's, which job.json names; a clone of its own holds its own.
    launch(job, dir, worktree, clone ? join(worktree, '.git') : old.gitDir, old.repo, old.branch, worker, boxed, account, old.given, old.reads ?? []);
  } catch (e) {
    // The staged key goes first, whatever the restore below does; the launch's error is the one thrown.
    try { rmSync(join(dir, 'signing'), { recursive: true, force: true }); } catch { /* the folder's removal below tries again */ }
    // The probe's wrap may have made what the sandbox keeps outside the job folder.
    try { boxed.box.remove?.(dir); } catch { /* the launch's error says more */ }
    aside?.restore();
    rmSync(dir, { recursive: true, force: true });
    throw e;
  }
  // The new run is out and its id must reach the caller: a file or folder that stays is reported, not thrown, the old run's aside files
  // in aside and the old job's folder in left. The old job's key goes first, on its own.
  const kept = aside.drop(), left: string[] = [];
  for (const path of [join(jobsDir(), id, 'signing'), join(jobsDir(), id)]) { try { rmSync(path, { recursive: true, force: true }); } catch (e) { left.push((e as Error).message); } }
  try { boxed.box.remove?.(join(jobsDir(), id)); } catch (e) { left.push((e as Error).message); }
  return { job, worktree, branch: old.branch, containers, ...(kept.length ? { aside: kept.join('; ') } : {}), ...(left.length ? { left: left.join('; ') } : {}) };
}
