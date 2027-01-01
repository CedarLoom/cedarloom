// Running a bench suite: the CedarLoom version a configuration pins, the checks before the first run, and each
// task in each configuration k times, one line of bench.jsonl per run.
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { writeFileAtomic } from '@cedarloom/shared/atomic-write';
import { appendFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, relative, sep } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { fileURLToPath } from 'node:url';
import { inventory, keep } from '@cedarloom/monitor/inventory';
import { type Judge, runChild } from '@cedarloom/watcher/judges';
import { agent } from '@cedarloom/hosts/agent/contract';
import { type Agent, type Worker, workerOf } from '@cedarloom/hosts/registry';
import { approvedAgentPlugins } from '@cedarloom/extensions/plugins';
import { composeProject, git, INLINE, refuseFallback, unloaded, workerEnv, workerSettings } from '@cedarloom/providers/session/worker';
import { hookFreeGit } from '@cedarloom/shared/git';
import { escaped } from '@cedarloom/shared/child';
import { originRepo, resolveConfig } from '@cedarloom/config/config';
import type { Risk } from '@cedarloom/shared/ranks';
import { advanceFlowRun, type FlowHooks, flowWorktree, localSteps, startFlowRun } from '@cedarloom/watcher/flow-runner';
import { readResult } from '@cedarloom/providers/session/worker-files';
import type { Status } from '@cedarloom/contracts/session';
import { stateFolder } from '@cedarloom/shared/state';
import { benchLines, type Configuration, counts, type Defect, labelOf, leavesOf, modelLabel, type Reviewer, type Run, spent, type StepSpend, tokensOf } from '@cedarloom/watcher/bench-lines';
import { reap } from '@cedarloom/shared/leftovers';
import { requireProgram, withLock, withLockAsync } from '@cedarloom/shared/lock';
import { sameRepo } from '@cedarloom/shared/repository';
import { diffReviewers, type Suite, type Task } from '@cedarloom/watcher/bench-suite';
import { versionAt } from './claude.mts';
import { atCommit, check, checkEnvOf, cloneAt, contentOf, findingsLeft, gapLines, install, judged, launched, readsAnswer, retainTrial, scoreKey, screen, writeReference } from './grade.mts';
import { factsOf, scopeOf } from './facts.mts';
import { appliedSettings, BENCH_REPO, changedSettings, configFolder, flowLabels, flowSteps, harness, type Launch, launches, ownFolders, usageRoom, withConfig } from './harness.mts';
import { BENCH_HOSTS } from './hosts.mts';
import { scoreOf, usdOf } from './measures.mts';
import { type Doc, type Env, said, type Session, sumOf, TRANSCRIPT_MAX, usageOf } from './session.mts';
import { refuseUnread, riskOf, tagged } from './suite.mts';
import { type Basis, basisOf } from './today.mts';
import { isObject } from '@cedarloom/shared/is-object';

const RUN_MS = 60 * 60_000;
const range = (from: number, to: number): number[] => Array.from({ length: Math.max(0, to - from + 1) }, (_, i) => from + i);
// The variables that carry a forge credential, or name your state folder: a worker of the bench gets none.
const OWNERS_VARS = /^(?:(?:GH|GITHUB|GITLAB|GLAB|GITEA|TEA|FORGEJO|CODEBERG|BITBUCKET|AZURE_DEVOPS)_|CEDARLOOM_STATE_DIR$)/;
// A run's git reads no global or system config, so no credential helper of yours (a keychain's, gh's) answers a worker; the clone
// holds the commit identity.
const NO_GIT_CREDENTIALS = { GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1', GIT_TERMINAL_PROMPT: '0' };

// The only repository a pinned version's plugin code comes from.
const SOURCE = 'https://github.com/CedarLoom/cedarloom.git';

// The CedarLoom plugin folder of version, checked out of source into a new folder under dir, and its commit. A release v<x.y.z> is its
// Claude Code bundle on the generated tag plugin-v<x.y.z>. A branch, another tag, a commit id, or pull/<n> (the head of that pull
// request) is its source, with the host files git does not hold written by its own agent-files.mjs: Node.js alone, no install, so
// nothing runs that the version's plugin would not run anyway. Throws why when the version does not resolve or holds no plugin.
function pluginAt(source: string, version: string, dir: string): { folder: string; commit: string } {
  const checkout = mkdtempSync(join(dir, 'version-'));
  git(checkout, 'init', '-q');
  const release = /^v\d+\.\d+\.\d+$/.test(version);
  const ref = release ? `refs/tags/plugin-${version}` : /^pull\/\d+$/.test(version) ? `refs/${version}/head` : version;
  try {
    git(checkout, 'fetch', '-q', '--depth', '1', '--no-tags', '--end-of-options', source, ref);
  } catch (e) {
    throw new Error(`${version} does not resolve at ${source}${release ? ` as plugin-${version}, its generated tag` : ''}: ${said(e)}`);
  }
  git(checkout, 'checkout', '-q', '--detach', 'FETCH_HEAD');
  const plugin = join(checkout, 'plugins', release ? 'claude-code' : 'cedarloom');
  try { readFileSync(join(plugin, '.claude-plugin', 'plugin.json')); } catch { throw new Error(`${version} holds no CedarLoom plugin at ${relative(checkout, plugin)}`); }
  if (!release) {
    const writer = join(checkout, '.github', 'scripts', 'agent-files.mjs');
    if (!existsSync(writer)) throw new Error(`${version} has no .github/scripts/agent-files.mjs to write its host files`);
    // It reads front matter with yaml, which the checkout has not installed: it gets the npm packages of the folder this plugin loads
    // yaml from. The packages of CedarLoom that its plugin imports are its own.
    const yaml = fileURLToPath(import.meta.resolve('yaml'));
    const at = yaml.lastIndexOf(`${sep}node_modules${sep}`);
    if (at < 0) throw new Error(`${version}: yaml, which its agent-files.mjs reads, is in no node_modules folder of this plugin (${yaml})`);
    const from = yaml.slice(0, at + `${sep}node_modules`.length), to = join(checkout, 'node_modules'), own = join(checkout, 'packages'), extensions = join(checkout, 'extensions');
    mkdirSync(join(to, '@cedarloom'), { recursive: true });
    for (const name of readdirSync(from)) if (name !== '@cedarloom') symlinkSync(join(from, name), join(to, name));
    if (existsSync(own)) for (const name of readdirSync(own)) symlinkSync(join(own, name), join(to, '@cedarloom', name));
    if (existsSync(extensions)) for (const name of readdirSync(extensions)) symlinkSync(join(extensions, name), join(to, '@cedarloom', `extension-${name}`));
    try {
      execFileSync(process.execPath, [writer], { cwd: checkout, env: { PATH: process.env['PATH'] ?? '' }, stdio: ['ignore', 'ignore', 'pipe'], timeout: 60_000, killSignal: 'SIGKILL', windowsHide: true });
    } catch (e) {
      throw new Error(`${version}: its .github/scripts/agent-files.mjs did not write its host files: ${said(e)}`);
    }
  }
  return { folder: plugin, commit: git(checkout, 'rev-parse', 'HEAD') };
}

// The version a's --version prints, with env; null when unread.
function agentVersionOf(a: Agent, env: Env): string | null {
  try {
    return /\d+(?:\.\d+)+/.exec(execFileSync(requireProgram(agent(a).program), ['--version'], { env, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], timeout: 20_000, killSignal: 'SIGKILL', windowsHide: true }))?.[0] ?? null;
  } catch { return null; }
}

