// What the watcher's modules share (cedarloom.mts runs the watcher): the job and config types, the state files, the log, child
// processes, the providers of each repository, owner labels and the read of a repository's default branch and config.
import type { RunState, Stage } from '@cedarloom/flow/journal';
import { execFileSync } from 'node:child_process';
import { appendFileSync, existsSync, mkdirSync, readFileSync, realpathSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { PLUGIN } from '@cedarloom/shared/plugin-folder';
import { startTime } from '@cedarloom/shared/lock';
import type { AccountProviderName } from '@cedarloom/contracts/accounts';
import { type Notice, notice } from '@cedarloom/contracts/notify';
import type { Agent } from '@cedarloom/hosts/registry';
import type { Lines } from '@cedarloom/hosts/agent/contract';
import type { SessionLink } from '@cedarloom/contracts/session';
import { type Check, type CheckState, type HostAnswers, type IssueProvider, NoClosingStep, type OwnedRepository, type StoppedJob } from '@cedarloom/contracts/tracker';
import type { OwnBranchRules } from '@cedarloom/contracts/tracker-rules';
import { execFree } from '@cedarloom/shared/free-loop';
import { hookFreeGit } from '@cedarloom/shared/git';
import type { Flow } from '@cedarloom/config/flow';
import { type Risk, RISKS } from '@cedarloom/shared/ranks';
import { hosted, posting } from '@cedarloom/providers/registry';
import { REPO_NAME, type Hosted } from '@cedarloom/contracts/names';
import { withLock } from '@cedarloom/shared/lock';
import { dataFolder, stateFolder } from '@cedarloom/shared/state';
import type { Machine, Room } from './capacity.mts';
import type { Noticed } from './unsent-steps.mts';
import { checkKey, ownChecks, superseded } from '@cedarloom/config/merge';
import { BRANCH, keep } from '@cedarloom/config/policy';
import { escaped, watcherEnv } from '@cedarloom/shared/child';
import { logger, parsed as parsedLine, type Level, type LogLevel } from '@cedarloom/shared/log';
import { agentPost, byAgent } from '@cedarloom/shared/thread';
import { ASKS_ALL, Refused, resolveConfig, type Answers, type DecisionTarget, type ReviewFindings, type OwnerPaths, type ActionScope, type Scoped, type Grades, type Labels, type Reviewer as ConfigReviewer, type TrackerEntry } from '@cedarloom/config/config';
import type { DiskUse } from './disk-use.mts';
import type { Pull } from './events.mts';
import type { Incident } from './machine.mts';
import { type Limits, type Mode, modeOf, type Priority, type Scope, type Source, type Start, type Watch } from '@cedarloom/shared/order';
import type { Caps } from './caps.mts';
import type { AnyCandidate, ServerPools } from './model-servers.mts';
import type { FableFallback } from '@cedarloom/config/model-pick';
import type { Resolved } from '@cedarloom/config/resolve';
import type { Metric, Metrics } from '@cedarloom/shared/metrics';
import type { Cause, Event, RoundGate, WaitCause } from '@cedarloom/shared/task-record';
import { type DefaultHead, type Green, headState, isRed, type PushOnly, watchable } from './watch.mts';
import type { OwnerLists } from './merge/hold.mts';
import type { Pr } from './records/pull-request.mts';
import { RELEASE_PROVIDERS } from './merge/release.mts';
import { processCwds } from './resources.mts';
import { writeFileAtomic } from '@cedarloom/shared/atomic-write';
import { sameRepo } from '@cedarloom/shared/repository';

// pr: its pull request; left: the head a follow-up's worktree held at a clean end, else the commits its worker made there (starts/made-commits.mts madeIn), which its pull request's flow run takes
// (runs/checks-gate.mts followUpOf); cut: when a follow-up ended any other way, so what it pushed may be a part (ISO); issue: the ready issue its flow run builds;
// outcome: its ended event in tasks.jsonl was written; closed: its pull request's closed event
// was; worktree: its worktree, as its last status named it, for its tokens; temp: its temporary folder, where it runs external
// reviewers, as its last status named it, for their tokens; started: when the watcher started it (ISO); lifts: it got the reply to a question whose needs-human label is still to come off (countJob); count: its count comment while not yet posted; counted: once posted;
// handled: its end was dealt with; asked: its needs-you was posted; waited: its waits (Wait), which its active time leaves out; stopped: `stop` ended it;
// ended: `stop` found it already not running, keeping its result for the next poll;
// sessionProvider: the session provider it started in, which status, stop and cleanup use; outOfTime: the watcher stopped it at its cap (capped), or as stalled (stalled); followUp: a follow-up
// worker the watcher started on pr; conflict: its follow-up merges the base in; begun: a continued run's own start, its continue (ISO); launched: right before the call that started or continued its run (ISO), which no output of the run precedes;
// queued: its flow run's issue came from the owner's queue and has no ready label; tracker: the outside tracker
// that holds that issue (providers.issueMap), where it is read, claimed, commented on and closed, and key: its reference is KEY-number; role: what admitted() started it on, which its continuation takes again;
// limited: it stopped at its agent's usage limit (limitEnd) and waits to continue on the next candidate (continueLimited); stuck: its
// continue failed, so it ends as a worker that failed; quick: a follow-up that crashed within QUICK_MINUTES of its start, decided at the first read of its end; first: the first run's id of a job that continued, which its ended event names;
// refused: its status read it as a start its agent refused; caps: its own usage cap per metric (metrics.mts capsOf), which the owner's
// cap of its task replaces or multiplies (caps.mts); used: its usage per metric switched on, as the last poll that found it running
// read it; capped: the watcher stopped it as one out of time once its usage of metric passed cap, its cap in force; overridden: the
// owner's cap of its task applied to it, which its ended event marks; continued: the next run on its pull request took over its worktree and job folder
// (startWorker), so nothing of it is left to check; head: a follow-up's start head, which its brief names; requested: a follow-up
// that answers trusted text or a reply to a question, or a run that continues such a capped follow-up (cappedRun), whose cap stop
// never takes a default; causes: what made a follow-up start, which its ended event names (records/cause.mts); version: the CedarLoom version of the watcher that started it, which its ended event names;
// waitedOut: the watcher set it aside past the wait limit (setAside), holding no slot until it continues in its worktree;
// stall: a worker's active minutes without progress after which it stalls (metrics.mts stallOf); state: what the last read of its progress read (progressOf); lastProgress: when a poll last saw
// progress (ISO); lastOutput: when its agent last put anything out, as its status named it on the last poll (ISO), none where that poll read none; maxGap: its longest active minutes without progress up to that poll. paused: the watcher paused this running
// follow-up past a hard memory threshold (throttleFollowUps) until readings recover; pauseSpent: it was resumed after PAUSE_LIMIT
// paused, and is not paused again. regenerate: a regenerate job's base tip, the generated files it regenerates (neither base nor files
// where it runs the followUp.redCiFix commands), the count comment its push posts and, once it failed, why (startRegenerate, startRedFix); it runs no agent. cancelled: ended by
// `cedarloom cancel` alone (distinct from `cedarloom stop`, and preserved across concurrent poll writes of jobs.json). moved: why
// a follow-up whose branch went on without it was stopped (poll/pull.mts stopMoved; stopped set too). roundGate: a second or later follow-up's round gate
// shadow counts, which its ended event names (tasks.mts roundGate). flow: the flow run, agent step and occurrence of that
// step the job runs (flow-runner.mts queueFlowSteps), in the run's worktree, with the kind of its ended event, and handOff where its provider took no worktree: the origin branch and head it started at, in a worktree of
// its provider's (runs/push.mts handOff); critical: of a build of a run below critical, the models the class critical
// builds it on (runs/briefs.mts criticalModels); it records no run of its own and its end opens no pull request. unlisted: its
// repository's owner lists it no more and its stop failed (repositories.mts endUnlisted). unended: its stop past a limit could not
// confirm its processes ended (poll/job-poll.mts withinLimits). halted: when its stop past a limit ended it (ISO), none while that stop
// failed. slotless: a taken step job whose work closed, whose take holds no slot
// (runs/taken-steps.mts stepClosed).
// noted: the generation of its take up to which a worker's brief holds its notes (records/notes.mts).
// spent: its tokens as its last usage read weighs them (week.mts). starting: its session provider starts it now, so it holds its slot under a stand-in id, and jobs.json does not list it yet.
export type Job = { job: string; starting?: true; sessionProvider: string; sandbox?: string; repo: string; queued?: true; tracker?: string; key?: true; pr?: number; left?: string[]; cut?: string; followUp?: boolean; conflict?: boolean; review?: true; begun?: string; launched?: string; issue?: number; agent?: Agent; model?: string; effort?: string; account?: string; outcome?: true; closed?: true; cleanupKept?: true; worktree?: string; temp?: string; session?: SessionLink; outOfTime?: boolean; unended?: true; halted?: string; stalled?: true; branch: string; started: string; lifts?: true; count?: string; counted?: string; handled?: boolean; asked?: boolean; waited?: Wait[]; stopped?: boolean; moved?: string; cancelled?: true; unlisted?: true; ended?: boolean; role?: Role; limited?: true; stuck?: true; first?: string; refused?: true; quick?: boolean; caps?: Metrics; used?: Metrics; spent?: { tokens: number; sessions: string[] }; capped?: { metric: Metric; cap: number }; overridden?: true; continued?: true; head?: string; requested?: true; causes?: Cause[]; version?: string; roundGate?: RoundGate; waitedOut?: true; paused?: true; pauseSpent?: true; stall?: number; state?: string; lastProgress?: string; lastOutput?: string; maxGap?: number; regenerate?: { base?: string; files: string[]; count: string; why?: string }; takenAt?: string; released?: string; noted?: number; slotless?: true; stage?: Stage; flow?: { run: string; step: string; occurrence: number; branchPath?: string[]; target?: number; kind: 'build' | 'review' | 'follow-up'; critical?: string[]; asks?: true; reviewCommand?: { against: string | null }; handOff?: { branch: string; head: string } }; defaultPosted?: true; questionPosted?: true; doneClosed?: string };
// A wait of a job, from and to as ISO times, to missing while it lasts: owner, its polls read needs-you; limit, from its usage-limit end
// until its continue; unwatched, the computer slept or no watcher ran (unwatched()). A tool call that waits in its session is no wait.
type Wait = { cause: WaitCause; from: string; to?: string };
export type Candidate = { agent: Agent; model: string; effort?: string };
// grade: the role names a grade (balanced), else its candidates are a strict list. sized: the candidates for one issue size each
// (config.mts buildFor()).
export type Build = { grade?: string; candidates: AnyCandidate[]; sized?: (AnyCandidate & { size: string; bench: string })[]; byRisk?: true };
// A start's role for admitted(): the build role's candidates, from the repository's resolved config, its risk level (risk), and whether it is a red default branch's fix (fix), critical work (critical) or the retry of an issue whose flow run failed (retry).
// judge: a scoring batch's judge, which runs in print mode rather than as a worker, so workerPermissionMode does not hold its agent.
// override: build's candidates are a task's model override (model-override.mts), which start on no other candidate: no fableFallback.
export type Role = { build: Build; risk?: Risk; session?: string; noModelServer?: true; fix?: true; critical?: true; retry?: true; judge?: true; override?: true };
export type Config = { files: { user?: string }; workers: Resolved['workers']; sources: Resolved['sources']; branchRules: OwnBranchRules; agents: Agent[]; grades: Grades; kaizen: Resolved['kaizen']; monitor: { scripts: boolean; issues: boolean }; containerEngine: string | null; modelServers: Record<string, string>; ignored: string[]; errors: string[]; models: { build: Build; judge: Build; analyze: Build; review: ConfigReviewer[]; levels?: { build: Record<Risk, Build>; review: Record<Risk, ConfigReviewer[]>; verify: Record<Risk, Build> }; fableFallback?: FableFallback }; reviewFindings: ReviewFindings | null; decisions: { target: DecisionTarget }; sensitivePaths: string[]; generated: string[]; ownerPaths: OwnerPaths; trustedAuthors: string[]; reviewBots: { logins: string[] }; flow: Flow; providers: Record<Hosted, string>; issueMap: Record<string, TrackerEntry>; experimental: Hosted[]; alerts: { enabled: boolean }; resumeOnReply: boolean; stacks: boolean; labels: Labels; priority: Priority | null; workMode: Mode | null; autonomy: { level: string }; answers: Answers; scopes: Record<Scoped, ActionScope>; sessionHours: number; caps: Record<Metric, boolean> & { waits: number | false; progress: boolean }; daysKept: number; accounts?: Record<Agent, { provider: AccountProviderName; layer: 'user' | 'default' }>; usage: { lines: Record<Agent, Lines> }; maxWorkers: number | 'auto'; maxOpenPullRequests: number; maxNeedsOwner: number; maxTokensPerWeek: number | false; mergeHours: string | false; limits: Limits | null; workerPermissionMode: string; session: string; sandbox: string; terminalCommand: string[] | null; worktreesBesideClone: boolean; watch: Watch & { cleanupTime: string; logLevel: LogLevel; logDays: number } };
export const HOUR = 60 * 60_000;
// The rules that end each step's brief (ready.mts workerRules).
export const WORKER = join(PLUGIN, 'instructions/worker.md');
// The formats of the files a step's worker writes, which its brief names.
export const WORKER_FILES = join(PLUGIN, 'instructions/worker-files.md');
export const MISHAP = fileURLToPath(new URL('../../monitor/src/mishap.mts', import.meta.url));
export const KAIZEN = fileURLToPath(new URL('../../monitor/src/kaizen.mts', import.meta.url));
export const HEALTH = fileURLToPath(new URL('../../monitor/src/health.mts', import.meta.url));
export const COMMIT = /^[0-9a-f]{40}$/;
export const DIR = join(stateFolder(), 'watcher');
// queue.json: the owner's local issue queue (queue.mts), which the cedarloom command edits.
export const QUEUE = join(DIR, 'queue.json');
// order.json: the last poll's starts in the start order (startAll), which the cedarloom command's queue and overview print.
export const ORDER = join(DIR, 'order.json');
// ready.json: each repository's ready issues as its last ready read found them (pollIssues), which the cedarloom command's overview prints.
export const READY = join(DIR, 'ready.json');
// ready-comments.json: per repository, each issue whose body failed the ready check and the hash of the body it got a comment on (readyComments).
export const READY_COMMENTS = join(DIR, 'ready-comments.json');
// limits.json: each account (agent@id, else the whole agent) at its usage limit and its reset time (ISO), before which it gets no start (limitEnd, heldBy).
export const LIMITS = join(DIR, 'limits.json');
// kaizen-auto.json: when Kaizen's last own run started and its process while it goes (pollKaizen); kaizen-auto.log, its output and exit
// status.
export const KAIZEN_AUTO = join(DIR, 'kaizen-auto.json'), KAIZEN_AUTO_LOG = join(DIR, 'kaizen-auto.log');
// caps.json: the owner's usage cap per task (caps.mts), which `cap` writes and each poll reads.
export const CAPS = join(DIR, 'caps.json');
// notes.json: the newest line this watcher logged of each key (Note) since it started; owner.json: why the watcher labelled each pull
// request needs-human (Owned), by key(repo, n). The cedarloom command's overview reads both.
export const NOTES = join(DIR, 'notes.json'), HEARTBEAT = join(DIR, 'heartbeat.json'), RESOURCES = join(DIR, 'resources.jsonl');
export const NOTICES = join(DIR, 'notices.json');
const OWNED = join(DIR, 'owner.json');
// reruns.json: each rerun of a pull request's head whose jobs never got a runner (starts/lost-runner.mts), by key(repo, n), and of a red
// default branch's run (select/red.mts), by the repository, for 90 days.
const RERUNS = join(DIR, 'reruns.json');
// unsettled.json: each flow run whose end did not settle its issue's labels, run id to when the end was first tried (an analysis: last tried);
// each poll settles it again (runs/ended.mts settleFlowRuns) until the tracker answers, and an entry goes once its run's journal is gone.
export const UNSETTLED = join(DIR, 'unsettled.json');
// no-tries.json: each follow-up whose worker ended within QUICK_MINUTES without a result, by key(repo, n): its job, its count comment
// (count) and when the watcher saw it end (at); a pull request's records go once all are 90 days old.
const NO_TRIES = join(DIR, 'no-tries.json');
// pulls.json: per watched repository its poll time and config, and per open pull request (owner/repo#n) its listed fields, its
// checks in the provider's Check shape and updatedAt, written after each poll; cedarloom todo reads it while younger than two polls.
// run-heads.json: the head repository of each GitHub Actions run by run id, kept 30 days, shared with cedarloom todo.
export const PULLS = join(DIR, 'pulls.json');
const RUN_HEADS = join(DIR, 'run-heads.json');
// disk.json: the disk CedarLoom's leftovers use and what the last cleanup kept, why (disk-use.mts), which `status` and `doctor` print.
export const DISK = join(DIR, 'disk.json');
// It as the last cleanup wrote it; null without one or for a damaged file, which the next cleanup writes anew.
export function readDisk(): DiskUse | null {
  let use: Partial<DiskUse> | null;
  try { use = JSON.parse(readFileSync(DISK, 'utf8')); } catch { return null; }
  return typeof use?.at === 'string' && Object(use.sizes) === use.sizes && Object(use.said) === use.said && Array.isArray(use.kept) ? use as DiskUse : null;
}
// The salvage folders (packages/providers/src/session/salvage.mts), one per job, in the CedarLoom state folder; CLEAN_NOW asks the running watcher
// for its cleanup at its next poll (clean).
export const SALVAGE = join(DIR, '..', 'salvage'), CLEAN_NOW = join(DIR, 'clean-now');
// unsandboxed.json: the newest worker that ran without a sandbox and left jobs.json, { job, until }, until being when it left: it could have
// written any run journal while it ran, so the owner gate of a build that started before then takes no approval (run-journal.mts unsandboxed).
export const UNSANDBOXED = join(DIR, 'unsandboxed.json');
// attention.json: the owner's seen and resolved marks on the entries that ask for them (attention-marks.mts), which only the cedarloom
// command writes.
export const ATTENTION = join(DIR, 'attention.json');
// Whether job's worker ran without a sandbox: a regenerate job runs no agent, and a record without sandbox counts as one without.
export const outsideSandbox = (job: Job) => !job.regenerate && (job.sandbox ?? 'none') === 'none';
export const JOBS = join(DIR, 'jobs.json'), WATCHER = join(DIR, 'watcher.json'), STOP_REASON = join(DIR, 'stop-reason.json'), UNCUT = join(DIR, 'uncut.json'), ALERTS = join(DIR, 'alerts.json'), TASKS = join(DIR, 'tasks.jsonl'), POLL_STATE = join(DIR, 'poll.json'), CHOICES = join(DIR, 'choices.jsonl'), ACTIONS = join(DIR, 'actions.jsonl');
export const CLONES = join(dataFolder(), 'clones');
// The log at the level start passed to the supervisor and the supervisor to the watcher (docs/watcher/index.md#log); the lines of the
// other commands go to stderr (cedarloom.mts).
let logLine = logger('info', (line) => console.log(line));
// Sets the log's level and starts its hold tracking anew, as each watcher and supervisor process does. write: where a script whose stdout
// is its answer sends the lines.
export const logAt = (level: LogLevel, write = (line: string) => console.log(line)) => { logLine = logger(level, write); };
// What a line says is held: a start, or the merges of a repository whose default branch is red, with its fix; owner: a step the
// watcher leaves to the owner, as a failed push-only run (cedarloom todo).
export type Hold = 'start' | 'merges' | 'owner';
// The newest line of each key, the text before a line's first colon, at any level: its time, key, text after the key and what it says
// is held, else null.
type Note = { at: string; key: string; text: string; hold: Hold | null };
export const notes = new Map<string, Note>();
export const log = (line: string, level: Level = 'info', hold: Hold | null = null) => {
  const out = logLine(level, escaped(line));
  const p = parsedLine(out);
  if (p?.key) notes.set(p.key.toLowerCase(), { at: p.at, key: p.key, text: p.said, hold });
  return out;
};
export const message = (e: unknown) => escaped(String((e as { stderr?: string }).stderr || (e as Error).message).trim().split('\n')[0] ?? '');
// The built-in providers store each job in <state>/<id>/job.json; ENOENT on that file means the job folder is already gone.
export const missingJob = (e: unknown) => /\bENOENT\b.*job\.json/.test(message(e));
const execOptions = () => ({ encoding: 'utf8' as const, env: watcherEnv(), maxBuffer: 64 << 20, timeout: 120_000, killSignal: 'SIGKILL' as const, windowsHide: true });
export const exec = (file: string, args: string[], input?: string) => execFileSync(file, args, { ...execOptions(), input, stdio: [input === undefined ? 'ignore' : 'pipe', 'pipe', 'pipe'] });
// exec without holding the loop: the same call, output and errors, its time limit counted while the loop is free.
export const execBeside = (file: string, args: string[]) => new Promise<string>((done, failed) => {
  execFree(file, args, execOptions(), (e, stdout, stderr) => { if (e) failed(Object.assign(e, { status: typeof e.code === 'number' ? e.code : null, stdout, stderr })); else done(stdout); });
});
// The repository and issue provider names of each repository, by its name in lower case, as its config's last read gave them (read
// at first need, then by repoConfig and continueLimited), and of the watcher's user config (cycle), which a call of no repository
// takes (the rate limits, an owner's listing). Each call gets its providers from the registry, over the
// watcher's one API budget. An outside tracker of the user config's providers.issueMap takes its own issue provider and its mapped
// repository's repository provider and labels.
const providerNames = new Map<string, Record<Hosted, string>>();
let user: Pick<Config, 'providers' | 'issueMap'> | undefined;
export const setUserConfig = (cfg: Pick<Config, 'providers' | 'issueMap'>) => { user = { providers: cfg.providers, issueMap: cfg.issueMap }; };
const userConfig = () => (user ??= loader());
const userNames = () => userConfig().providers;
// The providers.issueMap entry of an outside tracker by its key, case aside; undefined for any other name.
export function mappedOf(name: string): TrackerEntry | undefined {
  const map = userConfig().issueMap;
  const key = Object.keys(map).find((k) => k.toLowerCase() === name.toLowerCase());
  return key === undefined ? undefined : map[key];
}
// The outside trackers of the user config's providers.issueMap whose issues build in repo, each with its entry.
export const trackersOf = (repo: string) => Object.entries(userConfig().issueMap).filter(([, t]) => sameRepo(t.repo, repo));
// The label names of each repository (packages/config/src/config.mts LABELS) the same way: the user and local config set them, as they set the providers.
const labelNames = new Map<string, Labels>();
export const remember = (repo: string, cfg: Pick<Config, 'providers' | 'labels'>) => { providerNames.set(repo.toLowerCase(), cfg.providers); labelNames.set(repo.toLowerCase(), cfg.labels); };
// A repository the watcher read keeps its own providers and labels, also where providers.issueMap holds its name as a key.
export function namesOf(repo: string): Record<Hosted, string> {
  const known = providerNames.get(repo.toLowerCase());
  if (known) return known;
  const mapped = mappedOf(repo);
  if (mapped) return { ...namesOf(mapped.repo), issues: mapped.issues };
  const cfg = loader(repo);
  remember(repo, cfg);
  return cfg.providers;
}
// Where a job's issue lives: its outside tracker, else its repository.
export const homeOf = (job: Pick<Job, 'repo' | 'tracker'>) => job.tracker ?? job.repo;
// Reads the providers and labels of each of repos not read yet; a repository the config refuses is left to namesOf and labelsOf.
export function rememberAll(repos: readonly string[]) {
  const unread = repos.filter((repo) => !providerNames.has(repo.toLowerCase()));
  // A malformed name refuses the whole read before any config is.
  unread.forEach(checkName);
  for (const repo of unread) try { remember(repo, loader(repo)); } catch (e) { if (!(e instanceof Refused)) throw e; }
}
// Whether a label's name is label, case aside.
export const sameLabel = (name: string, label: string) => name.toLowerCase() === label.toLowerCase();
export function labelsOf(repo: string): Labels {
  const known = labelNames.get(repo.toLowerCase());
  if (known) return known;
  const mapped = mappedOf(repo);
  if (mapped) return labelsOf(mapped.repo);
  const cfg = loader(repo);
  remember(repo, cfg);
  return cfg.labels;
}
export const repositoryOf = (repo: string) => hosted(namesOf(repo)).repository;
export const trackerOf = (repo: string) => posting(namesOf(repo)).issues;
export const ownRepository = () => hosted(userNames()).repository;
// A commit's committer date, read once per commit: it never changes.
const dates = new Map<string, string>();
export const commitDate = (repo: string, sha: string) => dates.get(`${repo.toLowerCase()} ${sha}`)
  ?? keep(dates, `${repo.toLowerCase()} ${sha}`, repositoryOf(repo).commitDate(repo, sha));
// Runs fn, a read, change and write of a state file another process writes too (queue.json, caps.json, the .jsonl records), holding that
// file's lock (packages/shared/src/lock.mts): the other side waits up to 10 seconds, so neither loses the other's change.
export const edited = <T,>(file: string, fn: () => T): T => withLock(`${file}.lock`, fn, 10_000);
export const writeJson = (file: string, value: unknown) => writeFileAtomic(file, `${JSON.stringify(value, null, 2)}\n`);
export const readJson = <T,>(file: string, empty: T): T => { try { return JSON.parse(readFileSync(file, 'utf8')) as T; } catch (e) { if ((e as NodeJS.ErrnoException).code === 'ENOENT') return empty; throw e instanceof SyntaxError ? new Error(`${file}: ${e.message}; repair it or move it away`) : e; } };
// Called before a worker start, a merge and a push, until the next step's sign of life (loop.mts): `stop` gives such a step more time before it
// kills the watcher. A mark that cannot be written stops no step.
export const uncut = () => { try { writeJson(UNCUT, { pid: process.pid }); } catch { /* the step runs unmarked */ } };
// jobs.json's records (all), and those that name a session provider (jobs): one without has nothing to check, stop or clean it with, and the poll drops it (cycle).
export const readJobs = () => {
  const all = readJson<Job[]>(JOBS, []);
  // A class this version does not name counts as critical, as no answer or gate is set for it.
  for (const { role } of all) if (role?.risk !== undefined && !RISKS.includes(role.risk)) role.risk = 'critical';
  return { all, jobs: all.filter((j) => typeof j.sessionProvider === 'string') };
};
function applyCancellation(job: Job, c: Job) {
  job.stopped = true;
  job.cancelled = true;
  if (c.outcome) job.outcome = true;
  if (c.waited) job.waited = c.waited;
  if (c.released !== undefined) job.released = c.released;
  delete job.limited;
  delete job.waitedOut;
  delete job.paused;
  delete job.stage;
}
// Checks disk jobs.json under its lock for an external `cedarloom cancel` of job and merges it into job; returns true when cancelled.
export function syncCancelled(job: Job): boolean {
  if (job.cancelled && job.stopped) return true;
  return edited(JOBS, () => {
    const cancelled = new Map(readJson<Job[]>(JOBS, []).filter((j) => j.cancelled && j.stopped).map((j) => [j.job, j]));
    const c = cancelled.get(job.job) ?? (job.first === undefined ? undefined : cancelled.get(job.first));
    if (!c) return false;
    applyCancellation(job, c);
    return true;
  });
}
// Atomically replaces oldJob with nextJob in jobs.json under its lock unless oldJob was cancelled on disk; returns false when
// cancelled without overwriting disk state (preserving every concurrent sibling cancellation).
export function replaceJobIfNotCancelled(jobs: Job[], oldJob: Job, nextJob: Job): boolean {
  return edited(JOBS, () => {
    const disk = readJson<Job[]>(JOBS, []);
    const cancelled = new Map(disk.filter((j) => j.cancelled && j.stopped).map((j) => [j.job, j]));
    const c = cancelled.get(oldJob.job) ?? (oldJob.first === undefined ? undefined : cancelled.get(oldJob.first));
    for (const job of jobs) {
      const m = cancelled.get(job.job) ?? (job.first === undefined ? undefined : cancelled.get(job.first));
      if (!m || job.cancelled) continue;
      applyCancellation(job, m);
    }
    if (c) return false;
    const idx = jobs.indexOf(oldJob);
    if (idx !== -1) jobs[idx] = nextJob;
    writeJson(JOBS, jobs);
    return true;
  });
}
// Atomically appends a follow-up worker continuing a set-aside job unless that set-aside job was cancelled on disk; returns false when cancelled.
export function commitWaitedOutContinuation(jobs: Job[], waitedOutJob: Job, nextJob: Job, onCommit: () => void): boolean {
  return edited(JOBS, () => {
    const disk = readJson<Job[]>(JOBS, []);
    const cancelled = new Map(disk.filter((j) => j.cancelled && j.stopped).map((j) => [j.job, j]));
    const c = cancelled.get(waitedOutJob.job) ?? (waitedOutJob.first === undefined ? undefined : cancelled.get(waitedOutJob.first));
    for (const job of jobs) {
      const m = cancelled.get(job.job) ?? (job.first === undefined ? undefined : cancelled.get(job.first));
      if (!m || job.cancelled) continue;
      applyCancellation(job, m);
    }
    if (c) return false;
    onCommit();
    jobs.push(nextJob);
    writeJson(JOBS, jobs.filter((j) => !j.starting));
    return true;
  });
}
// Writes jobs.json under its lock, preserving any external `cedarloom cancel` update that landed on disk while a poll ran. A worker that
// ran without a sandbox and leaves the file here is recorded in UNSANDBOXED first, so its record outlives it.
export function writeJobs(jobs: Job[]) {
  edited(JOBS, () => {
    const disk = readJson<Job[]>(JOBS, []);
    const kept = new Set(jobs.map((j) => j.job));
    const left = disk.findLast((j) => outsideSandbox(j) && !kept.has(j.job));
    if (left) writeJson(UNSANDBOXED, { job: left.job, until: new Date().toISOString() });
    const cancelled = new Map(disk.filter((j) => j.cancelled && j.stopped).map((j) => [j.job, j]));
    if (cancelled.size) {
      for (const job of jobs) {
        const c = cancelled.get(job.job) ?? (job.first === undefined ? undefined : cancelled.get(job.first));
        if (!c || job.cancelled) continue;
        applyCancellation(job, c);
      }
    }
    writeJson(JOBS, jobs.filter((j) => !j.starting));
  });
}
// The tasks a person took via open run journals (runs/<runId>/journal.jsonl): owner/repo#n in lower case to claim metadata.
type Takes = Record<string, { at: string; runId: string; generation: number }>;
// runs: every readable take run, released ones too, whose claim generations fence the poll's actions (takeMoved).
export type TakesSnapshot = { claims: Takes; runs: RunState[]; partial: boolean; unreadable: string[]; allUnreadable: boolean };
// One row per line in tasks.jsonl (tasks.mts), choices.jsonl (choices.mts) and actions.jsonl (history.mts), each after a line break: a write a crash cut off stays a
// line of its own, which rows() skips. Under the file's lock, as the daily cleanup rewrites it (cleanup.mts retain). A failed write of a row the poll goes on without loses that row, not the poll.
export const append = (file: string, row: object) => edited(file, () => appendFileSync(file, `\n${JSON.stringify(row)}`));
export const task = (event: Event) => append(TASKS, event);
export function record(event: Event, at: string) {
  try { task(event); } catch (e) { log(`${at}: task event ${event.event} not written: ${message(e)}`, 'error'); }
}
export const SCAN = fileURLToPath(new URL('../../monitor/src/scan.mts', import.meta.url));
// The config file a loader error names first (`<absolute path>.json: <key>: <rule>`), else null. A path with a colon gives null: the
// log's key ends at the first colon, so that error keeps its repository's line.
export const configFileOf = (error: string) => /^(\/[^:\n]+\.json): /.exec(error)?.[1] ?? null;
const checkName = (repo: string) => { if (!REPO_NAME.test(repo)) throw new Refused(`${escaped(repo)}: must name a repository as owner/repo`); };
// The config as it holds now, read in this process: the user config, with repo its section there, and with text that repository's
// project config over them.
export function loader(repo?: string, text?: string): Config {
  if (repo !== undefined) checkName(repo);
  return resolveConfig({ project: null, repo, ...(text === undefined ? {} : { repository: '-', text }), env: watcherEnv() });
}
// A comment on pull request n.
export const comment = (repo: string, n: number, body: string) => repositoryOf(repo).commentPullRequest(repo, n, agentPost(body));
// What a label goes on: an issue, through its tracker, or a pull request, through the repository provider, as GitLab and Azure DevOps
// number a merge or pull request apart from the issues.
export type Item = 'issue' | 'pull request';
const labels = (repo: string, on: Item) => on === 'issue'
  ? { add: (n: number, name: string) => trackerOf(repo).addLabel(repo, n, name), remove: (n: number, name: string) => trackerOf(repo).removeLabel(repo, n, name) }
  : { add: (n: number, name: string) => repositoryOf(repo).addPullRequestLabel(repo, n, name), remove: (n: number, name: string) => repositoryOf(repo).removePullRequestLabel(repo, n, name) };
// The owner steps that notify: a needs-human label, a green pull request held for the owner's merge, a fix of a red default branch
// held for the owner's merge, and a failed step on a pull request.
export type OwnerStep = 'needs-human' | 'owner merge' | 'red default branch' | 'step failed';
// The notices of this poll that are no owner step's, which sendNotices sends after it.
export const pending: Notice[] = [];
// Queues one notice under id, once, remembered in notices.json for 90 days: the body and its link to issue or pull request n of repo
// where there is one, no other repository text. A notices.json that cannot be read or written queues nothing, and is logged. True
// where it was queued now.
function queueNotice(id: string, kind: string, body: string, repo: string, n: number | null, on: Item): boolean {
  let all: Noticed;
  try { all = readJson<Noticed>(NOTICES, {}); } catch (e) { log(`notices.json not read, ${id} not noticed: ${message(e)}`, 'error'); return false; }
  if (all[id] !== undefined) return false;
  const since = new Date(Date.now() - 90 * 24 * HOUR).toISOString();
  all = Object.fromEntries(Object.entries(all).filter(([, step]) => (typeof step === 'string' ? step : step.at) >= since));
  // An outside tracker's issue has no page of the repository provider.
  const url = n === null || mappedOf(repo) ? undefined : repositoryOf(repo).webUrl(repo, { kind: on === 'issue' ? 'issue' : 'pullRequest', number: n });
  all[id] = { at: new Date().toISOString(), notice: notice(kind, `${body}${url ? ` ${url}` : ''}`, { repo, ...(n === null ? {} : { number: n }), ...(url ? { url } : {}) }) };
  try { writeJson(NOTICES, all); } catch (e) { log(`notices.json not written, ${id} not noticed: ${message(e)}`, 'error'); return false; }
  return true;
}
// Queues one notice of an owner step on issue or pull request n of repo, once per kind and number until the step is settled
// (unsent-steps.mts settleSteps). once: what the step is told once per, where that is no label of n.
export function ownerStep(step: OwnerStep, repo: string, n: number, on: Item, once = key(repo, n)) {
  queueNotice(`${step} ${once}`, step, `CedarLoom owner step, ${step}: ${repo}#${n}`, repo, n, on);
}
// Queues the one notice of flow run runId, which ended failed or escalated without asking; n: its issue or pull request, null for a
// run of neither. True where it was queued now.
export const runFailed = (runId: string, repo: string, n: number | null, on: Item) =>
  queueNotice(`run failed ${runId}`, 'run failed', `CedarLoom run failed: ${repo}${n === null ? ` flow run ${runId}` : `#${n}`}`, repo, n, on);
// The REST call creates the label when the repository has none of that name.
export const label = (repo: string, n: number, on: Item, step: OwnerStep = 'needs-human') => { labels(repo, on).add(n, labelsOf(repo).needsHuman); ownerStep(step, repo, n, on); };
const NOT_CLOSED = 'CedarLoom could not close this issue, so it waits for you:';
// Tells the owner on issue n of repo, unless its last comment does, that its close failed with e as no step its tracker offers fits: which
// steps there are, and said, the close's own comment. Any other e is thrown on.
export function tellNotClosed(tracker: IssueProvider, repo: string, n: number, e: unknown, said: string) {
  if (!(e instanceof NoClosingStep)) throw e;
  const last = tracker.lastComment(repo, n);
  if (!byAgent(last) || !last.startsWith(NOT_CLOSED)) tracker.comment(repo, n, agentPost(`${NOT_CLOSED} ${e.message}. Close it by the step you want.\n\n${said}`));
}
// Closes issue n of repo as completed with the comment said. False where no step its tracker offers fits: it stays open and goes to the owner.
export function closeCompleted(repo: string, n: number, said: string): boolean {
  try { trackerOf(repo).close(repo, n, { reason: 'completed', comment: agentPost(said) }); } catch (e) {
    tellNotClosed(trackerOf(repo), repo, n, e, said);
    label(repo, n, 'issue');
    return false;
  }
  return true;
}
// Why the watcher labelled a pull request needs-human: the line it logged for it and, for a worker it stopped past its usage cap, that
// cap's metric, else null; gate: the head whose owner gate asks all the label waits for, so its approval takes the label off.
type Owned = { reason: string; cap: Metric | null; gate?: string };
// owner.json, rewritten with change, unless it returns false, by the watcher process alone; one that cannot be read or written is logged and left as it is.
// shortcut: an entry stays once its pull request merges or closes; drop those once owner.json grows large.
export const owned = (change: (all: Record<string, Owned>) => boolean | void) => {
  let all: Record<string, Owned>;
  try { all = readJson<Record<string, Owned>>(OWNED, {}); } catch (e) { log(`owner.json not read, not changed: ${message(e)}`, 'error'); return; }
  if (change(all) === false) return;
  try { writeJson(OWNED, all); } catch (e) { log(`owner.json not written: ${message(e)}`, 'error'); }
};
// Why the watcher last gave pull request n to the owner, as owner.json holds it.
export const ownedFor = (repo: string, n: number) => readJson<Record<string, Owned>>(OWNED, {})[key(repo, n)]?.reason;
// n goes to the owner: needs-human, then a pull request's reason in owner.json, which holds no issue: on some hosts one has the same number.
export const ownerLabel = (repo: string, n: number, on: Item, reason: string, cap: Metric | null = null, step: OwnerStep = 'needs-human', gate?: string) => {
  label(repo, n, on, step);
  if (on === 'pull request') owned((all) => { all[key(repo, n)] = { reason, cap, ...(gate ? { gate } : {}) }; });
};
export const unlabel = (repo: string, n: number, on: Item) => labels(repo, on).remove(n, labelsOf(repo).needsHuman);
// The watcher lifts needs-human: the label, then its reason in owner.json. The `cap` command's removal leaves owner.json to the
// watcher, whose next label of that pull request replaces the reason.
export const ownerLift = (repo: string, n: number, on: Item) => {
  dropLabel(repo, n, on, labelsOf(repo).needsHuman);
  if (on === 'pull request') owned((all) => { delete all[key(repo, n)]; });
};
export const addLabel = (repo: string, n: number, on: Item, name: string) => labels(repo, on).add(n, name);
// Removes label name from n; one it does not have is no error.
export function dropLabel(repo: string, n: number, on: Item, name: string) {
  try { labels(repo, on).remove(n, name); } catch (e) {
    if (!/HTTP 404|HTTP 410/.test(String((e as { stderr?: string }).stderr ?? ''))) throw e;
  }
}
// The head repository (owner/name) of each run of a watched repository read so far, by run id: it never changes.
// Shared with cedarloom todo through run-heads.json, which keeps entries for 30 days.
const RUN_HEADS_KEPT = 30 * 24 * HOUR;
type RunHead = { repo: string; at: string };
const runHeads = new Map<number, string>();
function readRunHeads(): Map<number, RunHead> {
  let doc: unknown = {};
  try { doc = JSON.parse(readFileSync(RUN_HEADS, 'utf8')); } catch { /* none yet, or written again below */ }
  const since = Date.now() - RUN_HEADS_KEPT;
  const entries = doc && typeof doc === 'object' && !Array.isArray(doc) ? Object.entries(doc as Record<string, unknown>) : [];
  return new Map(entries.flatMap(([id, e]): [number, RunHead][] => {
    if (!(Number(id) > 0) || !e || typeof e !== 'object' || Array.isArray(e)) return [];
    const { repo, at } = e as Record<string, unknown>;
    return typeof repo === 'string' && (repo === '' || REPO_NAME.test(repo)) && typeof at === 'string' && Date.parse(at) > since ? [[Number(id), { repo, at }]] : [];
  }));
}
// The checks repo's own runs report (ownChecks): a fork pull request at the same commit neither turns it red nor green.
export const own = (repo: string, checks: Check[]) => ownChecks(checks, repo, (id) => runHead(repo, id));
// The checks of a pull request at head as the watcher judges them: its own (own), those of a run a newer run of its workflow follows as
// pending (superseded). The head's runs are read only for a check of a run that did not pass.
export function headChecks(repo: string, head: string, checks: Check[]): Check[] {
  const mine = own(repo, checks);
  const notPassed = (c: Check) => c.runId !== null && c.state === 'completed' && !['SUCCESS', 'SKIPPED', 'NEUTRAL'].includes(c.conclusion ?? '');
  return mine.some(notPassed) ? superseded(mine, repositoryOf(repo).headRuns(repo, head), repo) : mine;
}
// The head repository of repo's run id, '' for one whose head repository was deleted; null while it cannot be read.
function runHead(repo: string, id: number): string | null {
  const known = runHeads.get(id);
  if (known !== undefined) return known;
  const stored = readRunHeads();
  const kept = stored.get(id)?.repo;
  if (kept !== undefined) {
    runHeads.set(id, kept);
    return kept;
  }
  try {
    const head = repositoryOf(repo).runHeadRepository(repo, id);
    runHeads.set(id, head);
    stored.set(id, { repo: head, at: new Date().toISOString() });
    try { writeJson(RUN_HEADS, Object.fromEntries(stored)); } catch (e) { log(`run-heads.json not written: ${message(e)}`, 'warn'); }
    return head;
  } catch { return null; }
}
// The checks on the heads of a repository's recently updated open or merged pull requests (recentPullRequestChecks); a job a pull
// request skips (its `if:`, as a deploy job's) is no pull request check. The checks of each repository's pull requests at their last
// read (checkKey), by its name in lower case: a failed read takes them.
const prCheckKeys = new Map<string, Set<string>>();
function prChecks(repo: string): Set<string> {
  try {
    const keys = new Set(repositoryOf(repo).recentPullRequestChecks(repo).filter((c) => c.conclusion !== 'SKIPPED').map(checkKey));
    prCheckKeys.set(repo.toLowerCase(), keys);
    return keys;
  } catch (e) {
    const known = prCheckKeys.get(repo.toLowerCase());
    if (known) return known;
    throw e;
  }
}
// The rollup state of repo's commit oid that GitHub gives as state, counting only repo's own runs and the checks its pull requests
// also report (headState): a red state is read again from its own checks; pushOnly: the failed push-only checks. A failed read, of the
// checks, of a run's head repository or of the pull requests' checks never read before, keeps GitHub's state, with pushOnly and failed null; failed: the checks that count red.
export function ownState(repo: string, oid: string, state: string | null): { state: string | null; pushOnly: PushOnly[] | null; failed: string[] | null } {
  if (!isRed({ oid, state })) return { state, pushOnly: [], failed: [] };
  try {
    const unread = () => { throw new Error('a run not read'); };
    const checks = ownChecks(repositoryOf(repo).commitChecks(repo, oid), repo, (id) => runHead(repo, id) ?? unread());
    return headState(checks, prChecks(repo), repo, repositoryOf(repo));
  } catch { return { state, pushOnly: null, failed: null }; }
}
// seen: the last line logged per pull request; green: the head each pull request was last seen with and since when, across polls;
// labelled: the repositories whose labels the watcher read; alerted: when each repository's alerts were last read; issuesRead:
// when each repository's ready issues were last read; asked: a `poll` came since the last poll began; beat: writes the watcher's sign of life and ends it where a stop is pending (loop.mts); save: writes the round's jobs before that end;
// discovered: each watch.owners login's repository listing and when it was read; cleaned: when the last cleanup started; logins: the
// watcher's login at each repository and issue provider it read (branch-rules.mts loginAt, issueLoginAt); unanswered: each needs-human pull request that waits, by the state it was last read at (its updatedAt, merge
// state, review decision and checks, the default branch's head, resumeOnReply, trustedAuthors, the follow-up cap and whether its worker runs or waits) and why it waits, so one nothing changed costs no more calls; readyLabelled: each label the watcher knows is there, by repository and name;
// labelers: who last added each issue's ready label, by issue and label, and the updatedAt it was read at; retried: whether each issue has the watcher's retry comment, by issue, and the updatedAt it was read at; red: each repository whose
// default branch was red at its last read, with that commit, checked: its rerun was decided, unread: the polls that could not read its runs, adopted: the open pull request adopted as its fix, contains: which pull request heads contain oid, and fixed: its fix flow run started; empty: the repositories logged as having no commits;
// reviewsAsked: the head each pull request last had its reviews requested at (requestReviews); enqueued: the head the watcher last
// enqueued of each pull request whose base requires a merge queue, by <repo>#<n>; stale: the head of each such pull request that a stale test merge
// holds, and since when (merge-pull.mts); conflicts: each pull request whose real conflict waits for CARE_TRIGGER, by the state it was read at and the line it left (starts/pull-follow-up.mts); left: the head the watcher last took each out of the queue at, when, and when it had read the verdicts and the texts before that (merge-queue.mts); fronted: the head at which the watcher moved each fix of a queue fault from its place in the queue to the front (poll/queue-faults.mts); queueless: when each base, by <repo> <branch>, was last read to require no merge queue; unobjected: the updatedAt at which each pull request was last read to have no new objection, and undrafted: the objections for which the host made each no draft (merge/objection.mts); stopped: per pull request, by <repo>#<n>, what the host said of the jobs of its red checks, and when (starts/lost-runner.mts); prFiles: the files each open pull request
// changes, by key(repo, n), and the head they were read at; openBefore: the pull requests of each repository seen open since a poll last compared them with a list that holds all (pollRepo), by its name in lower case; trees: the files of each repository with areas, by its name in lower case,
// and the default branch's head they were read at; scoped: each watched repository at its last read, by its name in lower case:
// the open pull requests the watcher's workers opened (mine), which count toward maxOpenPullRequests while they lack needs-human, read as a
// start checks its room since a follow-up's resume removes the label, the heads of its open pull requests, and its limits; refused: the
// agents that refused a worker's start or work, each with its reason and when: a refused start (exit 3) gets no start for an hour
// after, refused work (at null) none until the watcher restarts; noResult: per agent, its
// workers in a row that ended without a result (NO_RESULT_ENDS), and until when it gets no start after them; idle: per job, since when it
// waits (capacity.mts idleJobs); unread: the polls in a row whose machine reading failed; sessionSeen: per cl:session
// pull request whose branch has a worktree on this machine, by key(repo, n), when a process was last seen in it, or since when the
// worktree is known (staleSession's seen); clock: when the last poll began; slept: how long the computer slept in the waits since then (ms); polled: when the last poll of the watcher before this start ended, from watcher.json (unwatched);
// lastReady: the source of the last ready issue whose worker started (startAll), unset until one starts in this watcher run;
// late: the repositories (lower case) whose reads run on beside the loop, as their host has not answered in time (read-ahead.mts), and came: those whose reads came since, for their turn;
// metRules: per <repo> <head commit> whose commits break no branch rule, the rules asked and what was not checked (merge/rule-check.mts);
// pollMs: the poll interval, which a test may shorten (poll/loop.mts run).
export type Memory = { pollMs?: number; save?: () => void; late?: Set<string>; came?: [string, string | undefined][]; metRules?: Map<string, { asked: string; unchecked: string[] }>; open?: Map<string, number>; lists?: Map<string, { prs: Pr[]; asked: number }>; heads?: Map<string, { oid: string; state: CheckState; at: string }>; scoped: Map<string, { repo: string; mine: Pick<Pr, 'number' | 'labels'>[]; heads: string[]; limits: Limits }>; seen: Map<string, string>; green: Map<string, Green>; labelled: Set<string>; alerted: Map<string, number>; issuesRead: Map<string, number>; asked?: boolean; beat?: () => void; discovered: Map<string, { at: number; listed: OwnedRepository[] }>; unanswered: Map<string, { state: string; reason: string }>; readyLabelled: Set<string>; labelers: Map<string, { updatedAt: string; login: string | null }>; retried: Map<string, { updatedAt: string; retry: boolean }>; red: Map<string, { oid: string; since?: number; checked?: true; unread?: number; fixed?: true; adopted?: number; contains?: Map<string, boolean> }>; empty: Set<string>; reviewsAsked: Map<string, string>; enqueued?: Map<string, string>; stale?: Map<string, { head: string; since: number }>; conflicts?: Map<string, { state: string; line: string | undefined }>; left?: Map<string, { head: string; at: number; verdicts: number; texts: number }>; fronted?: Map<string, string>; queueless?: Map<string, number>; unobjected?: Map<string, string>; undrafted?: Map<string, string[]>; stopped?: Map<string, { id: string; at: number; jobs: StoppedJob[] | null; after: string[]; cancelled: boolean }>; prFiles: Map<string, { head: string; files: string[] }>; openBefore?: Map<string, number[]>; trees?: Map<string, { head: string; files: string[] }>; readyWaits: Map<string, boolean>; refused: Map<Agent, { why: string; at: number | null }>; sessionSeen: Map<string, number>; noResult?: Map<Agent, { ends: number; until: number }>; idle?: Map<string, number>; unread?: number; serverPools?: ServerPools; clock?: number; slept?: number; polled?: number; cleaned?: number; logins?: Map<string, string>; appBotCache?: { key: string; login: string; at: number }; appBotRetry?: { key: string; at: number }; lastReady?: Source; machine: { incident: Incident | null; room?: Room & { at: number } } };
// CODEOWNERS file precedence by repository provider: GitHub checks .github/ first; GitLab, Gitea and Forgejo check root and docs/ first.
const CODEOWNERS_BY_PROVIDER: Record<string, readonly string[]> = {
  gitlab: ['CODEOWNERS', 'docs/CODEOWNERS', '.gitlab/CODEOWNERS'],
  gitea: ['CODEOWNERS', 'docs/CODEOWNERS', '.gitea/CODEOWNERS'],
  forgejo: ['CODEOWNERS', 'docs/CODEOWNERS', '.forgejo/CODEOWNERS', '.gitea/CODEOWNERS'],
};
const CODEOWNERS = ['.github/CODEOWNERS', 'CODEOWNERS', 'docs/CODEOWNERS'] as const;
// waiting: the workers that wait for an answer, by pull request; aside: the jobs set aside past the wait limit (setAside), by their key
// (live), which hold their pull request or branch but no slot; merging: the pull requests (live) with a running conflict follow-up, which
// holds each other there that shares a changed file with it (conflictHeld); redWaits: the repositories whose red default
// branch's fix found no room this poll, which holds every start after it (admitted); starts: the starts the repositories' reads queued,
// at: the log key of each; committed: the priority each repository's committed cedarloom.json sets, read before its starts are queued; unguarded: for
// each repository whose config this poll read, by its name in lower case, why no worker starts there (unguarded), null where each provider is guarded; started: the starts of this poll per agent, which
// routed() divides each agent's urgency by.
// handled: the open pull requests this cycle did not skip or merge, or failed to read, which the change probe reads
// (events.mts).
// Per repository in pulls.json: when it was polled and, when its config was read, the fields cedarloom todo reads of it.
// answers: the host's answers the pages need of it (HostAnswer in contracts/tracker). cut: it has more open pull requests than were read.
export type PolledEntry = { polled: string; merge?: boolean; sensitivePaths?: string[]; ownerPaths?: OwnerLists; reviewBots?: string[]; cut?: boolean; answers?: HostAnswers };
export type PolledRepo = PolledEntry & { repo: string; prs: Pr[] };
// caps: the owner's caps this poll read (caps.mts). begun: when this poll began. pulls: each repository read this poll, for pulls.json.
// configs: each repository's config as its default branch sets it, by its name in lower case, read once per poll (committedConfig). self: the watcher's login at the repository provider of the repository polled.
// runFiles: the files the issue of each open flow run without a pull request names, by the key of the slot it holds (flow-runner.mts
// holdRunSlots), which area limits count. readySteps: the agent steps queueFlowSteps took up this poll; ran: startAll's, for order.json. slotsUnread: the slots of the open flow runs were not read, so no ready issue is read. week: week.mts usesOf.
export type Poll = Memory & { begun: number; cfg: Config; configs: Map<string, Config>; self?: string; runFiles: Map<string, string[]>; jobs: Job[]; caps: Caps; takes: TakesSnapshot; appBot: string | null | undefined; running: Set<string>; waiting: Map<string, Job>; aside: Map<string, Job>; merging: Set<string>; redWaits: Set<string>; claimed?: boolean; starts: Queuing[]; readySteps?: Set<string>; slotsUnread?: true; week?: { repo: string; tokens: number; leaves: number }[] | null; ran?: { start: Queuing; held: string | null }[]; hostWaits: Set<string>; committed: Map<string, Priority | null>; unguarded: Map<string, string | null>; queued: Map<string, Queued[]>; started: Partial<Record<string, number>>; handled: Pull[]; pulls: Map<string, PolledRepo>; serverPools: ServerPools };
// An issue the owner's queue starts this poll, as pollIssues reads an issue, with the position of its queue entry; head: the queue's
// first entry starts it; tracker: the outside tracker (providers.issueMap) that holds it, absent for an issue of the repository itself,
// and key: its entry is KEY-number.
export type Queued = { number: number; title: string; labels: { name: string }[]; assignees?: string[]; createdAt: string; updatedAt: string; body: string; queued: number; head?: true; tracker?: string; key?: boolean };
// A start for startAll: tier, age and queued as order.mts reads them; at, its log key; number and title, of its issue or pull request
// (an alert; a red fix has none), for order.json; run starts it, or tells hold why it is held, or with notHeld null why it did not
// start without being held, or tells idle it had nothing to start, which leaves it out of order.json.
export type Queuing = Start & { repo: string; at: string; number?: number; title: string; run: (hold: (why: string, notHeld?: null) => void, idle: () => void) => void | Promise<void> };
// A line is logged when it changes, so a wait does not fill the log every poll.
export const note = (poll: Pick<Memory, 'seen'>, at: string, line: string, level: Level = 'info', hold: Hold | null = null) => { if (poll.seen.get(at) !== line) log(`${at}: ${line}`, level, hold); poll.seen.set(at, line); };
// Whether job's task is taken now, as the poll marked it (markTaken).
export const isTaken = (job: Pick<Job, 'takenAt' | 'released'>) => job.takenAt !== undefined && job.released === undefined;
// A line that says what is held.
export const noteHeld = (poll: Pick<Memory, 'seen'>, at: string, line: string, hold: Hold = 'start', level: Level = 'info') => note(poll, at, line, level, hold);
export const key = (repo: string, n: number) => `${repo.toLowerCase()}#${n}`;
// run: the run started again, of a default branch's commit.
type Rerun = { head: string; at: string; refused?: true; run?: number };
const rerunKey = (repo: string, n: number | null) => (n === null ? repo.toLowerCase() : key(repo, n));
// The reruns of the lost jobs of head, of pull request n of repo, or with n null of the default branch's runs, oldest first. A file it cannot read throws, as too few counted would
// start them without end.
export const rerunsOf = (repo: string, n: number | null, head: string): Rerun[] => (readJson<Record<string, Rerun[]>>(RERUNS, {})[rerunKey(repo, n)] ?? []).filter((r) => r.head === head);
// Marks the last of them as refused by the host for good.
export function rerunRefused(repo: string, n: number | null, head: string) {
  edited(RERUNS, () => {
    const all = readJson<Record<string, Rerun[]>>(RERUNS, {});
    const last = all[rerunKey(repo, n)]?.findLast((r) => r.head === head);
    if (last) last.refused = true;
    writeJson(RERUNS, all);
  });
}
// Records one more, before it runs. A write that fails throws, so nothing is started.
export function rerunRecorded(repo: string, n: number | null, head: string, run?: number) {
  const since = new Date(Date.now() - 90 * 24 * HOUR).toISOString();
  edited(RERUNS, () => {
    const all = readJson<Record<string, Rerun[]>>(RERUNS, {});
    all[rerunKey(repo, n)] = [...(all[rerunKey(repo, n)] ?? []), { head, at: new Date().toISOString(), ...(run === undefined ? {} : { run }) }];
    writeJson(RERUNS, Object.fromEntries(Object.entries(all).map(([id, list]) => [id, list.filter((r) => r.at >= since)] as const).filter(([, list]) => list.length)));
  });
}
type NoTried = { job: string; count: string; at: string };
// The count comments of pull request n of repo's follow-ups whose worker ended quickly, oldest first (decide's followUps); null where
// no-tries.json cannot be read, so no try is taken back.
export function noTriesOf(repo: string, n: number): string[] | null {
  try { return (readJson<Record<string, NoTried[]>>(NO_TRIES, {})[key(repo, n)] ?? []).map((r) => r.count); } catch (e) { log(`no-tries.json not read: ${message(e)}`, 'warn'); return null; }
}
// Records that job, a follow-up of pull request n of repo with that count comment, ended quickly, once per job. A write that fails
// throws, so the worker's end is handled again next poll, as its NO_TRY post is: a record lost would let a later one take its place
// among the first MAX_NO_TRIES. A pull request keeps all its records while one is newer than 90 days, for the same reason.
export function noTried(repo: string, n: number, job: string, count: string) {
  const k = key(repo, n);
  const since = new Date(Date.now() - 90 * 24 * HOUR).toISOString();
  edited(NO_TRIES, () => {
    const all = readJson<Record<string, NoTried[]>>(NO_TRIES, {});
    if ((all[k] ?? []).some((r) => r.job === job)) return;
    all[k] = [...(all[k] ?? []), { job, count, at: new Date().toISOString() }];
    writeJson(NO_TRIES, Object.fromEntries(Object.entries(all).filter(([, list]) => list.some((r) => r.at >= since))));
  });
}
// A job or flow run without a pull request yet counts under its branch, so no follow-up starts beside it once it opens one.
export const branchKey = (repo: string, branch: string) => `${repo.toLowerCase()}@${branch}`;
export const live = (job: Job) => (job.pr === undefined ? branchKey(job.repo, job.branch) : key(job.repo, job.pr));
// The default branch's name, null for a repository with no commits, which GitHub gives no default branch ref.
export function defaultBranch(ref: { name: string } | null | undefined): string | null {
  if (!ref) return null;
  if (!BRANCH.test(ref.name)) throw new Error('the default branch has no plain name');
  return ref.name;
}
// The lines logged for committed keys this plugin version ignores: once per repository and keys in a watcher process, which runs one
// plugin version (`cedarloom update` restarts it).
const ignoredLogged = new Set<string>();
export const VERSION = (JSON.parse(readFileSync(join(PLUGIN, 'release.json'), 'utf8')) as { version: string }).version;
// What each action does in repo without the owner (packages/config/src/settings-actions.mts answerAt), by the config its default branch holds; every one asks when
// that config cannot be read.
export function answersOf(repo: string): Answers {
  try { return repoConfig(repo)?.cfg.answers ?? ASKS_ALL; } catch (e) {
    log(`${repo}: autonomy not read, none: ${message(e)}`, 'warn');
    return ASKS_ALL;
  }
}
// The default branch, its newest commit (defaultHead), its CODEOWNERS file, and the config with the cedarloom.json the default branch holds, never a pull request's
// or a clone's; null for a repository with no commits. No clone is needed. Keys that cedarloom.json holds and this version does not
// know are ignored and logged.
export function repoConfig(repo: string) {
  const codeownersPaths = CODEOWNERS_BY_PROVIDER[namesOf(repo).repository] ?? CODEOWNERS;
  const files = ['cedarloom.json', ...codeownersPaths, ...RELEASE_PROVIDERS.flatMap((p) => p.config)];
  const found = repositoryOf(repo).defaultBranch(repo, files);
  const base = defaultBranch(found);
  if (found === null || base === null) return null;
  const target = found.head;
  const head = target === null ? null : { oid: target.oid, ...ownState(repo, target.oid, target.state) };
  const defaultHead: DefaultHead | null = head && { oid: head.oid, state: head.state, failed: head.failed };
  if (defaultHead && !COMMIT.test(defaultHead.oid)) throw new Error(`the head of ${base} has no commit id`);
  // A file that is there but not readable as text must not pass for a missing one: a setting in it would be lost.
  const text = (i: number) => {
    const file = found.files[i];
    if (file === null || file === undefined) return undefined;
    if (file === false) throw new Error(`${files[i]} on ${base} cannot be read as text`);
    return file;
  };
  const committed = text(0);
  // Each host reads the first CODEOWNERS file there is in its precedence order, so only that one must be readable.
  let codeowners: { file: string; text: string } | undefined;
  for (const [i, file] of codeownersPaths.entries()) {
    const found = text(i + 1);
    if (found !== undefined) { codeowners = { file, text: found }; break; }
  }
  // A provider counts only where its default branch holds one of its config files (a file that is there but unreadable as text counts).
  const providers = RELEASE_PROVIDERS.filter((p) => p.config.some((file) => (found.files[files.indexOf(file)] ?? null) !== null));
  const cfg = loader(repo, committed);
  remember(repo, cfg);
  const keys = cfg.ignored.join(', ');
  const line = `${repo}: cedarloom.json on ${base} has keys plugin ${VERSION} does not know, ignored: ${keys.length > 300 ? `${keys.slice(0, 300)}...` : keys}; a newer version's setting needs a plugin update, a stale key its removal`;
  if (cfg.ignored.length && !ignoredLogged.has(line)) { log(line, 'warn'); ignoredLogged.add(line); }
  for (const error of cfg.errors) {
    const said = `${repo}: ${error}`;
    if (!ignoredLogged.has(said)) { log(said, 'warn'); ignoredLogged.add(said); }
  }
  return { base, defaultHead, pushOnly: head ? head.pushOnly : [], codeowners, providers, cfg };
}
// repo's config as its default branch's cedarloom.json sets it (repoConfig), read once per poll: never a clone's working tree, which a
// watch entry's path makes the owner's checkout.
export function committedConfig(poll: Pick<Poll, 'configs'>, repo: string): Config {
  const kept = poll.configs.get(repo.toLowerCase());
  if (kept) return kept;
  const read = repoConfig(repo);
  if (!read) throw new Error(`${repo} has no commits to read its config from`);
  poll.configs.set(repo.toLowerCase(), read.cfg);
  return read.cfg;
}
// The clone of repo: the path of its watch entry, else the watcher's own under CLONES (in lower case: macOS joins names that differ in case
// only), made when missing unless make is false. The watcher's own is `git init` with origin set to the https URL: the provider and the
// merge in code fetch the refs they need, and a killed watcher leaves no half-fetched clone, only one without origin, which the next
// call completes. Its origin must name repo.
export const cloneDir = (repo: string, path: string | undefined) => path ?? join(CLONES, ...repo.toLowerCase().split('/'));
export function cloneOf(repo: string, path: string | undefined, make?: true): string;
export function cloneOf(repo: string, path: string | undefined, make: false): string | undefined;
export function cloneOf(repo: string, path: string | undefined, make = true): string | undefined {
  const dir = cloneDir(repo, path);
  const git = () => hookFreeGit(dir);
  if (path === undefined && make) {
    try {
      const fresh = !existsSync(join(dir, '.git'));
      if (fresh) mkdirSync(dir, { recursive: true, mode: 0o700 });
      // Each time: git init leaves a repository as it is and completes one an earlier init left half made.
      git()('init', '--quiet');
      if (fresh) log(`${repo}: clone made at ${dir}`);
      if (!git()('remote').split('\n').includes('origin')) git()('remote', 'add', 'origin', repositoryOf(repo).cloneUrl(repo));
    } catch (e) { throw new Error(`no clone made at ${dir}, tried again next poll: ${message(e)}`); }
  } else if (path === undefined && !existsSync(join(dir, '.git'))) return undefined;
  const origin = repositoryOf(repo).parseRepository(git()('remote', 'get-url', 'origin').trim());
  if (origin === undefined) throw new Error(`the clone's origin names no repository on the host gh asks: set GH_HOST for an origin on another host`);
  if (!sameRepo(origin, repo)) throw new Error(`the clone's origin is ${origin}, not ${repo}`);
  return dir;
}
// Whether the watcher would work in repo's clone: the folder is the top folder of a Git working tree whose origin names repo, as cloneOf
// checks it, read by hook-free git. Any error or refusal gives false.
export function isClone(repo: string, path: string | undefined): boolean {
  const clone = cloneDir(repo, path);
  // realpathSync.native: git names the folder in its case on disk, which a configured path may not use.
  try { return cloneOf(repo, path, false) !== undefined && realpathSync.native(hookFreeGit(clone)('rev-parse', '--show-toplevel').trim()) === realpathSync.native(clone); } catch { /* no folder, no working tree, another origin, or a config hook-free git refuses */ return false; }
}
// Each watched repository with the clone the watcher works in, where isClone holds: the repositories of the watcher's last poll
// (pulls.json) of a watch.owners login whose work mode is not off and those with a watch entry, of them those whose work mode is not off, by name. It reads the config,
// pulls.json and git, no GitHub.
export function watchedClones(): { repo: string; clone: string }[] {
  const { watch } = loader();
  const entries = watchEntries(watch);
  const polled = readJson<{ repos?: unknown } | null>(PULLS, null)?.repos;
  // A poll's repository of an owner no longer watched stays in pulls.json until the next poll.
  const owners = new Set(Object.keys(watch.owners).filter((owner) => watch.owners[owner]?.workMode !== 'off').map((owner) => owner.toLowerCase()));
  const all = new Map(Object.keys(polled !== null && typeof polled === 'object' ? polled : {}).filter((repo) => REPO_NAME.test(repo) && owners.has((repo.split('/')[0] ?? '').toLowerCase())).map((repo) => [repo.toLowerCase(), repo]));
  for (const [lower, [repo]] of entries) all.set(lower, repo);
  const repos = [...all.values()].filter((repo) => modeOf(watch, repo) !== 'off').sort();
  rememberAll(repos);
  return repos.flatMap((repo) => {
    const path = entries.get(repo.toLowerCase())?.[1];
    return isClone(repo, path) ? [{ repo, clone: cloneDir(repo, path) }] : [];
  });
}
// The watcher's process (once it runs) and its supervisor's; polled: when its last poll ended, or the watcher's before it until its first; began: when the round that runs now began, absent between rounds; ended: the log line of its end, or the
// watcher runs, as ISO (at); level: the log level start gave them; version: the plugin version they run; polled: when its last poll ended, or the watcher's before it until its first; began: when the round that runs now began, absent between rounds; beat: its newest sign of life (loop.mts); ended: the log line of its
// end; scopes: each scope's use against its limits after its last poll (scopesNow); machine: the
// machine-wide memory, compressor, load and disk readings after its last poll.
export type Proc = { pid: number; started: string; at?: string };
export type Watcher = Partial<Proc> & { level?: LogLevel; version?: string; polled?: string; began?: string; beat?: string; ended?: string; failed?: string; supervisor?: Proc; scopes?: Scope[]; machine?: Machine | null };
// One that exited is not up while it waits to be reaped, which nothing does in a container without an init.
export const isUp = <T extends Partial<Proc>>(p: T | null | undefined): p is T & Proc => p?.pid !== undefined && startTime(p.pid, { excludeExited: true }) === p.started;
// The process a running watcher is stopped through: its supervisor, which also waits to restart it, else, once that was killed, the
// watcher itself; null when neither runs.
export const lead = (w: Watcher | null): Proc | null => (isUp(w?.supervisor) ? w.supervisor : isUp(w) ? w : null);
// How often each watch.owners login's repositories are listed again.
const DISCOVERY = 60 * 60_000;
// Above this many discovered repositories the log warns of the API cost (docs/watcher/config.md#limits).
const MANY = 50;
// Each repository with a watch entry, by its name in lower case: its name as the entry spells it and the entry's path. An owner's
// repositories go first, so a watch.repos entry of the same name wins.
export const watchEntries = (watch: Config['watch']) => new Map([...Object.values(watch.owners).flatMap((o) => Object.entries(o.repos ?? {})), ...Object.entries(watch.repos)]
  .map(([repo, entry]): [string, [string, string | undefined]] => [repo.toLowerCase(), [repo, entry.path]]));
// What watched() reads and keeps of the memory, and the watcher's logins.
export type Listing = Pick<Memory, 'seen' | 'discovered' | 'logins'>;
// The repositories to poll, each with the path of its entry or none: each watch.owners login's repositories (watchable), listed at
// start, then hourly and when the poll of one of its repositories fails with a new error (dropUnlisted), and every repository with an entry, under its owner or in watch.repos, whose path wins; of them those
// whose work mode is not off. An owner whose listing fails keeps its last one and is listed again next poll.
export function watched(cfg: Config, memory: Listing): [string, string | undefined][] {
  let listed = false;
  // An owner of work mode off is not listed: its repositories with a mode of their own have their entries.
  const owners = Object.keys(cfg.watch.owners).filter((o) => cfg.watch.owners[o]?.workMode !== 'off');
  for (const owner of owners) {
    const known = memory.discovered.get(owner.toLowerCase());
    if (known && Date.now() - known.at < DISCOVERY) continue;
    try {
      memory.discovered.set(owner.toLowerCase(), { at: Date.now(), listed: ownRepository().ownerRepositories(owner) });
      memory.seen.delete(`${owner} listing`);
      listed = true;
    } catch (e) { note(memory, `${owner} listing`, `repositories not listed, tried again each poll: ${message(e)}`, 'warn'); }
  }
  const all = new Map<string, [string, string | undefined]>();
  for (const owner of owners) for (const repo of watchable(owner, memory.discovered.get(owner.toLowerCase())?.listed ?? [])) if (modeOf(cfg.watch, repo) !== 'off') all.set(repo.toLowerCase(), [repo, undefined]);
  if (listed) log(`watching ${all.size} repositories of ${owners.join(', ')}${all.size > MANY ? `: more than ${MANY}, each costs GitHub API calls every poll (docs/watcher/config.md#limits)` : ''}`);
  for (const [lower, [repo, path]] of watchEntries(cfg.watch)) if (modeOf(cfg.watch, repo) !== 'off') all.set(lower, [repo, path]);
  return [...all.values()];
}
// The watch.owners logins, in lower case, whose repositories were not listed since the watcher started: which of them it watches is unknown.
export const unlistedOwners = (cfg: Config, memory: Pick<Memory, 'discovered'>) =>
  new Set(Object.entries(cfg.watch.owners).flatMap(([owner, o]) => (o?.workMode !== 'off' && !memory.discovered.has(owner.toLowerCase()) ? [owner.toLowerCase()] : [])));
// A provider's cleanup output: the built-in providers name the containers of the job's worktree they stopped and removed, the images
// built for them and the package cache volumes that they removed, and those they kept; an extension session provider may leave out stopped,
// images and volumes. Each line starts with its count, for a leak trend.
type Removed = { stopped?: string[]; removed: string[]; images?: string[]; volumes?: string[]; kept: string[] };
export type Cleaned = { removed: boolean; reason?: string; salvaged?: string; containers?: Removed };
export const removals = (c: Removed) => [
  ...(c.stopped?.length ? [`${c.stopped.length} running containers stopped: ${c.stopped.join(', ')}`] : []),
  ...(c.removed.length ? [`${c.removed.length} containers removed: ${c.removed.join(', ')}`] : []),
  ...(c.images?.length ? [`${c.images.length} images removed: ${c.images.join(', ')}`] : []),
  ...(c.volumes?.length ? [`${c.volumes.length} volumes removed: ${c.volumes.join(', ')}`] : []),
  ...c.kept,
];
export const cleaned = (out: Cleaned) => (out.removed ? [...(out.salvaged ? [`its work saved in ${out.salvaged}`] : []), 'removed', ...(out.containers ? removals(out.containers) : [])].join('; ') : `kept: ${out.reason}`);
// The working folders of this machine's processes that this user can read.
export const cwds = () => [...processCwds().values()];