// Why Claude Code would not run a pinned plugin folder in a worker, undefined when it would (unloaded): it lists no INLINE plugin at that
// folder (its manifest is malformed), or lists it off or with an error. It runs in dir, with env and a worker's own settings.
function loadRefusal(plugin: string, env: Env, dir: string): string | undefined {
  const settings = join(dir, 'inline.json');
  try {
    writeFileSync(settings, `${JSON.stringify(workerSettings(dir, [INLINE]))}\n`);
    const why = unloaded(INLINE, dir, ['--plugin-dir', plugin, '--settings', settings], undefined, undefined, env);
    return why === undefined ? undefined : `Claude Code does not load it as ${INLINE}: ${why}`;
  } catch (e) {
    return `claude plugin list fails on it: ${said(e)}`;
  }
}

// A plugin folder's config loader, as its own hooks/claude-code.json starts it on SessionStart (node <script> . --hook), so a folder
// of any version names its own, config.mts in a source and config.mjs in a release bundle; undefined when the file names none in the plugin folder.
const loaderOf = (plugin: string) => {
  const ROOT = '${CLAUDE_PLUGIN_ROOT}/';
  let groups: unknown;
  try { groups = (JSON.parse(readFileSync(join(plugin, 'hooks', 'claude-code.json'), 'utf8')) as { hooks?: { SessionStart?: unknown } } | null)?.hooks?.SessionStart; } catch { return undefined; }
  for (const group of Array.isArray(groups) ? (groups as { hooks?: unknown }[]) : []) {
    for (const hook of Array.isArray(group?.hooks) ? (group.hooks as { command?: unknown; args?: unknown }[]) : []) {
      const [script, ...rest] = Array.isArray(hook?.args) ? (hook.args as unknown[]) : [];
      if (hook?.command !== 'node' || typeof script !== 'string' || !script.startsWith(ROOT) || !/\/config\.m[jt]s$/.test(script) || !rest.includes('--hook')) continue;
      const path = script.slice(ROOT.length);
      if (path.split('/').every((part) => part !== '' && part !== '.' && part !== '..')) return join(plugin, path);
    }
  }
  return undefined;
};

// Why a pinned plugin's own config loader would not run its workers on the variant's user config, undefined when it would: it refuses
// that config (an older version refuses a key it does not know, and its hooks then leave the whole user config out), or no-rules does
// not turn its rules off; a version without one is refused too. The loader runs in a new empty project folder under dir.
function loaderRefusal(plugin: string, c: Configuration, user: Doc, env: Env, dir: string): string | undefined {
  const loader = loaderOf(plugin) ?? '';
  try { readFileSync(loader); } catch { return 'it holds no config loader that its hooks/claude-code.json starts'; }
  const at = mkdtempSync(join(dir, 'loader-'));
  mkdirSync(join(at, 'project'));
  let features: unknown;
  try {
    const out = execFileSync(process.execPath, [loader, join(at, 'project'), '--json'], { env: { ...env, XDG_CONFIG_HOME: configFolder(at, env, harness(c, user, [], '').user) }, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 64 << 20, timeout: 60_000, killSignal: 'SIGKILL', windowsHide: true });
    features = (JSON.parse(out) as Doc)['features'];
  } catch (e) {
    return `its config loader refuses the run's user config: ${said(e)}`;
  }
  if (c.variant === 'no-rules' &&!(isObject(features) && features['rules'] === false)) return 'its config loader does not turn features.rules off for no-rules';
  return undefined;
}

// source: where pinned versions come from, CedarLoom/cedarloom on GitHub; tests name a local repository. maxTokens: the tokens the
// suite run may spend, none without it. ccusage: the script that prices the runs, none installed without it.
type Options = { repo: string; k: number; best?: number; more?: { started: string; cells: Run['cells']; add: number }; maxTokens?: number | null; now?: () => Date; log?: (line: string) => void; timeoutMs?: number; source?: string; ccusage?: string };

// The models the runs of each configuration of suite start sessions of, by its label, with its user config over the project config in repo.
// Throws what the config or the bench refuses of one: its settings, its flow, an agent whose tokens are unread, a rules file
// that cannot be read, or, on a scanned host, monitor.scripts off.
export function readied(suite: Suite, repo: string, env: Env, user: Doc): Map<string, Launch[]> {
  const risks = [...new Set(suite.tasks.map((t) => runRisk(t, suite)))];
  return new Map(suite.configurations.map((c) => [labelOf(c), withConfig(c, repo, env, user, (own, config) => {
    const flow = c.flow === undefined ? undefined : flowSteps(c, repo, own, config, risks);
    const models = launches(c, flow?.steps ?? [], config.models, risks);
    refuseUnread(c, models);
    if (!config.monitor.scripts && launched(c).some((m) => BENCH_HOSTS[m.agent].scanned)) throw new Error(`${labelOf(c)}: its tokens come from the usage scan, which monitor.scripts turns off`);
    try { textsOf(c, null); } catch (e) { throw new Error(`${labelOf(c)}: its rules file cannot be read: ${(e as Error).message}`); }
    return models;
  })]));
}
// readied at the commit each task starts at, where its runs read their project config and flow: a configuration's models over all tasks.
async function readiedAt(suite: Suite, repo: string, refs: { start: string }[], env: Env, user: Doc): Promise<Map<string, Launch[]>> {
  const models = new Map<string, Launch[]>(suite.configurations.map((c) => [labelOf(c), []]));
  for (const [t, task] of suite.tasks.entries()) {
    let at: Map<string, Launch[]>;
    try { at = await atCommit(repo, refs[t]!.start, async (clone) => readied({ ...suite, tasks: [task] }, clone, env, user)); } catch (e) { throw new Error(`${task.title}: ${(e as Error).message}`); }
    for (const [label, own] of at) models.get(label)!.push(...own);
  }
  return models;
}
// The hash of what a configuration names and its label does not hold: its flow's template and its rules file's text; undefined without either.
function textsOf(c: Configuration, planHash: string | null): string | undefined {
  const rules = c.settings?.['rules'], extra = isObject(rules) && typeof rules['extra'] === 'string' ? rules['extra'] : null;
  if (planHash === null && extra === null) return undefined;
  return createHash('sha256').update(JSON.stringify([planHash, extra === null ? null : readFileSync(extra, 'utf8')])).digest('hex').slice(0, 16);
}
// The risk class a flow run of task takes: an unknown one runs as high.
const runRisk = (task: Task, suite: Suite): Risk => { const risk = riskOf(task, suite); return risk === 'unknown' ? 'high' : risk; };
// The document of the user config file, {} without one.
export const userDoc = (config: ReturnType<typeof resolveConfig>): Doc => (config.files.user === undefined ? {} : JSON.parse(readFileSync(config.files.user, 'utf8')) as Doc);

// The best n of configurations by their tries of runs that count, which alone rank one: by the mean score, a solved try without one
// being 1, then by the mean cost of a try, in dollars where each try has a price, else in tokens. No owner has scored a try this new.
function bestOf(configurations: Configuration[], runs: Run[], n: number): Configuration[] {
  const counted = runs.filter(counts), priced = counted.every((r) => usdOf(r) !== null);
  const mean = (values: number[]) => values.reduce((a, b) => a + b, 0) / values.length;
  return configurations.flatMap((c) => {
    const own = counted.filter((r) => labelOf(r.configuration) === labelOf(c));
    if (!own.length) return [];
    return [{ c, score: mean(own.map((r) => scoreOf(r, () => null)?.value ?? 1)), cost: mean(own.map((r) => (priced ? usdOf(r)! : tokensOf(r) ?? Infinity))) }];
  }).toSorted((a, b) => (Math.abs(a.score - b.score) > 1e-9 ? b.score - a.score : a.cost - b.cost)).slice(0, n).map(({ c }) => c);
}

// The commits of each task's start and merge, after the checks a run would fail on, so a suite that cannot run spends nothing: each
// agent a configuration launches as a worker of the user config's workerPermissionMode, as the plain provider refuses a
// worker there, no-plugins with at least one approved extension agent plugin, and
// no-rules by the loader on the commit's project config under the no-rules user config: refused, or turning features.rules on; a setting
// the commit's project config sets too; and a task whose repo is not origin, the owner/repo of the origin of the repository bench run runs in.
function preflight(suite: Suite, repo: string, origin: string | null, config: ReturnType<typeof resolveConfig>, env: Env, user: Doc, extPlugins: string[]): { start: string; merge?: string }[] {
  for (const c of suite.configurations) for (const m of launched(c)) {
    const w = workerOf({ agent: m.agent, 'permission-mode': config.workerPermissionMode, model: m.model, effort: m.effort });
    agent(m.agent).refuseHooksOff?.();
    refuseFallback(requireProgram(agent(m.agent).program), w, repo);
    if (c.variant === 'no-plugins' && !extPlugins.length) throw new Error(`${labelOf(c)}: no approved extension declares an agent plugin to switch off`);
  }
  return suite.tasks.map((t) => {
    if (origin !== null && t.repo !== undefined && !sameRepo(t.repo, origin)) throw new Error(`${t.title}: a task of ${t.repo}, not ${origin}, the repository bench run runs in`);
    const commit = (field: string, ref: string) => {
      try { return git(repo, 'rev-parse', '--verify', '--end-of-options', `${ref}^{commit}`); } catch { throw new Error(`${t.title}: ${field} names ${ref}, no commit of ${repo}`); }
    };
    const ref = t.startingRepoRefs[0]!;
    const sha = commit('startingRepoRefs', ref);
    const merge = t.mergeRef === undefined ? {} : { merge: commit('mergeRef', t.mergeRef) };
    // A file of the commit, null where it has none.
    const shown = (path: string) => { try { return git(repo, 'show', `${sha}:${path}`); } catch { return null; } };
    const project = shown('cedarloom.json');
    const theirs = project === null ? [] : leavesOf(JSON.parse(project) as Doc).map(([path]) => path);
    for (const c of suite.configurations) {
      const taken = leavesOf(c.settings ?? {}).map(([path]) => path).find((path) => theirs.some((their) => their === path || their.startsWith(`${path}.`) || path.startsWith(`${their}.`)));
      if (taken !== undefined) throw new Error(`${t.title}: ${labelOf(c)}: the project config at ${ref} sets ${taken} too, so the configuration's may not count`);
    }
    if (suite.configurations.some((c) => c.variant === 'no-rules')) {
      const dir = mkdtempSync(join(tmpdir(), 'cedarloom-bench-'));
      try {
        if (project !== null) writeFileSync(join(dir, 'cedarloom.json'), project);
        let rules: boolean;
        try { rules = resolveConfig({ project: dir, env: { ...env, XDG_CONFIG_HOME: configFolder(dir, env, harness({ variant: 'no-rules' }, user, [], '').user) } }).features.rules; } catch (e) { throw new Error(`${t.title}: no-rules at ${ref}: ${(e as Error).message}`); }
        if (rules) throw new Error(`${t.title}: the project config at ${ref} turns features.rules on, which no-rules cannot switch off`);
      } finally {
        rmSync(dir, { recursive: true, force: true });
      }
    }
    return { start: sha, ...merge };
  });
}

// The latest bench run's state in the state folder: { suite, started, pid } while it runs, its Plan once its checks passed, with each try
// it starts at (its configuration's label and when) and cut (those it starts no further try of), then also ended
// and stopped (why it stopped early, null when it ran each planned run). bench runs and bench show read it.
export const BENCH_RUN = 'bench-run.json';
export const BENCH_LOCK = 'bench-run.lock';

// Runs each task in each configuration k times and appends each run to bench.jsonl as it ends. Before the first run it runs each
// task's checks at its start and its merge, its reference files written over the clone, and refuses the suite, naming each task they
// pass at its start or fail at its merge. A pinned configuration's workers load
// its version's plugin folder with --plugin-dir, with INLINE turned on in their settings; one whose version does not resolve, that
// Claude Code would not load, or whose config loader would not run it on the variant's user config, is refused, with why, and runs
// nothing. A run that passes its token cap or its time limit is unsolved and runs no check; any other gets its task's reference files
// over its clone and is solved when each check exits 0. A run at its agent's usage limit or signed out ends that agent's runs, and the
// suite stops once no agent is left; SIGINT and SIGTERM stop it, which kill the running worker or check and record nothing of that run; any other failed run fails alone. stopped
// names why. Once its runs have spent maxTokens, it starts no more. One suite runs at a time on the machine: a second one is refused
// while the first holds bench-run.lock.
// With best, each task runs once in each configuration, then only the best n (bestOf) until they have k tries. With more, the lines
// join the run started at more.started: each configuration of suite gets more.add tries of each task, numbered after those recorded,
// unless a task, its checks, its token cap or a setup changed since.
export async function runSuite(suite: Suite, options: Options): Promise<{ runs: Run[]; stopped: string | null; refused: Map<string, string> }> {
  const now = options.now ?? (() => new Date());
  const at = now().toISOString(), started = options.more?.started ?? at;
  const added = options.more === undefined ? undefined : at;
  const folder = stateFolder(workerEnv());
  const file = join(folder, BENCH_RUN);
  let plan: Partial<Plan> = {};
  const state = (more: Record<string, unknown>) => {
    writeFileAtomic(file, JSON.stringify({ suite: suite.name, started, pid: process.pid, added, ...plan, ...more }));
  };
  mkdirSync(folder, { recursive: true, mode: 0o700 });
  return withLockAsync(join(folder, BENCH_LOCK), async () => {
    // A run that gets more tries keeps its state as it was where they end before they are planned: a refusal is none of its own.
    const was = options.more !== undefined && existsSync(file) ? readFileSync(file, 'utf8') : null;
    const end = (stopped: string | null) => (was !== null && plan.cells === undefined ? writeFileAtomic(file, was) : state({ ended: now().toISOString(), stopped }));
    state({});
    try {
      const ran = await suiteRuns(suite, { ...options, now }, started, added, (made) => { plan = { ...plan, ...made }; state({}); });
      end(ran.stopped);
      return ran;
    } catch (e) {
      end((e as Error).message);
      throw e;
    }
  });
}

type FlowSession = Session & { rounds: number; halted?: string; reviewModels: string[]; steps: StepSpend[]; questions: number; escalated?: string };
// A flow run of c on prompt in clone: the watcher's flow runner runs c's flow template there with no forge, in the run's own
// environment env (so no watcher on the machine sees it) and under config, the run's, its build steps on c's model and its reviews on c's review where it names one. Each agent step runs
// as one session (session, on cap tokens and the time left of timeoutMs); a pull request step passes, as the task's checks grade the
// run's end instead, and an owner gate is approved. The run's end leaves its final commit checked out in clone. rounds: the fix steps
// it started; steps: each agent step's session and its tokens; questions: those its steps ended with.
async function flowWork(c: Configuration, risk: Risk, prompt: string, clone: string, env: Env, config: ReturnType<typeof resolveConfig>, cap: number, timeoutMs: number, session: (w: Worker, prompt: string, cwd: string, cap: number, timeoutMs: number) => Promise<Session>, interrupted: () => boolean): Promise<FlowSession> {
  // The flow runner reads its folders, and starts its script steps, from this process's environment.
  const yours = { ...process.env };
  const become = (to: Env) => { for (const name of Object.keys(process.env)) if (to[name] === undefined) delete process.env[name]; Object.assign(process.env, to); };
  become(env);
  const out: FlowSession = { tokens: usageOf({}), account: null, capped: false, timedOut: false, error: null, halt: false, calls: '', transcript: '', models: [], refused: 0, asked: 0, reviewModels: [], rounds: 0, steps: [], questions: 0 };
  const plus = (a: number | null, b: number | null) => (a === null || b === null ? null : a + b);
  const deadline = Date.now() + timeoutMs;
  let head: string | null = null;
  try {
    const hooks: FlowHooks = { pullRequest: (_state, step) => ({ outcome: step.kind === 'gate' ? 'approved' : 'ok' }), approve: () => true, ending: (state) => { head = git(flowWorktree(state.runId), 'rev-parse', 'HEAD'); } };
    const asked = (m: Reviewer) => ({ candidates: [{ agent: m.agent, model: m.model, ...(m.effort === undefined ? {} : { effort: m.effort }) }], from: 'cli' as const, asked: [`bench ${modelLabel(m)}`] });
    const runId = startFlowRun({ repo: BENCH_REPO, clone, base: 'main', branch: 'bench', issue: null, body: prompt, risk, labels: flowLabels(config, risk),models: { build: asked(c), ...(c.review === undefined ? {} : { review: asked(c.review) }) }, taskKeys: [], template: c.flow!, sandbox: 'none', files: [], config }, hooks);
    // The run's work so far, left checked out in clone, for a run that ends early as for one that ends.
    const land = () => git(clone, 'checkout', '-q', '--detach', git(flowWorktree(runId), 'rev-parse', 'HEAD'));
    for (;;) {
      if (interrupted()) return out;
      const state = await advanceFlowRun(runId, hooks);
      if (interrupted()) return out;
      if (state.status === 'ended') {
        // A run that ended with work to grade (merged past its gates, done, or escalated as a reviewer gave up) is graded; any other
        // ends with an error naming the step that failed it: no session or no finished work stands behind it.
        const last = state.steps.findLast((s) => (s.status === 'failed' && !s.textRefused) || s.transition === 'fail' || s.transition === 'escalated');
        const why = state.reason ?? (last === undefined ? null : `${last.step}: ${last.reason ?? 'failed'}`);
        // Where no step failed, a review's findings had no fix round left.
        const open = state.steps.findLast((s) => s.transition === 'findings');
        if (state.outcome === 'escalated') out.escalated = why ?? (open === undefined ? 'no step named' : `${open.step}: ${open.reason ?? 'findings left open'}`);
        if (!['merged', 'done', 'escalated'].includes(state.outcome ?? '')) out.error ??= `the flow run ended ${state.outcome}${why === null ? '' : ` at ${why}`}`;
        break;
      }
      const steps = localSteps(runId, config, hooks);
      if (!steps.length) throw new Error('the flow run waits at no agent step');
      for (const step of steps) {
        if (interrupted()) return out;
        const left = deadline - Date.now(), budget = cap - spent(out.tokens);
        if (left <= 0 || budget <= 0) [out.timedOut, out.capped] = [left <= 0, budget <= 0];
        const { agent: a, model, effort } = step.candidates[0]!;
        const ran = out.timedOut || out.capped ? null : await session(workerOf({ agent: a, 'permission-mode': config.workerPermissionMode, model, effort }), step.brief, step.tree, budget, left);
        if (step.role === 'fix' && ran !== null) out.rounds++;
        if (ran !== null) out.steps.push({ step: step.step, agent: a, model, tokens: ran.tokens });
        if (ran?.halt) out.halted = a;
        if (ran !== null) Object.assign(out, { tokens: sumOf(out.tokens, ran.tokens), account: out.account ?? ran.account, capped: ran.capped, timedOut: ran.timedOut, error: ran.error, halt: ran.halt, calls: out.calls + ran.calls, transcript: (out.transcript + ran.transcript).slice(-TRANSCRIPT_MAX), refused: plus(out.refused, ran.refused), asked: plus(out.asked, ran.asked), ...(ran.unmeasured ? { unmeasured: true as const } : {}) });
        // A review's model is not the configuration's: together they would name another row.
        if (ran !== null) {
          const into = a === c.agent && model === c.model ? out.models : out.reviewModels;
          into.push(...ran.models.filter((m) => !into.includes(m)));
        }
        if (ran === null || ran.capped || ran.timedOut || ran.error !== null) {
          step.end({ status: 'failed', result: null, reason: out.error ?? (out.capped ? 'its token cap was spent' : 'its time was spent') });
          land();
          return out;
        }
        let result: Status['result'] = null;
        try { result = readResult(step.tree, () => ''); } catch (e) { result = { question: null, reason: said(e) }; }
        if (result?.question) out.questions++;
        step.end({ status: result?.reason ? 'failed' : 'done', result, ...(result?.reason ? { reason: result.reason } : {}) });
      }
    }
    if (head !== null) git(clone, 'checkout', '-q', '--detach', head);
    return out;
  } finally {
    become(yours);
  }
}

// basis: what of the config decides how tasks are built, by which bench runs says what changed since.
type Plan = Pick<Run, 'repo' | 'k' | 'cells' | 'planned' | 'best'> & { ranking?: boolean; basis: Basis; at?: { setup: string; since: string }; cut?: string[] };
// The suite run of runSuite, started at started; onState gets what it runs before the first run, then each try as it starts.
async function suiteRuns(suite: Suite, { repo, k: asked, best, more, maxTokens = null, now = () => new Date(), log = console.error, timeoutMs = RUN_MS, source = SOURCE, ccusage = '' }: Options, started: string, added: string | undefined, onState: (more: Partial<Plan>) => void): Promise<{ runs: Run[]; stopped: string | null; refused: Map<string, string> }> {
  const env = workerEnv();
  const prior = more === undefined ? [] : benchLines(env).filter((r) => r.started === started);
  const config = resolveConfig({ project: repo, env });
  const user = userDoc(config);
  const origin = originRepo(repo) ?? null;
  const extPlugins = suite.configurations.some((c) => BENCH_HOSTS[c.agent].pluginFolders) ? approvedAgentPlugins(env) : [];
  const refs = preflight(suite, repo, origin, config, env, user, extPlugins);
  const models = await readiedAt(suite, repo, refs, env, user);
  const room = usageRoom(config, env, [...new Set([...models.values()].flat().map((m) => m.agent))], () => now().getTime());
  // The tokens of the prompts' screens and of the final-diff reviews and their judges, which count toward maxTokens with the runs'.
  let reviewed = 0;
  const counted: Judge = (c, prompt) => {
    const answer = runChild(c, prompt);
    if (answer.tokens) reviewed += answer.tokens.input + answer.tokens.output + answer.tokens.cacheWrite;
    return answer;
  };
  const file = join(stateFolder(env), 'bench.jsonl');
  const runs: Run[] = [];
  const refused = new Map<string, string>();
  let stop: (() => void) | null = null, interrupted = false;
  const signal = () => { interrupted = true; stop?.(); };
  const versions = mkdtempSync(join(tmpdir(), 'cedarloom-bench-versions-'));
  process.on('SIGINT', signal);
  process.on('SIGTERM', signal);
  try {
    let screened;
    try { screened = await screen(suite, repo, refs, env, (s) => { stop = s; }, () => interrupted); } catch (e) { if (interrupted) return { runs, stopped: 'interrupted', refused }; throw e; }
    const { wrong, references, before } = screened;
    stop = null;
    if (interrupted) return { runs, stopped: 'interrupted', refused };
    if (wrong.length) throw new Error(`each task's checks must fail at its start and pass at its merge: ${wrong.join('; ')}`);
    // Each pinned version is checked out once, before the first run.
    const plugins = new Map<string, { folder: string; commit: string }>(), unusable = new Map<string, string>();
    for (const version of new Set(suite.configurations.flatMap((c) => (c.version === undefined ? [] : [c.version])))) {
      let pinned: { folder: string; commit: string };
      try { pinned = pluginAt(source, version, versions); } catch (e) { unusable.set(version, (e as Error).message); continue; }
      const why = loadRefusal(pinned.folder, env, versions);
      if (why === undefined) plugins.set(version, pinned); else unusable.set(version, why);
    }
    for (const c of suite.configurations) {
      if (c.version === undefined) continue;
      const pinned = plugins.get(c.version);
      const why = pinned === undefined ? unusable.get(c.version) : loaderRefusal(pinned.folder, c, user, env, versions);
      if (why !== undefined) { refused.set(labelOf(c), why); log(`${labelOf(c)}: refused, ${why}`); }
    }
    // A configuration whose accounts have no room for a worker starts no run.
    for (const c of suite.configurations) {
      const why = refused.has(labelOf(c)) ? undefined : room(models.get(labelOf(c))!);
      if (why !== undefined) { refused.set(labelOf(c), why); log(`${labelOf(c)}: refused, ${why}`); }
    }
    const installed = new Map([...new Set(suite.configurations.map((c) => c.agent))].map((a) => [a, BENCH_HOSTS[a].installedVersion?.(env, repo) ?? null]));
    const loadedOf = (c: Configuration) => {
      const pinned = c.version === undefined ? undefined : plugins.get(c.version);
      return pinned === undefined ? { version: installed.get(c.agent) ?? null } : { version: versionAt(pinned.folder), commit: pinned.commit };
    };
    const linesOf = (task: string, c: Configuration) => prior.filter((r) => r.task === task && labelOf(r.configuration) === labelOf(c));
    // More tries count with those of their run only as tries of the same tasks by the same setups.
    for (const c of more === undefined ? [] : suite.configurations.filter((c) => !refused.has(labelOf(c)))) {
      const own = prior.filter((r) => labelOf(r.configuration) === labelOf(c));
      const changed = (what: string) => new Error(`no more tries: ${what} changed since the run, so run it again`);
      const userConfig = appliedSettings(harness(c, user, extPlugins, '').user), loaded = loadedOf(c), agentVersion = agentVersionOf(c.agent, env), cap = c.tokenCap ?? suite.tokenCap;
      if (own.some((r) => !isDeepStrictEqual(r.userConfig, userConfig))) throw changed(`${labelOf(c)}: your config`);
      if (own.some((r) => !isDeepStrictEqual(r.plugin, loaded))) throw changed(`${labelOf(c)}: its CedarLoom version`);
      if (own.some((r) => r.agentVersion !== agentVersion)) throw changed(`${labelOf(c)}: its agent's version`);
      if (own.some((r) => r.cap !== cap)) throw changed(`${labelOf(c)}: its token cap`);
      for (const [t, task] of suite.tasks.entries()) {
        const content = contentOf(task, refs[t]!);
        if (prior.some((r) => r.task === task.title && r.content !== content)) throw changed(`${task.title}: its prompt, commits or checks`);
        const texts = c.flow === undefined ? textsOf(c, null) : await atCommit(repo, refs[t]!.start, async (clone) => withConfig(c, clone, env, user, (own, config) => textsOf(c, flowSteps(c, clone, own, config, [runRisk(task, suite)]).planHash)));
        // A try the bench could not set up may hold none.
        if (linesOf(task.title, c).some((r) => r.failure !== 'bench' && r.texts !== texts)) throw changed(`${labelOf(c)}: its flow or rules file`);
      }
    }
    // A task whose prompt leaves out what its tests check measures the prompt, so the run names it and goes on.
    if (refused.size < suite.configurations.length) for (const line of gapLines(suite, env, repo, counted)) log(line);
    const on = suite.tasks.flatMap((t) => suite.configurations.filter((c) => !refused.has(labelOf(c))).map((c) => ({ task: t.title, configuration: c })));
    const adds = (task: string, c: Configuration) => on.some((o) => o.task === task && labelOf(o.configuration) === labelOf(c));
    // The plan: every cell's tries, k without one. It changes once, after the first stage of a run with best.
    let k = asked;
    let cells: Run['cells'] = more === undefined ? on.map((o) => (best === undefined ? o : { ...o, tries: 1 }))
      : more.cells.map((o) => ({ ...o, tries: linesOf(o.task, o.configuration).length + (adds(o.task, o.configuration) ? more.add : 0) }));
    if (more !== undefined) k = Math.max(...cells.map((c) => c.tries!));
    const stages = best === undefined || more !== undefined ? 1 : 2;
    const rest = stages === 1 ? 0 : Math.min(best!, on.length / suite.tasks.length) * suite.tasks.length * (k - 1);
    let planned = cells.reduce((n, c) => n + (c.tries ?? k), rest);
    // The numbers of the tries the stage under way runs of task in c.
    let numbers = (task: string, c: Configuration): number[] => {
      if (more === undefined) return range(1, stages === 1 ? k : 1);
      const last = Math.max(0, ...linesOf(task, c).map((r) => r.run));
      return range(last + 1, last + more.add);
    };
    // The agents whose run ended at their usage limit or signed out: their later runs are skipped, the others' go on.
    const out = new Map<string, string>();
    // The configurations whose accounts had no room left for a run, with why.
    const full = new Map<string, string>();
    // A configuration with the agent of one of its sessions cut off cannot finish a run.
    const cut = (c: Configuration) => full.has(labelOf(c)) || models.get(labelOf(c))!.some((m) => out.has(m.agent));
    const stops = () => [...out.values(), ...full.values()].join('; ');
    const done = () => suite.configurations.every((o) => refused.has(labelOf(o)) || cut(o));
    for (let stage = 1; stage <= stages; stage++) {
      if (stage === 2) {
        const going = bestOf(suite.configurations.filter((c) => !refused.has(labelOf(c)) && !cut(c)), runs, best!).map(labelOf);
        cells = cells.map((c) => ({ ...c, tries: going.includes(labelOf(c.configuration)) ? k : 1 }));
        planned = cells.reduce((n, c) => n + c.tries!, 0);
        numbers = (_, c) => (going.includes(labelOf(c)) ? range(2, k) : []);
        log(going.length ? `the best go on, to ${k} runs each: ${going.join(', ')}` : 'no configuration goes on: none has a run that counts');
      }
      onState({ repo: origin, k, cells, planned, ...(best === undefined ? {} : { best }), ranking: stage < stages, basis: basisOf(config, origin) });
      for (const [t, task] of suite.tasks.entries()) for (const c of suite.configurations) {
        if (refused.has(labelOf(c)) || cut(c)) continue;
        const pinned = c.version === undefined ? undefined : plugins.get(c.version);
        const plugin = pinned?.folder;
        const loaded = loadedOf(c);
        const w = workerOf({ agent: c.agent, 'permission-mode': config.workerPermissionMode, model: c.model, effort: c.effort });
        const h = harness(c, user, extPlugins, task.prompt);
        const tokenCap = c.tokenCap ?? suite.tokenCap, settings = changedSettings(user, h.user), userConfig = appliedSettings(h.user);
        const { reviewer, judge } = diffReviewers(config.models, c.agent);
        for (const i of numbers(task.title, c)) {
          if (interrupted) return { runs, stopped: 'interrupted', refused };
          const used = runs.reduce((n, r) => n + spent(r.tokens), reviewed);
          if (maxTokens !== null && used >= maxTokens) return { runs, stopped: `bench.maxTokens is spent: ${used} tokens, at most ${maxTokens}`, refused };
          const none = room(models.get(labelOf(c))!);
          if (none !== undefined) {
            full.set(labelOf(c), `${labelOf(c)}: ${none}`);
            log(`${labelOf(c)}: no further run: ${none}`);
            if (done()) return { runs, stopped: stops(), refused };
            break;
          }
          onState({ at: { setup: labelOf(c), since: now().toISOString() }, cut: suite.configurations.filter(cut).map(labelOf) });
          const dir = mkdtempSync(join(tmpdir(), 'cedarloom-bench-'));
          // The tokens of the run's sessions so far, which a run that fails after them still counts toward maxTokens.
          let workerTokens = usageOf({}), begun: number | null = null;
          // Read per run: an agent that updated itself during the suite shows in the report.
          const agentVersion = agentVersionOf(c.agent, env);
          let setup: string | undefined, texts: string | undefined;
          const risk = riskOf(task, suite), size = tagged(task, 'size'), language = tagged(task, 'language');
          // What each line of the run holds, however it ended, and how it is appended.
          const about = () => ({ at: now().toISOString(), repo: origin, suite: suite.name, started, planned, k, cells, task: task.title, content: contentOf(task, refs[t]!), ...(task.heading === undefined ? {} : { heading: task.heading }), configuration: c, settings, userConfig, plugin: loaded, agentVersion, ...(setup === undefined ? {} : { inventory: setup }), ...(texts === undefined ? {} : { texts }), run: i, cap: tokenCap, ...(best === undefined ? {} : { best }), ...(added === undefined ? {} : { added }), ...(risk === 'unknown' ? {} : { risk }), ...(size === undefined ? {} : { size }), ...(language === undefined ? {} : { language }) });
          const record = (run: Run) => {
            mkdirSync(stateFolder(env), { recursive: true, mode: 0o700 });
            // Each line after a line break, as tasks.jsonl: a write a crash cut off stays a line of its own. Under the lock, as a rescore replaces the file.
            withLock(`${file}.lock`, () => appendFileSync(file, `\n${JSON.stringify(run)}`), 10_000);
            runs.push(run);
          };
          try {
            const clone = cloneAt(repo, refs[t]!.start, dir);
            const temp = join(dir, 'tmp');
            mkdirSync(temp);
            const runEnv: Env = { ...Object.fromEntries(Object.entries(env).filter(([k]) => !OWNERS_VARS.test(k))), ...NO_GIT_CREDENTIALS, ...ownFolders(dir, env, h.user), TMPDIR: temp, COMPOSE_PROJECT_NAME: composeProject(clone, createHash('sha256').update(dir).digest('hex')) };
            try {
              setup = keep(inventory(c.agent, clone, { env: runEnv, model: c.model, effort: c.effort, version: agentVersion, loaded: [...(plugin === undefined ? [] : [plugin]), ...h.plugins] }), env);
            } catch (e) { log(`${task.title} ${labelOf(c)} run ${i}: its inventory was not kept: ${(e as NodeJS.ErrnoException).code ?? (e as Error).name}`); }
            await install(task, clone, runEnv, (k) => { stop = k; });
            const own = c.flow === undefined ? undefined : resolveConfig({ project: clone, repo: BENCH_REPO, env: runEnv });
            texts = textsOf(c, own === undefined ? null : flowSteps(c, clone, runEnv, own, [runRisk(task, suite)]).planHash);
            begun = Date.now();
            // One session of worker sw on prompt in cwd: a replay's one, or a flow run's step's.
            const session = async (sw: Worker, prompt: string, cwd: string, cap: number, ms: number): Promise<Session> => {
              const s = await BENCH_HOSTS[sw.agent].session(sw, prompt, { cwd, dir, env: runEnv, cap, timeoutMs: ms, plugin, plugins: h.plugins, keep: config.bench.retainTrials > 0, onStop: (end) => { stop = end; }, log });
              workerTokens = sumOf(workerTokens, s.tokens);
              return s;
            };
            const ran: Session & Partial<Omit<FlowSession, keyof Session>> = own === undefined ? await session(w, h.prompt, clone, tokenCap, timeoutMs) : await flowWork(c, runRisk(task, suite), task.prompt, clone, runEnv, own, tokenCap, timeoutMs, session, () => interrupted);
            stop = null;
            if (interrupted) return { runs, stopped: 'interrupted', refused };
            const wallMs = Date.now() - begun;
            const checkEnv = checkEnvOf(runEnv);
            // The diff is read before the reference tests replace the worker's own.
            let findings: Defect[] | null = null, trial: string | undefined, diff: string | undefined, scope: Run['scope'], final: string | undefined;
            try {
              git(clone, 'add', '-A');
              // Untrimmed: git apply needs the patch's last line, blank context or binary data's end included.
              if (config.bench.retainTrials > 0) diff = hookFreeGit(clone)('diff', '--cached', '--binary', refs[t]!.start);
              scope = scopeOf(clone, refs[t]!.start);
              final = git(clone, 'diff', '--cached', refs[t]!.start);
              if (ran.error === null) findings = findingsLeft(task.prompt, final, reviewer, judge, counted);
            } catch (e) { log(`${task.title} ${labelOf(c)} run ${i}: its diff was not read or reviewed: ${said(e)}`); }
            const checks: (number | null)[] = [], outputs: string[] = [];
            if (!ran.capped && !ran.timedOut && ran.error === null) {
              writeReference(clone, references[t]!);
              for (const command of task.successCriteria) {
                const done = await check(command, clone, checkEnv, (s) => { stop = s; });
                checks.push(done.code);
                outputs.push(done.tail);
              }
            }
            stop = null;
            if (interrupted) return { runs, stopped: 'interrupted', refused };
            if (diff !== undefined) {
              try { trial = retainTrial(env, suite.name, `${now().toISOString().replace(/\D/g, '')}-${createHash('sha256').update(`${task.title}\0${labelOf(c)}\0${i}`).digest('hex').slice(0, 8)}`, { diff, transcript: ran.transcript, checks: task.successCriteria.slice(0, outputs.length).map((command, n) => `$ ${command}\nexit ${checks[n] ?? 'killed'}\n${outputs[n]}`).join('\n\n') }, config.bench.retainTrials); } catch (e) { log(`${task.title} ${labelOf(c)} run ${i}: its trial was not kept: ${said(e)}`); }
            }
            const solved = checks.length > 0 && checks.every((s) => s === 0);
            let score: Run['judge'] | null = null;
            if (solved && final !== undefined) try { score = judged(task.prompt, final, judge, counted); } catch (e) { log(`${task.title} ${labelOf(c)} run ${i}: the judge gave no score: ${said(e)}`); }
            let facts: Awaited<ReturnType<typeof factsOf>> = {};
            try { facts = await factsOf(dir, new Date(begun).toISOString(), wallMs, runEnv, ccusage, (line) => log(`${task.title} ${labelOf(c)} run ${i}: ${line}`)); } catch (e) { log(`${task.title} ${labelOf(c)} run ${i}: its cost, waiting time and repeated calls were not read: ${said(e)}`); }
            const questions = ran.questions === undefined ? ran.asked : ran.questions + (ran.asked ?? 0);
            const run: Run = { ...about(), ...(ran.models.length ? { models: ran.models.toSorted() } : {}), ...(ran.reviewModels?.length ? { reviewModels: ran.reviewModels.toSorted() } : {}), solved, capped: ran.capped, timedOut: ran.timedOut, error: ran.error, ...(ran.error === null ? {} : { failure: ran.halt ? 'halt' : ran.unmeasured ? 'bench' : 'crash' }), checks, ...(checks.length ? { before: before[t]! } : {}), account: ran.account, tokens: ran.tokens, wallMs, findings: findings?.length ?? null, ...(findings === null ? {} : { defects: findings }), ...(score === null ? {} : { judge: score }), ...facts, ...(questions === null ? {} : { questions }), ...(ran.refused === null ? {} : { refused: ran.refused }), ...(scope === undefined ? {} : { scope }), ...(readsAnswer(ran.calls, task.title) ? { contaminated: true as const } : {}), ...(trial === undefined ? {} : { trial }), ...(ran.rounds === undefined ? {} : { rounds: ran.rounds }), ...(ran.steps?.length ? { steps: ran.steps } : {}), ...(ran.escalated === undefined ? {} : { escalated: ran.escalated }), scored: { ...(checks.length ? { checks: scoreKey('checks', task, reviewer, judge) } : {}), ...(findings === null ? {} : { findings: scoreKey('findings', task, reviewer, judge) }), ...(score === null ? {} : { judge: scoreKey('judge', task, reviewer, judge) }) } };
            record(run);
            log(`${task.title} ${labelOf(c)} run ${i}/${k}: ${run.error ?? (run.capped ? 'capped' : run.timedOut ? 'timed out' : run.solved ? 'solved' : 'unsolved')}${run.contaminated ? ', contaminated' : ''}${run.escalated === undefined ? '' : `, its flow escalated at ${escaped(run.escalated)}`}, ${spent(run.tokens)} tokens, ${Math.round(wallMs / 1000)}s`);
            if (ran.halt) {
              const limited = ran.halted ?? c.agent;
              out.set(limited, `${task.title} ${labelOf(c)} run ${i}: ${run.error}`);
              if (done()) return { runs, stopped: stops(), refused };
              log(`${limited}: no further run: ${run.error}`);
              break;
            }
          } catch (e) {
            if (interrupted) return { runs, stopped: 'interrupted', refused };
            // A run that could not run fails alone, as a worker's error does.
            const run: Run = { ...about(), solved: false, capped: false, timedOut: false, error: escaped((e as Error).message), failure: 'bench', checks: [], account: null, tokens: workerTokens, wallMs: begun === null ? 0 : Date.now() - begun, findings: null };
            record(run);
            log(`${task.title} ${labelOf(c)} run ${i}/${k}: ${run.error}`);
          } finally {
            reap(dir);
            // A folder that cannot be removed, as one a process of the run still writes, stays; the suite goes on.
            try { rmSync(dir, { recursive: true, force: true }); } catch (e) { log(`${task.title} ${labelOf(c)} run ${i}: ${dir} was not removed: ${said(e)}`); }
          }
        }
      }
    }
    // An agent cut off by its limit, or accounts without room, stopped part of the suite.
    return { runs, stopped: stops() || null, refused };
  } finally {
    rmSync(versions, { recursive: true, force: true });
    process.off('SIGINT', signal);
    process.off('SIGTERM', signal);
  }
}
