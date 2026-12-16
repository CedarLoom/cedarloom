// The watcher (docs/watcher/index.md): polls the open pull requests, security alerts and, where readyIssues is on, ready issues of the watched repositories
// (every repository with a watch entry and every repository of watch.owners it can push to), starts follow-up, fix and build workers and the
// scheduled runs switched on through the configured session provider, merges on green CI where the config allows it, cleans up daily, and stops
// everything on `stop`; `end` ends the watcher alone, and the next start picks up its running workers from jobs.json. A supervisor runs
// it and starts it again after an end no stop asked for (supervisor.mts); the user's service manager runs the supervisor and starts it
// again after a kill or a reboot (service.mts). No agent runs until a worker starts. SIGUSR1 (`poll`) wakes
// it early, as a change does, and that poll reads the ready issues too.
// Usage: node cedarloom.mts start [--debug] | stop | end | status | resources [--since <t>] | list | poll | cap <owner/repo#n> <tokens|x2|unlimited>
//   | logs [--since <t>] [--level <level>] [-n <lines>] | sensitive <json> | clones <json>
import { execFile, execFileSync, spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { appendFileSync, chmodSync, closeSync, type Dirent, existsSync, lstatSync, mkdirSync, openSync, readdirSync, readFileSync, realpathSync, renameSync, rmSync, statfsSync, statSync, unlinkSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { isAbsolute, join, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { appBotLogin, configuredApp, jobContainers, program, readJob, removeContainers, RESULT, running as workerRuns, startTime, DEV_CONFIGS, type RegenerateSpec } from '../providers/session/plain.mts';
import { imageRepository } from '../providers/sandbox/devcontainer.mts';
import { pickAccount, type AccountProviderName, type PickedAccount } from '../providers/accounts/contract.mts';
import { runs, WORKERS, type Lines, type WorkerAgent } from '../providers/agent/contract.mts';
import { isExtensionProvider } from '../extensions/manifest.mts';
import { parseCapabilities, PROVIDERS, type Capabilities, type SessionLink } from '../providers/session/run.mts';
import type { Kept as Refused } from '../providers/session/salvage.mts';
import type { LabelHistory, Post } from '../providers/issues/contract.mts';
import { ALERT_KINDS, type AlertKind, type Check, type CiRun, type ComparedFile, type OwnedRepository, type PullRequest, type RequiredReviewer, type SecurityAlert } from '../providers/repository/contract.mts';
import { hookFreeGit } from '../core/git.mts';
import { approvedAgentPlugins } from '../extensions/plugins.mts';
import { type Flow, type Risk } from '../core/flow.mts';
import { formatQuestion, parseQuestion, QUESTION, quote, type Question } from '../core/question.mts';
import { budget, calls, hosted, onRateLimit, provider as registered, REPO_NAME, unguarded, type Hosted } from '../core/registry.mts';
import { withLock } from '../core/lock.mts';
import { resolveSkillFile, skillsVersion } from '../core/skills.mts';
import { claudeProjects, stateFolder } from '../core/state.mts';
import { burn, parseUsageSamples, resetOf, roomOf, routed, unpaused, type Usage } from './account-usage.mts';
import { capacity, endContainers, followUpThrottle, HARD_MAX, measure, measureMachine, readMachine, readings as hostReadings, reserved, type HostConfig, type Machine } from './capacity.mts';
import { keepPoll, pastReadings, processCwds, readResources, type Resources } from './resources.mts';
import { checkKey, checkStates, ownChecks } from './merge.mjs';
import { BRANCH, escaped, keep, RATE_LIMIT, watcherEnv } from './policy.mjs';
import { LEVELS, logger, logLines, parsed as parsedLine, readLog, rotate, stamp, type Level, type LogLevel } from './log.mts';
import { authorLogin, trusts, writers } from './precheck.mjs';
import { agentPost, byAgent } from './thread.mjs';
import { accountsMap, buildFor, configFacts, hookSettings, type Facts, type Reviewer as ConfigReviewer } from '../core/config.mts';
import { notify } from '../providers/notify/contract.mts';
import { notifyUrl, send } from '../providers/notify/url.mts';
import { size } from '../skills/workflow/scripts/text.mts';
import { alertBrief, issueText, REOPEN_DAYS, reopen, reopenText, retry, todo, triage, type Alert, type Handled, type OpenPr } from './alerts.mts';
import { cleanAgentWorktrees, cleanBranches, cleanUnlisted, finished, heldPaths, jobsAt, nextCleanup, pruneDependencies, retain, retire, salvageDue, staleContainers, sweepSessions, unlisted, unlistedKept, walk } from './cleanup.mts';
import { prober, waker, type Pull } from './events.mts';
import { ANSWERS, readings, step, type Incident } from './machine.mts';
import { choiceOf, type Taken } from './choices.mts';
import { areasOf, enabledOf, limitsOf, priorityOf, sessionOf, type OwnerAsk, scopeRoom, startInOrder, type Limits, type Priority, type Scope, type Start, type Watch } from './order.mts';
import { ENTRY, queued, resolve, type QueueEdit } from './queue.mts';
import { criticalIssue, filesOf, inAreas, paths, pick, priority, PRIORITIES, tier, workerBrief } from './ready.mts';
import { PLANNED_REASONS, runsOf, supervise, took, type PlannedReason } from './supervisor.mts';
import { load, manager, unload } from './service.mts';
import { applied, capOf, keysOf, next as nextCap, overrides, parse as parseCaps, VALUE, type Cap, type Caps } from './caps.mts';
import { CAPS as DEFAULT_CAPS, capsOf, measure as usageOf, NAMES, onOf, stallOf, type Metric, type Metrics } from './metrics.mts';
import { grade, GRADE_HIGH, gradeComment, inHours, revertRate, type Graded } from './grade.mts';
import { closing, fold, read as readTasks, REVERT_DAYS, reverts, since as sinceOf, tokensOf, within, type Calls, type Event, type Interval, type Outcome, type Reason, type Tokens, type WaitCause } from './tasks.mts';
import { begun, claudeModels, keptOf, leftover, nextRun, withModels, type Kind as LeftoverKind } from './leftover.mts';
import { benchLines, diffReviewers, ofSplit, userSuite, withinMargin, withModel, type Suite } from '../bench/bench.mts';
import { judges as judgesOf } from '../monitor/score.mts';
import { CHANGE_PAGE, fileRunPlan, issueChange, kept, mergesSince, PLANS, runBrief, RUNS, scheduled, spacingHold, trigger, type Kept, type Run, type Schedules } from './schedules.mts';
import { acceptedPlans, acceptPlan, PLAN_ACCEPTED } from './plan.mts';
import { ANALYZE_AT, ANALYZE_REPO, analyzeBrief, analyzeDue, analyzes, draftBody, skipped, toFile, type Cause } from './analyze.mts';
import { folder as mishapFolder } from '../monitor/mishap.mts';
import { adoptRed, brief, BYPASS, capDefault, conflictedFiles, mergeConflicts, generatedOnly, moreOf, defaultComment, FROM_BACKLOG, FROM_MAINTAIN, isOwnAuthor, PLAN, CAPPED, capStopped, changedOwners, codeOwners, conflicted, countLine, decide, failedStep, fixesBots, fenced, greenWait, headState, held, heldThreads, lastPost, infraReruns, isRed, labelComment, NEEDS_OWNER, NO_TRY, OUT_OF_TIME, PAUSED, POLL, questionComment, QUICK_MINUTES, redBrief, releaseComment, reruns, reviewers, rulesetTeams, mergeHold, ownerFiles, SESSION, sessionEnd, skipReason, staleSession, startedLine, NOT_PASSED, pace, WORKTREE_MINUTES, stepLog, wantsReview, watchable, workerEnd, type Budget, type Decision, type DefaultHead, type Green, type PushOnly, type Pr, type StepLog, type Text, type Trust, type WorkflowRun } from './watch.mts';

// pr: its pull request, for a fix worker once it opened one; alerts: the alert keys a fix worker fixes; red: the red default branch
// commit a fix worker fixes; issue: the owner issue of the failed fix job a fix worker retries, a red fix worker's owner issue, or the
// ready issue a build worker builds; files: a build worker's, the repository's files that issue names (ready.mts filesOf);
// closesIssue: its pull request's body was checked for a closing reference to issue (closeLine); outcome: its ended event in tasks.jsonl was written; closed: its pull request's closed event
// was; worktree: its worktree, as its last status named it, for its tokens; temp: its temporary folder, where it runs external
// reviewers, as its last status named it, for their tokens; started: when the watcher started it (ISO); count: its count comment while not yet posted;
// handled: its end was dealt with; asked: its needs-you was posted; waited: its waits (Wait), which its active time leaves out; stopped: `stop` ended it;
// ended: `stop` found it already not running, keeping its result for the next poll;
// sessionProvider: the session provider it started in, which status, stop and cleanup use; ready: a build worker's readyIssues.label, which marks a
// job as one; outOfTime: the watcher stopped it at its time limit (late), or as stalled (stalled); followUp: a follow-up
// worker the watcher started on pr; conflict: its follow-up merges the base in; begun: a continued run's own start, its continue (ISO);
// schedule: the scheduled run it is; queued: a build worker's issue came from the owner's queue and has no ready label; role: what admitted() started it on, which its continuation takes again;
// limited: it stopped at its agent's usage limit (limitEnd) and waits to continue on the next candidate (continueLimited); stuck: its
// continue failed, so it ends as a worker that failed; quick: a follow-up that crashed within QUICK_MINUTES of its start, decided at the first read of its end; first: the first run's id of a job that continued, which its ended event names;
// refused: its status read it as a start its agent refused; caps: its own usage cap per metric (metrics.mts capsOf), which the owner's
// cap of its task replaces or multiplies (caps.mts); used: its usage per metric switched on, as the last poll that found it running
// read it; capped: the watcher stopped it as one out of time once its usage of metric passed cap, its cap in force; overridden: the
// owner's cap of its task applied to it, which its ended event marks; prTried:
// openAfter5xx ran its one `gh pr create` for it; continued: the next run on its pull request took over its worktree and job folder
// (startWorker), so nothing of it is left to check; head: a follow-up's start head, which its brief names; requested: a follow-up
// that answers trusted text or a reply to a question, or a run that continues such a capped follow-up (cappedRun), whose cap stop
// never takes ownerAsk's default; version: the CedarLoom version of the watcher that started it, which its ended event names;
// waitedOut: the watcher set it aside past the wait limit (setAside), holding no slot until it continues in its worktree; hours: the
// scheduleHours that stopped a scheduled run out of time (late); stall: a worker's active minutes without progress after which it
// stalls (metrics.mts stallOf); state: what the last read of its progress read (progressOf); lastProgress: when a poll last saw
// progress (ISO); maxGap: its longest active minutes without progress up to that poll. paused: the watcher paused this running
// follow-up past a hard machine threshold (throttleFollowUps) until readings recover. regenerate: a regenerate job's base tip, the
// generated files it regenerates and the count comment its push posts (startRegenerate); it runs no agent.
type Job = { job: string; sessionProvider: string; repo: string; queued?: true; pr?: number; alerts?: string[]; red?: string; followUp?: boolean; conflict?: boolean; begun?: string; issue?: number; closesIssue?: true; files?: string[]; agent?: WorkerAgent; model?: string; effort?: string; account?: string; outcome?: true; closed?: true; worktree?: string; temp?: string; session?: SessionLink; ready?: string; outOfTime?: boolean; stalled?: true; schedule?: Run | 'analyze'; branch: string; started: string; count?: string; handled?: boolean; asked?: boolean; waited?: Wait[]; stopped?: boolean; ended?: boolean; role?: Role; limited?: true; stuck?: true; first?: string; refused?: true; quick?: boolean; caps?: Metrics; used?: Metrics; capped?: { metric: Metric; cap: number }; overridden?: true; prTried?: true; continued?: true; head?: string; requested?: true; version?: string; waitedOut?: true; paused?: true; hours?: number; stall?: number; state?: string; lastProgress?: string; maxGap?: number; regenerate?: { base: string; files: string[]; count: string }; takenAt?: string; released?: string };
// limit: the run stopped at its agent's usage limit, with the reset its output named; refused: the agent refused the worker's work, a
// failed status that ends as a refused start (docs/providers/session.md#command).
type Limit = { agent: WorkerAgent; resetsAt: string | null };
// A wait of a job, from and to as ISO times, to missing while it lasts: owner, its polls read needs-you; limit, from its usage-limit end
// until its continue; unwatched, the computer slept or no watcher ran (unwatched()). A tool call that waits in its session is no wait.
type Wait = { cause: WaitCause; from: string; to?: string };
type Status = { status: 'running' | 'needs-you' | 'done' | 'failed' | 'stopped'; worktree?: string; sandbox?: string; repo?: string; temp?: string; session?: SessionLink | null; result: { question: Question | null; default?: unknown; done?: unknown; reason: string | null; rerun?: string | null; summary?: string | null; drafts?: unknown[] } | null; reason?: string; limit?: Limit; refused?: true; nudge?: true };
type Candidate = { agent: WorkerAgent; model: string; effort?: string };
// grade: the role names a grade (balanced), else its candidates are a strict list. sized: the candidates for one issue size each
// (config.mts buildFor()).
type Build = { grade?: string; candidates: Candidate[]; sized?: (Candidate & { size: string; bench: string })[] };
// A start's role for admitted(): the build role's candidates, from the repository's resolved config, and whether it starts on Claude
// alone (claude), is a red default branch's fix (fix), critical work (critical) or the retry of a failed build worker's issue (retry).
// judge: a scoring batch's judge, which runs in print mode rather than as a worker, so workerPermissionMode does not hold its agent.
type Role = { build: Build; claude?: true; fix?: true; critical?: true; retry?: true; judge?: true };
type Config = { files: { user?: string }; bench: { suites: string[] }; monitor: { scripts: boolean; analyze: boolean }; containerEngine: string | null; ignored: string[]; models: { build: Build; judge: Build; analyze: Build; review: ConfigReviewer[] }; merge: boolean; sensitivePaths: string[]; trustedAuthors: string[]; reviewBots: { logins: string[]; fix: Record<Risk, boolean> }; flow: Flow; regenerate: { commands: string[]; gate: string } | null; providers: Record<Hosted, string>; experimental: Hosted[]; alerts: boolean; resumeOnReply: boolean; readyIssues: { enabled: boolean; label: string }; priority: Priority | null; ownerAsk: OwnerAsk | null; schedules: Schedules; scheduleHours: number; sessionHours: number; caps: Record<Metric, boolean> & { waits: number | false; progress: boolean }; daysKept: number; accounts?: Record<WorkerAgent, { provider: AccountProviderName; layer: 'user' | 'default' }>; usage: { lines: Record<WorkerAgent, Lines> }; maxWorkers: number | 'auto'; maxOpenPullRequests: number; maxNeedsOwner: number; mergeHours: string; limits: Limits | null; workerPermissionMode: string; session: string; sandbox: string; terminalCommand: string[] | null; worktreesBesideClone: boolean; watch: Watch & { paused: string[]; cleanupTime: string; logLevel: LogLevel; logDays: number } };

// The config facts of a worker brief for the build candidate admitted() picked (config.mts configFacts), with the usage reading
// it picked by, none without one, as startWorker then starts nothing. cfg is the loader's JSON of the whole resolved config, of
// which Config types what the watcher reads.
const factsOf = (cfg: Config, { candidate, usage }: { candidate: Candidate | null; usage?: Usage }) => (candidate && usage ? configFacts(cfg as unknown as Facts, candidate.agent, usage) : '');

// A paused repository stays watched, but nothing new starts or merges there.
const isPaused = (cfg: Config, repo: string) => cfg.watch.paused.some((r) => r.toLowerCase() === repo.toLowerCase());

// The least time between the end of a poll and one a change or `poll` wakes early, so they cost at most a poll a minute (docs/watcher/index.md#change-probe).
const HINT_GAP = 60_000;
const HOUR = 60 * 60_000;
// An agent whose last this many workers ended without a result and without a pull request gets no start for an hour (noResult).
const NO_RESULT_ENDS = 3;
// The time limit that stopped job, as the texts about its end name it.
const limitOf = (job: Pick<Job, 'stalled' | 'capped' | 'hours' | 'stall'>) => (job.capped !== undefined ? `${CAPPED} ${job.capped.cap} ${NAMES[job.capped.metric]}` : job.stalled ? `${job.stall === undefined ? '' : `${job.stall} `}active minutes without progress` : `${job.hours} hours of active time`);
const ALERT_POLL = 10 * 60_000;
const DISCOVERY = 60 * 60_000;
// Above this many discovered repositories the log warns of the API cost (docs/watcher/config.md#limits).
const MANY = 50;
// Owner issues opened or updated per alert poll, below GitHub's limit on content creation.
const ISSUES_PER_POLL = 10;
// The providers whose job folders lie in <state>/cedarloom/session/<provider>/.
const UNLISTED_PROVIDERS = ['plain', 'terminal'];
// The free disk a start leaves, as cleanup.diskFloorGB's default.
const DISK_FLOOR = 20 * 2 ** 30;
const STOP_WAIT = 10 * 60_000;
// How long start waits for the supervisor it started to name itself.
const START_WAIT = 30_000;
const CAP_USAGE = 'cap <owner/repo#n> <tokens|x2|unlimited>';
const QUEUE_USAGE = 'queue add|move|remove <owner/repo#n> [<position>]';
const TAKE_USAGE = 'take|release <owner/repo#n>';
const SELF = fileURLToPath(import.meta.url);
// The worker brief a build worker's brief fills (ready.mts workerBrief).
const WORKER = fileURLToPath(new URL('../instructions/worker.md', import.meta.url));
// The config loader, run as a command for each read.
const LOADER = fileURLToPath(new URL('../core/config.mts', import.meta.url));
const MISHAP = fileURLToPath(new URL('../monitor/mishap.mts', import.meta.url));
const KAIZEN = fileURLToPath(new URL('../monitor/kaizen.mts', import.meta.url));
const WORKFLOW = fileURLToPath(new URL('../skills/workflow/SKILL.md', import.meta.url));
const COMMIT = /^[0-9a-f]{40}$/;
const DIR = join(stateFolder(), 'watcher');
// queue.json: the owner's local issue queue (queue.mts), which the cedarloom command edits.
const QUEUE = join(DIR, 'queue.json');
// order.json: the last poll's starts in the start order (startAll), which the cedarloom command's queue and overview print.
const ORDER = join(DIR, 'order.json');
// ready.json: each repository's ready issues as its last ready read found them (pollIssues), which the cedarloom command's overview prints.
const READY = join(DIR, 'ready.json');
// ready-comments.json: per repository, each issue whose body failed the ready check and the hash of the body it got a comment on (readyComments).
const READY_COMMENTS = join(DIR, 'ready-comments.json');
// The queue's key in issuesRead, which no owner/repo is.
const QUEUE_READ = 'queue';
// limits.json: each agent at its usage limit and its reset time (ISO), before which it gets no start (limitEnd).
const LIMITS = join(DIR, 'limits.json');
// leftover.json: the leftover runs' state (leftover.mts keptOf) and the run that runs (pollLeftover); leftover.log, the output and
// exit status of the last run; leftover-suite.json, the suite of the last bench run: a suite's configurations on one agent.
const LEFTOVER = join(DIR, 'leftover.json'), LEFTOVER_LOG = join(DIR, 'leftover.log'), LEFTOVER_SUITE = join(DIR, 'leftover-suite.json');
// caps.json: the owner's usage cap per task (caps.mts), which `cap` writes and each poll reads.
const CAPS = join(DIR, 'caps.json');
// taken.json: the tasks a person took (`take`), owner/repo#n in lower case to when, which `take` and `release` write and each poll reads.
const TAKEN = join(DIR, 'taken.json');
// notes.json: the newest line this watcher logged of each key (Note) since it started; owner.json: why the watcher labelled each pull
// request needs-owner (Owned), by key(repo, n). The cedarloom command's overview reads both.
const NOTES = join(DIR, 'notes.json'), OWNED = join(DIR, 'owner.json'), NOTICES = join(DIR, 'notices.json'), HEARTBEAT = join(DIR, 'heartbeat.json'), RESOURCES = join(DIR, 'resources.jsonl');
// pulls.json: per watched repository its poll time and config, and per open pull request (owner/repo#n) its listed fields, its
// checks in the provider's Check shape and updatedAt, written after each poll; cedarloom todo reads it while younger than two polls.
// run-heads.json: the head repository of each GitHub Actions run by run id, kept 30 days, shared with cedarloom todo.
const PULLS = join(DIR, 'pulls.json'), RUN_HEADS = join(DIR, 'run-heads.json');
// The salvage folders (providers/session/salvage.mts), one per job, in the CedarLoom state folder; CLEAN_NOW asks the running watcher
// for its cleanup at its next poll (clean).
const SALVAGE = join(DIR, '..', 'salvage'), CLEAN_NOW = join(DIR, 'clean-now');
const JOBS = join(DIR, 'jobs.json'), WATCHER = join(DIR, 'watcher.json'), STOP_REASON = join(DIR, 'stop-reason.json'), ALERTS = join(DIR, 'alerts.json'), SCHEDULES = join(DIR, 'schedules.json'), TASKS = join(DIR, 'tasks.jsonl'), CHOICES = join(DIR, 'choices.jsonl');
const DATA = process.env['XDG_DATA_HOME'];
const CLONES = join(DATA && isAbsolute(DATA) ? DATA : join(homedir(), '.local', 'share'), 'cedarloom', 'clones');

// The log at the level start passed to the supervisor and the supervisor to the watcher (docs/watcher/index.md#log); the commands log
// nothing of their own.
let logLine = logger('info', (line) => console.log(line));
// Sets the log's level and starts its hold tracking anew, as each watcher and supervisor process does.
export const logAt = (level: LogLevel) => { logLine = logger(level, (line) => console.log(line)); };
// What a line says is held: a start, or the merges of a repository whose default branch is red, with its fix; owner: a step the
// watcher leaves to the owner, as a failed push-only run (cedarloom todo).
type Hold = 'start' | 'merges' | 'owner';
// The newest line of each key, the text before a line's first colon, at any level: its time, key, text after the key and what it says
// is held, else null.
type Note = { at: string; key: string; text: string; hold: Hold | null };
const notes = new Map<string, Note>();
const log = (line: string, level: Level = 'info', hold: Hold | null = null) => {
  const out = logLine(level, escaped(line));
  const p = parsedLine(out);
  if (p?.key) notes.set(p.key.toLowerCase(), { at: p.at, key: p.key, text: p.said, hold });
  return out;
};
const message = (e: unknown) => escaped(String((e as { stderr?: string }).stderr || (e as Error).message).trim().split('\n')[0] ?? '');
// The built-in providers store each job in <state>/<id>/job.json; ENOENT on that file means the job folder is already gone.
const missingJob = (e: unknown) => /\bENOENT\b.*job\.json/.test(message(e));

// What a continue left behind (plain.mts continueJob): the old run's brief or result file moved aside, and the old job's folder.
const leftOf = (out: { aside?: unknown; left?: unknown }) => `${typeof out.aside === 'string' ? `; its old brief or result file stays aside: ${out.aside}` : ''}${typeof out.left === 'string' ? `; its old job folder stays: ${out.left}` : ''}`;

const exec = (file: string, args: string[], input?: string) => execFileSync(file, args, { input, encoding: 'utf8', env: watcherEnv(), stdio: [input === undefined ? 'ignore' : 'pipe', 'pipe', 'pipe'], maxBuffer: 64 << 20, timeout: 120_000, killSignal: 'SIGKILL', windowsHide: true });
onRateLimit((line) => log(line, 'warn'));
// The repository and issue provider names of each repository, by its name in lower case, as its config's last read gave them (read
// at first need, then by repoConfig and continueLimited), and of the watcher's user config (cycle), which a call of no repository
// takes (the watcher's login, the rate limits, an owner's listing). Each call gets its providers from the registry, over the
// watcher's one API budget.
const providerNames = new Map<string, Record<Hosted, string>>();
let userProviders: Record<Hosted, string> | undefined;
const userNames = () => (userProviders ??= loader([]).providers);
function namesOf(repo: string) {
  const known = providerNames.get(repo.toLowerCase());
  if (known) return known;
  const names = loader(['--repo', repo]).providers;
  providerNames.set(repo.toLowerCase(), names);
  return names;
}
const repositoryOf = (repo: string) => hosted(namesOf(repo)).repository;
const trackerOf = (repo: string) => hosted(namesOf(repo)).issues;
const ownRepository = () => hosted(userNames()).repository;
// A commit's committer date, read once per commit: it never changes.
const dates = new Map<string, string>();
const commitDate = (repo: string, sha: string) => dates.get(`${repo.toLowerCase()} ${sha}`)
  ?? keep(dates, `${repo.toLowerCase()} ${sha}`, repositoryOf(repo).commitDate(repo, sha));
// Runs fn, a read, change and write of a state file the cedarloom command edits too (queue.json, caps.json), holding that file's lock
// (core/lock.mts): the other side waits up to 10 seconds, so neither loses the other's change.
const edited = <T,>(file: string, fn: () => T): T => withLock(`${file}.lock`, fn, 10_000);
// A temporary file per process: `start` and the watcher it starts write watcher.json at about the same time.
const writeJson = (file: string, value: unknown) => { const tmp = `${file}.${process.pid}.tmp`; writeFileSync(tmp, `${JSON.stringify(value, null, 2)}\n`); renameSync(tmp, file); };
const readJson = <T,>(file: string, empty: T): T => { try { return JSON.parse(readFileSync(file, 'utf8')) as T; } catch (e) { if ((e as NodeJS.ErrnoException).code === 'ENOENT') return empty; throw e; } };
// jobs.json's records (all), and those of them that name a session provider (jobs). A record without one names nothing to check, stop
// or clean it with: it is left out, and the poll drops it from the file with a log line (cycle).
const readJobs = () => {
  const all = readJson<Job[]>(JOBS, []);
  return { all, jobs: all.filter((j) => typeof j.sessionProvider === 'string') };
};
// An owner's cap lasts while a job of its task is in jobs.json and its pull request has not merged or closed. caps.json is read again
// here, so a cap that `cap` set during the poll stays; an unreadable one, which the poll's read logged, is left as it is. Only a poll
// that drops a cap takes the lock, and reads the file again under it.
function pruneCaps(jobs: Job[]) {
  const live = new Set(jobs.filter((j) => !j.closed).flatMap((j) => keysOf(j, jobs)));
  const pruned = () => {
    let caps: Caps;
    try { caps = parseCaps(readFileSync(CAPS, 'utf8')); } catch { return null; }
    const kept = Object.fromEntries(Object.entries(caps).filter(([k]) => live.has(k)));
    return Object.keys(kept).length < Object.keys(caps).length ? kept : null;
  };
  if (pruned()) edited(CAPS, () => { const kept = pruned(); if (kept) writeJson(CAPS, kept); });
}
// A take lasts while a job of its task that has not closed is in jobs.json, as a cap does (pruneCaps); only a poll that drops one takes
// the lock, and reads the file again under it. An unreadable taken.json is left as it is.
function pruneTaken(jobs: Job[]) {
  const live = new Set(jobs.filter((j) => !j.closed).flatMap((j) => keysOf(j, jobs)));
  const pruned = () => {
    let taken: Takes;
    try { taken = parseTaken(readFileSync(TAKEN, 'utf8')); } catch { return null; }
    const kept = Object.fromEntries(Object.entries(taken).filter(([k]) => live.has(k)));
    return Object.keys(kept).length < Object.keys(taken).length ? kept : null;
  };
  if (pruned()) edited(TAKEN, () => { const kept = pruned(); if (kept) writeJson(TAKEN, kept); });
}
// The owner's caps (caps.mts). An unreadable caps.json applies none, said once per read: each job keeps its own cap.
function readCaps(say: (line: string, level: Level) => void = log): Caps {
  try { return parseCaps(readFileSync(CAPS, 'utf8')); } catch (e) {
    if ((e as NodeJS.ErrnoException).code !== 'ENOENT') say(`${CAPS}: not read, the jobs keep their own usage caps: ${message(e)}`, 'warn');
    return {};
  }
}

// The tasks a person took (taken.json): owner/repo#n in lower case to when (at, ISO).
type Takes = Record<string, { at: string }>;
function parseTaken(text: string): Takes {
  const doc = JSON.parse(text) as unknown;
  if (doc === null || typeof doc !== 'object' || Array.isArray(doc) || !Object.values(doc).every((v) => v !== null && typeof v === 'object' && typeof (v as { at?: unknown }).at === 'string' && !Number.isNaN(Date.parse((v as { at: string }).at)))) throw new Error('not the taken tasks by owner/repo#n');
  return doc as Takes;
}
// taken.json, or null where it cannot be read, said once per read: the jobs the poll saw taken then stay taken (takenOf).
function readTaken(say: (line: string, level: Level) => void = log): Takes | null {
  try { return parseTaken(readFileSync(TAKEN, 'utf8')); } catch (e) {
    if ((e as NodeJS.ErrnoException).code === 'ENOENT') return {};
    say(`${TAKEN}: not read, the jobs taken at the last poll stay taken: ${message(e)}`, 'warn');
    return null;
  }
}
// When a person took job's task, by any key of it (keysOf), or null; where taken.json cannot be read (null), the take the poll last
// marked on job and no release followed.
const takenOf = (taken: Takes | null, job: Job, jobs: Job[]): string | null => (taken === null
  ? job.takenAt !== undefined && job.released === undefined ? job.takenAt : null
  : keysOf(job, jobs).flatMap((k) => (Object.hasOwn(taken, k) ? [(taken[k] as { at: string }).at] : [])).sort().at(-1) ?? null);
// Whether a person's take holds pull request n of repo, whose head is branch: a job of it taken now, or a key of it in taken.json
// (poll.takes), also once its job ended (a take during the poll that ended it).
function prTaken(poll: Pick<Poll, 'jobs' | 'takes'>, repo: string, n: number, branch: string): boolean {
  const mine = poll.jobs.filter((j) => j.repo.toLowerCase() === repo.toLowerCase() && (j.pr === undefined ? j.branch === branch : j.pr === n));
  const keys = [`${repo.toLowerCase()}#${n}`, ...mine.flatMap((j) => keysOf(j, poll.jobs))];
  return mine.some((j) => !j.handled && isTaken(j)) || (poll.takes !== null && keys.some((k) => Object.hasOwn(poll.takes ?? {}, k)));
}
// Whether job's task is taken now, as the poll marked it (markTaken).
const isTaken = (job: Pick<Job, 'takenAt' | 'released'>) => job.takenAt !== undefined && job.released === undefined;
// Marks job for the take at (null: none): a new take sets takenAt and clears the last release, and resumes a follow-up the machine's
// limits paused, so the person's session runs; the end of a take is marked once (released), which ends its owner wait. True when
// job changed.
function markTaken(job: Job, at: string | null, now: number): boolean {
  let changed = false;
  if (at !== null && job.takenAt !== at) { job.takenAt = at; delete job.released; changed = true; }
  if (at !== null && job.paused) {
    const where = `${job.repo}${job.pr === undefined ? ` ${job.branch}` : `#${job.pr}`}`;
    try {
      const out = provider(job.sessionProvider, 'resume', job.job) as { resumed?: unknown; reason?: unknown };
      if (out.resumed === true) { delete job.paused; endWaits(job, now, 'unwatched'); changed = true; log(`${where}: worker ${job.job} resumed: taken`); }
      else log(`${where}: worker ${job.job} not resumed for its take: ${escaped(String(out.reason ?? 'not supported'))}`, 'warn');
    } catch (e) { log(`${where}: worker ${job.job} not resumed for its take: ${message(e)}`, 'warn'); }
  }
  if (at === null && isTaken(job)) { job.released = new Date(now).toISOString(); endWaits(job, now, 'owner'); changed = true; }
  return changed;
}

// One row per line in tasks.jsonl (tasks.mts) and choices.jsonl (choices.mts), each after a line break: a write a crash cut off stays a
// line of its own, which rows() skips. A failed write of a row the poll goes on without loses that row, not the poll.
const append = (file: string, row: object) => appendFileSync(file, `\n${JSON.stringify(row)}`);
const task = (event: Event) => append(TASKS, event);
function record(event: Event, at: string) {
  try { task(event); } catch (e) { log(`${at}: task event ${event.event} not written: ${message(e)}`, 'error'); }
}
// A default taken in place of an owner ask, recorded in choices.jsonl once post, the gh call that posts the comment saying it and
// prints that comment's link, returns. A post that throws records nothing, so the caller's retry records it once.
export function defaulted(c: Taken, post: () => string) { chose(c, /^https:\/\/\S+$/m.exec(post())?.[0] ?? null); }
// A default taken by a merge at bypass, said after the merge in one comment and recorded; the merge stands without its comment, so a
// failed post (said, the log) is recorded without a link and not posted again.
export function bypassMerged(c: Taken, body: string, said: (e: unknown) => void) {
  try { defaulted(c, () => comment(c.repo, c.n, body)); } catch (e) {
    said(e);
    chose(c, null);
  }
}
// The one writer of choices.jsonl: the line of default c, with the link of its comment or null.
function chose(c: Taken, url: string | null) {
  try { append(CHOICES, choiceOf(c, url)); } catch (e) { log(`${c.repo}#${c.n}: default taken not recorded: ${message(e)}`, 'error'); }
}
const SCAN = fileURLToPath(new URL('../monitor/scan.mts', import.meta.url));
// The tokens of job's sessions per agent, model and account, the ids of those sessions and their failed and repeated tool calls (null
// with features.scores off), as the usage scan reads them from the transcripts of its worktree since it started, on its agent where the
// watcher started it, and the tokens of the external reviewers below its temporary folder, on any agent, as reviewer rows; all unreadable, said with why (say, the log by default), where its status named no worktree, the scan refuses (monitor.scripts off, say) or finds
// no session: unreadable, not a job that spent nothing. ci: the foreground calls of its sessions that watched CI since its run's start,
// each from its call to its result (or the scan), null where unreadable.
export function spent(job: Pick<Job, 'repo' | 'job' | 'started' | 'begun' | 'agent' | 'worktree' | 'temp'>, say: (line: string, level: Level) => void = log): { tokens: Tokens[] | 'unreadable'; sessions: string[] | 'unreadable'; calls: Calls | 'unreadable' | null; ci: Interval[] | null } {
  const none = (why: string) => { say(`${job.repo}: job ${job.job}: tokens not read: ${why}`, 'warn'); return { tokens: 'unreadable' as const, sessions: 'unreadable' as const, calls: 'unreadable' as const, ci: null }; };
  if (!job.worktree) return none('its status named no worktree');
  let scan: { usage: { session: string; kind: string; errors: number; repeats?: number; ci_waits?: [string, string][]; reviewer: boolean }[]; tokens: (Tokens & { session: string })[] };
  try { scan = JSON.parse(exec(process.execPath, [SCAN, '--json', '--since', job.started, ...(job.agent ? ['--agent', job.agent] : []), '--worktree', job.worktree, ...(job.temp ? ['--temp', job.temp] : [])])); } catch (e) { return none(message(e)); }
  // A session can have tool rows and no token row: an interrupted turn's <synthetic> model used no tokens. A reviewer's sessions and
  // tool calls are not the worker's.
  const sessions = [...new Set([...scan.tokens, ...scan.usage].filter((r) => !r.reviewer).map((r) => r.session))];
  if (!sessions.length) return none('no session found in its worktree since its start');
  const tools = scan.usage.filter((r) => r.kind === 'tool' && !r.reviewer);
  const calls = hookSettings().features.scores ? { failed: tools.reduce((s, r) => s + r.errors, 0), repeated: tools.reduce((s, r) => s + (r.repeats ?? 0), 0) } : null;
  // A continued run's CI watch counts from its own start: where it kept the worktree, the scan also holds the run's before it.
  const ci = tools.flatMap((r) => r.ci_waits ?? []).filter(([from]) => Date.parse(from) >= runStart(job)).map(([from, to]) => ({ from, to }));
  return { tokens: tokensOf(scan.tokens), sessions, calls, ci };
}
// A model or effort name as stored; anything else becomes other. A session provider keeps built-in and <extension id>/<provider> names.
const NAME = /^[\w.:@-]{1,100}$/;
const named = (name: string) => (NAME.test(name) ? name : 'other');
const namedSession = (name: string) => (NAME.test(name) || isExtensionProvider(name) ? name : 'other');
// When job exited: the newest write of its Claude Code transcripts since its start (lastWrite), as an ISO time; null without one or
// unread (logged), on another agent (as stalled reads them), and for one the watcher stopped out of time, whose stop is its exit.
function exitOf(job: Job): string | null {
  if (!job.worktree || (job.agent ?? 'claude') !== 'claude' || job.outOfTime) return null;
  let at: number | null;
  // Beside each config folder's, the projects folders of the jobs' private homes, where a sandboxed worker's sessions land.
  try { at = lastWrite(job.worktree, [...configDirs().map((dir) => join(dir, 'projects')), ...claudeProjects().slice(1)]); } catch (e) { log(`${job.repo}: job ${job.job}: exit time not read: ${message(e)}`, 'warn'); return null; }
  return at !== null && at >= Date.parse(job.started) ? new Date(at).toISOString() : null;
}
// The ended event of a job, once it is written. outcome null: it ended done; a worker's pull request's close decides its task. closed:
// the watcher closed its issue (closeDone). s: its
// last status, for its reason. strict: a failed write throws.
const kindOf = (job: Pick<Job, 'schedule' | 'followUp' | 'conflict' | 'alerts' | 'red'>) => (job.schedule ? 'schedule' : job.followUp ? (job.conflict ? 'conflict' : 'follow-up') : job.alerts || job.red ? 'fix' : 'build');
function ended(job: Job, outcome: Exclude<Outcome, 'merged'> | null, s: Pick<Status, 'status' | 'result' | 'reason'> | null, strict = false) {
  // A regenerate job runs no agent, so it is no task run.
  if (job.outcome || job.regenerate) return;
  const reason = reasonOf(job, outcome, s);
  const at = new Date().toISOString();
  const exitAt = exitOf(job);
  const { ci, ...used } = spent(job);
  if (ci !== null) ciWaited(job, ci);
  const end = Date.parse(exitAt ?? at);
  const event: Event = { event: 'ended', at, repo: job.repo, issue: job.issue ?? null, pr: job.pr ?? null, job: job.job, kind: kindOf(job), start: job.started, exitAt, ...timesOf(job, end), ownerWaits: ownerWaits(job, end), outcome, sessionProvider: namedSession(job.sessionProvider), agent: job.agent ?? null, model: job.model === undefined ? null : named(job.model), effort: job.effort === undefined ? null : named(job.effort), ...used, ...(job.first === undefined ? {} : { first: job.first }), ...(job.overridden ? { overridden: true } : {}), ...(job.waitedOut ? { waitedOut: true } : {}), ...(job.state === undefined ? {} : { maxGap: Math.max(job.maxGap ?? 0, Math.round(quietOf(job, end) / 60_000)) }), ...(reason ? { reason } : {}), ...(job.version === undefined ? {} : { version: job.version }) };
  if (strict) task(event);
  else try { task(event); } catch (e) { log(`${job.repo}: job ${job.job}: task event ended not written: ${message(e)}`, 'error'); return; }
  job.outcome = true;
}
// The outcome of a worker that ended. One with a pull request has none, the merge or close of that pull request decides, unless it
// ran out of time, `cedarloom stop` stopped it (the watcher stops a waiting worker when a reply starts the next) or it is a follow-up
// that failed: a build or fix worker's reason is no failure once its pull request is open. One without a pull request whose result
// file holds a question ends as question.
export const outcomeOf = (job: Pick<Job, 'outOfTime' | 'stalled' | 'capped' | 'stopped' | 'pr' | 'refused' | 'followUp'>, s: Pick<Status, 'status' | 'result'>): Exclude<Outcome, 'merged' | 'closed'> | null => (job.outOfTime ? (job.capped ? 'capped' : job.stalled ? 'stalled' : 'timed out') : job.stopped ? 'stopped' : job.pr === undefined && s.result?.question ? 'question' : s.status === 'failed' && (job.pr === undefined || job.followUp) ? (job.refused ? 'refused' : 'failed') : job.pr !== undefined ? null : s.status === 'stopped' ? 'stopped' : 'failed');
// Why a job ended failed, refused, timed out, stalled, stopped or capped, for its ended event; null for any other outcome. The text is
// the one the watcher logs: for a failed job the worker's reason, else the provider's; for a refusal the provider's; for a stop, what
// stopped it. A failed job's class is the first of its exit paths that fits: its job folder gone, no result file read, a fix worker that
// asked for a rerun, a GitHub 5xx (which a build retries once), a conflict worker or a reason that names a merge conflict, a reason
// that names red or failing checks; else other.
const CHECKS_RED = /\b(checks|CI)\b[^.;,:]{0,40}\b(red|fail\w*)\b|\b(red|failing) (checks?|CI)\b/i;
const CONFLICT = /\bmerge conflicts?\b|\bconflicts? with\b/i;
const GONE = 'its job folder is gone';
export function reasonOf(job: Pick<Job, 'outOfTime' | 'stalled' | 'capped' | 'stopped' | 'hours' | 'conflict' | 'red'>, outcome: Outcome | null, s: Pick<Status, 'status' | 'result' | 'reason'> | null): Reason | null {
  if (outcome === 'failed') {
    const text = s?.result?.reason || s?.reason || `ended ${s?.status ?? 'failed'} without a pull request`;
    const by = !s?.result ? (s?.reason === GONE ? 'job folder gone' : 'no result')
      : job.red && s.result.rerun ? 'rerun'
      : [s.result.reason, s.reason].some((t) => t && SERVER_ERROR.test(t)) ? 'github 5xx'
      : job.conflict || CONFLICT.test(text) ? 'conflict'
      : CHECKS_RED.test(text) ? 'checks red' : 'other';
    return { class: by, text: by === 'rerun' && !s?.result?.reason ? `asked for a rerun: ${s?.result?.rerun ?? ''}` : text };
  }
  if (outcome === 'refused') return { class: 'refused', text: s?.reason || 'its agent refused the work' };
  if (outcome === 'timed out' || outcome === 'stalled' || outcome === 'capped') return { class: outcome === 'capped' ? 'cap' : 'out of time', text: `stopped after ${limitOf(job)}` };
  if (outcome === 'stopped') return { class: 'stopped', text: job.stopped ? 'stopped by cedarloom stop' : s?.reason || 'stopped' };
  return null;
}
// A worker that failed without a readable result file (it ran out of turns after its push, or wrote a field of another type) but
// opened pull request pr on its branch ended done: the pull request is its result and goes through the normal checks. Not for a
// follow-up worker, whose pull request was there before it started.
export const withPr = (s: Status, pr: number): Status => (s.status === 'failed' && s.result === null ? { status: 'done', result: null, reason: `no result file, pull request #${pr} found${s.reason ? ` (${s.reason})` : ''}` } : s);

// The JSON of a session provider (providers/session/run.mts, docs/providers/session.md#choose-a-provider). cleanup refuses with exit 1 and still prints it.
function provider(name: string, ...args: string[]) {
  const [file, lead] = registered('session', name);
  try { return JSON.parse(exec(file, [...lead, ...args])); } catch (e) {
    const out = (e as { status?: number; stdout?: string }).status === 1 ? (e as { stdout?: string }).stdout : undefined;
    if (out) return JSON.parse(out);
    throw e;
  }
}

// A provider's cleanup output: the built-in providers name the containers of the job's worktree they stopped and removed, the images
// built for them and the package cache volumes that they removed, and those they kept; an extension session provider may leave out stopped,
// images and volumes. Each line starts with its count, for a leak trend.
type Removed = { stopped?: string[]; removed: string[]; images?: string[]; volumes?: string[]; kept: string[] };
type Cleaned = { removed: boolean; reason?: string; salvaged?: string; containers?: Removed };
const removals = (c: Removed) => [
  ...(c.stopped?.length ? [`${c.stopped.length} running containers stopped: ${c.stopped.join(', ')}`] : []),
  ...(c.removed.length ? [`${c.removed.length} containers removed: ${c.removed.join(', ')}`] : []),
  ...(c.images?.length ? [`${c.images.length} images removed: ${c.images.join(', ')}`] : []),
  ...(c.volumes?.length ? [`${c.volumes.length} volumes removed: ${c.volumes.join(', ')}`] : []),
  ...c.kept,
];
const cleaned = (out: Cleaned) => (out.removed ? [...(out.salvaged ? [`its work saved in ${out.salvaged}`] : []), 'removed', ...(out.containers ? removals(out.containers) : [])].join('; ') : `kept: ${out.reason}`);

// A status read that failed on a missing job folder or job.json: each provider prints the read's error on a line of its stderr.
const gone = (e: unknown, id: string) => /^ENOENT: .*[\\/]([^\\/]+)[\\/]job\.json'$/m.exec(String((e as { stderr?: string }).stderr ?? ''))?.[1] === id;

// The loader's JSON.
const loader = (args: string[], input?: string) => JSON.parse(exec(process.execPath, [LOADER, ...args, '--json'], input)) as Config;

const comment = (repo: string, n: number, body: string) => trackerOf(repo).commentPullRequest(repo, n, agentPost(body));
// A count comment; one whose reasons take one more follow-up past the safety stop at bypass (moreOf) is a default taken. once: no
// later poll posts it again, so a failed post still records the default, without a link.
const counted = (repo: string, n: number, body: string, once = false) => {
  const why = moreOf(body);
  if (why === null) return void comment(repo, n, body);
  const taken: Taken = { repo, n, kind: 'safety stop', ask: 'bypass', reason: why };
  try { defaulted(taken, () => comment(repo, n, body)); } catch (e) {
    if (once) chose(taken, null);
    throw e;
  }
};
// The owner steps that notify: a needs-owner label, a green pull request held for the owner's merge, a red default branch's owner
// issue, and a failed step on a pull request.
type OwnerStep = 'needs-owner' | 'owner merge' | 'red default branch' | 'step failed';
// The notices of this poll, which sendNotices sends after it.
const pending: string[] = [];
// A pull request step's error the next poll handles by itself, which is no failed step to notice.
class NextPoll extends Error {}
// Queues one notice of an owner step on issue or pull request n of repo, once per kind and number, remembered in notices.json (the
// time of each, dropped after 90 days): the kind, owner/repo#n and its link, no other repository text. A notices.json that cannot be
// read or written queues nothing, and is logged.
export function ownerStep(step: OwnerStep, repo: string, n: number) {
  const id = `${step} ${key(repo, n)}`;
  let all: Record<string, string>;
  try { all = readJson<Record<string, string>>(NOTICES, {}); } catch (e) { log(`notices.json not read, ${id} not noticed: ${message(e)}`, 'error'); return; }
  if (all[id] !== undefined) return;
  const since = new Date(Date.now() - 90 * 24 * HOUR).toISOString();
  all = Object.fromEntries(Object.entries(all).filter(([, at]) => at >= since));
  all[id] = new Date().toISOString();
  try { writeJson(NOTICES, all); } catch (e) { log(`notices.json not written, ${id} not noticed: ${message(e)}`, 'error'); return; }
  pending.push(`CedarLoom owner step, ${step}: ${repo}#${n} ${repositoryOf(repo).webUrl(repo, { kind: 'issue', number: n })}`);
}
// Sends the queued notices through the notify providers.
export async function sendNotices(userFile: string | undefined) {
  for (const text of pending.splice(0)) await notify(text, userFile, log);
}
// The REST call creates the label when the repository has none of that name.
const label = (repo: string, n: number, step: OwnerStep = 'needs-owner') => { trackerOf(repo).addLabel(repo, n, NEEDS_OWNER); ownerStep(step, repo, n); };
// Why the watcher labelled a pull request needs-owner: the line it logged for it and, for a worker it stopped past its usage cap, that
// cap's metric, else null.
type Owned = { reason: string; cap: Metric | null };
// owner.json, rewritten with change by the watcher process alone; one that cannot be read or written is logged and left as it is.
// shortcut: an entry stays once its pull request merges or closes; drop those once owner.json grows large.
const owned = (change: (all: Record<string, Owned>) => void) => {
  let all: Record<string, Owned>;
  try { all = readJson<Record<string, Owned>>(OWNED, {}); } catch (e) { log(`owner.json not read, not changed: ${message(e)}`, 'error'); return; }
  change(all);
  try { writeJson(OWNED, all); } catch (e) { log(`owner.json not written: ${message(e)}`, 'error'); }
};
// A pull request goes to the owner: needs-owner, then its reason in owner.json.
const ownerLabel = (repo: string, n: number, reason: string, cap: Metric | null = null, step: OwnerStep = 'needs-owner') => {
  label(repo, n, step);
  owned((all) => { all[key(repo, n)] = { reason, cap }; });
};
const unlabel = (repo: string, n: number) => trackerOf(repo).removeLabel(repo, n, NEEDS_OWNER);
// The watcher lifts needs-owner: the label, then its reason in owner.json. The `cap` command's removal leaves owner.json to the
// watcher, whose next label of that pull request replaces the reason.
const ownerLift = (repo: string, n: number) => {
  unlabel(repo, n);
  owned((all) => { delete all[key(repo, n)]; });
};
const addLabel = (repo: string, n: number, name: string) => trackerOf(repo).addLabel(repo, n, name);
// Removes label name from issue n; one it does not have is no error.
function dropLabel(repo: string, n: number, name: string) {
  try { trackerOf(repo).removeLabel(repo, n, name); } catch (e) {
    if (!/HTTP 404/.test(String((e as { stderr?: string }).stderr ?? ''))) throw e;
  }
}
// The label events of issue or pull request n, oldest first.
const labelEvents = (repo: string, n: number) => trackerOf(repo).events(repo, n, true)
  .flatMap(({ event, label, at }) => ((event === 'labeled' || event === 'unlabeled') && label !== null ? [{ event, label: label.toLowerCase(), at }] : []));
// The time label name was last added (labeled) or removed (unlabeled) on issue or pull request n.
function labelTimes(repo: string, n: number) {
  const events = labelEvents(repo, n);
  return (event: 'labeled' | 'unlabeled', name: string, before?: string | null) => events.filter((e) => e.event === event && e.label === name && (!before || Date.parse(e.at) < Date.parse(before))).at(-1)?.at ?? null;
}

function texts(repo: string, n: number): Text[] {
  const of = (kind: Text['kind']) => (t: Omit<Text, 'kind' | 'body'> & { body: string | null }): Text => ({ ...t, kind, body: t.body ?? '' });
  return [
    ...trackerOf(repo).comments(repo, n, true).map(of('comment')),
    ...repositoryOf(repo).reviews(repo, n, true).map(of('review')),
    ...repositoryOf(repo).reviewComments(repo, n, true).map(of('review comment')),
  ];
}

// The pull request's unresolved review threads, each by its opening comment; one without a readable author counts as a person's.
const reviewThreads = (repo: string, n: number) => repositoryOf(repo).unresolvedThreads(repo, n);

// Whether the rules of a branch (rulesets, not classic branch protection) require signed commits.
const signedOnly = (repo: string, branch: string) => repositoryOf(repo).ruleTypes(repo, branch).includes('required_signatures');
// Whether a commit of the pull request may have no verified signature. GitHub lists a pull request's first 250 commits only, so a
// full listing counts too: its worker checks every commit locally and re-signs.
function unverified(repo: string, n: number) {
  const verified = repositoryOf(repo).commitVerifications(repo, n);
  return verified.length >= 250 || verified.includes('false');
}

// GitHub lists at most 300 files of a comparison.
const COMPARED_FILES = 300;

// The files the squash merge of pr's judged head would land on its base, with their patches, from GitHub, or the reason there are
// none to judge. GitHub's test merge of the head into the base's tip, compared with that tip, is that change whatever the merge bases
// are, and each call names its commit, so nothing is read of another head. Not from the clone: a worker that shares its git
// directory can rewrite the history and the objects a local diff reads. A test merge GitHub has not made yet for this head and tip
// (the base moved) throws: no merge, and the next poll judges again. baseTip is the tip baseTipOf read for this decision; after a
// merge of this poll pollRepo still judges no other pull request of the repository, in case GitHub answers with the tip before it.
function landedFiles(repo: string, pr: Pr, baseTip: string): ComparedFile[] | string {
  const { head, merge } = repositoryOf(repo).testMerge(repo, pr.number);
  if (head !== pr.headRefOid) return `the head moved to ${head}`;
  if (!COMMIT.test(merge)) throw new Error('not merged: GitHub has no test merge of the head');
  const parents = repositoryOf(repo).commitParents(repo, merge);
  if (parents.length !== 2 || parents[0] !== baseTip || parents[1] !== pr.headRefOid) throw new Error(`not merged: GitHub's test merge ${merge.slice(0, 7)} is not of the head into the base's tip`);
  const files = repositoryOf(repo).comparedFiles(repo, baseTip, merge);
  if (!Array.isArray(files)) return 'GitHub compared no files';
  if (files.length >= COMPARED_FILES) return `${files.length} changed files, the most GitHub compares`;
  return files;
}

// The tip of base, read from GitHub when a merge is decided: the poll's read of the default branch can be minutes old.
function baseTipOf(repo: string, base: string): string {
  const tip = repositoryOf(repo).branchTip(repo, base);
  if (!COMMIT.test(tip)) throw new Error(`not merged: the tip of ${base} has no commit id`);
  return tip;
}

// The links of the base's tip as [path, read] pairs for sensitiveFiles (read gives a link's target), or the reason there are none to
// judge. From GitHub, pinned to the commit, for the reason landedFiles gives; a tree GitHub truncates cannot be judged.
function baseLinks(repo: string, baseTip: string): [string, () => string][] | string {
  const tree = repositoryOf(repo).treeLinks(repo, baseTip);
  if (tree.truncated) return `the tree of ${baseTip.slice(0, 7)} is more than GitHub lists`;
  return tree.links.map(([path, sha]) => [path, () => repositoryOf(repo).blobText(repo, sha)]);
}

// Merges pr pinned to the head the gate judged, never with --admin or --auto; where its base requires a merge queue (queue), enqueues it
// pinned to that head, and the queue merges it later by its own merge method. Returns what happened.
export function merge(repo: string, n: number, head: string, base: string, queue = false): string {
  // Read again: a check can turn red after the list was read (merge.mjs does the same).
  const now = repositoryOf(repo).pullRequest(repo, n);
  // --match-head-commit pins the head only: a retargeted pull request would land on a base the file check did not use.
  if (now.baseRefName !== base) return `not merged: the base changed to ${now.baseRefName}`;
  const checks = checkStates(own(repo, repositoryOf(repo).commitChecks(repo, now.headRefOid)));
  // A session or the owner may have taken it since the list was read.
  const skipped = now.isDraft ? 'a draft' : skipReason(now, false);
  if (skipped) return `not merged: ${skipped}`;
  if (now.headRefOid !== head) return `not merged: the head moved to ${now.headRefOid}`;
  if (checks.some((c) => c.state !== 'green') || now.mergeStateStatus !== 'CLEAN') return 'not merged: the checks changed';
  let failed = '';
  // The head the queue entry holds, null for none.
  let queued: string | null = null;
  try {
    if (queue) {
      queued = repositoryOf(repo).enqueuePullRequest(repo, n, head);
      if (queued === null) failed = 'the merge queue gave no entry';
    } else repositoryOf(repo).mergePullRequest(repo, n, head);
  } catch (e) { failed = message(e); }
  // The merge command may turn auto-merge on in place of a merge, which would merge later without the gate.
  let after: PullRequest;
  try {
    after = repositoryOf(repo).pullRequest(repo, n);
    if (after.autoMerge) repositoryOf(repo).disableAutoMerge(repo, n);
  } catch (e) {
    // Not read, or auto-merge not turned off: once more, so the stop leaves no merge for later.
    try { repositoryOf(repo).disableAutoMerge(repo, n); } catch { /* none on, or still not reachable */ }
    const line = `not confirmed merged (${message(e)}); auto-merge may be on: check it; labelled ${NEEDS_OWNER}`;
    ownerLabel(repo, n, line);
    return line;
  }
  if (after.autoMerge) {
    const line = `not merged: the merge command turned on auto-merge, turned off again; labelled ${NEEDS_OWNER}`;
    ownerLabel(repo, n, line);
    return line;
  }
  if (after.state === 'MERGED') return `merged ${head}`;
  // Queued: merging, which the queue finishes or takes back; GitHub reports its merge state UNKNOWN meanwhile, so decide waits.
  if (queued === head) return `queued ${head}`;
  if (queued !== null) {
    // Its head moved: GitHub may have taken it out already, so a failed dequeue is said, not hidden.
    let out = 'taken out again';
    try { repositoryOf(repo).dequeuePullRequest(repo, n); } catch (e) { out = `not taken out (${message(e)}): check the queue`; }
    const line = `not queued: its head was ${queued} after the enqueue, not the judged ${head}; ${out}; labelled ${NEEDS_OWNER}`;
    ownerLabel(repo, n, line);
    return line;
  }
  if (!failed) return `not merged (${after.state})`;
  const line = `not merged (${after.state}): ${failed}; labelled ${NEEDS_OWNER}`;
  // A merge GitHub refused (a method the repository forbids, say) would fail on every poll: the owner takes it.
  if (after.state === 'OPEN') ownerLabel(repo, n, line);
  return line;
}

// The host limit for one more start on build's candidates whose agent runs a worker in workerPermissionMode, in the order routed()
// gives by each agent's urgency, without the agents at their usage limit (limits.json): critical work keeps the first candidate and those
// the bench shows within CRITICAL_MARGIN of it, the first going first, and a retry the first alone, so without another such candidate
// they wait for that agent's reset. claude keeps Claude's alone, for a scheduled run, whose unattended runs are tested on Claude Code
// only. candidate is the first one with room, which startWorker starts, and room its usage room in percent (null: unknown). An open machine incident holds every start. While a red default
// branch's fix goes first (redWaits), nothing but a red fix (fix) starts. A start it holds goes into hostWaits, which stops a leftover
// run (pollLeftover). judge keeps the candidates of every agent, as a judge runs as no worker.
function admitted(poll: Poll, role: Role) {
  const room = hostRoom(poll, role);
  if (!room.fits) poll.hostWaits.add(room.line);
  return room;
}
// How far below the first build candidate's bench solve rate another candidate's may lie, at the low end of the 95% interval of their
// paired difference, for critical work to start on it.
const CRITICAL_MARGIN = 0.05;
// The candidates critical work may start on, of usable: the first, and each other one bench.jsonl shows within CRITICAL_MARGIN of
// it (withinMargin); the first alone where the file cannot be read or judged.
function criticalCandidates<C extends Candidate>(usable: C[]): C[] {
  if (usable.length < 2) return usable;
  try {
    const runs = benchLines(process.env);
    return usable.filter((c, i) => i === 0 || withinMargin(runs, c, usable[0]!, CRITICAL_MARGIN));
  } catch (e) {
    log(`bench.jsonl not read or judged, critical work keeps the first build candidate alone: ${message(e)}`, 'warn');
    return usable.slice(0, 1);
  }
}
function hostRoom(poll: Poll, role: Role) {
  const { build, claude = false, fix = false, critical = false, retry = false, judge = false } = role;
  const alone = critical || retry;
  if (poll.machine.incident) return { limit: 0, fits: false, limitedBy: 'ceiling' as const, line: 'machine incident', candidate: null, room: null, role };
  const { cfg, running } = poll;
  if (poll.redWaits.size && !fix) return { limit: 0, fits: false, limitedBy: 'ceiling' as const, line: `the fix of red ${[...poll.redWaits].join(', ')} goes first`, candidate: null, room: null, role };
  // An agent that refused a worker's start or work since the watcher started gets none (startWorker, continueLimited, cycle).
  // Critical work keeps the first candidate that can run, also once its agent refused a worker, and another only where the bench shows
  // it at most CRITICAL_MARGIN below the first (withinMargin); a retry, also of critical work, keeps the first alone: without another they wait
  // rather than moving on.
  const usable = build.candidates.filter((c) => (claude ? c.agent === 'claude' : judge || runs(c.agent, cfg.workerPermissionMode)));
  const candidates = (retry ? usable.slice(0, 1) : critical ? criticalCandidates(usable) : usable).filter((c) => !poll.refused.has(c.agent));
  const refused = poll.refused.size ? `, as ${[...poll.refused].map(([agent, why]) => `${agent} (${why})`).join(', ')} refused a worker since the watcher started, until it restarts` : '';
  // Nothing can start: held before a scheduled run is marked as run or a clone is made.
  if (!candidates.length) return { limit: 0, fits: false, limitedBy: 'ceiling' as const, line: claude ? `models.build names no Claude candidate, and a scheduled run starts on Claude Code${refused}` : alone && usable[0] ? `${retry ? `a retry starts on ${usable[0].agent} alone, which` : `critical work starts on ${usable[0].agent} or a candidate within the bench margin, and those`} refused a worker since the watcher started, until it restarts: ${poll.refused.get(usable[0].agent) ?? ''}` : `models.build names no candidate whose agent runs a worker in workerPermissionMode ${cfg.workerPermissionMode}: Codex and Antigravity run in auto and bypassPermissions only, OpenCode in none${refused}`, candidate: null, room: null, role };
  const measured = measure(DIR, [...new Set(candidates.map((c) => c.agent))], () => hostReadings(accountsMap(cfg.accounts)));
  // A number replaces the "auto" ceiling, as host.json's maxWorkers does; an invalid host.json (config null) still starts nothing.
  const config = typeof cfg.maxWorkers === 'number' && measured.config ? { ...measured.config, maxWorkers: cfg.maxWorkers } : measured.config;
  // The running workers on each agent. Jobs are kept in start order: a follow-up that replaced a stopped worker on the same pull
  // request counts under its own agent. A job that waits after its usage limit runs on no agent.
  const held = new Map<string, WorkerAgent>();
  for (const j of poll.jobs) if (!j.handled && !j.limited && j.agent && running.has(live(j))) held.set(live(j), j.agent);
  const byAgent: Partial<Record<WorkerAgent, number>> = {};
  for (const h of held.values()) byAgent[h] = (byAgent[h] ?? 0) + 1;
  const now = Date.now();
  const paused = Object.fromEntries(Object.entries(readJson<Record<string, string>>(LIMITS, {})).map(([h, t]) => [h, Date.parse(t)]));
  const quiet = (h: WorkerAgent) => poll.noResult?.get(h)?.until ?? 0;
  const order = unpaused(routed(candidates, { graded: build.grade !== undefined, critical: alone && candidates[0] === usable[0], usage: measured.usage, started: poll.started, now }), paused, now).filter((c) => quiet(c.agent) <= now);
  if (!order.length) {
    const why = [...new Set(candidates.map((c) => c.agent))].flatMap((h) => ((paused[h] ?? 0) > now ? [`${h} at its usage limit until ${new Date(paused[h] as number).toISOString()}`] : quiet(h) > now ? [`${h} after ${NO_RESULT_ENDS} workers in a row without a result until ${new Date(quiet(h)).toISOString()}`] : []));
    return { limit: 0, fits: false, limitedBy: 'ceiling' as const, line: `no agent starts: ${why.join(', ')}`, candidate: null, room: null, role };
  }
  // A reserve counts while its job may still run: not handled and not waiting after its usage limit.
  const jobs = poll.jobs.filter((j) => !j.handled && !j.limited).map((j) => j.job);
  const decision = capacity({ folder: DIR, working: running.size, byAgent, lines: cfg.usage.lines, diskFloor: DISK_FLOOR, candidates: order, jobs }, { ...measured, config });
  return { ...decision, room: decision.candidate ? roomOf(measured.usage, decision.candidate) : null, role, usage: measured.usage };
}

// Capabilities per session provider and agent, read once per watcher run; a provider that does not answer fails its starts.
const capabilities = new Map<string, Capabilities>();
function capabilitiesOf(name: string, agent: WorkerAgent): Capabilities {
  const k = `${name}\0${agent}`;
  const cached = capabilities.get(k);
  if (cached) return cached;
  try {
    const caps = parseCapabilities(provider(name, 'capabilities', '--agent', agent));
    capabilities.set(k, caps);
    return caps;
  } catch (e) {
    throw new Error(`session provider ${escaped(name)} did not answer capabilities for ${agent}: ${message(e)}`);
  }
}
// The worker options of a start or continue: --permission-mode only when the provider's capabilities allow it.
const workerArgs = (candidate: Candidate, mode: string, caps: Capabilities) => ['--agent', candidate.agent, ...(caps.permissionMode ? ['--permission-mode', mode] : []), '--model', candidate.model, ...(candidate.effort === undefined ? [] : ['--effort', candidate.effort])];
// The --plugins option of a start or continue: verified agent plugin folders from approved extensions, or none where capabilities disallow it.
function pluginArgs(caps: Capabilities): string[] {
  if (!caps.plugins) return [];
  const dirs = approvedAgentPlugins();
  return dirs.length ? ['--plugins', JSON.stringify(dirs)] : [];
}
// The --sandbox option of provider for the user config's sandbox: the plain provider requires it, and runs a sandbox; no other provider
// takes it, and a job of another provider is not started or continued outside the sandbox the config names.
const sandboxArgs = (provider: string, sandbox: string) => {
  if (provider === 'plain') return ['--sandbox', sandbox];
  if (sandbox !== 'none') throw new Error(`sandbox ${sandbox} runs the plain session provider's workers only, and this job runs on ${escaped(provider)}`);
  return [];
};
// Live running workers per account id for agent: keeps the newest live job per live(j), matching byAgent in hostRoom.
function runningByAccount(poll: Poll, agent: WorkerAgent): Record<string, number> {
  const held = new Map<string, Job>();
  for (const j of poll.jobs) if (!j.handled && !j.limited && j.agent && poll.running.has(live(j))) held.set(live(j), j);
  const counts: Record<string, number> = {};
  for (const j of held.values()) if (j.agent === agent && j.account) counts[j.account] = (counts[j.account] ?? 0) + 1;
  return counts;
}
// Picks the cswap account for a start or continue when the session provider supports --account and sandbox is none.
function pickedAccountOf(poll: Poll, candidate: Candidate, usage: Usage | undefined, caps: Capabilities): PickedAccount | null {
  if (!caps.account || poll.cfg.sandbox !== 'none' || usage?.state !== 'on') return null;
  const reading = usage.agents.find((h) => h.agent === candidate.agent);
  return pickAccount(candidate.agent, reading, accountsMap(poll.cfg.accounts), {
    model: candidate.model,
    lines: poll.cfg.usage.lines[candidate.agent],
    now: Date.now(),
    running: runningByAccount(poll, candidate.agent),
  });
}
// Passes --account <n> only for a non-active picked account: cswap run <active> --require-session refuses by design, so an active
// picked account runs plain claude directly while still recording its account id on the job for concurrent spreading.
const accountArgs = (picked: PickedAccount | null) => (picked && !picked.active ? ['--account', picked.id] : []);

// The run a pull request's next run continues in (startWorker): its newest job, once the watcher stopped it at its usage cap and handled
// its end; null otherwise, also once a later run started on it.
export function cappedRun<J extends Pick<Job, 'repo' | 'pr' | 'capped' | 'handled' | 'waitedOut' | 'stopped' | 'closed' | 'stuck'>>(jobs: J[], repo: string, pr: number): J | null {
  const last = jobs.findLast((j) => j.pr === pr && j.repo.toLowerCase() === repo.toLowerCase());
  return (last?.capped && last.handled) || (last?.waitedOut && !last.handled && !last.stopped && !last.closed && !last.stuck) ? last : null;
}

// Whether a build worker that ran as critical work (a ready issue of Risk: critical) built pull request pr of repo, so its follow-ups
// run as critical work too: the build job stays in jobs.json while its pull request is open.
export const builtCritical = (jobs: Pick<Job, 'repo' | 'pr' | 'branch' | 'followUp' | 'closed' | 'role'>[], repo: string, pr: { number: number; headRefName: string }) =>
  jobs.some((j) => j.role?.critical && !j.followUp && !j.closed && j.repo.toLowerCase() === repo.toLowerCase() && (j.pr === undefined ? j.branch === pr.headRefName : j.pr === pr.number));

// The revert rate of agent in tasks.jsonl (grade.mts revertRate), or unread where it cannot be read: the error goes to the log alone,
// as a grade's reasons reach a pull request comment.
const revertOf = (agent: string) => {
  try { return revertRate(fold(readTasks(TASKS)), agent); } catch (e) {
    log(`tasks.jsonl not read for a merge grade: ${message(e)}`, 'warn');
    return { agent, unread: true as const };
  }
};

// The merge grade of pull request pr of repo (grade.mts), read once it would merge: its body's merge risk lines where self, the
// watcher's login, opened it; the Risk mentions of its closing issues and of its build job's issue, high where one cannot be read (a rate limit
// still stops the poll); whether that job ran as critical work (builtCritical); and the revert rate of its agent in tasks.jsonl, high where that cannot be read. Its build job: the newest job
// of pr with an agent that is no follow-up, regenerate or schedule, as a build continued past its usage cap may run on another agent.
// shortcut: read again on every poll a medium grade waits outside mergeHours; keep it per head in memory once those reads add up.
function mergeGrade(repo: string, pr: Pr, jobs: Job[], self: string, appBot?: string | null): Graded {
  const built = jobs.findLast((j) => j.repo.toLowerCase() === repo.toLowerCase() && !j.followUp && !j.regenerate && !j.schedule && j.agent !== undefined && (j.pr === undefined ? j.branch === pr.headRefName : j.pr === pr.number));
  const refs = new Map(repositoryOf(repo).closingIssues(repo, pr.number).map((i) => [`${i.repo}#${i.number}`.toLowerCase(), i]));
  if (built?.issue !== undefined) refs.set(`${repo}#${built.issue}`.toLowerCase(), { repo, number: built.issue });
  return grade({
    body: isOwnAuthor(pr.author?.login, self, appBot) ? repositoryOf(repo).pullRequest(repo, pr.number).body : null,
    issues: [...refs.values()].map((i) => {
      const ref = `${i.repo}#${i.number}`;
      try { return { ref, body: trackerOf(i.repo).issue(i.repo, i.number)?.body ?? null }; } catch (e) {
        if (RATE_LIMIT.test(`${message(e)} ${String((e as { stderr?: unknown }).stderr ?? '')}`)) throw e;
        log(`${repo}#${pr.number}: ${ref} not read for its merge grade: ${message(e)}`, 'warn');
        return { ref, body: null };
      }
    }),
    critical: builtCritical(jobs, repo, pr),
    revert: built?.agent === undefined ? null : revertOf(built.agent),
  });
}

// The section a brief gets, before its limits, when its run continues in the worktree of capped (cappedRun). Its start head is the
// capped run's, so its recheck also reads the commits that run pushed before its own review. merge: the base commit a conflict's new
// worktree would start mid-merge of, which continue does not merge in.
const continuesCapped = (branch: string, capped: Pick<Job, 'head' | 'waitedOut'>, merge?: { base: string; commit: string }) => `## ${capped.waitedOut ? 'Set-aside' : 'Capped'} run\n\nYou do not run at \`origin/${branch}\`: you continue in the worktree of the earlier run on this pull request, which the watcher ${capped.waitedOut ? 'set aside past its wait limit' : 'stopped at its usage cap'}. It holds that run's commits not yet pushed and its uncommitted edits, and may be behind \`origin/${branch}\`, which the watcher fetched. Keep that work: finish and commit it, merge \`origin/${branch}\` in when it moved (never rebase), and go on with the steps above. ${merge ? `The watcher merged nothing into this worktree, so it need not be mid-merge as the Merge conflict step says, and that step's "merge nothing more" does not hold for this one merge: once that run's work is committed, merge ${merge.commit} (\`origin/${merge.base}\`) in when \`git merge-base --is-ancestor ${merge.commit} HEAD\` fails, resolve its conflicts and commit the merge as that step says. The files under Merge conflicts come from \`origin/${branch}\`, not this worktree: take this merge's conflicts from \`git status\`. ` : ''}${capped.head ? `Your start head is ${capped.head}, the earlier run's.` : 'Your start head stays the one the steps name.'}`;

// Starts a worker through the user config's session provider with text and its limits (limitsBlock) as its brief, passing the start
// options the provider's capabilities allow (permissionMode, terminalCommand, worktreesBesideClone, plugins) on the build candidate admitted() picked (room), and records it with its
// agent, role and own usage caps in jobs.json; the brief names the caps in force, the owner's cap of its task applied (caps.mts). With
// capped (cappedRun), the worker continues in that run's worktree through its provider's continue, with the continuesCapped section in
// its brief; a continue that fails (a provider without it, say), other than a refusal (exit 3), is logged and the worker starts from
// origin, while the capped run keeps its worktree. merge: the commit of origin's base branch that the provider's start merges into the
// new worktree (--merge); a continued run merges it in itself.
function startWorker(clone: string, text: string, job: Omit<Job, 'job' | 'started' | 'sessionProvider'>, base: string | undefined, { candidate, role, usage }: { candidate: Candidate | null; role: Role; usage?: Usage }, poll: Poll, capped: Job | null = null, merge?: { base: string; commit: string }): Job {
  if (!candidate) throw new Error('no build candidate has room');
  mkdirSync(join(DIR, 'briefs'), { recursive: true, mode: 0o700 });
  const file = join(DIR, 'briefs', `${job.repo.replace('/', '-')}-${job.branch.replaceAll('/', '-')}.md`);
  // An unreadable tasks.jsonl starts the worker without caps, as one below 10 ended jobs of its kind.
  const on = onOf(poll.cfg.caps);
  let caps: Metrics = {};
  let events: Event[] = [];
  try { events = readTasks(TASKS); caps = capsOf(events, kindOf(job), on); } catch (e) { log(`${job.repo}: tasks.jsonl not read, ${job.branch} starts without a usage cap: ${message(e)}`, 'warn'); }
  // A worker's stall minutes, their start value where tasks.jsonl was not read; a scheduled run never stalls.
  const stall = poll.cfg.caps.progress && job.schedule === undefined ? stallOf(events, kindOf(job)) : undefined;
  const owner = capOf(readCaps(), job, poll.jobs);
  // The time before the provider's start, so the brief's stop time is never later than the one late() counts from the recorded start.
  const limits = limitsBlock({ ...job, ...(stall === undefined ? {} : { stall }) }, Date.now(), poll.cfg.scheduleHours, applied(owner, caps, on), owner);
  const write = (into: Job | null) => writeFileSync(file, `${text.trimEnd()}\n\n${into ? `${continuesCapped(job.branch, into, merge)}\n\n` : ''}${limits}`);
  write(capped);
  try {
    const { terminalCommand, worktreesBesideClone } = poll.cfg;
    let sessionProvider = sessionOf(poll.cfg.watch, job.repo, poll.cfg.session);
    // A session tree first sampled from here on can be this worker's (reserved).
    const begun = Date.now();
    let started: { job: string; worktree?: unknown; head?: string } | null = null;
    let picked: PickedAccount | null = null;
    if (capped) {
      let cappedCaps: Capabilities | null = null;
      try {
        cappedCaps = capabilitiesOf(capped.sessionProvider, candidate.agent);
      } catch (e) {
        if ((e as { status?: unknown }).status === 3) throw e;
        log(`${job.repo}#${job.pr}: ${capped.waitedOut ? 'set-aside' : 'capped'} worker ${capped.job} not continued, the next worker starts from origin: ${message(e)}`, 'warn');
        write(null);
      }
      if (cappedCaps) {
        const cappedPlugins = pluginArgs(cappedCaps);
        try {
          const cappedPicked = pickedAccountOf(poll, candidate, usage, cappedCaps);
          const out = provider(capped.sessionProvider, 'continue', capped.job, '--brief-file', file, ...workerArgs(candidate, poll.cfg.workerPermissionMode, cappedCaps), ...cappedPlugins, ...accountArgs(cappedPicked), ...sandboxArgs(capped.sessionProvider, poll.cfg.sandbox)) as { job: string; worktree?: unknown; aside?: unknown; left?: unknown };
          // Its start head stays the capped run's, which its brief names, so a run continued again names it too.
          started = { ...out, ...(capped.head === undefined ? {} : { head: capped.head }) };
          sessionProvider = capped.sessionProvider;
          picked = cappedPicked;
          capped.continued = true;
          log(`${job.repo}#${job.pr}: worker ${out.job} continues in the worktree of ${capped.waitedOut ? 'set-aside' : 'capped'} worker ${capped.job}${leftOf(out)}`);
        } catch (e) {
          if ((e as { status?: unknown }).status === 3) throw e;
          log(`${job.repo}#${job.pr}: ${capped.waitedOut ? 'set-aside' : 'capped'} worker ${capped.job} not continued, the next worker starts from origin: ${message(e)}`, 'warn');
          write(null);
        }
      }
      // A set-aside run continues once: in the new run, else its worktree stays for the owner, as a capped run's does.
      if (capped.waitedOut) { capped.handled = true; endWaits(capped, Date.now()); }
    }
    if (!started) {
      const caps = capabilitiesOf(sessionProvider, candidate.agent);
      picked = pickedAccountOf(poll, candidate, usage, caps);
      started = provider(sessionProvider, 'start', '--repo', clone, '--branch', job.branch, ...(base === undefined ? [] : ['--base', base]), ...(merge === undefined ? [] : ['--merge', merge.commit]), '--brief-file', file, ...workerArgs(candidate, poll.cfg.workerPermissionMode, caps),
        ...(caps.terminalCommand && terminalCommand ? ['--terminal-command', JSON.stringify(terminalCommand)] : []),
        ...(caps.worktreesBesideClone && worktreesBesideClone ? ['--worktrees-beside-clone'] : []),
        ...pluginArgs(caps), ...accountArgs(picked), ...sandboxArgs(sessionProvider, poll.cfg.sandbox)) as { job: string; worktree?: unknown };
    }
    const record: Job = { ...job, job: started.job, sessionProvider, agent: candidate.agent, model: candidate.model, ...(candidate.effort === undefined ? {} : { effort: candidate.effort }), ...(picked ? { account: picked.id } : {}), role, started: new Date().toISOString(), version: VERSION, ...(Object.keys(caps).length ? { caps } : {}), ...(stall === undefined ? {} : { stall }), ...(overrides(owner, on) ? { overridden: true as const } : {}), ...(typeof started.worktree === 'string' && started.worktree ? { worktree: started.worktree } : {}), ...(started.head === undefined ? {} : { head: started.head }) };
    poll.jobs.push(record);
    poll.started[candidate.agent] = (poll.started[candidate.agent] ?? 0) + 1;
    writeJson(JOBS, poll.jobs);
    reserved(DIR, begun, record.job);
    return record;
  } catch (e) {
    // Exit 3: the agent refused the worker's mode for its account, its CLI's version or a start without the CedarLoom hooks, or the sandbox cannot run it. The next start takes the next candidate; no attempt was counted.
    if ((e as { status?: unknown }).status === 3) poll.refused.set(candidate.agent, message(e));
    throw e;
  } finally {
    rmSync(file, { force: true });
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
// The checks repo's own runs report (ownChecks): a fork pull request at the same commit neither turns it red nor green.
const own = (repo: string, checks: Check[]) => ownChecks(checks, repo, (id) => runHead(repo, id));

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
// checks, of a run's head repository or of the pull requests' checks never read before, keeps GitHub's state, with pushOnly null.
function ownState(repo: string, oid: string, state: string | null): { state: string | null; pushOnly: PushOnly[] | null } {
  if (!isRed({ oid, state })) return { state, pushOnly: [] };
  try {
    const unread = () => { throw new Error('a run not read'); };
    const checks = ownChecks(repositoryOf(repo).commitChecks(repo, oid), repo, (id) => runHead(repo, id) ?? unread());
    return headState(checks, prChecks(repo), repo, repositoryOf(repo));
  } catch { return { state, pushOnly: null }; }
}

// The CI runs of head that repo's own pushes and pull requests started, the newest of each workflow and event.
function newestRuns(repo: string, head: string): CiRun[] {
  const newest = new Map<string, CiRun>();
  for (const r of repositoryOf(repo).headRuns(repo, head)) {
    if (r.headRepository?.toLowerCase() !== repo.toLowerCase()) continue;
    const k = `${r.workflowId} ${r.event}`;
    if (!newest.has(k) || (newest.get(k)?.createdAt ?? '') < r.createdAt) newest.set(k, r);
  }
  return [...newest.values()];
}

// The runs of newest that did not pass, with their jobs.
function failedRuns(repo: string, newest: CiRun[]): WorkflowRun[] {
  return newest.filter((r) => NOT_PASSED.includes(r.conclusion ?? ''))
    .map((r) => ({ id: r.id, name: r.name, conclusion: r.conclusion, attempt: r.attempt, jobs: repositoryOf(repo).runJobs(repo, r.id) }));
}

// runs with the log of each job with a failed step, or why it was not read (expired, say); a log read before stays.
const withLogs = (repo: string, runs: WorkflowRun[]): WorkflowRun[] => runs.map((r) => ({ ...r, jobs: r.jobs.map((j) => {
  if (!failedStep(j) || j.log !== undefined || j.unread !== undefined) return j;
  try { return { ...j, log: repositoryOf(repo).jobLog(repo, j.id) }; } catch (e) { return { ...j, unread: message(e) }; }
}) }));
// runs with the logs that can decide a rerun (a lost runner): read only while each run is on its first attempt, as infraReruns needs.
const rerunLogs = (repo: string, runs: WorkflowRun[]) => (runs.every((r) => r.attempt === 1) ? withLogs(repo, runs) : runs);

// Reruns the failed jobs of runs and returns them; a refused rerun returns none, so the caller goes on as without one (reruns before it stay).
function rerunAll(repo: string, runs: WorkflowRun[], poll: Pick<Memory, 'seen'>, at: string): WorkflowRun[] {
  try {
    for (const r of runs) repositoryOf(repo).rerunFailed(repo, r.id);
    return runs;
  } catch (e) {
    note(poll, `${at} rerun`, `refused: ${message(e)}`, 'warn');
    return [];
  }
}

// The last lines of each failed step of runs (withLogs); a log that was not read gives why as its line.
const failedLogs = (runs: WorkflowRun[]): StepLog[] => runs.flatMap((r) => r.jobs.flatMap((j) => j.steps.filter((s) => s.conclusion === 'failure')
  .map((s) => ({ run: r.name, job: j.name, step: s.name, lines: j.unread === undefined ? stepLog(j.log ?? '', s) : [`(log not read: ${j.unread})`] }))));

// d.signed: the rules of the base require signed commits; d.logs: the failed steps of the head's runs; d.facts: the config facts.
function startFollowUp(repo: string, clone: string, pr: Pr, d: Extract<Decision, { action: 'follow-up' }> & { signed: boolean; logs: StepLog[]; facts: string }, room: { candidate: Candidate | null; role: Role; usage?: Usage }, poll: Poll) {
  // The provider's start fetches the head only: a conflict's merge needs origin's base as it is now, also in a clone made just before. Its
  // continue fetches nothing: a worker that continues a capped run (cappedRun) merges in the head as it is now.
  if (!BRANCH.test(pr.baseRefName) || !BRANCH.test(pr.headRefName)) throw new Error('a branch has no plain name');
  const git = hookFreeGit(clone);
  git('fetch', '--quiet', 'origin', `+refs/heads/${pr.baseRefName}:refs/remotes/origin/${pr.baseRefName}`, `+refs/heads/${pr.headRefName}:refs/remotes/origin/${pr.headRefName}`);
  // A conflict's worker starts mid-merge of the base's tip, which the provider's start merges in (--merge), and its brief names the
  // conflicts that merge leaves.
  const tip = (branch: string) => git('rev-parse', '--verify', `refs/remotes/origin/${branch}^{commit}`).trim();
  const base = conflicted(d.reasons) ? tip(pr.baseRefName) : undefined;
  const merge = base === undefined ? undefined : { commit: base, conflicts: mergeConflicts(git, tip(pr.headRefName), base) };
  // A run that continues a capped one answers what that one did: it stays requested.
  const capped = cappedRun(poll.jobs, repo, pr.number);
  const requested = d.texts.length > 0 || !!d.resume || capped?.requested === true;
  const job = startWorker(clone, brief({ repo, pr, ...d, ...(merge ? { merge } : {}) }), { repo, pr: pr.number, followUp: true, ...(conflicted(d.reasons) ? { conflict: true } : {}), ...(requested ? { requested: true } : {}), branch: pr.headRefName, count: countLine(d), head: pr.headRefOid }, undefined, room, poll, capped, base === undefined ? undefined : { base: pr.baseRefName, commit: base });
  // Counted once the worker runs, so a start that failed costs no attempt; a failed post is posted again next poll (cycle).
  try { countJob(job, poll.jobs); } catch (e) { log(`${repo}#${pr.number}: count comment not posted yet: ${message(e)}`, 'warn'); }
}

// The providers a regenerate job runs under: it always runs through plain, which places its worktree as theirs.
const REGENERATING = ['plain', 'terminal'];
// The files whose change on the pull request could make the dev container, its Compose services or its image run something on this host
// or see more of it: no regenerate job runs where the head changes one.
const SANDBOX = /(^|\/)(\.devcontainer(\/|\.json$|$)|\.env(\.[^/]*)?$|[^/]*compose[^/]*\.ya?ml$|Dockerfile[^/]*$|Containerfile[^/]*$)/i;
// A regenerate job past this many active minutes is stopped; each of its steps stops after 30 (regenerate.mts).
const REGENERATE_MINUTES = 60;

// A conflict follow-up whose conflicts are all in generated files (generatedOnly), started as a regenerate job through the plain
// provider in place of a worker (docs/watcher/follow-ups.md#follow-ups, Generated files): only where the follow-up is the conflict alone with no
// resume and no capped run to continue, base is the default branch and wants no signed commits, the repository's config sets regenerate,
// its default branch's tip holds a dev container config, the head changes no SANDBOX file, the session provider is plain or terminal,
// and no regenerate job ran at this head and base tip. Returns its job, else null; a start that fails throws.
function startRegenerate(repo: string, clone: string, pr: Pr, f: Extract<Decision, { action: 'follow-up' }>, cfg: Config, poll: Poll, defaultBranch: string, signed: boolean): Job | null {
  if (!cfg.regenerate || !REGENERATING.includes(sessionOf(poll.cfg.watch, repo, poll.cfg.session)) || signed || pr.baseRefName !== defaultBranch) return null;
  if (f.reasons.length !== 1 || !conflicted(f.reasons) || f.resume || cappedRun(poll.jobs, repo, pr.number)) return null;
  if (!BRANCH.test(pr.baseRefName) || !BRANCH.test(pr.headRefName)) throw new Error('a branch has no plain name');
  const git = hookFreeGit(clone);
  git('fetch', '--quiet', 'origin', `+refs/heads/${pr.baseRefName}:refs/remotes/origin/${pr.baseRefName}`, `+refs/heads/${pr.headRefName}:refs/remotes/origin/${pr.headRefName}`);
  const tip = (branch: string) => git('rev-parse', '--verify', `refs/remotes/origin/${branch}^{commit}`).trim();
  const head = tip(pr.headRefName), base = tip(pr.baseRefName);
  if (head !== pr.headRefOid) return null;
  if (poll.jobs.some((j) => j.regenerate?.base === base && j.head === head && j.pr === pr.number && j.repo.toLowerCase() === repo.toLowerCase())) return null;
  // The config the dev container CLI reads first.
  const config = DEV_CONFIGS.find((path) => { try { git('cat-file', '-e', `${base}:${path}`); return true; } catch { return false; } });
  if (config === undefined) return null;
  const fork = git('merge-base', head, base).trim();
  if (git('diff', '--no-renames', '--name-only', '-z', fork, head).split('\0').some((path) => SANDBOX.test(path))) return null;
  const conflicts = mergeConflicts(git, head, base);
  if (!generatedOnly(conflicts)) return null;
  const files = conflicts.map((c) => c.file);
  mkdirSync(join(DIR, 'briefs'), { recursive: true, mode: 0o700 });
  const file = join(DIR, 'briefs', `${repo.replace('/', '-')}-${pr.headRefName.replaceAll('/', '-')}.regenerate.json`);
  writeFileSync(file, JSON.stringify({ files, ...cfg.regenerate, base: pr.baseRefName, head, config, engine: cfg.containerEngine } satisfies RegenerateSpec), { mode: 0o600 });
  try {
    const started = provider('plain', 'regenerate', '--repo', clone, '--branch', pr.headRefName, '--merge', base, '--spec-file', file, ...(cfg.worktreesBesideClone ? ['--worktrees-beside-clone'] : [])) as { job: string; worktree?: unknown };
    const record: Job = { job: started.job, sessionProvider: 'plain', repo, pr: pr.number, branch: pr.headRefName, head, started: new Date().toISOString(), version: VERSION, regenerate: { base, files, count: countLine(f, [], { regenerated: files }) }, ...(typeof started.worktree === 'string' && started.worktree ? { worktree: started.worktree } : {}) };
    poll.jobs.push(record);
    writeJson(JOBS, poll.jobs);
    return record;
  } finally {
    rmSync(file, { force: true });
  }
}

// Whether pr's head holds tip, the base's tip a merge judges. A head behind it was green only against an older base, and GitHub's test
// merge may stay at that older base for hours: the watcher merges the base in first (mergeBase) and merges once the new head is green.
function holdsTip(clone: string, pr: Pr, tip: string): boolean {
  if (!BRANCH.test(pr.baseRefName) || !BRANCH.test(pr.headRefName)) throw new Error('a branch has no plain name');
  const git = hookFreeGit(clone);
  git('fetch', '--quiet', 'origin', `+refs/heads/${pr.baseRefName}:refs/remotes/origin/${pr.baseRefName}`, `+refs/heads/${pr.headRefName}:refs/remotes/origin/${pr.headRefName}`);
  // Exit 1: not an ancestor; any other failure throws.
  try { git('merge-base', '--is-ancestor', tip, pr.headRefOid); } catch (e) {
    if ((e as { status?: number }).status === 1) return false;
    throw e;
  }
  return true;
}

// Merges origin's base into pr's head in the clone, with no working tree, and pushes the merge commit, signed where the base's rules
// require it. Returns the pushed commit, or on a conflict, which a conflict follow-up resolves, the files it left conflicted.
function mergeBase(clone: string, pr: Pr, signed: boolean): string | string[] {
  if (!BRANCH.test(pr.baseRefName) || !BRANCH.test(pr.headRefName)) throw new Error('a branch has no plain name');
  const git = hookFreeGit(clone);
  git('fetch', '--quiet', 'origin', `+refs/heads/${pr.baseRefName}:refs/remotes/origin/${pr.baseRefName}`, `+refs/heads/${pr.headRefName}:refs/remotes/origin/${pr.headRefName}`);
  const tip = (branch: string) => git('rev-parse', '--verify', `refs/remotes/origin/${branch}^{commit}`).trim();
  const head = tip(pr.headRefName), base = tip(pr.baseRefName);
  if (head !== pr.headRefOid) throw new Error(`the head moved to ${head}`);
  let tree: string;
  // Exit 1: the merge conflicts; any other failure throws.
  try { tree = git('merge-tree', '--write-tree', '--name-only', '--no-messages', head, base).split('\n')[0] ?? ''; } catch (e) {
    if ((e as { status?: number }).status === 1) return conflictedFiles(String((e as { stdout?: unknown }).stdout ?? ''));
    throw e;
  }
  const commit = git('commit-tree', ...(signed ? ['-S'] : []), '-p', head, '-p', base, '-m', `Merge branch '${pr.baseRefName}' into ${pr.headRefName}`, tree).trim();
  // No force: a head pushed since the fetch rejects the push.
  git('push', '--quiet', 'origin', `${commit}:refs/heads/${pr.headRefName}`);
  return commit;
}

// The state of issue n, or null when there is none (deleted, say): gh reports that it cannot resolve the number.
function issueState(repo: string, n: number): string | null {
  try { return trackerOf(repo).view(repo, n).state; } catch (e) {
    if (/Could not resolve to an issue/.test(String((e as { stderr?: string }).stderr ?? ''))) return null;
    throw e;
  }
}
// The commit of the job's branch on origin, or null when origin has no such branch: a new fix job on it could not push without force.
const headOf = (job: Pick<Job, 'repo' | 'branch'>) => repositoryOf(job.repo).branchHead(job.repo, job.branch);

// The owner issue of title: the issue a failed fix job retries (known) while it exists, else the one found by its exact title among
// the watcher's own issues, else a new one, labelled needs-owner. An open one gets the current text and the label again. One the owner
// closed stays closed, but reopen (a failed fix job, or true for that issue's number) reopens it: closing it asked for the fix again.
// Returns its number.
function ownerIssue(repo: string, { title, body }: { title: string; body: string }, reopen: boolean | ((n: number) => boolean) = false, known?: number, step: OwnerStep = 'needs-owner'): number {
  // Search drops punctuation, so the exact title is picked out here.
  const state = known === undefined ? null : issueState(repo, known);
  const found = known !== undefined && state !== null ? { number: known, state }
    : trackerOf(repo).list(repo, { state: 'all', search: `in:title "${title}" author:@me`, limit: 100 }).find((i) => i.title === title);
  const again = found !== undefined && found.state !== 'OPEN' && (typeof reopen === 'function' ? reopen(found.number) : reopen);
  if (found && again) trackerOf(repo).reopen(repo, found.number);
  if (found && (found.state === 'OPEN' || again)) {
    trackerOf(repo).edit(repo, found.number, { title, addLabels: [NEEDS_OWNER], body: agentPost(body) });
    ownerStep(step, repo, found.number);
  }
  if (found) return found.number;
  const url = trackerOf(repo).create(repo, title, [NEEDS_OWNER], agentPost(body));
  const created = repositoryOf(repo).parseWebUrl(url);
  if (created?.kind !== 'issue') throw new Error(`gh issue create printed no issue: ${url}`);
  const n = created.number;
  ownerStep(step, repo, n);
  return n;
}

const MAIN_RED = 'Main red at';
// The owner issue of a red default branch: one per red commit, as a new red commit is a new break. state: paused, no fix worker can
// start (none, why), an open pull request adopted as the fix (adopted), or its fix worker's branch, with its pull request or, once
// it ended without one, its end: a worker that found no cause in the code gives that cause as rerun, with the runs the watcher reran.
type RedState = { paused: true } | { none: string } | { adopted: number } | { branch: string; pr?: number; end?: { question: Question | string | null; reason: string | null; rerun?: { cause: string; reran: string[] } } };
function redText(repo: string, oid: string, state: RedState) {
  const rules = 'merges on green by the usual rules, unless a merge check of its `ownerAsk` level holds it or its worker labels it `needs-owner` as critical';
  let what: string;
  if ('paused' in state) what = 'The repository is paused (`watch.paused`), so no fix worker starts: fix it yourself.';
  else if ('none' in state) what = `No fix worker can start (${state.none}): fix it yourself.`;
  else if ('adopted' in state) what = `The watcher adopted #${state.adopted} as the fix, so no fix worker starts. It passes the red hold and merges by the usual rules, unless a merge check of its \`ownerAsk\` level holds it or it has \`needs-owner\`. If it fails a check or closes, a fix worker starts.`;
  else if (state.end?.rerun) {
    const { cause, reran } = state.end.rerun;
    const rerun = reran.length ? `The watcher reran ${reran.join(', ')} once. If the commit stays red after it, fix it yourself.` : 'The watcher did not rerun them all: the commit was no longer the newest, GitHub refused a rerun, the runs could not be read, or each was rerun before (its log says which). Fix it yourself.';
    what = `The CedarLoom fix worker on the branch \`${state.branch}\` found no cause in the code and ended without a pull request, and no other starts for this commit. ${rerun}\n\nThe cause it gave:\n\n${quote(cause)}`;
  } else if (state.end) {
    const said = state.end.question ? `\n\nIts question:\n\n${typeof state.end.question === 'string' ? quote(state.end.question) : formatQuestion(state.end.question)}` : state.end.reason ? `\n\nIts reason:\n\n${quote(state.end.reason)}` : '';
    what = `The CedarLoom fix worker on the branch \`${state.branch}\` ended without a pull request, and no other starts for this commit. While it stays red, fix it yourself.${said}`;
  } else if (state.pr !== undefined) what = `The CedarLoom fix worker opened #${state.pr}, which ${rules}.`;
  else what = `A CedarLoom fix worker starts on the branch \`${state.branch}\` as soon as it has room. Its pull request ${rules}.`;
  return {
    title: `${MAIN_RED} ${oid.slice(0, 7)}`,
    body: `The newest commit of the default branch, ${repositoryOf(repo).webUrl(repo, { kind: 'commit', sha: oid })}, has a failed check: ${repositoryOf(repo).webUrl(repo, { kind: 'checks', sha: oid })}\n\nWhile it is red, the CedarLoom watcher merges no other pull request into it. ${what}`,
  };
}

const GREEN_AGAIN = 'The default branch is green again at';
// Once the default branch is green at oid, the watcher's own open owner issues of red commits (redText) close, naming oid. The owner
// shares the watcher's login, so only the agent line of the body marks the watcher's: an owner's issue of that title stays open.
function closeRed(repo: string, at: string, oid: string) {
  const listed = trackerOf(repo).list(repo, { state: 'open', search: `in:title "${MAIN_RED}" author:@me`, limit: 100 });
  const mine = listed.filter((i) => new RegExp(`^${MAIN_RED} [0-9a-f]{7}$`).test(i.title) && byAgent(i.body));
  for (const i of mine) trackerOf(repo).close(repo, i.number, { comment: agentPost(`${GREEN_AGAIN} ${repositoryOf(repo).webUrl(repo, { kind: 'commit', sha: oid })}`) });
  if (mine.length) log(`${at}: green at ${oid.slice(0, 7)}, owner issues closed: ${mine.map((i) => `#${i.number}`).join(', ')}`);
}
// Whether the watcher closed issue n as green (closeRed), its last comment: the same commit red again reopens it, as no owner closed it.
const closedGreen = (repo: string, n: number) => {
  const last = trackerOf(repo).lastComment(repo, n);
  return byAgent(last) && last.startsWith(GREEN_AGAIN);
};

// The repository's entry in red: its default branch's red commit, from its newest commit head. It stays while that commit is pending
// again (a rerun runs), so its fix mark holds, and goes once the commit is green or another is newest. A new red commit starts a new entry.
const markRed = (red: Memory['red'], repo: string, head: DefaultHead | null) => {
  const k = repo.toLowerCase();
  if (head && isRed(head)) { if (red.get(k)?.oid !== head.oid) red.set(k, { oid: head.oid }); }
  else if (head?.state !== 'PENDING' || red.get(k)?.oid !== head.oid) red.delete(k);
};

// The fix of repo's default branch base, red at oid (its entry in poll.red). Runs that failed outside the code only are rerun once:
// the runs are read until that is decided, and a rerun still running decides whether the commit stays red. Then the owner issue,
// written again only when its text changes: while the repository is paused, it is all; when an open pull request already fixes oid
// (adoptRed), the watcher adopts it as the fix instead of starting a worker, and drops it again if it fails a check or closes; a
// pull request whose head could not be compared with oid defers the fix to the next poll and keeps the adopted one for it; when
// no build candidate can run a worker, the owner issue is all. Else one fix worker on cedarloom/red-<sha> from base, once the fix of
// an earlier red commit has ended and its pull request is closed, queued first in the start order (startAll); a fix without room
// holds every start after it (admitted). Returns the number of the pull request adopted as the fix in this poll, which alone passes
// the red hold, or null.
function fixRed(repo: string, base: string, oid: string, clone: () => string, build: Build, paused: boolean, prs: Pr[], owners: string[], poll: Poll): number | null {
  const at = `${repo} ${base}`;
  const red = `red at ${oid.slice(0, 7)}, merges held`;
  const mark = poll.red.get(repo.toLowerCase()) ?? { oid };
  if (!mark.checked) {
    let reran: WorkflowRun[] = [];
    let rerunning = false;
    try {
      const newest = newestRuns(repo, oid);
      rerunning = newest.some((r) => r.attempt > 1 && r.status !== 'completed');
      if (!rerunning) reran = rerunAll(repo, infraReruns(rerunLogs(repo, failedRuns(repo, newest))), poll, at);
    } catch (e) { note(poll, `${at} runs`, `not read: ${message(e)}`, 'warn'); }
    if (rerunning) { noteHeld(poll, at, `${red}, a rerun runs`, 'merges'); return null; }
    if (reran.length) { log(`${at}: ${red}, reran ${reran.map((r) => `${r.name} (${r.id})`).join(', ')}: the runs failed outside the code`, 'info', 'merges'); return null; }
    mark.checked = true;
  }
  const issue = (state: RedState) => {
    const text = redText(repo, oid, state);
    if (mark.issue === undefined || mark.body !== text.body) { mark.issue = ownerIssue(repo, text, (n) => closedGreen(repo, n), mark.issue, 'red default branch'); mark.body = text.body; }
    return mark.issue;
  };
  if (paused) {
    delete mark.adopted;
    noteHeld(poll, at, `${red}, no fix: ${PAUSED}, owner issue #${issue({ paused: true })}`, 'merges');
    return null;
  }
  // Whether a pull request's head was not compared with oid in this poll: not known to contain it, nor known not to.
  let unknown = false;
  const contains = (pr: Pr) => {
    if (!COMMIT.test(pr.headRefOid) || pr.headRefOid === oid) return false;
    const cached = mark.contains?.get(pr.headRefOid);
    if (cached !== undefined) return cached;
    try {
      const status = repositoryOf(repo).compareStatus(repo, oid, pr.headRefOid, true);
      const has = status === 'ahead';
      (mark.contains ??= new Map()).set(pr.headRefOid, has);
      return has;
    } catch (e) {
      if (budget.paused()) throw e;
      note(poll, `${repo}#${pr.number} compare`, `not compared with ${oid.slice(0, 7)}: ${message(e)}`);
      unknown = true;
      return false;
    }
  };
  const adopted = adoptRed(prs, { base, self: poll.self ?? '', appBot: namesOf(repo).repository === 'github' ? poll.appBot ?? null : null, codeOwners: owners, ...(mark.adopted === undefined ? {} : { current: mark.adopted }), contains, own: (pr) => own(repo, pr.checks) });
  if (adopted) {
    mark.adopted = adopted.number;
    noteHeld(poll, at, `${red}, adopted #${adopted.number} as the fix, owner issue #${issue({ adopted: adopted.number })}`, 'merges');
    return adopted.number;
  }
  if (unknown) {
    noteHeld(poll, at, `${red}, the fix waits: a pull request's head was not compared with ${oid.slice(0, 7)}`, 'merges', 'warn');
    return null;
  }
  delete mark.adopted;
  if (!build.candidates.some((c) => runs(c.agent, poll.cfg.workerPermissionMode) && !poll.refused.has(c.agent))) {
    const none = `models.build names no candidate whose agent runs a worker in workerPermissionMode ${poll.cfg.workerPermissionMode} and has not refused one since the watcher started`;
    noteHeld(poll, at, `${red}, no fix: ${none}, owner issue #${issue({ none })}`, 'merges');
    return null;
  }
  const before = poll.jobs.find((j) => j.repo.toLowerCase() === repo.toLowerCase() && j.red !== undefined && j.red !== oid && (!j.handled || (j.pr !== undefined && prs.some((pr) => pr.number === j.pr))));
  if (before) {
    noteHeld(poll, at, `${red}, the fix waits for the fix of ${before.red?.slice(0, 7)}${before.pr === undefined ? `, worker ${before.job}` : `, #${before.pr}`}`, 'merges');
    return null;
  }
  const branch = `cedarloom/red-${oid.slice(0, 7)}`;
  // The issue first: the brief names it, so the fix's pull request closes it.
  const n = issue({ branch });
  queue(poll, { repo, work: 'red', at, number: n, title: `${base} red at ${oid.slice(0, 7)}` }, (hold) => {
    const room = admitted(poll, { build, fix: true });
    if (!room.fits) {
      poll.redWaits.add(repo.toLowerCase());
      return hold(`${red}, the fix waits: ${room.line}`);
    }
    // A scope's limit holds this fix alone: it skips maxOpenPullRequests but takes a worker.
    const limit = scopeHeld(poll, repo, false);
    if (limit) return hold(`${red}, the fix waits: ${limit}`);
    try {
      const job = startWorker(clone(), redBrief({ repo, base, oid, checks: repositoryOf(repo).webUrl(repo, { kind: 'checks', sha: oid }), branch, issue: n, workflow: WORKFLOW, ownerAsk: poll.cfg.ownerAsk ?? 'strict' }), { repo, branch, red: oid, issue: n }, base, room, poll);
      poll.running.add(live(job));
      mark.fixed = true;
      noteHeld(poll, at, `${red}, fix worker ${job.job} started on ${branch}, owner issue #${n}`, 'merges');
    } catch (e) { hold(`${red}, fix not started: ${message(e)}`); }
  });
  return null;
}

// The newest commit of repo's default branch, or null for a repository with no commits.
const newestOid = (repo: string) => repositoryOf(repo).defaultBranchHead(repo);

// The end of a red fix worker that has no pull request yet: its owner issue links the pull request it opened, else says it ended
// without one and quotes its question or reason (the provider's goes to the log only), labelled needs-owner. No second fix worker starts
// for its commit. A worker that waits for an answer with no pull request to ask on is stopped. One that found no cause in the code
// (its result's rerun) gets the commit's failed runs that are still on their first attempt rerun, so none runs a second time, while
// the commit is still the newest of the default branch, read now: a newer commit's runs may have deployed. The owner issue says so
// and stays for a commit still red after it; the green commit closes it (closeRed).
function endRed(job: Job & { red: string; issue: number }, s: Status, memory: Pick<Memory, 'seen'>): string {
  const opened = prOf(job);
  if (!opened && s.status === 'needs-you') provider(job.sessionProvider, 'stop', job.job);
  const end = { question: job.stopped ? null : s.result?.question ?? (s.status === 'needs-you' ? s.reason || null : null), reason: job.stopped ? 'It was stopped by `cedarloom stop`.' : job.outOfTime ? `It ran out of time (${limitOf(job)}).` : s.result?.reason || null };
  const cause = opened || job.stopped || job.outOfTime || end.question ? null : s.result?.rerun || null;
  let reran: string[] = [];
  if (cause) {
    const at = `${job.repo} red at ${job.red.slice(0, 7)}`;
    try {
      const runs = newestOid(job.repo) === job.red ? failedRuns(job.repo, newestRuns(job.repo, job.red)).filter((r) => r.attempt === 1) : null;
      if (runs === null) note(memory, `${at} rerun`, 'not run: the default branch has a newer commit', 'warn');
      else if (!runs.length) note(memory, `${at} rerun`, 'not run: no failed run is on its first attempt', 'warn');
      else reran = rerunAll(job.repo, runs, memory, at).map((r) => `${r.name} (${r.id})`);
    } catch (e) { note(memory, `${at} runs`, `not read: ${message(e)}`, 'warn'); }
  }
  const told = { ...end, ...(cause ? { rerun: { cause, reran } } : {}) };
  const issue = ownerIssue(job.repo, redText(job.repo, job.red, { branch: job.branch, ...(job.pr === undefined ? { end: told } : { pr: job.pr }) }), false, job.issue, 'red default branch');
  const rerun = cause ? `, asked for a rerun, ${reran.length ? `reran ${reran.join(', ')}` : 'not all rerun'}` : '';
  return opened ? `opened #${job.pr}, owner issue #${issue} links it` : `no pull request${s.status === 'needs-you' ? ', stopped' : ''}${rerun}, owner issue #${issue}`;
}

// The events of default-branch runs that never turn its head red (scheduled and deploy runs); a red push run is a red default branch.
// A release run's branch is its tag, so the read by branch never lists one.
const OFF_HEAD = ['schedule', 'workflow_dispatch', 'repository_dispatch', 'deployment'];
// A failed run of these conclusions gets the owner issue; a cancelled or skipped one changes nothing.
const RUN_FAILED = ['failure', 'timed_out', 'startup_failure'];
const WORKFLOW_FAILED = 'Workflow failed';
const QUOTED_STEPS = 5;
// The owner issue of run, a failed run of OFF_HEAD, quoting the last log lines of its first failed steps (logs), each fenced.
function workflowText(run: CiRun, logs: StepLog[]) {
  const more = logs.length - QUOTED_STEPS;
  return {
    title: `${WORKFLOW_FAILED}: ${run.path}`,
    body: [
      `The newest ${run.event} run of \`${run.path}\` on the default branch failed (${run.conclusion}): ${run.url}`,
      '',
      'No push runs it, so the default branch stays green. The CedarLoom watcher updates this issue on each newer failed run and closes it once one passes.',
      ...(logs.length ? logs.slice(0, QUOTED_STEPS).flatMap((l) => ['', `${l.job} / ${l.step}, the last lines:`, '', fenced(l.lines.join('\n').slice(-4000))]) : ['', 'No step failed with a log: the run page shows the cause.']),
      ...(more > 0 ? ['', `${more} more failed steps: the run page shows them.`] : []),
    ].join('\n'),
  };
}

// The newest OFF_HEAD run of each active workflow on repo's default branch base (a deleted or disabled one never passes again): a failed one opens or updates the workflow's one owner issue,
// found by its title among the watcher's issues and reopened once closed, unless it already quotes that run (an issue the owner closed
// on it stays closed); a passing one closes it.
// shortcut: the newest 100 completed runs on base only; page further once other runs push a workflow's newest out of them between polls.
function pollWorkflows(repo: string, base: string, poll: Poll) {
  const newest = new Map<number, CiRun>();
  for (const r of repositoryOf(repo).completedRuns(repo, base)) {
    if (OFF_HEAD.includes(r.event) && (newest.get(r.workflowId)?.createdAt ?? '') < r.createdAt) newest.set(r.workflowId, r);
  }
  if (!newest.size) return;
  // shortcut: the first 100 workflows only (one conditional page); page further once a watched repository has more.
  const active = new Set(repositoryOf(repo).activeWorkflows(repo));
  for (const id of newest.keys()) if (!active.has(id)) newest.delete(id);
  if (!newest.size) return;
  const listed = trackerOf(repo).list(repo, { state: 'all', search: `in:title "${WORKFLOW_FAILED}" author:@me`, limit: 100 });
  for (const run of newest.values()) {
    const at = `${repo} ${run.path}`;
    const found = listed.find((i) => i.title === `${WORKFLOW_FAILED}: ${run.path}`);
    if (run.conclusion === 'success' && found?.state === 'OPEN') {
      trackerOf(repo).close(repo, found.number, { comment: agentPost(`The newest ${run.event} run passed: ${run.url}`) });
      note(poll, at, `passed, owner issue #${found.number} closed`);
    } else if (RUN_FAILED.includes(run.conclusion ?? '') && !found?.body.includes(run.url)) {
      note(poll, at, `failed, owner issue #${ownerIssue(repo, workflowText(run, failedLogs(withLogs(repo, failedRuns(repo, [run])))), true, found?.number)}`);
    }
  }
}

// The open Dependabot, code scanning and secret scanning alerts of repo: a fix worker per group of fixable ones, within the cap, and
// an owner issue for each other one. An alert key in alerts.json or in a job is handled and gets nothing again, until the owner closes
// the issue of its failed fix job (retry); an urgent alert's owner issue reopens once closed for REOPEN_DAYS. open: the open pull requests.
function pollAlerts(repo: string, clone: () => string, base: string, open: OpenPr[], build: Build, poll: Poll, paused: boolean) {
  const read: Partial<Record<AlertKind, SecurityAlert[]>> = {};
  for (const kind of ALERT_KINDS) {
    try {
      read[kind] = repositoryOf(repo).alerts(repo, kind);
      note(poll, `${repo} ${kind} alerts`, 'read');
    } catch (e) { note(poll, `${repo} ${kind} alerts`, `not read: ${message(e)}`, 'warn'); }
  }
  const handled = readJson<Handled>(ALERTS, {});
  const alerts = triage(repo, read, repositoryOf(repo));
  const closed = (n: number) => {
    let state: string | null;
    try { state = issueState(repo, n); } catch (e) { note(poll, `${repo} owner issue #${n}`, `state not read: ${message(e)}`, 'warn'); return false; }
    if (state !== null) return state === 'CLOSED';
    // A deleted issue stands for nothing: its alerts keep their job and retry no more.
    for (const [k, h] of Object.entries(handled)) if (h.job !== undefined && h.issue === n) handled[k] = { job: h.job };
    writeJson(ALERTS, handled);
    note(poll, `${repo} owner issue #${n}`, 'gone: its alerts no longer retry');
    return false;
  };
  const again = retry(alerts, handled, closed);
  if (again.length) { writeJson(ALERTS, handled); note(poll, `${repo} alerts`, `owner issue closed: ${again.map((a) => `#${a.number}`).join(', ')} get a new fix job`); }
  // A fix job that ended without a pull request, failed or stopped, holds no alert: alerts.json says whether it gets a new one.
  const inJobs = new Set(poll.jobs.filter((j) => !(j.handled && j.pr === undefined)).flatMap((j) => j.alerts ?? []));
  const { fixes, covered, reports } = todo(alerts, (k) => (Object.hasOwn(handled, k) && handled[k]?.retry === undefined) || inJobs.has(k), open);
  for (const { group, pr } of covered) note(poll, `${repo} ${group[0]?.kind} alert #${group[0]?.number}`, `fix skipped: Dependabot's open pull request #${pr} bumps ${group[0]?.fix?.package}`);
  const done = (alerts: Alert[], value: Handled[string]) => { for (const a of alerts) handled[a.key] = value; writeJson(ALERTS, handled); };
  for (const group of fixes) {
    const first = group[0];
    if (!first) continue;
    const at = `${repo} ${first.kind} alert #${first.number}`;
    if (paused) { noteHeld(poll, at, `fix held: ${PAUSED}`); continue; }
    const issue = group.map((a) => handled[a.key]?.retry).find((n) => n !== undefined);
    queue(poll, { repo, work: 'alert', at, number: first.number, title: `${first.kind} alert${first.fix ? ` in ${first.fix.package}` : ''}` }, (hold) => {
      try {
        const room = admitted(poll, { build });
        if (!room.fits) return hold(`fix held: ${room.line}`);
        // A scope's limit holds this fix alone: it skips maxOpenPullRequests but takes a worker.
        const limit = scopeHeld(poll, repo, false);
        if (limit) return hold(`fix held: ${limit}`);
        const branch = `cedarloom/${first.kind}-${first.number}`;
        const job = startWorker(clone(), alertBrief({ repo, base, branch, group }), { repo, branch, alerts: group.map((a) => a.key), ...(issue === undefined ? {} : { issue }) }, base, room, poll);
        // Read again: other repositories' starts wrote alerts.json since this repository's read.
        const now = readJson<Handled>(ALERTS, {});
        for (const a of group) now[a.key] = { job: job.job };
        writeJson(ALERTS, now);
        poll.running.add(live(job));
        note(poll, at, `fix worker started for ${group.map((a) => `#${a.number}`).join(', ')} on ${branch}${issue === undefined ? '' : `, again after owner issue #${issue} was closed`}`);
      } catch (e) { hold(`fix not started: ${message(e)}`, null); }
    });
  }
  // An urgent alert's owner issue closed REOPEN_DAYS ago reopens with one comment. Reopen first: a failed reopen posts nothing and is
  // tried on the next read, and a failed comment leaves the issue open, which ends the repeat. The closing times of the watcher's
  // closed alert issues come from one search, made only once an urgent alert's issue asks for one. The search index can lag behind a
  // reopen, so only an issue whose own state is closed counts.
  let closings: Map<number, string> | undefined;
  const closedAt = (n: number) => {
    closings ??= new Map(trackerOf(repo).list(repo, { state: 'closed', search: 'in:title "Security alert" author:@me', limit: 1000 }).flatMap((i) => (i.state === 'CLOSED' && i.closedAt !== null ? [[i.number, i.closedAt] as const] : [])));
    return closings.get(n) ?? null;
  };
  let issuesLeft = ISSUES_PER_POLL;
  let due: ReturnType<typeof reopen> = [];
  try { due = reopen(alerts, handled, closedAt, Date.now()); } catch (e) { note(poll, `${repo} alerts`, `closed owner issues not read: ${message(e)}`, 'warn'); }
  for (const { issue, alert } of due) {
    const at = `${repo} ${alert.kind} alert #${alert.number}`;
    if (issuesLeft <= 0) { note(poll, `${repo} alerts`, 'owner issues to reopen wait for the next alert poll'); break; }
    issuesLeft--;
    try {
      trackerOf(repo).reopen(repo, issue);
      trackerOf(repo).comment(repo, issue, agentPost(reopenText(repo, alert.key, repositoryOf(repo))));
      note(poll, at, `still open ${REOPEN_DAYS} days after owner issue #${issue} closed: reopened`);
    } catch (e) { note(poll, at, `owner issue #${issue} not reopened: ${message(e)}`, 'warn'); }
  }
  for (const [i, a] of reports.entries()) {
    const at = `${repo} ${a.kind} alert #${a.number}`;
    if (i >= issuesLeft) { note(poll, `${repo} alerts`, `${reports.length - i} owner issues wait for the next alert poll`); break; }
    try {
      const issue = ownerIssue(repo, issueText(repo, a.key, repositoryOf(repo)));
      done([a], { issue });
      note(poll, at, `owner issue #${issue}`);
    } catch (e) { note(poll, at, `owner issue not opened: ${message(e)}`, 'warn'); }
  }
}

function countJob(job: Job, jobs: Job[]) {
  if (job.count === undefined || job.pr === undefined) return;
  counted(job.repo, job.pr, job.count);
  delete job.count;
  writeJson(JOBS, jobs);
}

// seen: the last line logged per pull request; green: the head each pull request was last seen with and since when, across polls;
// labelled: the repositories whose labels the watcher made sure of; alerted: when each repository's alerts were last read; issuesRead:
// when each repository's ready issues were last read; asked: a `poll` came since the last poll began;
// discovered: each watch.owners login's repository listing and when it was read; cleaned: when the last cleanup started; self: the
// watcher's gh login; unanswered: each needs-owner pull request that waits, by the state it was last read at (its updatedAt, merge
// state, review decision and checks, the default branch's head, resumeOnReply, trustedAuthors, the follow-up cap and whether its worker runs or waits) and why it waits, so one nothing changed costs no more calls; readyLabelled: each repository and ready label the watcher made sure of;
// labelers: who last added each issue's ready label, by issue and label, and the updatedAt it was read at; retried: whether each issue has the watcher's retry comment, by issue, and the updatedAt it was read at; red: each repository whose
// default branch was red at its last read, with that commit, checked: its rerun was decided, its owner issue and the body last written
// to it, adopted: the open pull request adopted as its fix, contains: which pull request heads contain oid, and fixed: its fix worker started or ended; empty: the repositories logged as having no commits;
// reviewsAsked: the head each pull request last had its reviews requested at (requestReviews); enqueued: the head the watcher last
// enqueued of each pull request whose base requires a merge queue, by <repo>#<n>; prFiles: the files each open pull request
// changes, by key(repo, n), and the head they were read at; trees: the files of each repository with areas, by its name in lower case,
// and the default branch's head they were read at; scoped: each watched repository at its last read, by its name in lower case:
// the open pull requests the watcher's workers opened (mine), which count toward maxOpenPullRequests while they lack needs-owner, read as a
// start checks its room since a follow-up's resume removes the label, the heads of its open pull requests, and its limits; refused: the
// agents that refused a worker's start or work since the watcher started, each with its reason, which get no start until it restarts; noResult: per agent, its
// workers in a row that ended without a result (NO_RESULT_ENDS), and until when it gets no start after them; sessionSeen: per cl:session
// pull request whose branch has a worktree on this machine, by key(repo, n), when a process was last seen in it, or since when the
// worktree is known (staleSession's seen); polled: when the last poll of the watcher before this start ended, from watcher.json (unwatched).
type Memory = { open?: Map<string, number>; lists?: Map<string, { prs: Pr[]; asked: number }>; scoped: Map<string, { repo: string; mine: Pick<Pr, 'number' | 'labels'>[]; heads: string[]; limits: Limits }>; seen: Map<string, string>; green: Map<string, Green>; labelled: Set<string>; alerted: Map<string, number>; issuesRead: Map<string, number>; asked?: boolean; discovered: Map<string, { at: number; listed: OwnedRepository[] }>; unanswered: Map<string, { state: string; reason: string }>; readyLabelled: Set<string>; labelers: Map<string, { updatedAt: string; login: string | null }>; retried: Map<string, { updatedAt: string; retry: boolean }>; red: Map<string, { oid: string; checked?: true; issue?: number; body?: string; fixed?: true; adopted?: number; contains?: Map<string, boolean> }>; empty: Set<string>; reviewsAsked: Map<string, string>; enqueued?: Map<string, string>; prFiles: Map<string, { head: string; files: string[] }>; trees?: Map<string, { head: string; files: string[] }>; readyWaits: Map<string, boolean>; refused: Map<WorkerAgent, string>; sessionSeen: Map<string, number>; noResult?: Map<WorkerAgent, { ends: number; until: number }>; clock?: { wall: number; mono: number }; polled?: number; cleaned?: number; self?: string; appBotCache?: { key: string; login: string; at: number }; appBotRetry?: { key: string; at: number }; machine: { incident: Incident | null } };
// The label that lifts the usage caps of its task when a writer adds it (uncapped).
const UNCAPPED = 'cl:uncapped';
const LABELS = [[SESSION, 'A session works on this pull request'], [NEEDS_OWNER, 'Waits for the owner'], [FROM_BACKLOG, "A backlog run's plan: nothing changed. The owner accepts its items or closes it."], [FROM_MAINTAIN, "A maintain run's plan: nothing changed. The owner accepts its items or closes it."], [PLAN_ACCEPTED, 'The owner accepts the plan: its accepted items are filed as issues.']] as const;
// CODEOWNERS file precedence by repository provider: GitHub checks .github/ first; GitLab, Gitea and Forgejo check root and docs/ first.
const CODEOWNERS_BY_PROVIDER: Record<string, readonly string[]> = {
  gitlab: ['CODEOWNERS', 'docs/CODEOWNERS', '.gitlab/CODEOWNERS'],
  gitea: ['CODEOWNERS', 'docs/CODEOWNERS', '.gitea/CODEOWNERS'],
  forgejo: ['CODEOWNERS', 'docs/CODEOWNERS', '.forgejo/CODEOWNERS', '.gitea/CODEOWNERS'],
};
const CODEOWNERS = ['.github/CODEOWNERS', 'CODEOWNERS', 'docs/CODEOWNERS'] as const;

// The code owners' logins of the CODEOWNERS file on the default branch: @login entries, and the members of @org/team entries. A
// team that cannot be read is left out and logged, so its members get no follow-up and no merge.
function ownersOf(repo: string, found: { file: string; text: string } | undefined, poll: Poll): string[] {
  if (!found) return [];
  const { file } = found;
  const { logins, teams } = codeOwners(found.text);
  for (const [org, team] of teams) {
    try { logins.push(...repositoryOf(repo).teamMembers(org, team)); } catch (e) {
      note(poll, `${repo} ${file}`, `team @${org}/${team} left out: ${message(e)}`, 'warn');
    }
  }
  return logins;
}

// Requests the reviews pr needs to merge (wantsReview), once per head: the reviewers watch.mts reviewers picks, the code owners' and
// rules' teams only of the repository's own organization. With nobody but its author to ask it logs why, once per head, and posts nothing.
function requestReviews(repo: string, pr: Pr, codeowners: { text: string } | undefined, poll: Poll) {
  const at = `${repo}#${pr.number}`;
  if (!wantsReview(pr) || poll.reviewsAsked.get(at) === pr.headRefOid) return;
  if (!COMMIT.test(pr.headRefOid)) throw new Error('no head commit');
  // Set first: a request that fails is logged and not repeated on the next poll.
  poll.reviewsAsked.set(at, pr.headRefOid);
  const owner = (repo.split('/')[0] ?? '').toLowerCase();
  const files = repositoryOf(repo).pullRequestFiles(repo, pr.number);
  const coded = changedOwners(codeowners?.text ?? '', files);
  let account: { type: string; id: number } | undefined;
  const ownerAccount = () => (account ??= repositoryOf(repo).ownerAccount(repo));
  // A rules read that fails (a plan without rulesets, say) names no team, as for the signature rule.
  let required: RequiredReviewer[] = [];
  try { required = repositoryOf(repo).requiredReviewers(repo, pr.baseRefName); } catch (e) {
    note(poll, `${at} rules`, `not read, taken as no required reviewers: ${message(e)}`, 'warn');
  }
  // A team that cannot be read is left out and logged, as in ownersOf.
  const ruled = rulesetTeams(required, files).flatMap((id) => {
    try { return [repositoryOf(repo).teamSlug(ownerAccount().id, id)]; } catch (e) {
      note(poll, `${at} team ${id}`, `left out: ${message(e)}`, 'warn');
      return [];
    }
  });
  const teams = [...coded.teams.filter(([org]) => org.toLowerCase() === owner).map(([, team]) => team), ...ruled];
  const requested = repositoryOf(repo).requestedReviewers(repo, pr.number);
  // Reviewed: an approval or change request of this head that stands; a comment, a dismissed review or one of an earlier head leaves its author to ask again.
  const reviewed = repositoryOf(repo).reviewersAt(repo, pr.number, pr.headRefOid);
  // An organization's admins include its owners; a user's repository has its owner alone.
  const fallback = () => ownerAccount().type === 'User' ? [owner] : repositoryOf(repo).admins(repo);
  const r = reviewers(pr, { owners: { logins: coded.logins, teams }, fallback, requested, reviewed });
  // Each reviewer's name for the log and its request.
  const asks: [string, { users: string[]; teams: string[] }][] = [...r.users.map((u): [string, { users: string[]; teams: string[] }] => [u, { users: [u], teams: [] }]), ...r.teams.map((t): [string, { users: string[]; teams: string[] }] => [`@${owner}/${t}`, { users: [], teams: [t] }])];
  if (asks.length) {
    const ask = (who: { users: string[]; teams: string[] }) => repositoryOf(repo).requestReviewers(repo, pr.number, who);
    // GitHub refuses the whole request for one reviewer it refuses (no access, say): then each goes on its own.
    let asked = asks.map(([name]) => name);
    const refused: string[] = [];
    try { ask({ users: r.users, teams: r.teams }); } catch {
      asked = [];
      for (const [name, who] of asks) try { ask(who); asked.push(name); } catch (e) { refused.push(`${name} (${message(e)})`); }
    }
    note(poll, `${at} reviews`, `at ${pr.headRefOid.slice(0, 7)}${asked.length ? ` review requested from ${asked.join(', ')}` : ''}${refused.length ? `; refused: ${refused.join(', ')}` : ''}`);
  } else if (r.none) {
    note(poll, `${at} reviews`, `no review requested at ${pr.headRefOid.slice(0, 7)}: nobody but the author to ask`);
  }
}

// waiting: the workers that wait for an answer, by pull request; aside: the jobs set aside past the wait limit (setAside), by their key
// (live), which hold their pull request or branch but no slot; merging: the repositories with a running conflict follow-up, which
// holds every other there, so two do not merge the base into overlapping files at once; redWaits: the repositories whose red default
// branch's fix found no room this poll, which holds every start after it (admitted); starts: the starts the repositories' reads queued,
// at: the log key of each; committed: the priority each repository's committed cedarloom.json sets, read before its starts are queued; unguarded: for
// each repository whose config this poll read, by its name in lower case, why no worker starts there (unguarded), null where each provider is guarded; started: the starts of this poll per agent, which
// routed() divides each agent's urgency by.
// handled: the open pull requests this cycle did not skip or merge, or failed to read, which the change probe reads
// (events.mts).
// Per repository in pulls.json: when it was polled and, when its config was read, the fields cedarloom todo reads of it.
type PolledEntry = { polled: string; merge?: boolean; sensitivePaths?: string[]; ownerAsk?: OwnerAsk | null };
type PolledRepo = PolledEntry & { repo: string; prs: Pr[] };
// caps: the owner's caps this poll read (caps.mts). begun: when this poll began. pulls: each repository read this poll, for pulls.json.
type Poll = Memory & { begun: number; cfg: Config; jobs: Job[]; caps: Caps; takes: Takes | null; appBot: string | null | undefined; running: Set<string>; waiting: Map<string, Job>; aside: Map<string, Job>; merging: Set<string>; redWaits: Set<string>; starts: Queuing[]; hostWaits: Set<string>; committed: Map<string, Priority | null>; unguarded: Map<string, string | null>; queued: Map<string, Queued[]>; started: Partial<Record<WorkerAgent, number>>; handled: Pull[]; pulls: Map<string, PolledRepo> };

const withBot = (trusted: string[], bot: string | null | undefined) => (bot ? [...trusted, bot] : trusted);

const APP_BOT_TTL = 60 * 60_000;
const APP_BOT_RETRY = 5 * 60_000;
// Resolves and caches the configured GitHub App's canonical <slug>[bot] login from GET /app (user config only), refreshed hourly.
// Null without an App. Fails closed (undefined, which counts as no bot) on any error so no bot login is ever guessed from pull request
// or issue metadata, and a check that would end for good on a missing login can wait for the next poll. A failed refresh keeps the
// login GET /app gave for the same App and key, and a failed lookup is tried again after APP_BOT_RETRY, not on every poll.
function resolveAppBot(memory: Memory): string | null | undefined {
  let app: ReturnType<typeof configuredApp>;
  try { app = configuredApp(process.env); } catch (e) {
    delete memory.appBotCache;
    delete memory.appBotRetry;
    note(memory, 'github app bot login', `not read: ${message(e)}`, 'warn');
    return undefined;
  }
  if (!app) {
    delete memory.appBotCache;
    delete memory.appBotRetry;
    memory.seen.delete('github app bot login');
    return null;
  }
  const key = `${app.client}\0${process.env['GH_HOST'] || 'github.com'}\0${JSON.stringify(app.key)}`;
  const cached = memory.appBotCache?.key === key ? memory.appBotCache : undefined;
  if (cached && Date.now() - cached.at < APP_BOT_TTL) return cached.login;
  if (memory.appBotRetry?.key === key && Date.now() - memory.appBotRetry.at < APP_BOT_RETRY) return cached?.login;
  try {
    const login = appBotLogin(app, process.env);
    memory.appBotCache = { key, login, at: Date.now() };
    delete memory.appBotRetry;
    memory.seen.delete('github app bot login');
    return login;
  } catch (e) {
    if (!cached) delete memory.appBotCache;
    memory.appBotRetry = { key, at: Date.now() };
    note(memory, 'github app bot login', `not read: ${message(e)}${cached ? `, the last one (${cached.login}) kept` : ''}`, 'warn');
    return cached?.login;
  }
}
// An issue the owner's queue starts this poll, as pollIssues reads an issue, with the position of its queue entry.
type Queued = { number: number; title: string; labels: { name: string }[]; createdAt: string; updatedAt: string; body: string; queued: number };
// A start for startAll: tier, age and queued as order.mts reads them; at, its log key; number and title, of its issue or pull request
// (a red fix's owner issue, an alert), for order.json; run starts it, or tells hold why it is held, or with notHeld null why it did not
// start without being held.
type Queuing = Start & { repo: string; at: string; number?: number; title: string; run: (hold: (why: string, notHeld?: null) => void) => void };
// A start in a repository whose providers the guard does not cover (unguarded) is held with that reason.
const queue = (poll: Poll, s: Omit<Queuing, 'priority' | 'tier' | 'age' | 'run'> & { tier?: number; age?: string }, run: Queuing['run']) => {
  const open = poll.unguarded.get(s.repo.toLowerCase()) ?? null;
  poll.starts.push({ tier: 0, age: '', ...s, priority: priorityOf(poll.cfg.watch, s.repo, poll.committed.get(s.repo.toLowerCase())), run: open === null ? run : (hold) => hold(open) });
};
// A row of order.json; source: where a start came from, a ready issue's from the owner's queue or the ready label.
const row = ({ start: s, held }: { start: Queuing; held: string | null }) => ({ class: s.work, source: s.work !== 'ready' ? s.work : s.queued === undefined ? 'label' : 'queue', repo: s.repo, number: s.number ?? null, title: s.title, priority: s.priority, held });

// Starts what the poll queued in the one start order (order.mts) across all repositories: each start checks its room as it comes, so
// one earlier in the order takes a free slot first, and a held one logs once per reason the start before it in the order, which it waits
// behind. After a rate limit, or while the GitHub budget is kept, the rest wait for the next poll, as a start reads GitHub; a ready issue's read is due again then. Writes
// the order with each start's hold to order.json.
function startAll(poll: Poll) {
  let before: string | undefined;
  const ran = startInOrder(poll.starts, (s) => {
    let held: string | null = null, failed: string | null = null;
    let kind: Hold | null = s.work === 'red' ? 'merges' : 'start';
    if (budget.paused()) {
      if (s.work === 'ready') poll.issuesRead.delete(s.queued === undefined ? s.repo.toLowerCase() : QUEUE_READ);
      held = `held: GitHub calls paused ${budget.why()}, it waits for the next poll`;
    } else try { s.run((why, notHeld) => { held = why; if (notHeld === null) kind = null; }); } catch (e) { failed = message(e); note(poll, s.at, failed, 'error'); }
    if (held && poll.seen.get(s.at) !== held) log(`${s.at}: ${held}${before ? `, behind ${before}` : ''}`, 'info', kind);
    // An issue's first hold in this watcher run starts its queued phase (tasks.mts takes the first); its claim clears seen.
    if (held && s.work === 'ready' && s.number !== undefined && !poll.seen.has(s.at)) record({ event: 'queued', at: new Date().toISOString(), repo: s.repo, issue: s.number, pr: null }, s.at);
    if (held) poll.seen.set(s.at, held);
    before = s.at;
    return held ?? failed;
  });
  try { writeJson(ORDER, ran.map(row)); } catch (e) { note(poll, 'order', `not written: ${message(e)}`, 'error'); }
}
// A line is logged when it changes, so a wait does not fill the log every poll.
const note = (poll: Pick<Memory, 'seen'>, at: string, line: string, level: Level = 'info', hold: Hold | null = null) => { if (poll.seen.get(at) !== line) log(`${at}: ${line}`, level, hold); poll.seen.set(at, line); };
// A line that says what is held.
const noteHeld = (poll: Pick<Memory, 'seen'>, at: string, line: string, hold: Hold = 'start', level: Level = 'info') => note(poll, at, line, level, hold);
const key = (repo: string, n: number) => `${repo.toLowerCase()}#${n}`;
// A fix worker without a pull request yet counts under its branch, so no follow-up starts beside it once it opens one.
const branchKey = (repo: string, branch: string) => `${repo.toLowerCase()}@${branch}`;
const live = (job: Job) => (job.pr === undefined ? branchKey(job.repo, job.branch) : key(job.repo, job.pr));
// Each repository's use, by its name in lower case: its workers (the cap's slots), and of them those starting, without a pull request
// yet, which count as open: a slot under a branch that no open pull request has as its head, a scheduled run's apart, which opens none.
// While its repository has no read (scoped), a slot under a pull request counts as starting too, as nothing else counts that pull
// request as open. only: the slots counted, by their key (live).
function usage(poll: Poll, only: (k: string) => boolean = () => true): Map<string, { workers: number; starting: number }> {
  const runs = new Set(poll.jobs.filter((j) => j.schedule !== undefined).map(live));
  const use = new Map<string, { workers: number; starting: number }>();
  const add = (repo: string, starting: boolean) => {
    const u = use.get(repo) ?? { workers: 0, starting: 0 };
    u.workers += 1;
    if (starting) u.starting += 1;
    use.set(repo, u);
  };
  for (const k of poll.running) {
    if (!only(k)) continue;
    const [, repo = '', by, rest = ''] = /^([^#@]*)([#@])(.*)$/.exec(k) ?? [];
    add(repo, by === '@' ? !runs.has(k) && !poll.scoped.get(repo)?.heads.includes(rest) : !poll.scoped.has(repo));
  }
  return use;
}

// repo's areas that set a limit, each a scope that counts the workers and the workers' open pull requests whose files fall in it: a
// pull request's changed files, a running build worker's the files its issue names. named: only the areas of a ready issue's files.
function areaScopes(poll: Poll, repo: string, named?: string[]): (Scope & { area: string })[] {
  const own = poll.scoped.get(repo.toLowerCase())?.limits ?? limitsOf(poll.cfg.watch, repo, poll.committed.get(repo.toLowerCase())).repo;
  const areas = areasOf(poll.cfg.watch, repo);
  const mine = named && inAreas(named, areas);
  const changed = (k: string) => poll.prFiles.get(k)?.files ?? poll.jobs.find((j) => live(j) === k)?.files ?? [];
  return areas.filter((a) => Object.keys(a.limits).length && (!mine || mine.includes(a.name))).map((a) => {
    const holds = (k: string) => inAreas(changed(k), areas).includes(a.name);
    const u = usage(poll, holds).get(repo.toLowerCase()) ?? { workers: 0, starting: 0 };
    const open = (poll.scoped.get(repo.toLowerCase())?.mine ?? []).filter((pr) => !pr.labels.some((l) => l.name.toLowerCase() === NEEDS_OWNER) && holds(key(repo, pr.number))).length;
    return { area: a.name, name: `area ${a.name}`, ...(a.limits.maxWorkers === undefined ? {} : { maxWorkers: a.limits.maxWorkers }), maxOpenPullRequests: a.limits.maxOpenPullRequests ?? own.maxOpenPullRequests, ...u, open };
  });
}

// repo's scopes, each with its limits and use: the host, its owner and itself; with named, a ready issue's files, also their areas
// that set a limit (areaScopes).
function scopesOf(poll: Poll, repo: string, use = usage(poll), named?: string[]): Scope[] {
  const owner = repo.split('/')[0] ?? '';
  const of = (match: (k: string) => boolean) => {
    const u = { workers: 0, starting: 0, open: 0 };
    for (const [k, n] of use) if (match(k)) { u.workers += n.workers; u.starting += n.starting; }
    for (const [k, s] of poll.scoped) if (match(k)) u.open += s.mine.filter((pr) => !pr.labels.some((l) => l.name.toLowerCase() === NEEDS_OWNER)).length;
    return u;
  };
  const limits = limitsOf(poll.cfg.watch, repo, poll.committed.get(repo.toLowerCase()));
  return [
    { name: 'host', maxOpenPullRequests: poll.cfg.maxOpenPullRequests, ...of(() => true) },
    { name: `owner ${owner}`, ...limits.owner, ...of((k) => k.startsWith(`${owner.toLowerCase()}/`)) },
    { name: `repo ${repo}`, ...(poll.scoped.get(repo.toLowerCase())?.limits ?? limits.repo), ...of((k) => k === repo.toLowerCase()) },
    ...(named ? areaScopes(poll, repo, named) : []),
  ];
}
// The limit that holds one more start in repo, or null while there is room; open: the start counts toward maxOpenPullRequests and
// maxNeedsOwner, the host's open pull requests of the watcher's workers labelled needs-owner; named: a ready issue's files, whose areas'
// limits hold it too.
const scopeHeld = (poll: Poll, repo: string, open: boolean, named?: string[]) => {
  const owned = open ? [...poll.scoped.values()].reduce((n, s) => n + s.mine.filter((pr) => pr.labels.some((l) => l.name.toLowerCase() === NEEDS_OWNER)).length, 0) : 0;
  if (open && owned >= poll.cfg.maxNeedsOwner) return `maxNeedsOwner ${poll.cfg.maxNeedsOwner} (${owned} wait for the owner)`;
  const r = scopeRoom(scopesOf(poll, repo, usage(poll), named), open);
  return r.room < 1 ? r.by : null;
};
// Each scope's use against its limits, for `status`: the host, and each owner and repository with a worker or an open pull request.
function scopesNow(poll: Poll): Scope[] {
  const use = usage(poll);
  const names = new Map([...poll.scoped].map(([k, s]) => [k, s.repo]));
  for (const k of use.keys()) if (!names.has(k)) names.set(k, k);
  const all = new Map<string, Scope>();
  for (const repo of names.values()) for (const s of scopesOf(poll, repo, use)) if (!all.has(s.name.toLowerCase())) all.set(s.name.toLowerCase(), s);
  return [...all.values()].filter((s) => s.name === 'host' || s.workers || s.open);
}

// The default branch's name, null for a repository with no commits, which GitHub gives no default branch ref.
export function defaultBranch(ref: { name: string } | null | undefined): string | null {
  if (!ref) return null;
  if (!BRANCH.test(ref.name)) throw new Error('the default branch has no plain name');
  return ref.name;
}

// The lines logged for committed keys this plugin version ignores: once per repository and keys in a watcher process, which runs one
// plugin version (`cedarloom update` restarts it).
const ignoredLogged = new Set<string>();
// The experimental provider lines this watcher process logged, once each: a repository and its experimental providers.
const experimentalLogged = new Set<string>();
const VERSION = (JSON.parse(readFileSync(fileURLToPath(new URL('../package.json', import.meta.url)), 'utf8')) as { version: string }).version;

// The default branch, its newest commit (defaultHead), its newest commits (history, newest first; bot: an app's), its CODEOWNERS file, and the config with the cedarloom.json the default branch holds, never a pull request's
// or a clone's; null for a repository with no commits. No clone is needed. Keys that cedarloom.json holds and this version does not
// know are ignored and logged.
function repoConfig(repo: string) {
  const codeownersPaths = CODEOWNERS_BY_PROVIDER[namesOf(repo).repository] ?? CODEOWNERS;
  const files = ['cedarloom.json', ...codeownersPaths];
  const found = repositoryOf(repo).defaultBranch(repo, files);
  const base = defaultBranch(found);
  if (found === null || base === null) return null;
  const target = found.head;
  const head = target === null ? null : { oid: target.oid, ...ownState(repo, target.oid, target.state) };
  const defaultHead: DefaultHead | null = head && { oid: head.oid, state: head.state };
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
  const cfg = loader(committed === undefined ? ['--repo', repo] : ['--repository', '-', '--repo', repo], committed);
  providerNames.set(repo.toLowerCase(), cfg.providers);
  const keys = cfg.ignored.join(', ');
  const line = `${repo}: cedarloom.json on ${base} has keys plugin ${VERSION} does not know, ignored: ${keys.length > 300 ? `${keys.slice(0, 300)}...` : keys}; a newer version's setting needs a plugin update, a stale key its removal`;
  if (cfg.ignored.length && !ignoredLogged.has(line)) { log(line, 'warn'); ignoredLogged.add(line); }
  const history = target?.history ?? [];
  return { base, defaultHead, pushOnly: head ? head.pushOnly : [], history, codeowners, cfg };
}

// The clone of repo: the path of its watch entry, else the watcher's own under CLONES (in lower case: macOS joins names that differ in case
// only), made when missing unless make is false. The watcher's own is `git init` with origin set to the https URL: the provider and the
// merge in code fetch the refs they need, and a killed watcher leaves no half-fetched clone, only one without origin, which the next
// call completes. Its origin must name repo.
const cloneDir = (repo: string, path: string | undefined) => path ?? join(CLONES, ...repo.toLowerCase().split('/'));
function cloneOf(repo: string, path: string | undefined, make?: true): string;
function cloneOf(repo: string, path: string | undefined, make: false): string | undefined;
function cloneOf(repo: string, path: string | undefined, make = true): string | undefined {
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
  if (origin.toLowerCase() !== repo.toLowerCase()) throw new Error(`the clone's origin is ${origin}, not ${repo}`);
  return dir;
}

// Each repository with a watch entry, by its name in lower case: its name as the entry spells it and the entry's path. An owner's
// repositories go first, so a watch.repos entry of the same name wins.
const watchEntries = (watch: Config['watch']) => new Map([...Object.values(watch.owners).flatMap((o) => Object.entries(o.repos ?? {})), ...Object.entries(watch.repos)]
  .map(([repo, entry]): [string, [string, string | undefined]] => [repo.toLowerCase(), [repo, entry.path]]));

// The repositories to poll, each with the path of its entry or none: each watch.owners login's repositories (watchable), listed at
// start and then hourly, and every repository with an entry, under its owner or in watch.repos, whose path wins; of them those
// enabledOf keeps. An owner whose listing fails keeps its last one and is listed again next poll.
function watched(cfg: Config, memory: Memory): [string, string | undefined][] {
  let listed = false;
  // A switched-off owner is not listed: its repositories with enabled true have their entries.
  const owners = Object.keys(cfg.watch.owners).filter((o) => cfg.watch.owners[o]?.enabled !== false);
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
  for (const owner of owners) for (const repo of watchable(owner, memory.discovered.get(owner.toLowerCase())?.listed ?? [])) if (enabledOf(cfg.watch, repo)) all.set(repo.toLowerCase(), [repo, undefined]);
  if (listed) log(`watching ${all.size} repositories of ${owners.join(', ')}${all.size > MANY ? `: more than ${MANY}, each costs GitHub API calls every poll (docs/watcher/config.md#limits)` : ''}`);
  for (const [lower, [repo, path]] of watchEntries(cfg.watch)) if (enabledOf(cfg.watch, repo)) all.set(lower, [repo, path]);
  return [...all.values()];
}

// Reads repo and queues each start it finds (queue), which startAll starts once every repository is read.
function pollRepo(repo: string, path: string | undefined, poll: Poll) {
  // By this poll's count of them (readHeads): none costs no call, and a list of the count plus 10 one GraphQL point up to 49 asked, where 100 cost three
  // (GitHub prices a list by the number it asks for). A list the count leaves full, or one without a count, is read up to 200.
  const list = (limit: number): Pr[] => repositoryOf(repo).openPullRequestList(repo, limit);
  const count = poll.open?.get(repo.toLowerCase());
  const limit = count === undefined ? 200 : Math.min(200, count + 10);
  // The list the count query brought (readHeads), where it holds all of them.
  const listed = poll.lists?.get(repo.toLowerCase());
  let prs = count === 0 ? [] : listed && listed.prs.length < listed.asked ? listed.prs : list(limit);
  if (count && limit < 200 && prs.length === limit) prs = list(200);
  // shortcut: the newest 200 open pull requests only; page through gh api once a watched repository has more.
  if (prs.length === 200) note(poll, `${repo} pull requests`, 'only the newest 200 open pull requests are watched', 'warn');
  // Oldest first: the conflicts an owner's merge leaves are resolved in pull request order.
  prs.sort((a, b) => a.number - b.number);
  // Only the pull requests the watcher's workers opened count toward maxOpenPullRequests: one a job of jobs.json other than a follow-up
  // opened, by its number or, before it is linked, its branch, and one on the branch of a worker that runs.
  const worker = (pr: Pick<Pr, 'number' | 'headRefName' | 'isCrossRepository'>) => !pr.isCrossRepository
    && (poll.jobs.some((j) => j.repo.toLowerCase() === repo.toLowerCase() && !j.followUp && (j.pr === undefined ? j.branch === pr.headRefName : j.pr === pr.number)) || poll.running.has(branchKey(repo, pr.headRefName)));
  // A full list may leave out some of the workers' own: the watcher's (and its configured GitHub App bot's) are read on their own, up to
  // 1000, the highest maxOpenPullRequests (MAX_OPEN in config.mts), each as the list's object where it has one, so a label this poll
  // changes on it counts.
  const earlyAppBot = namesOf(repo).repository === 'github' ? poll.appBot ?? null : null;
  const appSlug = earlyAppBot?.endsWith('[bot]') ? earlyAppBot.slice(0, -5) : null;
  const ownOpen = () => {
    const by = [
      ...repositoryOf(repo).pullRequests(repo, { state: 'open', author: '@me', limit: 1000 }),
      ...(appSlug ? repositoryOf(repo).pullRequests(repo, { state: 'open', author: `app/${appSlug}`, limit: 1000 }) : []),
    ];
    const seen = new Set<number>();
    return by.filter((o) => !seen.has(o.number) && (seen.add(o.number), true)).map((o) => prs.find((pr) => pr.number === o.number) ?? o);
  };
  const listedMine = (prs.length < 200 ? prs : ownOpen()).filter(worker);
  // A full list while the App bot login is unread leaves out the App's own: those the last count held stay counted until it is read.
  const kept = prs.length === 200 && namesOf(repo).repository === 'github' && poll.appBot === undefined
    ? (poll.scoped.get(repo.toLowerCase())?.mine ?? []).filter((pr) => !listedMine.some((c) => c.number === pr.number))
    : [];
  const mine = [...listedMine, ...kept];
  // Its limits stay those of its last config read until the next one.
  const scoped = {
    repo,
    mine,
    heads: prs.filter((pr) => !pr.isCrossRepository).map((pr) => pr.headRefName),
    limits: poll.scoped.get(repo.toLowerCase())?.limits ?? limitsOf(poll.cfg.watch, repo, poll.committed.get(repo.toLowerCase())).repo,
  };
  poll.scoped.set(repo.toLowerCase(), scoped);
  // Before the config read, so a refused config frees the jobs of merged and closed pull requests too.
  retireClosed(repo, prs, poll);
  const alertsDue = Date.now() - (poll.alerted.get(repo.toLowerCase()) ?? 0) >= ALERT_POLL;
  // `poll` reads the ready issues at once; the next read is 10 minutes after it.
  const issuesDue = poll.asked || Date.now() - (poll.issuesRead.get(repo.toLowerCase()) ?? 0) >= ALERT_POLL;
  // Set before the config read, so a repository whose config fails or has alerts off reads it for alerts once per alert period only.
  if (alertsDue) poll.alerted.set(repo.toLowerCase(), Date.now());
  if (issuesDue) poll.issuesRead.set(repo.toLowerCase(), Date.now());
  // A repository with no open pull request, no alert or ready issue read due and a default branch not red at its last read needs no
  // config this poll: nothing below reads it.
  const queued = poll.queued.get(repo.toLowerCase()) ?? [];
  const configRead = prs.length > 0 || alertsDue || issuesDue || poll.red.has(repo.toLowerCase()) || queued.length > 0;
  const read = configRead ? repoConfig(repo) : { base: '', defaultHead: null, pushOnly: [], history: [], codeowners: undefined, cfg: { ...poll.cfg, alerts: false } };
  // Logged once per watcher run: the polls between config reads succeed and would clear a noted line.
  if (!read) {
    if (!poll.empty.has(repo.toLowerCase())) log(`${repo}: no commits yet, skipped`);
    poll.empty.add(repo.toLowerCase());
    poll.pulls.set(repo.toLowerCase(), { repo, polled: new Date().toISOString(), prs: [] });
    return;
  }
  const { base, defaultHead, pushOnly, history, codeowners, cfg } = read;
  poll.committed.set(repo.toLowerCase(), cfg.priority);
  // Only a config this poll read names the local layer's providers; without one, continueLimited reads them itself.
  if (configRead) poll.unguarded.set(repo.toLowerCase(), unguarded(cfg.providers));
  const marked = `${repo}: experimental providers, untested against a live account: ${cfg.experimental.map((c) => `${c} ${cfg.providers[c]}`).join(', ')}`;
  if (configRead && cfg.experimental.length && !experimentalLogged.has(marked)) { log(marked, 'warn'); experimentalLogged.add(marked); }
  if (cfg.limits) scoped.limits = cfg.limits;
  // Made or checked only once a worker starts or a merge lists its files.
  let dir: string | undefined;
  const clone = () => (dir ??= cloneOf(repo, path));
  // The labels exist before the watcher first sets them or a session looks for cl:session; --force makes it a no-op for a label that exists.
  if (!poll.labelled.has(repo.toLowerCase())) {
    for (const [name, description] of LABELS) trackerOf(repo).createLabel(repo, { name, description, color: 'ededed' }, true);
    // The label of an accepted plan item that is no ready spec, and UNCAPPED, without --force, so an owner's color and description stay.
    for (const [name, description] of [[PLAN, 'CedarLoom may read and plan the issue and ask on it; it does not start work.'], [UNCAPPED, 'Lifts the usage caps of this task when a writer adds it']] as const) {
      try { trackerOf(repo).createLabel(repo, { name, description, color: 'ededed' }); } catch (e) {
        if (!/already exists/.test(String((e as { stderr?: string }).stderr ?? ''))) throw e;
      }
    }
    poll.labelled.add(repo.toLowerCase());
  }
  const writes = writers((login) => repositoryOf(repo).permission(repo, login));
  // Follow-ups and merges only for the watcher's login, its configured GitHub App's bot (on GitHub repositories), a trustedAuthors login or a code owner (watch.mts outsider).
  const owners = prs.length ? ownersOf(repo, codeowners, poll) : [];
  const repoBot = cfg.providers.repository === 'github' ? poll.appBot ?? null : null;
  const mergers = [poll.self ?? '', ...(repoBot ? [repoBot] : []), ...cfg.trustedAuthors, ...owners];
  const paused = isPaused(cfg, repo);
  // A red default branch holds every merge but its fixes' (decide), and gets one fix worker per red commit (fixRed), first in the start
  // order. A fix job of the commit in jobs.json, or its entry in red, keeps it to one, also across a restart.
  const red = defaultHead && isRed(defaultHead) ? defaultHead.oid : null;
  if (configRead) markRed(poll.red, repo, defaultHead);
  // A failed push-only run on the newest commit holds no merge and gets no fix worker: it is one owner step (cedarloom todo), said
  // until a read of the newest commit finds none; a read that failed (pushOnly null) changes nothing.
  const pushAt = `${repo} ${base} push-only`;
  const checksPage = defaultHead && repositoryOf(repo).webUrl(repo, { kind: 'checks', sha: defaultHead.oid });
  if (configRead && pushOnly?.length) note(poll, pushAt, `failed at ${defaultHead?.oid.slice(0, 7)}, merges go on: ${pushOnly.map((p) => `${p.workflow} ${p.url || checksPage}`).join(', ')}`, 'warn', 'owner');
  else if (configRead && pushOnly && poll.seen.has(pushAt)) {
    note(poll, pushAt, `none failed at ${defaultHead?.oid.slice(0, 7)}`);
    poll.seen.delete(pushAt);
  }
  // Read with the ready issues: readHeads already dropped a turned-green branch from red, so the turn itself is not seen here.
  if (issuesDue && defaultHead?.state === 'SUCCESS') {
    try {
      closeRed(repo, `${repo} ${base}`, defaultHead.oid);
      poll.seen.delete(`${repo} ${base} red issues`);
    } catch (e) { note(poll, `${repo} ${base} red issues`, `not closed: ${message(e)}`, 'warn'); }
  }
  // A default branch no longer red ends its merges hold (cedarloom overview), also while GitHub's state stays red for a push-only run.
  if (configRead && red === null && defaultHead && notes.get(`${repo} ${base}`.toLowerCase())?.hold === 'merges') note(poll, `${repo} ${base}`, `not red at ${defaultHead.oid.slice(0, 7)}, merges go on`);
  const ofRepo = (j: Job) => j.repo.toLowerCase() === repo.toLowerCase();
  let adoptedRed: number | null = null;
  if (red !== null && !poll.red.get(repo.toLowerCase())?.fixed && !poll.jobs.some((j) => ofRepo(j) && j.red === red)) {
    try { adoptedRed = fixRed(repo, base, red, clone, cfg.models.build, paused, prs, owners, poll); } catch (e) { noteHeld(poll, `${repo} ${base}`, `red at ${red.slice(0, 7)}, merges held, fix not started: ${message(e)}`, 'merges', 'error'); }
  }
  // The repository's red fix jobs: their branches merge past a red default branch (decide) only while it is red, and each one's pull
  // request that merges at bypass is recorded as a red fix, red or not by then: its worker took no needs-owner for a critical fix.
  const redJobs = poll.jobs.filter((j) => ofRepo(j) && j.red !== undefined);
  const redFixes = red === null ? [] : redJobs.map((j) => j.branch);

  // Each base branch's signature rule, read once per poll and only for a pull request that GitHub blocks or a follow-up.
  const signed = new Map<string, boolean>();
  const signs = (branch: string) => {
    // A rules read that fails (a plan without rulesets, say) counts as no signature rule, so it holds no other decision.
    if (!signed.has(branch)) {
      try { signed.set(branch, signedOnly(repo, branch)); } catch (e) {
        signed.set(branch, false);
        note(poll, `${repo} ${branch} rules`, `not read, taken as no signature rule: ${message(e)}`, 'warn');
      }
    }
    return signed.get(branch) === true;
  };
  // A label set frees the pull request's open slot for this poll's starts (scoped); a failed call keeps it.
  const ownerTakes = (pr: Pr, reason: string, step: OwnerStep = 'needs-owner') => { ownerLabel(repo, pr.number, reason, null, step); pr.labels = [...pr.labels, { name: NEEDS_OWNER }]; };
  // The clone's worktrees and the working folders of this machine's processes, read once a cl:session pull request needs them.
  let worktrees: Worktree[] | undefined;
  let folders: string[] | undefined;
  let unread = false;
  const seenAt = (pr: Pr): number | undefined => {
    const k = key(repo, pr.number);
    if (!pr.labels.some((l) => l.name.toLowerCase() === SESSION) || pr.isCrossRepository) { poll.sessionSeen.delete(k); return undefined; }
    // A failed read holds a label whose worktree the watcher has seen, and leaves the others to the sessionHours rule.
    if (unread) return poll.sessionSeen.has(k) ? Date.now() : undefined;
    try {
      const all = (worktrees ??= worktreesOf(repo, path));
      const dir = all.find((w) => w.branch === pr.headRefName && MATCHABLE.test(w.dir))?.dir;
      if (dir === undefined) { poll.sessionSeen.delete(k); return undefined; }
      folders ??= cwds();
      // A folder belongs to the innermost worktree that holds it, as an agent worktree inside the clone's own.
      const owner = (f: string) => all.filter((w) => f === w.dir || f.startsWith(w.dir + sep)).reduce((a, w) => w.dir.length > a.length ? w.dir : a, '');
      if (!poll.sessionSeen.has(k) || folders.some((f) => owner(f) === dir)) poll.sessionSeen.set(k, Date.now());
      poll.seen.delete(`${repo} session worktrees`);
      return poll.sessionSeen.get(k);
    } catch (e) {
      unread = true;
      note(poll, `${repo} session worktrees`, `not read: ${message(e)}`, 'warn');
      return poll.sessionSeen.has(k) ? Date.now() : undefined;
    }
  };
  // Whether a merge of this repository ran this poll, which moved the base; mergedNumbers leaves merged pull requests out of pulls.json.
  let merged = false;
  const mergedNumbers = new Set<number>();
  for (const pr of prs) {
    // After a rate limit the rest of this poll leaves GitHub alone: the next poll reads the repository again.
    if (budget.paused()) throw new Error(`GitHub calls paused ${budget.why()}, the rest of this repository waits for the next poll`);
    const at = `${repo}#${pr.number}`;
    try {
      // A job set aside past the wait limit holds the pull request as a worker would, one set aside while it waited for an answer as a
      // waiting one: only the follow-up a reply starts goes on, in its worktree (cappedRun), and that one needs a slot.
      const aside = poll.aside.get(key(repo, pr.number)) ?? poll.aside.get(branchKey(repo, pr.headRefName));
      // A person's take holds the pull request until its release (`release`), as a worker would: cl:session stays too.
      const taken = prTaken(poll, repo, pr.number, pr.headRefName);
      const running = taken || poll.running.has(key(repo, pr.number)) || poll.running.has(branchKey(repo, pr.headRefName)) || aside !== undefined;
      const waiting = poll.waiting.get(key(repo, pr.number));
      const waits = waiting !== undefined || (aside !== undefined && !aside.limited);
      // A cl:session its session left behind: the comment first, so a failed removal posts it again only once the pull request is quiet again.
      const seen = seenAt(pr);
      if (staleSession(pr, { running, waiting: waits, mergers, hours: cfg.sessionHours, now: Date.now(), seen })) {
        comment(repo, pr.number, releaseComment(cfg.sessionHours, seen !== undefined));
        dropLabel(repo, pr.number, SESSION);
        pr.labels = pr.labels.filter((l) => l.name.toLowerCase() !== SESSION);
        poll.sessionSeen.delete(key(repo, pr.number));
        log(`${at}: ${SESSION} removed, no worker on it and quiet for ${seen === undefined ? `${cfg.sessionHours} hours` : `${WORKTREE_MINUTES} minutes, no process in its worktree`}`);
      }
      const quiet = poll.unanswered.get(at);
      // The newest worker on it stopped past its usage cap, and the owner's cap of its task now differs from the one it passed (decide).
      const newest = poll.jobs.findLast((j) => ofRepo(j) && j.pr === pr.number);
      const owner = newest?.handled && newest.capped !== undefined ? capOf(poll.caps, newest, poll.jobs) : null;
      const capRaised = owner !== null && newest?.capped !== undefined && applied(owner, newest.caps ?? {}, onOf(cfg.caps))[newest.capped.metric] !== newest.capped.cap;
      // At bypass, the newest follow-up that carried trusted text ran out of time and took the default (decide): its start head's date.
      const redo = cfg.ownerAsk === 'bypass' && newest?.head !== undefined && newest?.handled === true && newest.outOfTime === true && newest.requested === true && !pr.labels.some((l) => l.name.toLowerCase() === NEEDS_OWNER);
      const state = JSON.stringify([capRaised, redo, pr.updatedAt, pr.mergeable, pr.mergeStateStatus, pr.reviewDecision, pr.checks, defaultHead?.oid, cfg.resumeOnReply, cfg.trustedAuthors, cfg.reviewBots, cfg.flow.followUps, running, waits, repoBot]);
      const skipped = (taken ? `taken: \`cedarloom release ${at}\` hands it back` : null) ?? held(pr, running, waits, cfg.resumeOnReply, mergers) ?? (quiet?.state === state ? quiet.reason : null);
      let d: Decision;
      let all: Text[] = [];
      if (skipped) {
        d = { action: 'skip', reason: skipped };
        // Populate run-heads.json for skipped non-fork pull requests that cedarloom todo may read (release-please, needs-owner, outsiders),
        // without changing pr.checks.
        if (!pr.isCrossRepository && !pr.labels.some((l) => l.name.toLowerCase() === SESSION) && (!pr.isDraft || pr.labels.some((l) => l.name.toLowerCase() === NEEDS_OWNER))) own(repo, pr.checks);
      } else {
        if (!COMMIT.test(pr.headRefOid)) throw new Error('no head commit');
        // The list holds the first 100 checks only, commitChecks all of them. Keep pr.checks as read for pulls.json so a transient
        // run-head lookup failure never persists a synthetic pending check there.
        const judged: Pr = { ...pr, checks: own(repo, pr.checks.length < 100 ? pr.checks : repositoryOf(repo).commitChecks(repo, pr.headRefOid)) };
        all = texts(repo, pr.number);
        const trust: Trust = { writes, trustedAuthors: cfg.trustedAuthors, reviewBots: cfg.reviewBots.logins };
        const headDate = commitDate(repo, pr.headRefOid);
        const started = redo && newest?.head !== undefined ? commitDate(repo, newest.head) : undefined;
        // The label events, oldest first: when cl:session was last removed, and when needs-owner was last added and removed.
        const last = labelTimes(repo, pr.number);
        const needsOwner = { labelled: last('labeled', NEEDS_OWNER), unlabelled: last('unlabeled', NEEDS_OWNER) };
        const unsigned = () => signs(pr.baseRefName) && unverified(repo, pr.number);
        // Once per job that names an issue, before any merge: a failed check throws and holds the pull request until the next poll. So
        // does a bot's pull request while the App bot login is not read this poll: it may be the App's, which would merge without its
        // closing reference or lose the check for good.
        const job = poll.jobs.find((j) => ofRepo(j) && j.pr === pr.number && j.issue !== undefined && !j.closesIssue);
        if (job?.issue !== undefined) {
          if (cfg.providers.repository === 'github' && poll.appBot === undefined && authorLogin(pr.author?.login).endsWith('[bot]')) throw new NextPoll('closing reference not checked: the GitHub App bot login was not read this poll');
          const added = closeLine(repo, pr.number, job.issue, poll.self ?? '', repoBot);
          job.closesIssue = true;
          if (added) log(`${at}: ${added}`);
        }
        // The build job of the pull request, whose issue names its risk class.
        const built = poll.jobs.find((j) => ofRepo(j) && j.pr === pr.number && j.issue !== undefined && !j.followUp);
        d = decide(judged, { threads: () => reviewThreads(repo, pr.number), fixBots: () => fixesBots(cfg.reviewBots.fix, builtCritical(poll.jobs, repo, pr), () => (built?.issue === undefined ? null : trackerOf(repo).issue(repo, built.issue)?.body ?? null), () => repositoryOf(repo).pullRequest(repo, pr.number).body), unsigned, texts: all, trust, headDate, sessionEnd: sessionEnd(all, poll.self ?? '', last('labeled', SESSION), last('unlabeled', SESSION), last('unlabeled', SESSION, last('labeled', SESSION))), running, waiting: waits, needsOwner, resume: cfg.resumeOnReply, merge: cfg.merge, paused, defaultBranch: base, defaultHead, redFixes, adoptedRed, self: poll.self ?? '', appBot: repoBot, codeOwners: owners, capRaised, redo: started, ownerAsk: cfg.ownerAsk ?? 'strict', followUps: cfg.flow.followUps, ...(newest?.takenAt !== undefined && newest.released !== undefined ? { taken: { from: newest.takenAt, to: newest.released } } : {}) });
      }
      // null: the start order logs it (startAll).
      let line: string | null = `${d.action}: ${'reason' in d ? d.reason : d.reasons.join('; ')}`;
      const wait = greenWait(poll.green.get(at), pr.headRefOid, Date.now());
      // A conflict alone is merged in code first, so only a real conflict takes a worker; a merge that fails (a moved head, a refused
      // push or signature) leaves it to the worker too.
      let pushed: string | null = null;
      let conflicts: string[] = [];
      if (d.action === 'follow-up' && 'conflict' in d) {
        try {
          const merged = mergeBase(clone(), pr, signs(pr.baseRefName));
          if (typeof merged === 'string') pushed = merged;
          else conflicts = merged;
        } catch (e) { note(poll, `${at} merge`, `${pr.baseRefName} not merged in code: ${message(e)}`, 'warn'); }
      }
      if (pushed !== null && d.action === 'follow-up') {
        // The comment counts it as the conflict follow-up at this head of the default branch, as decide reads one.
        counted(repo, pr.number, countLine(d, [], pushed), true);
        line = `conflict follow-up: merged ${pr.baseRefName} in code and pushed ${pushed}, no worker`;
      } else if (d.action === 'follow-up') {
        const f = d;
        // Runs that cannot be read (a token without Actions access, say) leave the worker without logs.
        let runs: WorkflowRun[] = [];
        // Logs are read here only where a rerun can follow (CI red alone), else once the worker starts.
        if (f.failed.length) try {
          runs = failedRuns(repo, newestRuns(repo, pr.headRefOid));
          if (f.reasons.length === 1) runs = rerunLogs(repo, runs);
        } catch (e) { note(poll, `${at} runs`, `not read: ${message(e)}`, 'warn'); }
        // A rerun GitHub refuses (a startup failure from a broken workflow file, say) leaves the follow-up to a worker.
        const reran = rerunAll(repo, reruns(f, runs), poll, at);
        if (reran.length) {
          counted(repo, pr.number, countLine(f, reran.map((r) => r.name)));
          line = `follow-up${'n' in f ? ` ${f.n}` : ''}: reran ${reran.map((r) => `${r.name} (${r.id})`).join(', ')}, no worker`;
        } else {
          line = null;
          queue(poll, { repo, work: 'follow-up', at, number: pr.number, title: pr.title, age: pr.createdAt }, (hold) => {
            // A critical fix waits for the owner (needs-owner), so a follow-up there is critical work; a reply lifts a label its question set.
            // A follow-up on a pull request a critical build worker opened is critical work too.
            const room = admitted(poll, { build: cfg.models.build, ...((!f.resume && pr.labels.some((l) => l.name.toLowerCase() === NEEDS_OWNER)) || builtCritical(poll.jobs, repo, pr) ? { critical: true } : {}) });
            const merges = conflicted(f.reasons);
            if (merges && poll.merging.has(repo.toLowerCase())) return hold(`follow-up held: a conflict follow-up runs in ${repo}`);
            // A resume swaps the worker that waits on this pull request for a new one, so it adds no worker to any scope.
            const why = !room.fits ? room.line : f.resume && waiting ? null : scopeHeld(poll, repo, false);
            if (why) {
              // The owner sees on the pull request why its review threads stay open, once per head.
              const said = heldThreads(f, pr.headRefOid, all, poll.self ?? '');
              if (said) comment(repo, pr.number, said);
              return hold(`follow-up held: ${why}`);
            }
            // A reply to a question: the worker that still waits for its answer goes, and so does the label.
            if (f.resume) {
              if (waiting) { provider(waiting.sessionProvider, 'stop', waiting.job); endWaits(waiting, Date.now(), 'owner'); }
              ownerLift(repo, pr.number);
              pr.labels = pr.labels.filter((l) => l.name.toLowerCase() !== NEEDS_OWNER);
            }
            // A conflict in generated files alone goes to a regenerate job; one that does not start leaves it to the worker.
            let regenerating: Job | null = null;
            if (merges) {
              try { regenerating = startRegenerate(repo, clone(), pr, f, cfg, poll, base, signs(pr.baseRefName)); } catch (e) { note(poll, `${at} regenerate`, `not started, a worker resolves the conflict: ${message(e)}`, 'warn'); }
            }
            if (!regenerating) startFollowUp(repo, clone(), pr, { ...f, signed: signs(pr.baseRefName), logs: failedLogs(withLogs(repo, runs)), facts: factsOf(cfg, room) }, room, poll);
            poll.running.add(key(repo, pr.number));
            if (merges) poll.merging.add(repo.toLowerCase());
            note(poll, at, regenerating ? `conflict follow-up: regenerate job ${regenerating.job} started for ${regenerating.regenerate?.files.join(', ')}, no worker` : startedLine(f, conflicts));
          });
        }
      } else if (d.action === 'needs-owner') {
        if (d.comment) comment(repo, pr.number, d.comment);
        ownerTakes(pr, `${d.action}: ${d.reason}`);
      } else if ('took' in d && d.comment) {
        // ownerAsk bypass leaves it open: why, once per head.
        const said = d.comment;
        defaulted({ repo, n: pr.number, ask: 'bypass', ...d.took }, () => comment(repo, pr.number, said));
      } else if (d.action === 'lift') {
        ownerLift(repo, pr.number);
        pr.labels = pr.labels.filter((l) => l.name.toLowerCase() !== NEEDS_OWNER);
      } else if (d.action === 'merge' && !wait.merges) {
        line = 'wait: green, merges once its head was first seen 3 minutes ago';
      } else if (d.action === 'merge' && merged) {
        line = 'wait: green, a merge of this repository ran this poll, judged against its base on the next poll';
      } else if (d.action === 'merge') {
        const tip = baseTipOf(repo, base);
        // The poll judged the default branch's state (red or not) and its config at defaultHead: a base that moved since waits.
        if (tip !== defaultHead?.oid) throw new NextPoll(`not merged: ${base} moved to ${tip.slice(0, 7)} since this poll read it, judged on the next poll`);
        // A base that requires a merge queue: the same checks of what lands, then an enqueue in place of the merge. A queued pull
        // request waits, and so does one while another is queued, which the queue would build it on, untested by those checks; a head
        // the watcher enqueued that is back (the queue or a person took it out) is not enqueued again: the owner looks. The base is
        // merged into a head behind it first, as for a merge: GitHub's test merge, which the file checks judge, is exact only at the tip.
        const { required: queue, queued, entries } = repositoryOf(repo).mergeQueue(repo, pr.number);
        const enqueued = (poll.enqueued ??= new Map());
        // A head behind the tip gets it merged in and merges on a later poll, once green; a conflict waits for GitHub to report it.
        // shortcut: GitHub reports such a conflict only once it makes a new test merge; start the conflict follow-up here if one waits long.
        const again = queue && enqueued.get(at) === pr.headRefOid;
        const ahead = queue && !queued && entries > 0;
        const pushed = queued || ahead || again || holdsTip(clone(), pr, tip) ? undefined : mergeBase(clone(), pr, signs(pr.baseRefName));
        if (queued) line = `wait: in the merge queue of ${base}`;
        else if (ahead) line = `wait: ${entries} pull request(s) in the merge queue of ${base}, enqueued once it is empty`;
        else if (again) {
          line = `not queued again, labelled ${NEEDS_OWNER}: ${pr.headRefOid.slice(0, 7)} left the merge queue of ${base} unmerged`;
          ownerTakes(pr, line);
        } else if (pushed !== undefined) {
          line = Array.isArray(pushed) ? `wait: ${base} moved to ${tip.slice(0, 7)}, and merging it in conflicts in ${pushed.join(', ')}: the conflict follow-up takes it once GitHub reports it`
            : `wait: ${base} moved to ${tip.slice(0, 7)}, merged it in as ${pushed.slice(0, 7)}, merges once that head is green`;
        } else {
          const landed = landedFiles(repo, pr, tip);
          const links = typeof landed === 'string' ? landed : baseLinks(repo, tip);
          const files = typeof links === 'string' ? links : landed;
          const hold = mergeHold(files, typeof links === 'string' ? [] : links, cfg.sensitivePaths, cfg.ownerAsk ?? 'strict');
          // The fix of a red default branch keeps its own rule (a critical one goes to the owner below bypass): no grade holds the branch red.
          const red = d.fix === true || redJobs.some((j) => j.pr === pr.number);
          const graded = hold.owner === null && d.fix !== true ? mergeGrade(repo, pr, poll.jobs, poll.self ?? '', repoBot) : null;
          const why = graded ? `merge grade ${graded.grade}${graded.reasons.length ? ` (${graded.reasons.join('; ')})` : ''}` : '';
          if (hold.owner !== null) {
            line = `not merged, labelled ${NEEDS_OWNER}: ${hold.owner}`;
            ownerTakes(pr, line, 'owner merge');
          } else if (graded?.grade === 'high' && cfg.ownerAsk !== 'bypass') {
            // The comment first, once per head: one that fails leaves the label off, so the next poll posts it.
            if (!lastPost(all, poll.self ?? '', `${GRADE_HIGH} ${pr.headRefOid}:`)) comment(repo, pr.number, gradeComment(pr.headRefOid, graded));
            line = `not merged, labelled ${NEEDS_OWNER}: ${why}`;
            ownerTakes(pr, line, 'owner merge');
          } else if (graded?.grade === 'medium' && !inHours(cfg.mergeHours, new Date())) {
            line = `wait: ${why}, merges within mergeHours ${cfg.mergeHours}`;
          } else {
            const taken = [hold.taken, graded?.grade === 'high' ? why : null].filter((s) => s !== null).join('; ') || null;
            // Set first: a merge can land and the read after it fail.
            merged = true;
            line = merge(repo, pr.number, pr.headRefOid, base, queue);
            // Queued, the merge is the queue's: what is said after a merge is said now; the pull request stays open until it lands.
            const entered = line.startsWith('queued ');
            if (entered) enqueued.set(at, pr.headRefOid);
            if (line.startsWith('merged ')) {
              mergedNumbers.add(pr.number);
              scoped.mine = scoped.mine.filter((p) => p !== pr);
            }
            if (line.startsWith('merged ') || entered) {
              if (graded?.grade === 'medium') line += `; ${why}`;
              // At bypass, the sensitive paths, weakened tests and high grade it merged past, said after the merge, so a merge that fails says nothing.
              if (taken !== null) {
                line += `; ownerAsk bypass took the merge past ${taken}`;
                bypassMerged({ repo, n: pr.number, kind: 'merge', ask: 'bypass', reason: taken }, `${BYPASS} the merge instead of asking: ${taken}. Review it yourself.`, (e) => note(poll, `${at} bypass comment`, `not posted: ${message(e)}`, 'warn'));
              }
              // At bypass the fix of a red default branch merges, a critical one too: recorded whatever its worker wrote.
              if (red && cfg.ownerAsk === 'bypass') {
                line += '; ownerAsk bypass took the merge of the red fix';
                bypassMerged({ repo, n: pr.number, kind: 'red fix', ask: 'bypass', reason: `the fix of red ${base}, critical or not` }, `${BYPASS} the merge of this fix of red \`${base}\` instead of asking: at \`ownerAsk\` bypass a critical fix gets no \`${NEEDS_OWNER}\`. Review it yourself.`, (e) => note(poll, `${at} bypass comment`, `not posted: ${message(e)}`, 'warn'));
              }
            }
          }
        }
      }
      keep(poll.green, at, wait.green);
      if (d.action !== 'skip' && !line?.startsWith('merged ')) poll.handled.push({ repo, number: pr.number });
      if (d.action === 'skip' && pr.labels.some((l) => l.name.toLowerCase() === NEEDS_OWNER)) poll.unanswered.set(at, { state, reason: d.reason });
      else poll.unanswered.delete(at);
      if (line !== null) note(poll, at, line);
    } catch (e) {
      // The change probe keeps reading the pull request.
      poll.handled.push({ repo, number: pr.number });
      note(poll, at, message(e), 'error');
      // A rate limit pauses the budget, which the next poll waits out.
      if (!(e instanceof NextPoll) && !budget.paused()) ownerStep('step failed', repo, pr.number);
    }
    if (!paused) try { requestReviews(repo, pr, codeowners, poll); } catch (e) { note(poll, `${at} reviews`, message(e), 'warn'); }
  }
  poll.pulls.set(repo.toLowerCase(), {
    repo,
    polled: new Date().toISOString(),
    ...(configRead ? { merge: cfg.merge, sensitivePaths: cfg.sensitivePaths, ownerAsk: cfg.ownerAsk } : {}),
    prs: prs.filter((pr) => !mergedNumbers.has(pr.number)),
  });

  // Security alerts and ready issues, every 10 minutes: on the first poll at least that long after the last read; ready issues also on `poll`.
  // The owner's queued issues on every poll, with readyIssues on or off; the labelled ones when their read is due.
  const labelled = cfg.readyIssues.enabled && issuesDue;
  if ((labelled || queued.length) && paused) noteHeld(poll, `${repo} ready issues`, `held: ${PAUSED}`);
  else if (labelled || queued.length) {
    try { pollIssues(repo, clone, base, defaultHead?.oid, prs, cfg, writes, poll, queued, labelled); } catch (e) { note(poll, `${repo} ready issues`, message(e), 'error'); }
  } else if (configRead && !cfg.readyIssues.enabled) poll.readyWaits.delete(repo.toLowerCase());
  // Accepted plans, with the ready issues' read.
  if (issuesDue && paused) note(poll, `${repo} plans`, `held: ${PAUSED}`);
  else if (issuesDue) try { pollPlans(repo, cfg); } catch (e) { note(poll, `${repo} plans`, message(e), 'error'); }
  // Reverts of recent merges, with the ready issues' read.
  if (issuesDue) try { pollReverts(repo, clone, base); } catch (e) { note(poll, `${repo} reverts`, message(e), 'warn'); }
  // Scheduled runs, on each poll that read the config.
  if (configRead) {
    try { pollSchedules(repo, clone, base, defaultHead?.oid, history, cfg, poll); } catch (e) { note(poll, `${repo} scheduled runs`, message(e), 'error'); }
    try { pollAnalyze(repo, clone, base, cfg, poll); } catch (e) { note(poll, `${repo} analyze run`, message(e), 'error'); }
  }
  // Failed scheduled and deploy runs on the default branch, every 10 minutes, with alerts on or off and in a paused repository too.
  if (alertsDue) try { pollWorkflows(repo, base, poll); } catch (e) { note(poll, `${repo} workflow runs`, message(e), 'error'); }
  if (cfg.alerts && alertsDue) pollAlerts(repo, clone, base, prs, cfg.models.build, poll, paused);
}

// Each open plan of repo with the owner's PLAN_ACCEPTED label (plan.mts acceptPlan): its accepted items filed as issues, labelled
// readyIssues.label where readyIssues is on and the item passes the ready check, else cl:plan; then the plan closes. Each is logged.
function pollPlans(repo: string, cfg: Config) {
  for (const n of acceptedPlans(repo, budget)) {
    try {
      const r = acceptPlan({ repo, n, gh: budget, readyLabel: cfg.readyIssues.enabled ? cfg.readyIssues.label : null, trustedAuthors: cfg.trustedAuthors });
      if ('refused' in r) { log(`${repo}#${n}: plan not run, told on the plan: ${r.refused}`, 'warn'); continue; }
      log(`${repo}#${n}: plan accepted: ${r.filed.length ? `filed ${r.filed.map((f) => `item ${f.n} as #${f.issue}`).join(', ')}` : 'no item accepted'}${r.dropped.length ? `; dropped ${r.dropped.join(', ')}` : ''}`);
    } catch (e) { log(`${repo}#${n}: plan not run: ${message(e)}`, 'error'); }
  }
}

// The reverted events (tasks.mts reverts) of repo's tasks merged in the last REVERT_DAYS days that tasks.jsonl does not mark reverted yet,
// appended: the default branch base is fetched into the clone and its commits since the oldest such merge read, only while one waits.
function pollReverts(repo: string, clone: () => string, base: string) {
  if (!BRANCH.test(base)) return;
  const since = new Date(Date.now() - REVERT_DAYS * 24 * HOUR).toISOString();
  const events = readTasks(TASKS).filter((e) => e.repo.toLowerCase() === repo.toLowerCase());
  const marked = new Set(events.flatMap((e) => (e.event === 'reverted' ? [e.merge] : [])));
  const merged = events.filter((e): e is Extract<Event, { event: 'closed' }> & { mergeCommit: string } => e.event === 'closed' && e.state === 'merged' && typeof e.mergeCommit === 'string' && e.at >= since && !marked.has(e.mergeCommit));
  if (!merged.length) return;
  const git = hookFreeGit(clone());
  git('fetch', '--quiet', 'origin', `+refs/heads/${base}:refs/remotes/origin/${base}`);
  const oldest = merged.map((e) => e.at).sort()[0]!;
  const commits = git('log', '-z', '--format=%H%x1f%cI%x1f%s%x1f%b', `--since=${oldest}`, `refs/remotes/origin/${base}`).split('\0').filter(Boolean).map((c) => {
    const [oid = '', at = '', subject = '', body = ''] = c.split('\x1f');
    return { oid: oid.trim(), at, subject, body };
  });
  // A merge commit missing from the clone has no subject to match; its `This reverts commit` line still counts.
  const subject = (oid: string) => { try { return git('log', '-1', '--format=%s', oid).trim(); } catch { return ''; } };
  for (const e of reverts(merged.map((closed) => ({ closed, subject: subject(closed.mergeCommit) })), commits)) {
    record(e, `${repo}#${e.pr}`);
    log(`${repo}#${e.pr}: reverted by ${e.commit.slice(0, 7)}`);
  }
}

// The closed event of pull request n of repo (tasks.mts closing): its times, the Actions runs of its commits on its branch, its texts and
// its label events.
function closeTask(repo: string, n: number, issue: number | null): Event {
  const pr = repositoryOf(repo).pullRequest(repo, n);
  const oids = new Set(repositoryOf(repo).pullRequestCommits(repo, n));
  // Runs that cannot be read (a token without Actions access, Actions off) leave the task without CI rounds, logged.
  let runs: CiRun[] = [];
  if (BRANCH.test(pr.headRefName)) {
    try { runs = repositoryOf(repo).branchRuns(repo, pr.headRefName).filter((r) => oids.has(r.headSha)); } catch (e) {
      log(`${repo}#${n}: runs not read, its task has no CI rounds: ${message(e)}`, 'warn');
    }
  }
  return closing({ repo, issue, pr: n, state: pr.mergedAt ? 'merged' : 'closed', mergeCommit: pr.mergedAt ? pr.mergeCommit : null, opened: pr.createdAt, at: pr.mergedAt ?? pr.closedAt ?? '', runs, texts: texts(repo, n), labels: labelEvents(repo, n) });
}

// Merged or closed: each job of a pull request of repo that prs (its open ones) no longer lists is stopped if it runs or waits and
// goes through the provider's cleanup (worktree, job folder, containers), and its review request is forgotten. A build worker and a
// job that waits after its usage limit get their pull request by their branch first (prOf).
// The provider refuses a worktree with work only this machine holds: the job stays, logged, for the next poll and the daily cleanup,
// which salvages that work daysKept days after the close.
function retireClosed(repo: string, prs: Pick<Pr, 'number' | 'headRefName' | 'isCrossRepository'>[], poll: Poll) {
  const ofRepo = (j: Job) => j.repo.toLowerCase() === repo.toLowerCase();
  const open = new Set(prs.map((pr) => pr.number));
  // A fork's pull request on the same branch name is not the worker's.
  const heads = new Set(prs.filter((pr) => !pr.isCrossRepository).map((pr) => pr.headRefName));
  for (const at of poll.reviewsAsked.keys()) if (at.startsWith(`${repo}#`) && !open.has(Number(at.slice(repo.length + 1)))) poll.reviewsAsked.delete(at);
  for (const at of poll.enqueued?.keys() ?? []) if (at.startsWith(`${repo}#`) && !open.has(Number(at.slice(repo.length + 1)))) poll.enqueued?.delete(at);
  // A worker that ended was linked at its end; one that runs or waits only here, while no open pull request has its branch.
  const linked = new Set<Job>();
  for (const job of poll.jobs.filter((j) => ofRepo(j) && !j.handled && (j.ready !== undefined || j.limited) && j.pr === undefined && !heads.has(j.branch))) {
    try { if (prOf(job)) linked.add(job); } catch (e) { note(poll, `${repo} ${job.branch} worker ${job.job}`, `pull request not read: ${message(e)}`, 'warn'); }
  }
  for (const job of poll.jobs.filter((j): j is Job & { pr: number } => j.pr !== undefined && ofRepo(j) && !open.has(j.pr))) {
    // A person took it: no stop, closed event or cleanup until the release.
    if (prTaken(poll, repo, job.pr, job.branch)) continue;
    try {
      const { state } = repositoryOf(repo).pullRequest(repo, job.pr);
      if (state === 'OPEN') continue;
      // The task's events first, so its jobs leave jobs.json only once they are written; a failed read or write keeps them for the next poll.
      const same = poll.jobs.filter((j) => ofRepo(j) && j.pr === job.pr);
      if (!same.some((j) => j.closed)) {
        task(closeTask(repo, job.pr, same.find((j) => j.issue !== undefined)?.issue ?? null));
        for (const j of same) j.closed = true;
      }
      // A worker linked above still holds its branch's slot; a stopped worker frees its slots for the starts later in this poll. A handled
      // job holds none: a running follow-up on the same pull request holds that key.
      const taken = job.handled ? [] : [key(repo, job.pr), ...(linked.has(job) ? [branchKey(repo, job.branch)] : [])].filter((k) => poll.running.has(k));
      if (taken.length) { provider(job.sessionProvider, 'stop', job.job); delete job.paused; endWaits(job, Date.now()); for (const k of taken) poll.running.delete(k); }
      // A build worker decides its issue here, also after its end was handled: a pull request closed unmerged leaves it unfinished.
      settle(job, `The pull request #${job.pr} of the CedarLoom worker for this issue ${state === 'MERGED' ? 'merged' : 'closed'} without closing it`);
      ended(job, job.handled ? null : 'stopped', { status: 'stopped', result: null, reason: `its pull request ${state.toLowerCase()} while it ran` }, true);
      const out = provider(job.sessionProvider, 'cleanup', job.job) as Cleaned;
      if (out.removed) poll.jobs.splice(poll.jobs.indexOf(job), 1);
      note(poll, `${repo}#${job.pr} worker ${job.job}`, `${state.toLowerCase()}, ${cleaned(out)}`);
    } catch (e) {
      if (job.handled && job.count === undefined && missingJob(e)) {
        poll.jobs.splice(poll.jobs.indexOf(job), 1);
        note(poll, `${repo}#${job.pr} worker ${job.job}`, 'state gone, removed from jobs.json');
      } else {
        note(poll, `${repo}#${job.pr} worker ${job.job}`, `cleanup failed: ${message(e)}`, 'warn');
      }
    }
  }
}

// Where readyIssues is on: one build worker per open issue with its label that a person with write access marked ready, no open
// issue blocks and no item of its Starts after line holds (ready.mts pick), as many as the cap and the scopes' limits allow. Each picked issue is queued in the start order (startAll), which starts its worker or holds it. The brief holds only the
// issue text whose author trusted (ready.mts workerBrief), and an issue whose body's author is not trusted starts nothing. An issue is
// claimed once its worker runs: the label off, cl:session on, and jobs.json holds it. A read held for room makes the next poll read
// ready issues again, so a slot that frees goes to them before a scheduled run.
// cfg: the repository's config, whose readyIssues.label, models.build and config facts it reads, and whose trustedAuthors, with
// writes (write access), decide whose issue text counts (precheck.mjs trusts); queued: the issues the owner's queue starts here,
// which need no label; labelled: the labelled ones are read too.
function pollIssues(repo: string, clone: () => string, base: string, head: string | undefined, prs: Pr[], cfg: Config, writes: (login: string | undefined) => boolean, poll: Poll, queued: Queued[], labelled: boolean) {
  const { readyIssues: { label: ready }, trustedAuthors, models: { build } } = cfg;
  const at = `${repo} ready issues`;
  // Set again below while a pickable issue waits, true once one waits for the host limit, false for a limit of its scope only; such
  // an issue is read again on the next poll.
  const waiting = (host: boolean) => { if (host || !poll.readyWaits.has(repo.toLowerCase())) poll.readyWaits.set(repo.toLowerCase(), host); };
  poll.readyWaits.delete(repo.toLowerCase());
  // Without --force, so an owner's color and description stay.
  const labelKey = `${repo.toLowerCase()} ${ready.toLowerCase()}`;
  if (labelled && !poll.readyLabelled.has(labelKey)) {
    for (const [name, description] of [[ready, 'Ready for a CedarLoom worker'], ...PRIORITIES]) try { trackerOf(repo).createLabel(repo, { name, description, color: 'ededed' }); } catch (e) {
      if (!/already exists/.test(String((e as { stderr?: string }).stderr ?? ''))) throw e;
    }
    poll.readyLabelled.add(labelKey);
  }
  const listed = labelled ? trackerOf(repo).list(repo, { state: 'open', label: ready, limit: 100 }) : [];
  // shortcut: the newest 100 ready issues only; page through gh api once a repository keeps more ready.
  // An issue a build worker of jobs.json holds is not read again, also one whose claim was not labelled.
  const taken = new Set(poll.jobs.filter((j) => j.ready !== undefined && !j.handled && j.repo.toLowerCase() === repo.toLowerCase()).map((j) => j.issue));
  const issues: (Omit<Queued, 'queued'> & { queued?: number })[] = [...queued, ...listed.filter((i) => !queued.some((q) => q.number === i.number))].filter((i) => !taken.has(i.number));
  const free = (i: (typeof issues)[number]) => !i.labels.some((l) => [SESSION, NEEDS_OWNER].includes(l.name.toLowerCase()));
  // A labelled read into ready.json (a queue-only read lists no labelled issue), without the issues a worker took; blockers null
  // where it read none (a held issue, or no room). An unreadable file is this file's own cache, so it starts over.
  // shortcut: a repository whose ready issues are no longer read keeps its last entry, with its read time; drop it when that misleads.
  const board = (blockersOf: (i: (typeof issues)[number]) => string[] | null, started: number[] = []) => {
    if (!labelled) return;
    let kept: unknown = {};
    try { kept = readJson(READY, {}); } catch { /* starts over */ }
    if (!kept || typeof kept !== 'object' || Array.isArray(kept)) kept = {};
    const others = kept as Record<string, unknown>;
    const entry = { repo, read: new Date().toISOString(), issues: issues.filter((i) => !started.includes(i.number)).map((i) => ({ number: i.number, title: i.title, priority: priority(i.labels), size: size(i.body), blockers: blockersOf(i) })) };
    try { writeJson(READY, { ...others, [repo.toLowerCase()]: entry }); } catch (e) { note(poll, 'ready', `not written: ${message(e)}`, 'error'); }
  };
  board(() => null);
  if (!issues.length) return note(poll, at, 'none');
  const first = issues.find(free);
  if (!first) return noteHeld(poll, at, `${issues.length} held`);
  // An issue as a ready start of the start order; waits: one held at this read, with why.
  const startOf = (i: (typeof issues)[number], t: number) => ({ repo, work: 'ready' as const, at: `${repo}#${i.number}`, number: i.number, title: i.title, tier: t, age: i.createdAt, ...(i.queued === undefined ? {} : { queued: i.queued }) });
  const waits = (i: (typeof issues)[number], t: number, why: string) => queue(poll, startOf(i, t), (hold) => hold(`not picked: ${why}`));
  const unread = (why: string) => { for (const i of issues.filter(free)) waits(i, tier(i), why); };
  // Each issue takes a slot. A start needs room for one worker: without it now, there is none later in this poll. Every build candidate
  // counts, a size's included: each issue's start checks its own.
  const cap = admitted(poll, { build: { ...build, candidates: [...build.candidates, ...(build.sized ?? [])] } });
  const room = cap.limit - poll.running.size;
  if (room < 1) {
    poll.issuesRead.delete(repo.toLowerCase());
    if (queued.length) poll.issuesRead.delete(QUEUE_READ);
    unread('it waits for room under the worker cap');
    waiting(true);
    return noteHeld(poll, at, `held: ${cap.line}`);
  }
  // The limits per scope hold each issue as its turn comes, once every repository's pull requests are read.
  const limit = { room, waits: 'room under the worker cap' };
  // Who last added the label, from the timeline, read again only once the issue changed.
  const labeler = (n: number, updatedAt: string) => {
    const at = `${key(repo, n)} ${ready.toLowerCase()}`;
    const known = poll.labelers.get(at);
    if (known?.updatedAt === updatedAt) return known.login;
    const login = trackerOf(repo).timeline(repo, n)
      .filter((e) => e.event === 'labeled' && e.label?.toLowerCase() === ready.toLowerCase()).at(-1)?.actor ?? null;
    poll.labelers.set(at, { updatedAt, login });
    return login;
  };
  // The open issues that block it, read on every read: closing a blocker need not change the issue's updatedAt.
  const blockers = (n: number) => openBlockers(repo, n).map((b) => (b.toLowerCase().startsWith(`${repo.toLowerCase()}#`) ? b.slice(repo.length) : b));
  // Where the repository has areas, each issue's files: the paths it names, resolved against the default branch's files (treeOf,
  // ready.mts filesOf); and the open pull requests' files, which count in their areas (areaScopes).
  const areas = areasOf(poll.cfg.watch, repo);
  if (areas.length) readPrFiles(repo, prs, poll);
  const files = areas.length ? filesOf(treeOf(repo, head, base, poll)) : (_named: string[]): string[] => [];
  // A queued issue's blockers were read with the queue: it comes here only once none is open.
  const candidates = issues.map((i) => ({ number: i.number, labels: i.labels, files: files(paths(i.body)), body: i.body, ...(i.queued !== undefined ? { queued: i.queued, labeler: null, blockers: [] } : free(i) ? { labeler: labeler(i.number, i.updatedAt), blockers: blockers(i.number) } : { labeler: null, blockers: [] }) }));
  const blockersRead = (i: (typeof issues)[number]) => (free(i) || i.queued !== undefined ? candidates.find((c) => c.number === i.number)?.blockers ?? null : null);
  board(blockersRead);
  // Each area's room under its own limits now, so an issue held there takes no slot of the worker cap from another area's.
  const areaRoom = areaScopes(poll, repo).map((s) => ({ area: s.area, ...scopeRoom([s], true) }));
  // Whether an issue has the watcher's retry comment (retryOnce), read again only once the issue changed, as a new comment changes it.
  // A failed read holds that issue alone as a retry for this poll, so it neither stops the other issues' starts nor loses an escalation.
  const retried = (i: (typeof issues)[number]) => {
    const at = key(repo, i.number);
    const known = poll.retried.get(at);
    if (known?.updatedAt === i.updatedAt) return known.retry;
    let retry: boolean;
    try {
      retry = trackerOf(repo).comments(repo, i.number, false).some((p) => retryPost(p.author, p.body, poll.self ?? ''));
    } catch (e) {
      log(`${repo}#${i.number}: comments not read, taken as a retry this poll: ${message(e)}`, 'warn');
      return true;
    }
    poll.retried.set(at, { updatedAt: i.updatedAt, retry });
    return retry;
  };
  // A critical issue starts on the build role's first candidate or one within the bench margin, a retried one on the first alone, at
  // no size's model. While none of its candidates has room it waits alone: they take no slot from the other issues and hold neither a leftover run (hostWaits) nor a scheduled run (readyWaits).
  // Only such an issue pick() would start waits so, read again next poll: one held for another reason keeps that reason.
  // An open area keeps Infinity room in this pass so one held issue never hides another in the same area; an already-full area keeps 0.
  const alone = (i: (typeof issues)[number]) => (retried(i) ? 'a retry' : criticalIssue(i.body) ? 'critical work' : null);
  const pullStates = new Map<string, ReturnType<typeof pullState>>();
  const pull = (ref: string) => {
    const k = ref.toLowerCase();
    const known = pullStates.get(k);
    if (known !== undefined) return known;
    const state = pullState(ref);
    pullStates.set(k, state);
    return state;
  };
  const options = { trusted: writes, ...limit, now: Date.now(), pull, areas, areaRoom };
  const criticalRoom = issues.some((i) => free(i) && alone(i) === 'critical work') ? hostRoom(poll, { build, critical: true }) : null;
  const retryRoom = issues.some((i) => free(i) && alone(i) === 'a retry') ? hostRoom(poll, { build, retry: true }) : null;
  const waitsAlone = (i: (typeof issues)[number]) => { const kind = alone(i); return kind !== null && (kind === 'critical work' ? criticalRoom : retryRoom)?.fits === false; };
  const aloneCandidates = criticalRoom?.fits === false || retryRoom?.fits === false
    ? candidates.filter((c) => { const i = issues.find((i) => i.number === c.number); return i !== undefined && free(i) && waitsAlone(i); })
    : [];
  const held = aloneCandidates.length
    ? pick(aloneCandidates, { ...options, room: Infinity, areaRoom: areaRoom.map((a) => ({ ...a, room: a.room < 1 ? 0 : Infinity })) }).picked
    : [];
  for (const i of issues.filter((i) => held.includes(i.number))) {
    poll.issuesRead.delete(i.queued === undefined ? repo.toLowerCase() : QUEUE_READ);
    waits(i, tier(i), `${alone(i)} waits for ${alone(i) === 'critical work' ? 'the first build candidate or one within the bench margin' : 'the first build candidate'}: ${(alone(i) === 'critical work' ? criticalRoom : retryRoom)?.line}`);
  }
  const { picked, skipped } = pick(candidates.filter((c) => !held.includes(c.number)), options);
  const trusted = trusts({ trustedAuthors: withBot(trustedAuthors, cfg.providers.issues === 'github' ? poll.appBot : null) }, writes);
  // A bot's body while the App bot login is unread may be the App's: it waits for the next poll, its labels kept.
  const appPending = (item: Post) => cfg.providers.issues === 'github' && poll.appBot === undefined && authorLogin(item.author).endsWith('[bot]');
  readyComments(repo, issues, skipped.flatMap((s) => (s.problems ? [{ number: s.number, problems: s.problems }] : [])), { labelled, trusted, appPending, ready }, poll);
  for (const { number, reason } of skipped) {
    // An area's room (it waits for room under area ...) holds no scheduled run, which counts in no area: its issue is read again at the next read.
    if (reason === `it waits for ${limit.waits}`) waiting(true);
    const i = issues.find((i) => i.number === number), c = candidates.find((c) => c.number === number);
    if (i && c) waits(i, tier(c), reason);
  }
  if (!picked.length) return note(poll, at, 'none picked');
  note(poll, at, `picked ${picked.map((n) => `#${n}`).join(', ')}`);
  // The issues this poll started a worker for, which leave ready.json.
  const started: number[] = [];
  for (const n of picked) {
    const issue = issues.find((i) => i.number === n);
    const candidate = candidates.find((i) => i.number === n);
    if (!issue || !candidate) continue;
    // Checked as its turn comes: the starts before it in the order took their slots.
    queue(poll, startOf(issue, tier(candidate)), (hold) => {
      // It starts on its size's build candidates, where models.build names some, critical work on the first candidate or one within the
      // bench margin, and a retry (the watcher's retry comment), also of critical work, on the first alone, so a retry runs on another model than the one that
      // failed only where that is the first. A size none of whose candidates can run waits alone: it holds neither a leftover run
      // (hostWaits) nor a scheduled run (readyWaits).
      const sized = size(issue.body);
      const risky = criticalIssue(issue.body);
      const retry = retried(issue);
      const own = risky || retry ? build : buildFor(build, sized);
      if (own !== build && !own.candidates.some((c) => runs(c.agent, poll.cfg.workerPermissionMode) && !poll.refused.has(c.agent))) {
        poll.issuesRead.delete(issue.queued === undefined ? repo.toLowerCase() : QUEUE_READ);
        return hold(`not picked: models.build names no size ${sized} candidate whose agent runs a worker in workerPermissionMode ${poll.cfg.workerPermissionMode} and has not refused one since the watcher started`);
      }
      // Critical work and a retry that find the first candidate taken by an earlier start of this poll wait alone, as held ones do:
      // they hold neither a leftover run (hostWaits, which admitted() adds) nor a scheduled run (readyWaits).
      const first = risky || retry;
      const now = (first ? hostRoom : admitted)(poll, { build: own, ...(risky ? { critical: true } : {}), ...(retry ? { retry: true } : {}) });
      const limit = now.fits ? scopeHeld(poll, repo, true, candidate.files) : null;
      if (!now.fits || limit) {
        // An area's room holds no scheduled run, which counts in no area: its issue is read again at the next read.
        if (!limit?.startsWith('area ')) {
          poll.issuesRead.delete(issue.queued === undefined ? repo.toLowerCase() : QUEUE_READ);
          if (now.fits || !first) waiting(!now.fits);
        }
        return hold(`not picked: it waits for room under ${limit ?? 'the worker cap'}`);
      }
      // Read again as it starts: its text, author and state now, not those of the listing.
      const item = trackerOf(repo).read(repo, n);
      // A transferred issue redirects to its new repository, whose trust this read does not decide.
      if (item.pullRequest || item.number !== n || item.state !== 'OPEN' || item.repo.toLowerCase() !== repo.toLowerCase()) return hold(`not started: it is no longer an open issue of ${repo}`, null);
      // Its labels now: a session that claimed it, the owner who took it or took its label off since the listing holds it.
      const has = item.labels.map((l) => l.name.toLowerCase());
      const claimed = [SESSION, NEEDS_OWNER].find((l) => has.includes(l));
      if (claimed || (issue.queued === undefined && !has.includes(ready.toLowerCase()))) return hold(`not started: ${claimed ? `it has ${claimed}` : `it no longer has ${ready}`}`, null);
      const comments = trackerOf(repo).comments(repo, n, false);
      // A retry continues the branch its retried worker pushed, also after the issue's title or labels changed, while it is there.
      const pushed = retriedBranch(comments, poll.self ?? '', n);
      const kept = pushed !== undefined && headOf({ repo, branch: pushed }) !== null ? pushed : undefined;
      const brief = workerBrief({ repo, number: n, title: item.title, labels: item.labels.map((l) => l.name), base, issue: item, comments, trusted, template: readFileSync(WORKER, 'utf8'), kept, facts: factsOf(cfg, now) });
      if (!brief && appPending(item)) {
        poll.issuesRead.delete(issue.queued === undefined ? repo.toLowerCase() : QUEUE_READ);
        return hold('not started: its body is by a bot, and the GitHub App bot login was not read this poll');
      }
      if (!brief) return hold(`not started: ${bodyToOwner(repo, n, item, ready, issue.queued !== undefined)}`, null);
      // Else the issue's branch, continued where an earlier worker pushed it; a new branch starts from the default branch.
      const fresh = kept === undefined && headOf({ repo, branch: brief.branch }) === null;
      const job = startWorker(clone(), brief.text, { repo, branch: brief.branch, issue: n, ready, files: candidate.files, ...(issue.queued === undefined ? {} : { queued: true }) }, fresh ? base : undefined, now, poll);
      poll.running.add(live(job));
      record({ event: 'claimed', at: job.started, repo, issue: n, pr: null }, `${repo}#${n}`);
      let claim = '';
      try { addLabel(repo, n, SESSION); dropLabel(repo, n, ready); } catch (e) { claim = `; claim not labelled, jobs.json holds it: ${message(e)}`; }
      started.push(n);
      board(blockersRead, started);
      note(poll, `${repo}#${n}`, `build worker ${job.job} started on ${brief.branch}${claim}`);
    });
  }
}

// Not picked again: an issue whose body's author is not trusted goes to the owner, without its text. Gives why, for the log.
function bodyToOwner(repo: string, n: number, item: Post, ready: string, queued: boolean) {
  const by = item.author ?? 'a deleted account';
  // needs-owner first: a failed call keeps the label, so the next poll tries again, and needs-owner alone already holds it.
  toOwner(repo, n, `No CedarLoom worker started for this issue: its body is by ${by}, whose text does not count`, ready, queued, null);
  dropLabel(repo, n, ready);
  return `its body is by ${by}, whose text does not count; labelled ${NEEDS_OWNER}`;
}

// One comment per body version on each issue whose body fails the ready check, its problems fenced: an edited body is checked again on
// the next read. The issue is read as its start reads it, and one whose body's author is not trusted goes to the owner instead, unless
// that author may be the App's bot (appPending): it is read again on the next poll, its labels kept.
// ready-comments.json keeps the versions commented on across restarts; a labelled read drops the issues it no longer lists. A failed
// comment is tried again on the next read; an unreadable file starts over, so each failing issue gets its comment again.
function readyComments(repo: string, issues: { number: number; body: string; queued?: number }[], failing: { number: number; problems: string[] }[], { labelled, trusted, appPending, ready }: { labelled: boolean; trusted: (post: Post) => boolean; appPending: (post: Post) => boolean; ready: string }, poll: Poll) {
  let all: Record<string, Record<string, string>> = {};
  try {
    const kept = readJson<unknown>(READY_COMMENTS, {});
    if (kept && typeof kept === 'object' && !Array.isArray(kept)) all = kept as typeof all;
  } catch { /* starts over */ }
  const mine = Object.fromEntries(Object.entries(all[repo.toLowerCase()] ?? {}).filter(([n]) => !labelled || issues.some((i) => String(i.number) === n)));
  for (const { number, problems } of failing) {
    const issue = issues.find((i) => i.number === number);
    const hash = createHash('sha256').update(issue?.body ?? '').digest('hex');
    if (mine[number] === hash) continue;
    const text = `No CedarLoom worker starts for this issue yet: its body fails the ready check.\n\n${fenced(problems.join('\n'))}\n\nEdit the body to fix them, and the watcher checks it again on its next ready read.`;
    try {
      const item = trackerOf(repo).read(repo, number);
      if (!trusted(item) && appPending(item)) {
        poll.issuesRead.delete(issue?.queued === undefined ? repo.toLowerCase() : QUEUE_READ);
        note(poll, `${key(repo, number)} ready check`, 'not commented: its body is by a bot, and the GitHub App bot login was not read this poll');
        continue;
      }
      if (!trusted(item)) {
        note(poll, `${key(repo, number)} ready check`, bodyToOwner(repo, number, item, ready, issue?.queued !== undefined));
        continue;
      }
      trackerOf(repo).comment(repo, number, agentPost(text));
      mine[number] = hash;
    } catch (e) { note(poll, `${key(repo, number)} ready check`, `comment failed: ${message(e)}`, 'warn'); }
  }
  try { writeJson(READY_COMMENTS, { ...all, [repo.toLowerCase()]: mine }); } catch (e) { note(poll, 'ready comments', `not written: ${message(e)}`, 'error'); }
}

// The files of repo's default branch base at its head commit, read once per head, on each read where the head is unknown: one REST
// call for the whole tree.
// shortcut: GitHub truncates a tree past 100,000 entries; a path an issue names beyond them names no file or a new one.
function treeOf(repo: string, head: string | undefined, base: string, poll: Pick<Poll, 'trees'>): string[] {
  const kept = (poll.trees ??= new Map()).get(repo.toLowerCase());
  if (head !== undefined && kept?.head === head) return kept.files;
  const tracked = repositoryOf(repo).treeFiles(repo, head ?? base);
  if (head !== undefined) poll.trees.set(repo.toLowerCase(), { head, files: tracked });
  return tracked;
}

// The files each open pull request changes, into prFiles: one read per poll for those whose head is not read yet, kept by head.
export function readPrFiles(repo: string, prs: Pick<Pr, 'number' | 'headRefOid'>[], poll: Pick<Poll, 'prFiles'>): void {
  const unread = prs.filter((pr) => poll.prFiles.get(key(repo, pr.number))?.head !== pr.headRefOid);
  if (unread.length) for (const got of repositoryOf(repo).headFiles(repo, unread.map((pr) => pr.number))) poll.prFiles.set(key(repo, got.number), { head: got.head, files: got.files });
  const open = new Set(prs.map((pr) => key(repo, pr.number)));
  for (const k of poll.prFiles.keys()) if (k.startsWith(`${repo.toLowerCase()}#`) && !open.has(k)) poll.prFiles.delete(k);
}

// Each scheduled run that is switched on and whose trigger fires (schedules.mts trigger) starts as one job, on its models or else
// models.build, after the ready issues, as queueRun holds it. schedules.json keeps per run what kept gives, the time its last start or
// skip used up and the default branch's head (head, newest commits in history) at its last start, so a restart starts nothing twice, a
// run switched on waits for its next time and counts merges from then, and a backlog run counts issue changes from its last start. A
// start that fails is logged and counts as that trigger's run.
function pollSchedules(repo: string, clone: () => string, base: string, head: string | undefined, history: { oid: string; bot: boolean }[], cfg: Config, poll: Poll) {
  const stored = readJson<Record<string, unknown>>(SCHEDULES, {});
  const now = Date.now();
  // A value that is no time or commit (a hand edit) counts as never seen.
  const time = (v: unknown) => (typeof v === 'string' && !Number.isNaN(Date.parse(v)) ? Date.parse(v) : undefined);
  const stamp = (t: number | undefined) => (t === undefined ? undefined : new Date(t).toISOString());
  const save = (k: string, value: Kept) => {
    // Read again: other starts wrote schedules.json since this repository's read.
    const all = readJson<Record<string, unknown>>(SCHEDULES, {});
    all[k] = { last: stamp(value.last), slot: stamp(value.slot), head: value.head };
    writeJson(SCHEDULES, all);
  };
  for (const run of Object.keys(RUNS) as Run[]) {
    const at = `${repo} ${run} run`;
    const k = `${repo.toLowerCase()} ${run}`;
    const r = cfg.schedules.runs[run];
    const on = scheduled(cfg.schedules, run);
    const s = stored[k] !== null && typeof stored[k] === 'object' ? stored[k] as Record<string, unknown> : {};
    const was: Kept = { last: time(s['last']), slot: time(s['slot']), head: typeof s['head'] === 'string' && COMMIT.test(s['head']) ? s['head'] : undefined };
    // First seen on, the head is the default branch's; while off, none.
    const keep: Kept = { last: kept({ on, last: was.last, at: r.time.at, now }), slot: was.slot, head: on ? was.head ?? head : undefined };
    if (JSON.stringify(keep) !== JSON.stringify(was)) save(k, keep);
    // Changes count from its last start, those made while it ran too; its own plan issues count as none (issueChange).
    const fired = on ? trigger({ run, r, last: was.last, used: was.slot, merges: mergesSince(history, keep.head), issues: () => issueChanged(repo, was.last ?? 0, poll.self ?? '', cfg.providers.issues === 'github' ? poll.appBot ?? null : null), now }) : null;
    if (!fired) continue;
    if (fired.by === 'skip') {
      save(k, { ...keep, slot: fired.slot });
      note(poll, at, `skipped its time ${new Date(fired.slot).toISOString()}: no merge since its last start${run === 'backlog' ? ', no issue change since its last run' : ''}`);
      continue;
    }
    // A run held by a pause starts once on the first poll after the resume.
    if (isPaused(cfg, repo)) { noteHeld(poll, at, `due, held: ${PAUSED}`); continue; }
    const skill = resolveSkillFile(run);
    if (!skill) {
      const pin = skillsVersion();
      noteHeld(poll, at, `due, held: ${run} skill not found (install ${pin.package}@${pin.version} or ${pin.bundle}@${pin.marketplace})`);
      continue;
    }
    queueRun(poll, { repo, run, at, clone, base, build: r.models ? { candidates: r.models } : cfg.models.build, schedules: cfg.schedules, by: `its ${fired.by} trigger` }, () => {
      save(k, { last: now, slot: fired.slot, head: head ?? keep.head });
      return runBrief({ repo, run, skill });
    });
  }
}

// Queues the start of a scheduled run of repo (pollSchedules, pollAnalyze), after the ready issues: while no pickable ready issue of
// repo waits (readyWaits), no other scheduled run of it runs, no scheduled run of the machine started this poll or less than spacing
// minutes ago, build's Claude candidates have room under the cap, the candidate's usage room is above minRoom (unknown room counts as
// room) and its scope's limits have room. Then mark records the start and gives the brief, or null when the run has nothing to do; a
// start that fails, or a brief that cannot be made, runs again on its next trigger.
function queueRun(poll: Poll, { repo, run, at, clone, base, build, schedules: { minRoom, spacing }, by }: { repo: string; run: Run | 'analyze'; at: string; clone: () => string; base: string; build: Build; schedules: Pick<Schedules, 'minRoom' | 'spacing'>; by: string }, mark: () => string | null) {
  queue(poll, { repo, work: 'scheduled', at, title: `${run} run` }, (hold) => {
    if (poll.readyWaits.has(repo.toLowerCase())) return hold('held: a ready issue waits');
    const other = poll.jobs.find((j) => j.schedule !== undefined && !j.handled && j.repo.toLowerCase() === repo.toLowerCase());
    if (other) return hold(`held: the ${other.schedule} run ${other.job} runs`);
    const spaced = spacingHold(poll.jobs, { spacing, now: Date.now(), begun: poll.begun });
    if (spaced) return hold(spaced);
    const room = admitted(poll, { build, claude: true });
    if (!room.fits) return hold(`held: ${room.line}`);
    if (room.room !== null && room.room <= minRoom) return hold(`held: the usage room of ${room.candidate?.agent} is not above minRoom ${minRoom}%`);
    const limit = scopeHeld(poll, repo, false);
    if (limit) return hold(`held: ${limit}`);
    try {
      const text = mark();
      if (text === null) return note(poll, at, 'nothing to do, not started');
      const job = startWorker(clone(), text, { repo, branch: `cedarloom/${run}`, schedule: run }, base, room, poll);
      poll.running.add(live(job));
      note(poll, at, `started ${job.job} by ${by}`);
    } catch (e) { hold(`not started, runs again on its next trigger: ${message(e)}`, null); }
  });
}

// The weekly analysis (analyze.mts) of ANALYZE_REPO: while monitor.analyze is on, one run on models.analyze's Claude candidates at
// ANALYZE_AT, started as a scheduled run (queueRun). schedules.json keeps its last start under "<repo> analyze", as kept gives it, so
// a switch turned on waits for its next time and a restart starts nothing twice.
function pollAnalyze(repo: string, clone: () => string, base: string, cfg: Config, poll: Poll) {
  const k = `${repo.toLowerCase()} analyze`;
  const on = analyzes(cfg.monitor.analyze, repo);
  // A value that is no time (a hand edit) counts as never seen.
  const stored = readJson<Record<string, { last?: unknown } | null>>(SCHEDULES, {})[k]?.last;
  const was = typeof stored === 'string' ? Date.parse(stored) : NaN;
  const last = Number.isNaN(was) ? undefined : was;
  const now = Date.now();
  const keep = kept({ on, last, at: ANALYZE_AT, now });
  const save = (t: number | undefined) => writeJson(SCHEDULES, { ...readJson<Record<string, unknown>>(SCHEDULES, {}), [k]: { last: t === undefined ? undefined : new Date(t).toISOString() } });
  if (keep !== last) save(keep);
  if (!analyzeDue({ on, repo, last, now })) return;
  const at = `${repo} analyze run`;
  if (isPaused(cfg, repo)) return noteHeld(poll, at, `due, held: ${PAUSED}`);
  queueRun(poll, { repo, run: 'analyze', at, clone, base, build: cfg.models.analyze, schedules: cfg.schedules, by: `its time ${ANALYZE_AT}` }, () => {
    save(now);
    return analysisBrief(repo);
  });
}

// Whether an issue or pull request of repo other than self's or appBot's run plans changed after t (ms), by GitHub's updated time (issueChange).
const issueChanged = (repo: string, t: number, self: string, appBot?: string | null) => issueChange(trackerOf(repo).updatedSince(repo, new Date(t).toISOString(), CHANGE_PAGE), self, appBot);

// The open issues of repo, for skipped(): shortcut: the newest 1000.
const openIssues = (repo: string) => trackerOf(repo).list(repo, { state: 'open', limit: 1000 });
const mishapCauses = () => (JSON.parse(exec(process.execPath, [MISHAP, 'list', '--json'])) as { schema_version: number; causes: Cause[] });

// The analysis's brief (analyzeBrief): mishap.mts list --json and the cause files in the mishap folder, without the causes skipped()
// skips by repo's open issues, and kaizen.mts of the last 7 days, without and with --rows; null when no cause is left.
function analysisBrief(repo: string): string | null {
  const doc = mishapCauses();
  const skip = skipped(doc.causes, openIssues(repo));
  const causes = doc.causes.filter((c) => !skip.has(c.slug));
  if (!causes.length) return null;
  const dir = mishapFolder();
  const files = causes.map((c) => ({ slug: c.slug, text: readFileSync(join(dir, `${c.slug}.md`), 'utf8') }));
  return analyzeBrief({ list: JSON.stringify({ ...doc, causes }, null, 2), files, measures: exec(process.execPath, [KAIZEN]).trim(), rows: exec(process.execPath, [KAIZEN, '--rows']).trim() });
}

// The names a filed draft must not name: the watched repositories and the other repositories of the watched owners (watched() lists
// them, also on the first poll after a restart), the repositories of the last 7 days' jobs, which the brief's rows name, each as owner/repo,
// by its name and by its owner, the owners watch.owners lists and the watcher's login; all but the analysis repository, its name and its owner.
function privateNames(cfg: Config, memory: Memory): string[] {
  memory.self ||= ownRepository().login();
  const listed = watched(cfg, memory).map(([r]) => r);
  const rows = (JSON.parse(exec(process.execPath, [KAIZEN, '--rows'])) as { repo: string | null }[]).flatMap((r) => (r.repo ? [r.repo] : []));
  const repos = [...listed, ...[...memory.discovered.values()].flatMap((d) => d.listed.map((l) => l.nameWithOwner)), ...rows];
  const names = [...repos, ...repos.flatMap((r) => r.split('/')), ...Object.keys(cfg.watch.owners), memory.self, ...(memory.appBotCache ? [memory.appBotCache.login, memory.appBotCache.login.slice(0, -5)] : [])];
  const own = [ANALYZE_REPO, ...ANALYZE_REPO.split('/')].map((n) => n.toLowerCase());
  return [...new Set(names.filter((n) => n && !own.includes(n.toLowerCase())))];
}

// The end of the analysis: each draft of a done run's result that toFile passes, with the causes and open issues read again so a cause
// decided or named during the run is skipped, is filed with the agent line as an issue labelled PLAN for the owner to plan. A run that
// asks, and any other end, files nothing.
function endAnalysis(job: Job, s: Status, cfg: Config, memory: Memory): string {
  const reason = s.result?.question ? `it asks: ${s.result.question.text}` : s.result?.reason || s.reason;
  if (job.stopped || s.status !== 'done' || !s.result || s.result.question) return `no draft filed${reason ? `: ${reason}` : ''}`;
  try {
    const { causes } = mishapCauses();
    const { file, dropped } = toFile(s.result.drafts ?? [], { causes: causes.map((c) => c.slug), skip: skipped(causes, openIssues(job.repo)), private: privateNames(cfg, memory) });
    const lines = file.map((d) => {
      try { return `${d.slug} filed as ${trackerOf(job.repo).create(job.repo, d.title, [PLAN], agentPost(draftBody(d)))}`; } catch (e) { return `${d.slug} not filed: ${message(e)}`; }
    });
    const out = [...lines, ...dropped.map((d) => `${d.slug ?? 'a draft'} not filed: ${d.why}`)];
    return out.length ? out.join('; ') : `no draft${s.result.summary ? `: ${s.result.summary.slice(0, 300)}` : ''}`;
  } catch (e) { return `no draft filed: ${message(e)}`; }
}

// The end of a scheduled run: a done one's drafts go to the owner as its plan issue, or added to its open plan (schedules.mts
// fileRunPlan); a run that files its own plan (no PLANS label) logs its summary's first line. Any other end, and a filing that fails,
// files nothing; the run runs again on its next trigger.
function endRun(job: Job & { schedule: Run }, s: Status): string {
  const summary = s.result?.summary;
  const reason = s.result?.reason || s.reason;
  if (job.stopped || s.status !== 'done' || !summary) return `no plan filed${reason ? `: ${reason}` : ''}`;
  const first = summary.split('\n')[0]!.slice(0, 300);
  if (!PLANS[job.schedule]) return `done, its plan issue is its report: ${first}`;
  try {
    const out = fileRunPlan({ repo: job.repo, run: job.schedule, drafts: s.result?.drafts ?? [], gh: budget, now: new Date() });
    // An added item labels the plan issue needs-owner (plan.mts).
    const plan = out.added.length && out.plan ? repositoryOf(job.repo).parseWebUrl(out.plan) : undefined;
    if (plan?.kind === 'issue') ownerStep('needs-owner', job.repo, plan.number);
    else if (out.added.length) log(`${job.repo}: the plan ${escaped(out.plan ?? '')} names no issue, so no owner step is noticed`, 'warn');
    const filed = out.added.length ? `items ${out.added.map((i) => i.n).join(', ')} filed in the plan ${out.plan}` : 'no new item';
    return [first, filed, ...out.skipped.map((i) => `${i.title} not filed: ${i.why}`), ...out.dropped.map((why) => `not filed: ${why}`)].join('; ');
  } catch (e) { return `plan not filed: ${message(e)}`; }
}

// A leftover run as leftover.json records it: its kind, the suite and model of a bench run and its process (pid and start time, as
// plain.mts reads them).
type LeftoverRun = { kind: LeftoverKind; suite: string | null; model: string | null; pid: number; started: string };
const MODELS = fileURLToPath(new URL('../core/models.json', import.meta.url));
const BENCH = fileURLToPath(new URL('../bench/bench.mts', import.meta.url)), SCORE = fileURLToPath(new URL('../monitor/score.mts', import.meta.url));
// The wrapper of a leftover run, which stops it at its 7-day reset, and the last line of leftover.log, which it writes with the
// script's exit status.
const LEFTOVER_RUN = fileURLToPath(new URL('leftover-run.mts', import.meta.url));
const EXIT = /^leftover run exit (-?\d+)$/;

// Stops the leftover run leftover.json names while it still runs (its process group, with SIGTERM), and gives what it stopped.
function stopLeftover(why: string): string | null {
  const run = readJson<{ run?: LeftoverRun }>(LEFTOVER, {}).run;
  if (!run || !workerRuns(run)) return null;
  try { process.kill(-run.pid, 'SIGTERM'); } catch (e) { if ((e as NodeJS.ErrnoException).code !== 'ESRCH') throw e; }
  return `the ${run.kind} run ${run.pid} stopped: ${why}`;
}

// The leftover runs (leftover.mts): once no start of this poll waits for the host limit (hostWaits), one bench run of the user's
// suites of bench.suites in turn, of a suite's configurations on one agent, each in the clone of the watched repository its tasks
// name, or one scoring batch on one judge agent score.mts uses, of the jobs judged there, on room the next 7-day reset of the run's
// agent would discard; a Claude model models.json gains waits for its Claude bench run there. Each needs its feature (features.bench, features.judge) and the host limit. One runs at a
// time, as its own process group, which is stopped once a start waits for the host limit and stops itself at that reset
// (leftover-run.mts). A model leaves the waiting ones once its run exits 0.
function pollLeftover(poll: Poll, repos: [string, string | undefined][]) {
  const at = 'leftover run';
  const doc = readJson<Record<string, unknown>>(LEFTOVER, {});
  let state = keptOf(doc);
  const run = doc['run'] as LeftoverRun | undefined;
  const save = (r: LeftoverRun | undefined) => writeJson(LEFTOVER, { ...state, ...(r ? { run: r } : {}) });
  // A ready issue read on an earlier poll may wait for the host limit (readyWaits) while this poll reads no ready issues. Only a
  // watched repository that is not paused counts: neither reads its ready issues again, which would clear its entry.
  const readyWaits = [...poll.readyWaits].filter(([repo, host]) => host && !isPaused(poll.cfg, repo) && repos.some(([r]) => r.toLowerCase() === repo)).map(([repo]) => repo);
  const waits = [...poll.hostWaits][0] ?? (readyWaits.length ? `a ready issue of ${readyWaits.join(', ')} waits for room` : undefined);
  if (run) {
    if (workerRuns(run)) {
      return note(poll, at, (waits ? stopLeftover(`a start waits (${waits})`) : null) ?? `the ${run.kind} run ${run.pid} runs`);
    }
    let last = '';
    try { last = readFileSync(LEFTOVER_LOG, 'utf8').trimEnd().split('\n').at(-1) ?? ''; } catch { /* no output */ }
    const exit = EXIT.exec(last)?.[1];
    if (exit === '0' && run.model !== null) state = { ...state, pending: state.pending.filter((m) => m !== run.model) };
    log(`${at}: the ${run.kind} run ${run.pid} ended${exit === undefined ? ' without an exit status' : ` with exit status ${exit}`}, its output in ${LEFTOVER_LOG}`);
    save(undefined);
  }
  const { features } = hookSettings();
  const models = claudeModels(readJson<unknown>(MODELS, null));
  // An unreadable models.json or one without Claude grades changes nothing: its models would all count as new once it is back.
  const read = models.length ? withModels(state, models, features.bench) : state;
  if (JSON.stringify(read) !== JSON.stringify(state)) { state = read; save(undefined); }
  if (!features.bench && !features.judge) return;
  if (waits) return noteHeld(poll, at, `held: a start waits (${waits})`);
  const { cfg } = poll;
  // The user's suites of bench.suites that can run, each with the clone it runs in: the watched repository its tasks name. A suite
  // that cannot run (no file, an invalid one, no one watched repository, a paused one, no task of the dev split bench run runs) is
  // named and skipped: the other suites and the scoring batch still get their turn.
  const suites = new Map<string, { suite: Suite; clone: () => string; runs: Partial<Record<WorkerAgent, number>>; extra: Partial<Record<WorkerAgent, WorkerAgent[]>> }>();
  // A suite's configurations on one agent, Claude's on a waiting model.
  const onAgent = (suite: Suite, a: WorkerAgent): Suite => {
    const own = { ...suite, configurations: suite.configurations.filter((c) => c.agent === a) };
    return a === 'claude' && state.pending[0] !== undefined && own.configurations.length ? withModel(own, state.pending[0]) : own;
  };
  if (features.bench) {
    for (const name of cfg.bench.suites) {
      const skip = (why: string) => note(poll, `${at} bench ${name}`, why);
      let found: ReturnType<typeof userSuite>;
      try { found = userSuite(name); } catch (e) { skip(message(e)); continue; }
      if (!found) { skip(`no suite ${name} in the user suite folder (cedarloom bench add --suite ${name})`); continue; }
      const named = [...new Set(found.suite.tasks.map((t) => t.repo?.toLowerCase()))];
      const entry = named.length === 1 ? repos.find(([repo]) => repo.toLowerCase() === named[0]) : undefined;
      const tasks = ofSplit(found.suite, 'dev').tasks.length;
      const runs = Object.fromEntries(WORKERS.map((a) => [a, tasks * onAgent(found.suite, a).configurations.length]));
      if (!entry) skip(`the suite ${name} names no one watched repository in its tasks (repo, else a title owner/repo#n)`);
      else if (isPaused(cfg, entry[0])) noteHeld(poll, `${at} bench ${name}`, `held: ${PAUSED}`);
      else if (!tasks) skip(`the suite ${name} has no task of the dev split, which bench run runs`);
      else {
        let repoCfg: Config;
        try { repoCfg = loader(['--repo', entry[0]]); } catch (e) { skip(message(e)); continue; }
        const extra = Object.fromEntries(WORKERS.filter((a) => (runs[a] ?? 0) > 0).map((a) => {
          const { reviewer, judge } = diffReviewers(repoCfg.models, a);
          const others = reviewer && judge ? [...new Set([reviewer.agent, judge.agent].filter((x): x is WorkerAgent => x !== a && (WORKERS as string[]).includes(x)))] : [];
          return [a, others];
        }));
        suites.set(name, { suite: found.suite, clone: () => cloneOf(entry[0], entry[1]), runs, extra });
      }
    }
  }
  const bench = suites.size ? { suites: [...suites].map(([name, s]) => ({ name, runs: s.runs, extra: s.extra })) } : null;
  const judges = features.judge ? judgesOf() : [];
  const benchAgents = WORKERS.filter((a) => [...suites.values()].some((s) => (s.runs[a] ?? 0) > 0));
  const extraAgents = [...suites.values()].flatMap((s) => Object.values(s.extra).flat());
  const agents = [...new Set([...benchAgents, ...extraAgents, ...judges.map((j) => j.agent as WorkerAgent)])];
  if (!agents.length) return;
  const measured = measure(DIR, agents, () => hostReadings(accountsMap(cfg.accounts)));
  let samples: ReturnType<typeof parseUsageSamples> = null;
  try { samples = parseUsageSamples(readFileSync(join(DIR, 'usage-samples.json'), 'utf8')); } catch { /* no burn measured yet */ }
  // The most build workers: maxWorkers, else host.json's, else the host's cores, as the host limit counts them.
  const max = typeof cfg.maxWorkers === 'number' ? cfg.maxWorkers : measured.config?.maxWorkers;
  const workers = Math.min(HARD_MAX, typeof max === 'number' ? max : measured.machine?.cores ?? HARD_MAX);
  const now = Date.now();
  const left = (agent: WorkerAgent) => leftover(measured.usage, agent, burn(samples?.[agent]?.samples ?? []), workers, cfg.usage.lines[agent], now);
  const leftByAgent = Object.fromEntries(agents.map((a) => [a, left(a)])) as Partial<Record<WorkerAgent, ReturnType<typeof left>>>;
  const benchLeft = benchAgents.map((a) => ({ agent: a, left: leftByAgent[a] ?? null }));
  const judgeLeft = judges.map((j) => ({ agent: j.agent as WorkerAgent, left: leftByAgent[j.agent as WorkerAgent] ?? null }));
  const next = nextRun(state, bench ? { agents: benchLeft, suites: bench.suites, room: leftByAgent } : null, judgeLeft);
  const chosen = (next?.kind === 'bench' ? benchLeft : judgeLeft).find((j) => j.agent === next?.agent)?.left;
  if (!next || !chosen) return note(poll, at, 'no room a 7-day reset would discard beyond what build workers could use');
  const ran = next.kind === 'bench' ? suites.get(next.suite) : undefined;
  const judge = next.kind === 'judge' ? judges.find((j) => j.agent === next.agent) : undefined;
  const benched = next.kind === 'bench' && ran ? onAgent(ran.suite, next.agent) : undefined;
  const role: Role = next.kind === 'bench' || !judge ? { build: { candidates: [{ agent: next.agent, model: benched?.configurations[0]?.model ?? '' }] }, ...(next.agent === 'claude' ? { claude: true } : {}) } : { build: { candidates: [judge as Candidate] }, judge: true };
  const room = admitted(poll, role);
  if (!room.fits) return noteHeld(poll, at, `held: ${room.line}`);
  let args: string[], cwd: string;
  if (next.kind === 'judge') { cwd = DIR; args = [SCORE, '--agent', next.agent]; }
  else if (benched) {
    cwd = ran!.clone();
    writeJson(LEFTOVER_SUITE, benched);
    args = [BENCH, 'run', LEFTOVER_SUITE, '--k', '1'];
  } else return;
  const out = openSync(LEFTOVER_LOG, 'w');
  let pid: number | undefined;
  try {
    const child = spawn(process.execPath, [LEFTOVER_RUN, String(next.until), ...args], { cwd, detached: true, stdio: ['ignore', out, out], windowsHide: true });
    child.on('error', (e) => log(`${at}: ${message(e)}`, 'warn'));
    child.unref();
    pid = child.pid;
  } finally { closeSync(out); }
  const started = pid === undefined ? null : startTime(pid);
  if (pid === undefined || started === null) return note(poll, at, `the ${next.kind} run did not start`, 'warn');
  // The window and a bench run's suite count as used at the start, so a run that fails does not start again on each poll.
  state = begun(state, next, chosen.resetsAt, now);
  save({ kind: next.kind, suite: next.kind === 'bench' ? next.suite : null, model: next.kind === 'bench' ? next.model : null, pid, started });
  log(`${at}: started the ${next.kind} run ${pid}${next.kind === 'bench' ? ` of the suite ${next.suite} on ${next.agent}${next.model ? ` for ${next.model}` : ''}` : ` of the jobs judged on ${next.agent}`}, at most ${next.hours} hours before the 7-day reset at ${new Date(next.until).toISOString()}`);
}

// Whether issue n is open with no open or merged pull request from the repository itself that closes it (a worker's `Closes` line
// links one; an outsider's comes from a fork) and not yet labelled needs-owner. A deleted or moved issue is not.
function unfinished(repo: string, n: number): boolean {
  const issue = trackerOf(repo).closing(repo, n);
  return issue !== null && issue.state === 'OPEN' && !issue.labels.some((l) => l.toLowerCase() === NEEDS_OWNER) && !issue.closedBy.some((pr) => pr.state !== 'CLOSED' && !pr.isCrossRepository);
}

// The fallback for the brief's `Closes` line, so the merge closes issue: open pull request n of repo, by the watcher's login (self) or
// its configured GitHub App's bot (appBot), gets `Closes <repo>#<issue>` appended to its body when GitHub links no closing reference to
// that issue. Another author's text stays as it is. The log line, or null when nothing changed.
export function closeLine(repo: string, n: number, issue: number, self: string, appBot?: string | null): string | null {
  const pr = repositoryOf(repo).pullRequest(repo, n);
  if (pr.state !== 'OPEN' || !isOwnAuthor(pr.author?.login, self, appBot) || repositoryOf(repo).closingIssues(repo, n).some((i) => i.number === issue && i.repo.toLowerCase() === repo.toLowerCase())) return null;
  repositoryOf(repo).editPullRequestBody(repo, n, `${pr.body.trimEnd()}\n\nCloses ${repo}#${issue}\n`);
  return `no closing reference to #${issue}, Closes ${repo}#${issue} added to the body`;
}

// Issue n of repo goes to the owner when it is unfinished (above): one comment that says why (none when why is null, after `stop`) and
// quotes detail, then needs-owner, which ends unfinished, so a failed comment is posted again next poll. The retry names its ready
// label, or its queue entry for an issue the owner's queue started (queued). At ownerAsk bypass (since: when its worker started) the
// issue stays open without needs-owner and no worker starts it again on its own: the comment says why, once after since.
function toOwner(repo: string, n: number, why: string | null, ready: string, queued: boolean, detail: Question | string | null, bypass?: { self: string; since: string }) {
  if (!unfinished(repo, n)) return;
  const quoted = detail ? `\n\n${typeof detail === 'string' ? quote(detail) : formatQuestion(detail)}` : '';
  if (bypass && why !== null) {
    const posts = trackerOf(repo).comments(repo, n, false);
    const said = posts.some((p) => p.author?.toLowerCase() === bypass.self.toLowerCase() && byAgent(p.body ?? '') && p.body?.startsWith(BYPASS) && Date.parse(p.at) >= Date.parse(bypass.since));
    if (!said) defaulted({ repo, n, kind: 'issue open', ask: 'bypass', reason: why }, () => trackerOf(repo).comment(repo, n, agentPost(`${BYPASS} leaving the issue open instead of asking: ${why}. No worker starts it again on its own: to retry, add \`${ready}\` again; to take it yourself, add \`${NEEDS_OWNER}\`.${quoted}`)));
    return;
  }
  const retry = queued ? ': it stays queued' : ` and add \`${ready}\` again`;
  if (why !== null) trackerOf(repo).comment(repo, n, agentPost(`${why}, so it waits for you. To retry, remove \`${NEEDS_OWNER}\`${retry}.${quoted}`));
  label(repo, n);
}

// The issue of a build worker, once the worker ends: the issue loses cl:session and the ready label where its claim left it. A pull
// request of the worker, draft or ready, finishes it (why undefined); without one it goes to the owner when unfinished, with why, or
// loses the labels alone after `stop`; self at ownerAsk bypass, where it stays open (toOwner), unless the owner's queue holds it: an
// entry without needs-owner or cl:session would start it again. Any other job has no such issue.
function settle(job: Job, why?: string, detail: Question | string | null = null, self?: string) {
  if (job.ready === undefined || job.issue === undefined) return;
  dropLabel(job.repo, job.issue, SESSION);
  dropLabel(job.repo, job.issue, job.ready);
  if (why !== undefined) toOwner(job.repo, job.issue, job.stopped ? null : why, job.ready, job.queued === true, detail, self === undefined || job.queued ? undefined : { self, since: job.started });
}

// At ownerAsk bypass, the issue of a build worker that reports every done check passing at sha (a full commit id) closes as completed,
// with the commit in its close comment, when sha is on the default branch, the issue is unfinished, not queued by the owner and its
// body's author trusted. The
// close's log line, or null, and nothing changed, where the issue goes to the owner. No done check runs here: a reopen undoes it.
// Undefined, nothing decided, where a bot wrote the body while the App bot login is unread: the next poll decides.
function closeDone(job: Job, sha: string, appBot?: string | null): string | null | undefined {
  if (job.issue === undefined || job.ready === undefined || job.queued) return null;
  const found = repoConfig(job.repo);
  if (found?.cfg.ownerAsk !== 'bypass' || !unfinished(job.repo, job.issue)) return null;
  const item = trackerOf(job.repo).read(job.repo, job.issue);
  if (!trusts({ trustedAuthors: withBot(found.cfg.trustedAuthors, found.cfg.providers.issues === 'github' ? appBot : null) }, writers((login) => repositoryOf(job.repo).permission(job.repo, login)))(item)) {
    return found.cfg.providers.issues === 'github' && appBot === undefined && authorLogin(item.author).endsWith('[bot]') ? undefined : null;
  }
  // The default branch holds sha when it is ahead of sha or the same commit; a commit GitHub cannot find goes to the owner.
  let status = '';
  try { status = repositoryOf(job.repo).compareStatus(job.repo, sha, found.base, false); } catch { return null; }
  if (status !== 'ahead' && status !== 'identical') return null;
  dropLabel(job.repo, job.issue, SESSION);
  dropLabel(job.repo, job.issue, job.ready);
  // gh prints no link for a close's comment: the issue's stands for it.
  const n = job.issue;
  defaulted({ repo: job.repo, n, kind: 'close', ask: 'bypass', reason: `its worker reports every done check passing on ${found.base} at ${sha.slice(0, 7)}` }, () => {
    trackerOf(job.repo).close(job.repo, n, { reason: 'completed', comment: agentPost(`${BYPASS} closing the issue instead of asking: its CedarLoom worker reports that every done check already passes on \`${found.base}\` at ${sha}, so it built nothing. If one does not, reopen the issue.`) });
    return item.url;
  });
  return `closed as completed at ${sha.slice(0, 7)} by ownerAsk bypass`;
}

// The heading of the comment with which the watcher retries a build worker's issue once (ownerAsk above strict), and the words
// before the branch it names where the retried worker pushed one.
const RETRY = 'CedarLoom retries this issue once:';
const RETRY_BRANCH = 'which continues the branch';

// Whether a comment by author with body is the watcher's (self) retry comment.
const retryPost = (author: string | null | undefined, body: string | null, self: string) => self !== '' && author?.toLowerCase() === self.toLowerCase() && byAgent(body) && body?.startsWith(RETRY) === true;

// The watcher's (self) retry comment is the record of the branch issue n's retried worker pushed: the branch it names, where that
// is one of issue n's branches (branchOf), else undefined.
function retriedBranch(comments: Post[], self: string, n: number): string | undefined {
  const post = comments.findLast((c) => retryPost(c.author, c.body, self));
  const named = post?.body?.slice(RETRY.length).match(new RegExp(`${RETRY_BRANCH} \`([^\`]+)\``))?.[1];
  return named !== undefined && new RegExp(`^(?:feat|fix)/${n}-[a-z0-9-]+$`).test(named) ? named : undefined;
}

// repo's ownerAsk by the config its default branch holds; strict when that config cannot be read.
function askOf(repo: string): OwnerAsk {
  try { return repoConfig(repo)?.cfg.ownerAsk ?? 'strict'; } catch (e) {
    log(`${repo}: ownerAsk not read, strict: ${message(e)}`, 'warn');
    return 'strict';
  }
}

// The issue of a build worker that failed outside its work (why) gets one retry in place of the owner, as ownerAsk ask allows: the
// issue loses cl:session and gets its ready label again (a queued one stays queued), so the next worker continues the branch this one
// pushed, or starts afresh where it pushed nothing. False, and nothing changed, when the issue is not unfinished or has the watcher's
// (self) retry comment already: the second failure goes to the owner. The labels go first and the comment last, so a failed call retries whole next poll.
function retryOnce(job: Job, why: string, ask: Exclude<OwnerAsk, 'strict'>, self: string): boolean {
  if (job.ready === undefined || job.issue === undefined || !unfinished(job.repo, job.issue)) return false;
  const posts = trackerOf(job.repo).comments(job.repo, job.issue, false);
  if (posts.some((p) => retryPost(p.author, p.body, self))) return false;
  dropLabel(job.repo, job.issue, SESSION);
  if (!job.queued) addLabel(job.repo, job.issue, job.ready);
  const n = job.issue;
  defaulted({ repo: job.repo, n, kind: 'retry', ask, reason: `its worker ${why} without a pull request` }, () => trackerOf(job.repo).comment(job.repo, n, agentPost(`${RETRY} its CedarLoom worker ${why} without a pull request. By \`ownerAsk\` ${ask}, CedarLoom takes the default in place of asking you: one more worker, ${headOf(job) ? `${RETRY_BRANCH} \`${job.branch}\` where this one pushed it` : 'from the default branch, as this one pushed nothing'}. If that one fails too, the issue ${ask === 'bypass' && !job.queued ? 'stays open with no worker on it' : 'waits for you'}. To stop the retry, add \`${NEEDS_OWNER}\`.`)));
  return true;
}

// The pull request of a fix job, looked up by its branch, from now on stands for it (job.pr). Never takes the worker's result.pr,
// which could name any pull request, nor an earlier attempt's on a reused branch: one opened before the job started (10 minutes allowed
// for this machine's clock) or closed before it. True when there is one.
function prOf(job: Job): boolean {
  const prs = repositoryOf(job.repo).pullRequests(job.repo, { state: 'all', head: job.branch });
  const opened = prs.find((pr) => pr.headRefName === job.branch && !pr.isCrossRepository && Date.parse(pr.createdAt) >= Date.parse(job.started) - 10 * 60_000 && !(pr.closedAt && Date.parse(pr.closedAt) < Date.parse(job.started)));
  if (opened) job.pr = opened.number;
  return opened !== undefined;
}

// An HTTP 5xx answer from GitHub, as gh reports it (`HTTP 502`, `HTTP/2.0 500`).
const SERVER_ERROR = /\bHTTP(?:\/[\d.]+)? 5\d\d\b/;

// The pull request of a build worker without one, whose result's or status's reason names a GitHub 5xx (a failed
// `gh pr create`): when its branch's head on origin is its own (committed after it started, less 10 minutes for this machine's clock,
// as prOf), the watcher opens it as a ready pull request, titled as that commit, with the worker's summary and the `Closes` line of its
// issue as body, and it stands for the worker from then on (job.pr). One try per job (prTried, set before the create): a failed create
// links a pull request GitHub made anyway (prOf), also on a later poll that retries a failed end, else is logged and the worker ends
// without one. Never after `stop`. True when the worker has a pull request.
function openAfter5xx(job: Job, s: Status): boolean {
  if (job.stopped || job.prTried || ![s.result?.reason, s.reason].some((t) => t && SERVER_ERROR.test(t))) return false;
  const sha = headOf(job);
  if (sha === null) return false;
  const commit = repositoryOf(job.repo).commit(job.repo, sha);
  if (commit.date === null || Date.parse(commit.date) < Date.parse(job.started) - 10 * 60_000) return false;
  // Kept in jobs.json, written after the loop also when this end fails part-way.
  job.prTried = true;
  try {
    const title = commit.message.split(/\r?\n/)[0]!.trim();
    const body = [s.result?.summary?.trim(), job.issue === undefined ? '' : `Closes ${job.repo}#${job.issue}`].filter(Boolean).join('\n\n');
    const url = repositoryOf(job.repo).createPullRequest(job.repo, job.branch, title, agentPost(body)).trim();
    const created = repositoryOf(job.repo).parseWebUrl(url);
    if (created?.kind !== 'pullRequest') throw new Error(`gh pr create named no pull request: ${url}`);
    const n = created.number;
    job.pr = n;
    log(`${job.repo}#${n}: worker ${job.job} pushed ${job.branch} without a pull request after a GitHub 5xx, pull request opened`);
    return true;
  } catch (e) {
    log(`${job.repo} ${job.branch}: worker ${job.job}: pull request not opened after a GitHub 5xx: ${message(e)}`, 'error');
    return prOf(job);
  }
}

// The end of a fix worker that has no pull request yet: without one, the job gets one owner issue that names all its alerts and quotes
// the worker's own question or reason (the provider's reason, which can name a local path, goes to the log only), and alerts.json records
// the issue on each alert, so closing it retries them. A job `stop` ended frees its alerts instead, with no issue, unless its branch is
// on origin, which a new fix job could not push to. A worker that waits for an answer with no pull request to ask on is stopped: nobody
// would answer it.
function endFix(job: Job & { alerts: string[] }, s: Status): string {
  const { status } = s;
  if (prOf(job)) return `opened #${job.pr}`;
  const pushed = headOf(job) !== null;
  const handled = readJson<Handled>(ALERTS, {});
  if (job.stopped && !pushed) {
    // A stopped retry keeps its issue for the next one.
    for (const k of job.alerts) if (handled[k]?.job === job.job) { if (job.issue === undefined) delete handled[k]; else handled[k] = { retry: job.issue }; }
    writeJson(ALERTS, handled);
    return 'no pull request, stopped by cedarloom stop: its alerts get a new fix job';
  }
  if (status === 'needs-you') provider(job.sessionProvider, 'stop', job.job);
  // needs-you without a result file asks in its status's reason, as cycle reads it for a pull request. `stop` leaves no worker text.
  const question = job.stopped ? null : s.result?.question ?? (status === 'needs-you' ? s.reason || null : null);
  const reason = job.stopped ? null : job.outOfTime ? `It ran out of time (${limitOf(job)}).` : s.result?.reason || null;
  const issue = ownerIssue(job.repo, issueText(job.repo, job.alerts[0] ?? '', repositoryOf(job.repo), { job: job.job, branch: job.branch, alerts: job.alerts, question, reason, pushed }), true, job.issue);
  for (const k of job.alerts) handled[k] = { job: job.job, issue };
  writeJson(ALERTS, handled);
  return `no pull request${status === 'needs-you' ? ', stopped' : ''}${job.stopped ? ', stopped by cedarloom stop' : ''}, owner issue #${issue}`;
}

// The hours of active time job runs before the watcher stops it: scheduleHours for a scheduled run; a worker has its minutes cap instead
// (metrics.mts capsOf), null.
const hoursOf = (job: Pick<Job, 'schedule'>, scheduleHours: number) => (job.schedule !== undefined ? scheduleHours : null);

const CAUSES: WaitCause[] = ['owner', 'limit', 'unwatched', 'ci'];
// When job's run started: a continued run at its continue (begun), any other at its start.
const runStart = (job: Pick<Job, 'started' | 'begun'>) => Date.parse(job.begun ?? job.started);
// The active time of job's run at end, in milliseconds: from its run's start to end, less its waits.
const activeOf = (job: Pick<Job, 'started' | 'begun' | 'waited'>, end: number) => Math.max(0, end - runStart(job) - within(job.waited ?? [], runStart(job), end));
// The active time and the waits per cause of job's run at end, in whole minutes, as its ended event, list and overview carry them. Its
// limit waits are the one a continued run continued from, which ends at its start (the run that stopped at its usage limit ended before
// it), and its own: one that lasts while it waits to continue, or that its stop ended, after its exit (end).
export function timesOf(job: Pick<Job, 'started' | 'begun' | 'waited'>, end: number): { active: number; waits: Record<WaitCause, number> } {
  const minutes = (ms: number) => Math.round(ms / 60_000);
  const of = (c: WaitCause) => (job.waited ?? []).filter((w) => w.cause === c && (c !== 'limit' || w.to === undefined || Date.parse(w.to) >= runStart(job)));
  const limits = of('limit');
  const limit = within(limits, 0, Math.max(end, ...limits.flatMap((w) => (w.to === undefined ? [] : [Date.parse(w.to)]))));
  return { active: minutes(activeOf(job, end)), waits: Object.fromEntries(CAUSES.map((c) => [c, minutes(c === 'limit' ? limit : within(of(c), runStart(job), end))])) as Record<WaitCause, number> };
}
// The owner waits of job's run up to end, each within its run's start and end, as its ended event carries them.
export const ownerWaits = (job: Pick<Job, 'started' | 'begun' | 'waited'>, end: number): Interval[] => (job.waited ?? []).flatMap((w) => {
  const from = Math.max(Date.parse(w.from), runStart(job));
  const to = Math.min(w.to === undefined ? end : Date.parse(w.to), end);
  return w.cause === 'owner' && to > from ? [{ from: new Date(from).toISOString(), to: new Date(to).toISOString() }] : [];
});
const waitsOn = (job: Pick<Job, 'waited'>, cause: WaitCause) => job.waited?.some((w) => w.cause === cause && w.to === undefined) ?? false;
// Opens a wait of cause at at, unless one lasts.
function wait(job: Job, cause: WaitCause, at: number) {
  if (!waitsOn(job, cause)) (job.waited ??= []).push({ cause, from: new Date(at).toISOString() });
}
// Ends at at each wait of job that lasts, of cause only where given.
function endWaits(job: Job, at: number, cause?: WaitCause) {
  for (const w of job.waited ?? []) if (w.to === undefined && (cause === undefined || w.cause === cause)) w.to = new Date(at).toISOString();
}
// Whether job is past the wait limit at now: a wait of a cause other than unwatched lasts, and its run's waits less the time no watcher
// ran reach hours (the user config's caps.waits).
function pastWaits(job: Pick<Job, 'started' | 'begun' | 'waited' | 'released'>, now: number, hours: number): boolean {
  const waits = job.waited ?? [];
  if (!waits.some((w) => w.to === undefined && w.cause !== 'unwatched')) return false;
  // A release starts the count again: the take was the person's time.
  const start = Math.max(runStart(job), job.released === undefined ? -Infinity : Date.parse(job.released));
  return within(waits, start, now) - within(waits.filter((w) => w.cause === 'unwatched'), start, now) >= hours * HOUR;
}
// Sets job aside past the wait limit (pastWaits): its session stops (one that waits after its usage limit has none), it holds no slot,
// and its worktree and branch stay for its continue (continueLimited, or cappedRun for the follow-up a reply starts). Its wait goes on,
// and its ended event, unless its usage limit wrote one, marks it, with no worker outcome.
function setAside(job: Job, jobs: Job[], hours: number) {
  const at = `${job.repo}${job.pr === undefined ? ` ${job.branch}` : `#${job.pr}`}`;
  if (!job.limited) { try { provider(job.sessionProvider, 'stop', job.job); } catch (e) { log(`${at}: worker ${job.job} not stopped: ${message(e)}`, 'warn'); } }
  job.waitedOut = true;
  ended(job, null, null);
  writeJson(JOBS, jobs);
  log(`${at}: worker ${job.job} set aside after ${hours} hours of waits (caps.waits); its worktree and branch stay, its slots are free`);
}
// The CI watch of job's run the usage scan read (spent()): its calls become the run's ci waits, in place of those an earlier read gave.
export function ciWaited(job: Pick<Job, 'started' | 'begun' | 'waited'>, watches: Interval[]) {
  job.waited = [...(job.waited ?? []).filter((w) => w.cause !== 'ci' || Date.parse(w.from) < runStart(job)), ...watches.map((w) => ({ cause: 'ci' as const, ...w }))];
}
// What the poll at now read of job: needs-you opens its owner wait, any other status ends it.
export function polledStatus(job: Job, status: Status['status'], now: number) {
  if (status === 'needs-you') wait(job, 'owner', now); else endWaits(job, now, 'owner');
}
// The poll at wall and mono (its monotonic clock) against the last one (memory.clock). The time before wall that the watcher did not
// watch, for over a minute: since the last poll, the wall clock running on past the monotonic one, as in a sleep; at the first poll,
// since the last poll of the watcher before this start (memory.polled). Workers were suspended too: each job of jobs not yet handled
// gets that time as an unwatched wait, so it counts as no active time, toward no stall either. True when one did.
export function unwatched(memory: Pick<Memory, 'clock' | 'polled'>, jobs: Job[], wall: number, mono: number): boolean {
  const { clock } = memory;
  const gap = clock ? wall - clock.wall - (mono - clock.mono) : memory.polled === undefined ? 0 : wall - memory.polled;
  memory.clock = { wall, mono };
  if (gap <= 60_000) return false;
  for (const job of jobs) if (!job.handled) (job.waited ??= []).push({ cause: 'unwatched', from: new Date(wall - gap).toISOString(), to: new Date(wall).toISOString() });
  return true;
}

// Whether job is out of time at now: its active time (activeOf) reached its hours (hoursOf). A worker and a job that ended have no hours.
export function late(job: Pick<Job, 'schedule' | 'handled' | 'stopped' | 'outOfTime' | 'ended' | 'started' | 'begun' | 'waited'>, now: number, scheduleHours: number): boolean {
  if (job.handled || job.stopped) return false;
  if (job.outOfTime) return true;
  const hours = hoursOf(job, scheduleHours);
  if (job.ended || hours === null) return false;
  return activeOf(job, now) >= hours * HOUR;
}

// The block every brief ends with: the UTC minute the watcher stops job when it started at start (hoursOf for a scheduled run, its
// minutes cap for a worker), its usage cap of each other metric that has one (caps: its caps in force; owner: the owner's cap of its
// task, which names the caps it set), the stall stop where job has stall minutes (stalled), and where a problem goes. A run that continues
// after its usage limit keeps this block and its cap (continueLimited); its time counts again from its own start (late, timesOf).
// What each token metric counts, as a brief names it.
const USES: Record<Exclude<Metric, 'minutes'>, string> = { tokens: 'tokens weighed by their price (input 1, cache writes 1.25, output 5, cache reads 0.025 to 0.1 by model)', outputTokens: 'output tokens' };
export function limitsBlock(job: Pick<Job, 'schedule' | 'followUp' | 'conflict' | 'alerts' | 'red' | 'stall'>, start: number, scheduleHours: number, caps: Metrics, owner: Cap | null = null): string {
  const hours = hoursOf(job, scheduleHours);
  const minutes = hours === null ? caps.minutes : hours * 60;
  const span = hours === null ? `${minutes} minutes` : `${hours} hour${hours === 1 ? '' : 's'}`;
  const source = hours !== null ? '' : owner?.minutes !== undefined ? ', the cap the owner set for this task' : `, from the active time of up to the last 50 ended ${kindOf(job)} runs`;
  return [
    '## Limits',
    '',
    minutes === undefined ? '- Time: no time limit.' : `- Time: the watcher stops you${hours === null ? ' as capped' : ''} after ${span} of active time${source}, at ${new Date(start + minutes * 60_000).toISOString().slice(0, 16)}Z at the earliest. Time you wait for an answer, for CI checks in a foreground call on Claude Code, and time no watcher runs do not count; any other wait inside your session does. A run that continues after a usage limit gets ${span} from its own start.`,
    ...Object.entries(caps).flatMap(([m, n]) => (m === 'minutes' ? [] : [`- Usage cap, ${NAMES[m as Metric]}: the watcher stops you as capped once your ${USES[m as Exclude<Metric, 'minutes'>]} pass ${n}, ${owner?.[m as Metric] !== undefined ? 'the cap the owner set for this task' : `1.5 times the 99th percentile of up to the last 50 ended ${kindOf(job)} runs, at least 4 times their median, rounded up`}.`])),
    ...(job.stall === undefined ? [] : [`- Stall: the watcher stops you after ${job.stall} active minutes without progress: no new commit and no change in what \`git status\` lists or in the files it lists, as during one long command or wait.`]),
    '- A problem you cannot solve: put why in `reason` in `.cedarloom/result.json`, then end.',
    '',
  ].join('\n');
}

// Whether worker job stalled at now, on any agent: it has stall minutes and a worktree, is no scheduled run, and runs (not stopped,
// out of time, ended or waiting for an answer), and its progress read now (progressed) leaves its stall minutes of active time since
// its last progress, else since its run's start (quietOf). A git read that fails is logged once per job.
const unreadGit = new Set<string>();
function stalled(job: Job, now: number): boolean {
  if (job.stall === undefined || !job.worktree || job.schedule !== undefined || job.handled || job.stopped || job.outOfTime || job.ended || waitsOn(job, 'owner')) return false;
  progressed(job, progressOf(job.worktree, (e) => {
    if (!unreadGit.has(job.job)) log(`${job.repo}${job.pr === undefined ? ` ${job.branch}` : `#${job.pr}`}: worker ${job.job}: progress read without git, its files' change times alone: ${message(e)}`, 'warn');
    unreadGit.add(job.job);
  }), now);
  return quietOf(job, now) >= job.stall * 60_000;
}
// The active time of job's run from its last progress to end, in milliseconds: activeOf is 0 up to its run's start, so a progress of
// an earlier run, or none, counts from that start.
const quietOf = (job: Pick<Job, 'started' | 'begun' | 'waited' | 'lastProgress'>, end: number) => activeOf(job, end) - activeOf(job, Date.parse(job.lastProgress ?? job.started));
// Records the read at now of job's progress (progressOf): a state other than the last one read is progress, which ends a gap (quietOf)
// that maxGap keeps when it is the longest. The first read only records its state.
function progressed(job: Job, state: string, now: number) {
  if (job.state === state) return;
  if (job.state !== undefined) {
    job.maxGap = Math.max(job.maxGap ?? 0, Math.round(quietOf(job, now) / 60_000));
    job.lastProgress = new Date(now).toISOString();
  }
  job.state = state;
}
// What a read of worktree's progress reads, hashed: its HEAD, and what git status lists with the newest change time of the files it
// lists, so an edit of a file already listed counts. hookFreeGit runs git without hooks, an fsmonitor or optional locks, so a read
// never runs the worker's config or holds index.lock while the worker's own git runs; each git call gets PROGRESS_READ, so a worktree
// that blocks git (a FIFO .gitignore, say) holds the poll no longer. hookFreeGit refuses git status in a worktree with a submodule,
// whose own config status would run: there the newest change time of its files stands in for the status (newestFile). Where hookFreeGit
// refuses the worktree (a config key that runs a command, say, which the worker can set), that time alone stands in, and unread gets
// the refusal; a git call that fails or times out throws, so a read that fails once counts as no progress.
const PROGRESS_READ = 15_000;
function progressOf(worktree: string, unread: (e: unknown) => void): string {
  const hash = (text: string) => createHash('sha256').update(text).digest('hex');
  let head: string, listed: string;
  try {
    const git = hookFreeGit(worktree, undefined, PROGRESS_READ);
    head = git('rev-parse', 'HEAD');
    if (git('ls-files', '--stage', '-z').split('\0').some((entry) => entry.startsWith('160000 '))) return hash(`${head}\0${newestFile(worktree)}`);
    listed = git('status', '--porcelain', '-z', '--untracked-files=all');
  } catch (e) {
    // A git that ran and failed carries its exit status; a refusal of hookFreeGit is a plain Error.
    if (e instanceof Error && 'status' in e) throw e;
    unread(e);
    return hash(`\0${newestFile(worktree)}`);
  }
  const entries = listed.split('\0');
  let newest = 0;
  for (let i = 0; i < entries.length; i++) {
    const entry = entries[i]!;
    if (entry.length < 4) continue;
    newest = Math.max(newest, lstatSync(join(worktree, entry.slice(3)), { throwIfNoEntry: false })?.mtimeMs ?? 0);
    // A rename's or copy's old path is the next entry.
    if (/[RC]/.test(entry.slice(0, 2))) i++;
  }
  return hash(`${head}\0${listed}\0${newest}`);
}
// The folders a walk of a worktree's files skips: git's, and the dependency and build folders a worker's tools fill.
const UNWALKED = new Set(['.git', 'node_modules', '.pnpm-store', '.venv', 'venv', '__pycache__', 'target', 'dist', 'build', '.next', '.cache']);
// The newest change time of a file below root, its folders' entries included, in milliseconds; a walk that reaches WALK_LIMIT entries
// stops there. Links are not followed.
// shortcut: a worktree with more files than WALK_LIMIT outside UNWALKED reads only part of them; list them from the index if that bites.
const WALK_LIMIT = 50_000;
function newestFile(root: string): number {
  let newest = 0, seen = 0;
  const folders = [root];
  while (folders.length && seen < WALK_LIMIT) {
    const folder = folders.pop()!;
    let entries: Dirent[];
    try { entries = readdirSync(folder, { withFileTypes: true }); } catch { continue; }
    for (const entry of entries) {
      if (++seen > WALK_LIMIT) break;
      if (UNWALKED.has(entry.name)) continue;
      const path = join(folder, entry.name);
      newest = Math.max(newest, lstatSync(path, { throwIfNoEntry: false })?.mtimeMs ?? 0);
      if (entry.isDirectory()) folders.push(path);
    }
  }
  return newest;
}

// The newest write of a Claude Code transcript of worktree in any projects folder of dirs, its sessions' and their subagents'
// (<folder>/<session>.jsonl and <session>/subagents/*.jsonl, the folder named as scan.mts's folderOf names it); null without one.
// shortcut: Codex and Antigravity transcripts are not read, so their exit time is null; read them once it is needed.
function lastWrite(worktree: string, dirs: string[]): number | null {
  let newest: number | null = null;
  for (const dir of dirs) {
    const folder = join(dir, worktree.replace(/[^a-zA-Z0-9]/g, '-'));
    let names: string[];
    try { names = readdirSync(folder, { encoding: 'utf8', recursive: true }); } catch (e) { if ((e as NodeJS.ErrnoException).code === 'ENOENT') continue; throw e; }
    for (const name of names) {
      if (!name.endsWith('.jsonl')) continue;
      try { newest = Math.max(newest ?? 0, statSync(join(folder, name)).mtimeMs); } catch (e) { if ((e as NodeJS.ErrnoException).code !== 'ENOENT') throw e; }
    }
  }
  return newest;
}

// A queued issue: its state, text, labels and the pull requests that close it.
// The open issues that block issue n of repo, as owner/repo#number, read on every read: closing a blocker need not change the issue.
const openBlockers = (repo: string, n: number) => trackerOf(repo).blockers(repo, n, true).filter((b) => b.state === 'OPEN')
  .map((b) => `${b.repo}#${b.number}`);

// The state of pull request ref (owner/repo#number), read on every ready read: a merge need not change the issue that waits for it. A
// failed read (a number that is no pull request, a repository it cannot read, a rate limit) gives its error's first line, so it holds
// only the issue that names the pull request; the rate gate keeps its own wait.
function pullState(ref: string): 'merged' | 'open' | 'closed' | { unread: string } {
  const [, repo = '', n = ''] = /^(.+)#(\d+)$/.exec(ref) ?? [];
  try {
    const { state, merged } = repositoryOf(repo).pullRequestState(repo, n);
    return merged ? 'merged' : state === 'open' ? 'open' : 'closed';
  } catch (e) { return { unread: String((e as { stderr?: unknown }).stderr || (e as Error).message).trim().split('\n')[0] ?? '' }; }
}

// The owner's queue (queue.json), read as ready issues are: at start, every 10 minutes, on `poll` (which the cedarloom command's queue
// edits send) and on the next poll after a queued start found no room. Gives the issues it starts by repository (queue.mts resolve),
// logs each held entry once and takes its closed entries out of the file. A file that cannot be read holds the queue, logged.
function readQueue(repos: [string, string | undefined][], memory: Memory): Map<string, Queued[]> {
  const found = new Map<string, Queued[]>();
  let entries: unknown;
  try { entries = readJson<unknown>(QUEUE, []); } catch (e) { note(memory, 'queue', `not read: ${message(e)}`, 'warn'); return found; }
  if (!Array.isArray(entries) || !entries.every((e) => typeof e === 'string')) { note(memory, 'queue', 'not read: not a list of owner/repo#number', 'warn'); return found; }
  memory.seen.delete('queue');
  const watched = new Set(repos.map(([repo]) => repo.toLowerCase()));
  type Issue = Omit<Queued, 'queued'> & { state: string; pulled: boolean };
  const read = new Map<string, Issue>();
  const issue = (ref: string) => {
    const [, repo = '', n = ''] = ENTRY.exec(ref) ?? [];
    const k = ref.toLowerCase();
    if (!read.has(k)) {
      const found = trackerOf(repo).issue(repo, Number(n));
      if (!found) throw new Error(`${ref} is no issue`);
      // An open pull request from the repository itself that closes it (a worker's `Closes` line links one; an outsider's comes from a fork).
      const pulled = found.closedBy.some((p) => p.state === 'OPEN' && !p.isCrossRepository);
      read.set(k, { number: Number(n), title: found.title, state: found.state, labels: found.labels.map((name) => ({ name })), createdAt: found.createdAt, updatedAt: found.updatedAt, body: found.body, pulled });
    }
    return { repo, n: Number(n), ...(read.get(k) as Issue) };
  };
  const { start, held, closed } = resolve(entries, (ref) => {
    const i = issue(ref);
    return { open: i.state === 'OPEN', labels: i.labels.map((l) => l.name), pulled: i.pulled, blockers: () => openBlockers(i.repo, i.n) };
  }, (repo) => watched.has(repo.toLowerCase()));
  for (const entry of entries) {
    const why = held.find((h) => h.entry === entry);
    if (why) noteHeld(memory, `queue ${entry}`, `held: ${why.reason}`);
    else memory.seen.delete(`queue ${entry}`);
  }
  if (closed.length) {
    // Read again, under the lock the cedarloom command's edits take. A failed write leaves them for the next poll.
    try {
      edited(QUEUE, () => writeJson(QUEUE, readJson<string[]>(QUEUE, []).filter((e) => !closed.some((c) => c.toLowerCase() === e.toLowerCase()))));
      log(`queue: ${closed.join(', ')} closed, out of the queue`);
    } catch (e) { log(`queue: ${closed.join(', ')} closed, not taken out: ${message(e)}`, 'warn'); }
  }
  for (const { ref, position } of start) {
    const { repo, n, title, labels, createdAt, updatedAt, body } = issue(ref);
    found.set(repo.toLowerCase(), [...(found.get(repo.toLowerCase()) ?? []), { number: n, title, labels, createdAt, updatedAt, body, queued: position }]);
  }
  return found;
}

// The most pull requests the count query lists in one query (readHeads).
const LISTED = 500;

// Each watched repository's default branch, whether its newest commit is red, into memory.red before any start, and its number of open
// pull requests into memory.open: one read (openPullRequests) per 50 repositories of one repository provider. A repository with open
// pull requests at the last read also gets their list, as gh pr list gives it, into memory.lists: the count then plus 10, newest first,
// below 100 at that read (pollRepo). A read that fails (a repository gone, say), and a repository whose providers cannot be read, leave
// those repositories red as their last read had them, and without a count or list.
function readHeads(repos: [string, string | undefined][], memory: Memory) {
  const open = (memory.open ??= new Map()), lists = (memory.lists ??= new Map());
  const before = new Map(open);
  open.clear();
  lists.clear();
  const byProvider = new Map<string, [string, string | undefined][]>();
  for (const entry of repos) {
    let name: string;
    try { name = namesOf(entry[0]).repository; } catch (e) { note(memory, `${entry[0]} providers`, `not read, its default branch taken as at its last read: ${message(e)}`, 'warn'); continue; }
    memory.seen.delete(`${entry[0]} providers`);
    byProvider.set(name, [...(byProvider.get(name) ?? []), entry]);
  }
  for (const [provider, group] of byProvider) for (let i = 0; i < group.length; i += 50) {
    const part = group.slice(i, i + 50);
    // The size of each list asked, 0 for none: at most LISTED pull requests a query, so it stays well below GitHub's node limit, which
    // counts each list's labels and checks as asked; a repository past it lists by gh pr list (pollRepo).
    let left = LISTED;
    const asked = part.map(([repo]) => {
      const last = before.get(repo.toLowerCase()) ?? 0;
      // A list of 100 comes back full every time: gh pr list reads it.
      const n = last && last < 100 ? Math.min(100, last + 10) : 0;
      if (n > left) return 0;
      left -= n;
      return n;
    });
    try {
      const found = repositoryOf(part[0]?.[0] ?? '').openPullRequests(part.map(([repo], j) => ({ repo, list: asked[j] ?? 0 })));
      part.forEach(([repo], j) => {
        const got = found[j];
        if (typeof got?.count === 'number') open.set(repo.toLowerCase(), got.count);
        if (got?.prs && asked[j]) lists.set(repo.toLowerCase(), { prs: got.prs, asked: asked[j] ?? 0 });
        const head = got?.head;
        markRed(memory.red, repo, head && COMMIT.test(head.oid) ? { oid: head.oid, state: ownState(repo, head.oid, head.state).state } : null);
      });
      memory.seen.delete(`default branches ${provider} ${i}`);
    } catch (e) { note(memory, `default branches ${provider} ${i}`, `not read, taken as at their last read: ${message(e)}`, 'warn'); }
  }
}

// The end of a run at its agent's usage limit: that agent gets no start before its reset (resetOf, in limits.json; an earlier reset
// of another run there stays the later one), the end is recorded with outcome limit and its agent, and the job waits to continue
// (continueLimited). It costs no follow-up, posts nothing and adds no needs-owner.
function limitEnd(job: Job, limit: Limit, jobs: Job[], accounts?: Config['accounts']) {
  const now = Date.now();
  const kept = readJson<Record<string, string>>(LIMITS, {});
  const reset = resetOf(limit.resetsAt === null ? null : Date.parse(limit.resetsAt), measure(DIR, [limit.agent], () => hostReadings(accountsMap(accounts))).usage, limit.agent, now);
  const until = new Date(Math.max(reset, Date.parse(kept[limit.agent] ?? '') || 0)).toISOString();
  writeJson(LIMITS, { ...kept, [limit.agent]: until });
  ended(job, 'limit', null);
  job.limited = true;
  wait(job, 'limit', now);
  writeJson(JOBS, jobs);
  log(`${job.repo}${job.pr === undefined ? ` ${job.branch}` : `#${job.pr}`}: worker ${job.job} stopped at the ${limit.agent} usage limit; no start on ${limit.agent} until ${until}`);
}

// Each job that waits after its usage limit continues as a new run on the next candidate with room, by the role it started on
// (admitted, which leaves out the agents at their limit): its provider's continue hands the worktree and branch, uncommitted edits
// included, to the new run, whose brief adds the continue note. The new run takes the job's place in jobs.json with its own id and
// agent, its start kept (prOf links a pull request the first run opened), its waits ended and its time limit counted from now (begun), with no count
// comment; alerts.json follows the new id. The waiting jobs hold no slot against each other here, only against the starts after them.
// A job its candidates hold waits for the next poll; one whose continue fails is stuck and ends as a failed worker (cycle).
function continueLimited(poll: Poll) {
  const waiting = poll.jobs.filter((j) => j.limited && !j.handled && !j.stopped && !j.closed && !j.stuck && !isTaken(j));
  // A job set aside past the wait limit holds no slot (setAside).
  const taken = waiting.filter((j) => !j.waitedOut).map(live);
  for (const k of taken) poll.running.delete(k);
  for (const job of waiting) {
    const at = `${job.repo}${job.pr === undefined ? ` ${job.branch}` : `#${job.pr}`}`;
    // The candidate continue starts the new run on, which a refusal (exit 3) names.
    let c: Candidate | null = null;
    const role = job.role ?? { build: poll.cfg.models.build };
    try {
      // No agent is left to continue on before a restart: it ends as failed, as a continue that fails.
      if (role.build.candidates.every((x) => poll.refused.has(x.agent))) throw new Error(`every candidate's agent refused a worker since the watcher started: ${[...new Set(role.build.candidates.map((x) => x.agent))].join(', ')}`);
      // A provider the guard does not cover runs no worker, a continued one neither; the job waits until it is guarded. A repository
      // whose config this poll did not read gets its providers from the user and local config, the only layers that set them.
      let open = poll.unguarded.get(job.repo.toLowerCase());
      if (open === undefined) {
        try {
          const names = loader(['--repo', job.repo]).providers;
          providerNames.set(job.repo.toLowerCase(), names);
          open = unguarded(names);
        } catch (e) { note(poll, at, `worker ${job.job} waits to continue after its usage limit: its providers were not read: ${message(e)}`, 'warn'); continue; }
      }
      if (open !== null) { note(poll, at, `worker ${job.job} waits to continue after its usage limit: ${open}`); continue; }
      // A set-aside conflict follow-up held its repository's turn no more: it waits for a conflict follow-up that runs there.
      if (job.waitedOut && job.conflict && poll.merging.has(job.repo.toLowerCase())) { note(poll, at, `worker ${job.job} waits to continue after its usage limit: a conflict follow-up runs in ${job.repo}`); continue; }
      const room = admitted(poll, role);
      if (!room.fits || !room.candidate) { note(poll, at, `worker ${job.job} waits to continue after its usage limit: ${room.line}`); continue; }
      c = room.candidate;
      const begun = Date.now();
      const caps = capabilitiesOf(job.sessionProvider, c.agent);
      const picked = pickedAccountOf(poll, c, room.usage, caps);
      const out = provider(job.sessionProvider, 'continue', job.job, ...workerArgs(c, poll.cfg.workerPermissionMode, caps), ...pluginArgs(caps), ...accountArgs(picked), ...sandboxArgs(job.sessionProvider, poll.cfg.sandbox)) as { job: string; worktree?: unknown; aside?: unknown; left?: unknown };
      const now = Date.now();
      const next: Job = { ...job, job: out.job, first: job.first ?? job.job, agent: c.agent, model: c.model, begun: new Date(now).toISOString(), waited: (job.waited ?? []).map((w) => ({ ...w })), version: VERSION };
      endWaits(next, now);
      for (const k of ['limited', 'waitedOut', 'outcome', 'worktree', 'ended', 'asked', 'effort', 'used', 'session', 'account'] as const) delete next[k];
      if (c.effort !== undefined) next.effort = c.effort;
      if (picked) next.account = picked.id;
      if (typeof out.worktree === 'string' && out.worktree) next.worktree = out.worktree;
      poll.jobs[poll.jobs.indexOf(job)] = next;
      // The new run counts at once, so the next waiting job finds its room taken.
      poll.running.add(live(next));
      if (next.conflict) poll.merging.add(next.repo.toLowerCase());
      poll.started[c.agent] = (poll.started[c.agent] ?? 0) + 1;
      writeJson(JOBS, poll.jobs);
      note(poll, at, `worker ${job.job} continues as ${out.job} on ${c.agent} ${c.model}${leftOf(out)}`);
      // The new run is tracked: what follows logs its failure and leaves the job as it is.
      try {
        reserved(DIR, begun, out.job);
        if (job.alerts) {
          const handled = readJson<Handled>(ALERTS, {});
          for (const k of job.alerts) if (handled[k]?.job === job.job) handled[k] = { ...handled[k], job: out.job };
          writeJson(ALERTS, handled);
        }
      } catch (e) { note(poll, at, `worker ${out.job}: after its continue: ${message(e)}`, 'warn'); }
    } catch (e) {
      // Exit 3: the candidate's agent refused the worker's mode, its CLI's version or a start without the CedarLoom hooks, or the sandbox cannot run it, and the worktree stayed with the job; it waits for the next candidate.
      if ((e as { status?: unknown }).status === 3 && c) {
        poll.refused.set(c.agent, message(e));
        note(poll, at, `worker ${job.job} waits to continue after its usage limit: ${c.agent} refused it: ${message(e)}`);
        continue;
      }
      // Its failed end replaces the limit end.
      job.stuck = true;
      delete job.outcome;
      writeJson(JOBS, poll.jobs);
      note(poll, at, `worker ${job.job} not continued, it ends as failed: ${message(e)}`, 'error');
    }
  }
  for (const k of taken) poll.running.add(k);
}

// The label UNCAPPED on a task of an open job lifts its usage caps, as `cap <task> unlimited` does, when its last addition came from a
// login with write access (writers) while no job of the task ran, and the label was not changed after it: a worker acts as the owner's
// login, and the guard refuses it the label only on the gh calls it reads. It applies once, with the later of that addition's
// time and now as the cap's at: a later `cap` wins over it, and adding the label again lifts that. A label from anyone else changes nothing and is logged once. While an
// unlimited cap at or after the addition is in force, on a pull request whose last worker the watcher stopped past its cap, it removes
// needs-owner where that stop alone set it (capStopped), as capCommand does. Adds to caps.
function uncapped(memory: Memory, jobs: Job[], caps: Caps) {
  const open = jobs.filter((j) => !j.closed);
  const tasks = [...new Set(open.flatMap((j) => keysOf(j, jobs)))].filter((k) => ENTRY.test(k));
  const items = new Map<string, LabelHistory | null>();
  // One read per 50 tasks of one issue provider; a task whose providers cannot be read is left out, logged.
  const byProvider = new Map<string, { task: string; repo: string; number: number }[]>();
  for (const task of tasks) {
    const [, repo = '', n = ''] = ENTRY.exec(task) ?? [];
    let name: string;
    try { name = namesOf(repo).issues; } catch (e) { note(memory, `${task} ${UNCAPPED}`, `not read, its providers were not read: ${message(e)}`, 'warn'); continue; }
    byProvider.set(name, [...(byProvider.get(name) ?? []), { task, repo, number: Number(n) }]);
  }
  try {
    for (const group of byProvider.values()) for (let i = 0; i < group.length; i += 50) {
      const chunk = group.slice(i, i + 50);
      const found = trackerOf(chunk[0]?.repo ?? '').labelled(chunk);
      chunk.forEach(({ task }, j) => items.set(task, found[j] ?? null));
    }
  } catch (e) { return note(memory, UNCAPPED, `not read: ${message(e)}`, 'warn'); }
  memory.seen.delete(UNCAPPED);
  const writes = new Map<string, ReturnType<typeof writers>>();
  let ends: Event[] | undefined;
  for (const [task, item] of items) {
    if (!item?.labels.some((l) => l.toLowerCase() === UNCAPPED)) continue;
    const at = `${task} ${UNCAPPED}`;
    const mine = open.filter((j) => keysOf(j, jobs).includes(task));
    const job = mine.findLast((j) => !j.handled) ?? mine.at(-1);
    if (!job) continue;
    try {
      const added = item.added.filter((e) => e.label.toLowerCase() === UNCAPPED).at(-1);
      const login = added?.actor ?? null;
      const repo = job.repo.toLowerCase();
      if (!writes.has(repo)) writes.set(repo, writers((login) => repositoryOf(job.repo).permission(job.repo, login)));
      if (!added) {
        note(memory, at, 'ignored: its addition is not among the last 50 label events', 'warn');
        continue;
      }
      if (Date.parse(added.labelUpdatedAt) > Date.parse(added.at)) {
        note(memory, at, 'ignored: the label was changed after its addition, as a rename to it would', 'warn');
        continue;
      }
      if (login === null || !writes.get(repo)?.(login)) {
        note(memory, at, `ignored: added by ${login ?? 'no actor'}, who has no write access`, 'warn');
        continue;
      }
      const time = Date.parse(added.at);
      const owner = capOf(caps, job, jobs);
      if (!owner || Date.parse(owner.at) < time) {
        // The task's jobs, each from its start to its end, or on while it is not handled.
        const keys = keysOf(job, jobs);
        ends ??= readTasks(TASKS);
        const ran = [...ends.flatMap((e) => (e.event === 'ended' && [e.issue, e.pr].some((n) => n !== null && keys.includes(`${e.repo.toLowerCase()}#${n}`)) ? [[Date.parse(e.start), Date.parse(e.at)]] : [])), ...mine.filter((j) => !j.handled).map((j) => [Date.parse(j.started), Infinity])];
        if (ran.some(([from = 0, to = 0]) => time >= from && time <= to)) {
          note(memory, at, `ignored: added while a job of its task ran, as a worker could have`, 'warn');
          continue;
        }
        // The file as it is: an unreadable caps.json stays for the owner to fix, as the cap command leaves it.
        const set: Cap = { at: new Date(Math.max(time, Date.now())).toISOString(), unlimited: true };
        edited(CAPS, () => {
          let file: Caps = {};
          try { file = parseCaps(readFileSync(CAPS, 'utf8')); } catch (e) { if ((e as NodeJS.ErrnoException).code !== 'ENOENT') throw e; }
          writeJson(CAPS, { ...file, [task]: set });
        });
        caps[task] = set;
        log(`${at}: added by ${login}, the usage caps of its task are lifted`);
      } else if (!owner.unlimited) continue;
      if (job.capped === undefined || job.pr === undefined || !job.handled) continue;
      memory.self ||= ownRepository().login();
      const last = labelTimes(job.repo, job.pr);
      if (capStopped(texts(job.repo, job.pr), memory.self, { labelled: last('labeled', NEEDS_OWNER), unlabelled: last('unlabeled', NEEDS_OWNER) }, job.started)) {
        unlabel(job.repo, job.pr);
        log(`${job.repo}#${job.pr}: ${NEEDS_OWNER} of its cap stop removed for ${UNCAPPED}`);
      }
    } catch (e) { note(memory, at, `not applied: ${message(e)}`, 'warn'); }
  }
}

// Pauses running follow-ups past a hard machine-wide threshold and resumes paused ones once the readings recover (capacity.mts
// followUpThrottle). Returns true when any job changed state.
export function throttleFollowUps(
  jobs: Job[],
  running: Set<string>,
  host: { config: HostConfig | null; machine: Machine | null },
  act: (job: Job, command: 'pause' | 'resume') => { paused?: unknown; resumed?: unknown; reason?: unknown } = (j, cmd) => provider(j.sessionProvider, cmd, j.job) as { paused?: unknown; resumed?: unknown; reason?: unknown },
  now = Date.now(),
): boolean {
  const followUps = jobs.filter((j) => !j.handled && !isTaken(j) && !j.stopped && !j.outOfTime && !j.limited && !j.waitedOut && !j.regenerate && j.followUp === true && running.has(live(j)) && (j.paused || !waitsOn(j, 'owner')));
  if (!followUps.length) return false;
  const decision = followUpThrottle(host.machine, host.config, followUps);
  if (decision.action === 'none') return false;
  let changed = false;
  for (const id of decision.jobs) {
    const job = followUps.find((j) => j.job === id);
    if (!job) continue;
    const at = `${job.repo}${job.pr === undefined ? ` ${job.branch}` : `#${job.pr}`}`;
    try {
      const out = act(job, decision.action);
      if (decision.action === 'pause') {
        if (out.paused === true) {
          job.paused = true;
          wait(job, 'unwatched', now);
          changed = true;
          log(`${at}: worker ${job.job} paused: ${decision.reason}`, 'warn');
        } else log(`${at}: worker ${job.job} not paused: ${escaped(String(out.reason ?? 'not supported'))}`, 'warn');
      } else if (out.resumed === true) {
        delete job.paused;
        endWaits(job, now, 'unwatched');
        changed = true;
        log(`${at}: worker ${job.job} resumed: ${decision.reason}`);
      } else log(`${at}: worker ${job.job} not resumed: ${escaped(String(out.reason ?? 'not supported'))}`, 'warn');
    } catch (e) {
      log(`${at}: worker ${job.job} not ${decision.action === 'pause' ? 'paused' : 'resumed'}: ${message(e)}`, 'warn');
    }
  }
  return changed;
}

export function cycle(memory: Memory) {
  Object.assign(calls, { rest: 0, graphql: 0, unchanged: 0 });
  const cfg = loader([]);
  userProviders = cfg.providers;
  const on = onOf(cfg.caps);
  const { all, jobs } = readJobs();
  for (const j of all.filter((j) => !jobs.includes(j))) log(`${j.repo}${j.pr === undefined ? '' : `#${j.pr}`} worker ${j.job}: dropped from jobs.json, it names no session provider to check, stop or clean it with`, 'warn');
  if (jobs.length < all.length) writeJson(JOBS, jobs);
  const caps = readCaps();
  uncapped(memory, jobs, caps);
  const taken = readTaken();
  if (jobs.filter((j) => !j.handled).map((j) => markTaken(j, takenOf(taken, j, jobs), Date.now())).includes(true)) writeJson(JOBS, jobs);
  const dropped = new Set<Job>();
  const running = new Set<string>();
  const waiting = new Map<string, Job>();
  const aside = new Map<string, Job>();
  const merging = new Set<string>();
  // The status each job ended with this poll, for noResult.
  const ends = new Map<Job, Status>();
  // A worker's own failure: failed without a result file, and not stopped, out of time, closed or gone.
  const crashed = (job: Job, s: Status) => s.status === 'failed' && s.result === null && !job.stopped && !job.outOfTime && !job.closed && !dropped.has(job);
  const wall = Date.now();
  // The last poll's time: a job it saw running ended since then.
  const before = Math.min(memory.clock?.wall ?? wall, wall);
  if (unwatched(memory, jobs, wall, performance.now())) writeJson(JOBS, jobs);
  const appBot = resolveAppBot(memory);
  const unhandled = jobs.filter((j) => !j.handled);
  for (const job of jobs) {
    try {
      countJob(job, jobs);
      // Handled jobs have already ended; polling their provider again is wasted work and leaks slots if their state folder is gone.
      if (job.handled) continue;
      // A task a person took (`take`) holds its slot and its pull request or branch, its time an owner wait, and the watcher leaves it
      // alone, status unread, until its release: no stop, nudge, continue, question, label or end.
      if (isTaken(job)) {
        wait(job, 'owner', Date.now());
        running.add(live(job));
        if (job.conflict) merging.add(job.repo.toLowerCase());
        continue;
      }
      // A job that waits to continue after its usage limit keeps its slots (and a conflict follow-up its repository's merge), so no
      // follow-up or second worker starts on its pull request or branch; it has no time limit while it waits. Past the wait limit it is
      // set aside (setAside): it holds its pull request or branch (aside) but no slot. One that `stop` ended, whose pull request merged
      // or closed, or whose continue failed (stuck) ends below by its status.
      if (job.limited && !job.stopped && !job.closed && !job.stuck) {
        if (!job.waitedOut && cfg.caps.waits !== false && pastWaits(job, wall, cfg.caps.waits)) setAside(job, jobs, cfg.caps.waits);
        if (job.waitedOut) aside.set(live(job), job);
        else {
          running.add(live(job));
          if (job.conflict) merging.add(job.repo.toLowerCase());
        }
        continue;
      }
      // A job set aside holds its pull request or branch but no slot, and is not read until it continues or `stop` ends it.
      if (job.waitedOut && !job.stopped && !job.closed && !job.stuck) {
        aside.set(live(job), job);
        continue;
      }
      // A job past its time limit (late), or a worker that stalled or passed its usage cap, is stopped and ends below as out of time, also when its status or
      // its stop fails (both logged), so a hung one never holds slots, ready issues, a pull request or the next time of a run. A worker
      // that waits for an answer is not stopped, and its wait does not count as active time (late). Once out of time it stays
      // ended, so an end that fails part-way is retried as one, whatever its status says.
      const what = job.schedule ? `${job.schedule} run` : 'worker';
      const now = Date.now();
      // A read of its progress that fails stalls no worker on this poll; a paused follow-up cannot make progress.
      let quiet = false;
      if (cfg.caps.progress && !job.paused) {
        try { quiet = stalled(job, now); } catch (e) { log(`${job.repo}: ${what} ${job.job}: progress not read: ${message(e)}`, 'warn'); }
      }
      // Its status; one that cannot be read is decided once its active time is known, below.
      let s: Status | undefined;
      let unread: unknown;
      try { s = provider(job.sessionProvider, 'status', job.job) as Status; } catch (e) {
        // A clean-up removed its job folder: it ends as failed by its usual end below, holds no slot and leaves jobs.json once handled.
        if (gone(e, job.job)) {
          dropped.add(job);
          s = { status: 'failed', result: null, reason: GONE };
        } else unread = e;
      }
      if (s?.result && typeof s.result === 'object' && s.result.question !== undefined && s.result.question !== null) {
        try { s = { ...s, result: { ...s.result, question: parseQuestion(s.result.question) } }; } catch (e) {
          s = { status: 'failed', ...(s.worktree === undefined ? {} : { worktree: s.worktree }), ...(s.temp === undefined ? {} : { temp: s.temp }), ...(s.session === undefined ? {} : { session: s.session }), result: null, reason: `${RESULT}: ${message(e)}` };
        }
      }
      if (s?.worktree) job.worktree = s.worktree;
      if (typeof s?.temp === 'string' && isAbsolute(s.temp)) job.temp = s.temp;
      if (s?.session && typeof s.session === 'object' && typeof s.session.id === 'string' && s.session.id && typeof s.session.open === 'string' && s.session.open) {
        job.session = { id: s.session.id, open: s.session.open };
      } else if (s?.session === null) {
        delete job.session;
      }
      // A follow-up paused past a hard machine threshold stays in its slot without spending active time or stalling until readings recover.
      if (job.paused && !job.stopped) {
        if (s === undefined) throw unread;
        if (s.status === 'running' || s.status === 'needs-you') {
          delete job.ended;
          running.add(live(job));
          if (s.status === 'needs-you') waiting.set(live(job), job);
          if (job.conflict) merging.add(job.repo.toLowerCase());
          continue;
        }
        delete job.paused;
        endWaits(job, now, 'unwatched');
      }
      // A regenerate job holds its pull request and its repository's merge while it runs, and is stopped past REGENERATE_MINUTES of
      // active time. Its end is logged, and its push counted as the conflict follow-up at this base; a failed one leaves the conflict
      // to the next poll's worker (startRegenerate). No task event, label or usage read: it runs no agent.
      if (job.regenerate && job.pr !== undefined) {
        if (s === undefined) throw unread;
        if (s.status === 'running' && !job.outOfTime && timesOf(job, now).active > REGENERATE_MINUTES) {
          provider(job.sessionProvider, 'stop', job.job);
          job.outOfTime = true;
          writeJson(JOBS, jobs);
          s = { status: 'stopped', result: null };
        }
        if (s.status === 'running') {
          running.add(live(job));
          merging.add(job.repo.toLowerCase());
          continue;
        }
        if (s.status === 'done') counted(job.repo, job.pr, job.regenerate.count, true);
        job.handled = true;
        writeJson(JOBS, jobs);
        log(`${job.repo}#${job.pr}: conflict follow-up: ${s.status === 'done' ? `${s.result?.summary ?? 'regenerated'}, no worker` : `regenerate job ${job.job} failed: ${job.outOfTime ? `stopped after ${REGENERATE_MINUTES} active minutes` : s.result?.reason ?? s.reason ?? s.status}`}`);
        continue;
      }
      const owner = capOf(caps, job, jobs);
      const cap = applied(owner, job.caps ?? {}, on);
      // The usage of a job that may still run, read before its active time decides a stop: the CI watch the scan reads becomes ci waits,
      // which active time leaves out. Logged only where a token cap is in force: a read on each poll of an uncapped job would fill the log.
      const usage = !job.stopped && !job.outOfTime && (s === undefined || s.status === 'running' || s.status === 'needs-you') ? spent(job, Object.keys(cap).some((m) => m !== 'minutes') ? log : () => {}) : null;
      if (usage && usage.ci !== null) ciWaited(job, usage.ci);
      // Past its minutes cap (its active time), a worker is stopped as one out of time, also when its status cannot be read.
      const timed = !job.stopped && !job.outOfTime && !job.ended && cap.minutes !== undefined && timesOf(job, now).active > cap.minutes;
      const overdue = quiet || timed || late(job, now, cfg.scheduleHours);
      if (s === undefined) {
        if (!overdue) throw unread;
        log(`${job.repo}: ${what} ${job.job}: status not read: ${message(unread)}`, 'warn');
        s = { status: 'running', result: null };
      }
      // An agent that refused the worker's work gets no start until the watcher restarts, as one that refused its start; a worker whose
      // pull request withPr reads as done below did work.
      if (s.refused) {
        job.refused = true;
        if (job.agent && (job.pr === undefined || job.followUp)) memory.refused.set(job.agent, escaped(s.reason ?? 'refused its work'));
      }
      // A running worker's usage of each metric switched on, for list; it is capped once one passes its cap in force. Unreadable tokens
      // never do, and keep the last usage read; minutes is its active time. The owner's cap marks only a job it applies to while it runs.
      if (s.status === 'running' && overrides(owner, on)) job.overridden = true;
      if (!overdue && s.status === 'running' && !job.stopped && on.length) {
        const all = usage && Array.isArray(usage.tokens) ? usageOf(usage.tokens) : null;
        job.used = Object.fromEntries(on.flatMap((m) => {
          const n = m === 'minutes' ? timesOf(job, now).active : all ? all[m] : job.used?.[m];
          return n === undefined ? [] : [[m, n]];
        }));
      }
      const passed = timed ? 'minutes' : !overdue && s.status === 'running' && !job.stopped ? on.find((m) => cap[m] !== undefined && job.used?.[m] !== undefined && job.used[m] > cap[m]) : undefined;
      const capped = passed !== undefined;
      if ((overdue || capped) && (job.outOfTime || s.status === 'running' || (job.schedule !== undefined && s.status === 'needs-you'))) {
        if (!job.outOfTime) {
          try { provider(job.sessionProvider, 'stop', job.job); } catch (e) { log(`${job.repo}: ${what} ${job.job} not stopped: ${message(e)}`, 'warn'); }
          job.outOfTime = true;
          if (quiet) job.stalled = true;
          if (passed !== undefined) job.capped = { metric: passed, cap: cap[passed]! };
          else if (!quiet) job.hours = cfg.scheduleHours;
          writeJson(JOBS, jobs);
        }
        s = { status: 'stopped', result: null };
      }
      // A worker at its prompt without a result file gets its one nudge (docs/providers/session.md#command), here only: no other status
      // read acts. Nudged, it runs again, and its time counts as active.
      if (s.status === 'needs-you' && s.nudge && !job.asked && !job.stopped) {
        try {
          if ((provider(job.sessionProvider, 'nudge', job.job) as { nudged?: unknown }).nudged === true) s = { ...s, status: 'running' };
        } catch (e) { log(`${job.repo}: ${what} ${job.job} not nudged: ${message(e)}`, 'warn'); }
      }
      // For list, which asked alone misses: a scheduled run waits without a question posted. Before the gh calls below,
      // which may fail; jobs.json is written after the loop.
      if (s.status === 'running' || s.status === 'needs-you') delete job.ended;
      polledStatus(job, s.status, now);
      // A worker that waits for its answer past the wait limit is set aside; the follow-up a reply starts continues it (cappedRun).
      if (s.status === 'needs-you' && job.asked && cfg.caps.waits !== false && pastWaits(job, now, cfg.caps.waits)) {
        setAside(job, jobs, cfg.caps.waits);
        aside.set(live(job), job);
        continue;
      }
      // Someone answered a waiting worker where it runs: the needs-owner its question set goes, as a reply would lift it.
      if (job.asked && job.pr !== undefined && (s.status === 'running' || s.status === 'done')) {
        if (cfg.resumeOnReply) {
          memory.self ||= ownRepository().login();
          const last = labelTimes(job.repo, job.pr);
          if (labelComment(texts(job.repo, job.pr), memory.self, { labelled: last('labeled', NEEDS_OWNER), unlabelled: last('unlabeled', NEEDS_OWNER) }, QUESTION)) {
            ownerLift(job.repo, job.pr);
            log(`${job.repo}#${job.pr}: worker ${job.job} was answered where it runs and is ${s.status}, ${NEEDS_OWNER} removed`);
          }
        }
        delete job.asked;
        writeJson(JOBS, jobs);
      }
      if (s.status === 'running') {
        running.add(live(job));
        if (job.conflict) merging.add(job.repo.toLowerCase());
        continue;
      }
      // A worker that waits for an answer still lives: no second worker beside it, and a merge, a close or a reply stops it.
      if (s.status === 'needs-you') { running.add(live(job)); waiting.set(live(job), job); }
      if (s.status === 'needs-you' && job.asked) continue;
      // `stop` found it already ended at its usage limit: it ends as stopped, as one that waited to continue would.
      if (s.limit && job.ended) { job.stopped = true; delete job.ended; }
      if (s.limit && !job.stopped && !job.outOfTime && !job.limited && !job.closed) {
        limitEnd(job, s.limit, jobs, cfg.accounts);
        running.add(live(job));
        if (job.conflict) merging.add(job.repo.toLowerCase());
        continue;
      }
      ends.set(job, s);
      if (job.schedule) {
        // Nobody answers a scheduled run: one that waits is stopped. Handled before the plan, so a run never files twice.
        if (s.status === 'needs-you') { try { provider(job.sessionProvider, 'stop', job.job); } catch (e) { log(`${job.repo}: ${job.schedule} run ${job.job} not stopped: ${message(e)}`, 'warn'); } }
        const end = s.status === 'needs-you' ? { ...s, status: 'stopped' as const, reason: 'stopped by the watcher: nobody answers a scheduled run' } : s;
        ended(job, s.status === 'done' && !job.stopped && !s.result?.question ? null : outcomeOf(job, end), end);
        job.handled = true;
        writeJson(JOBS, jobs);
        const filed = job.schedule === 'analyze' ? endAnalysis(job, s, cfg, memory) : endRun(job as Job & { schedule: Run }, s);
        log(`${job.repo}: ${what} ${job.job} ${s.status}${job.stopped ? ', stopped by cedarloom stop' : job.outOfTime ? `, stopped after ${limitOf(job)}` : ''}: ${filed}`);
        continue;
      }
      if (job.pr === undefined && (job.alerts || job.red)) {
        const line = job.alerts ? endFix(job as Job & { alerts: string[] }, s) : endRed(job as Job & { red: string; issue: number }, s, memory);
        // Its commit gets no second fix, also once its record leaves jobs.json (a job folder gone).
        if (job.red) {
          const red = memory.red.get(job.repo.toLowerCase());
          if (red === undefined || red.oid === job.red) memory.red.set(job.repo.toLowerCase(), { ...red, oid: job.red, fixed: true });
        }
        if (job.pr === undefined) {
          job.handled = true;
          ended(job, outcomeOf(job, s) ?? 'failed', s);
          const reason = s.result?.reason || s.reason;
          log(`${job.repo}: fix worker ${job.job} ${s.status}${job.outOfTime ? `, stopped after ${limitOf(job)}` : ''}: ${line}${s.result?.question ? `; its question: ${s.result.question.text}` : reason ? `: ${reason}` : ''}`);
          continue;
        }
        log(`${job.repo}: fix worker ${job.job} ${line}`);
      }
      // A build worker: its pull request, by its branch, or the one the watcher opens after a GitHub 5xx, from now on stands for it;
      // without one its issue goes to the owner (settle), with its question or reason.
      if (job.pr === undefined && !job.alerts && !job.red && !prOf(job) && !openAfter5xx(job, s)) {
        const question = s.result?.question ?? (s.status === 'needs-you' ? s.reason || null : null);
        // A worker that found every done check passing on the default branch: at bypass its issue closes (closeDone), else it goes to
        // the owner with the commit.
        const done = question || job.stopped || job.outOfTime || job.refused || s.status !== 'done' ? undefined : s.result?.done;
        if (typeof done === 'string') {
          const sha = /^[0-9a-f]{40}$/.test(done) ? done : null;
          const closed = sha === null ? null : closeDone(job, sha, appBot);
          if (closed === undefined) {
            note(memory, `${job.repo} ${job.branch}`, `worker ${job.job} reports its issue done, by a bot, and the GitHub App bot login was not read this poll: it waits for the next poll`);
            continue;
          }
          if (closed === null) settle(job, `The CedarLoom worker for this issue reports every done check already passing on the default branch${sha ? ` at ${sha}` : ', at a commit it did not name in full,'} and built nothing`);
          job.handled = true;
          ended(job, closed === null ? 'question' : 'closed', s);
          log(`${job.repo} ${job.branch}: worker ${job.job} reports its issue done: ${closed ?? `to the owner, labelled ${NEEDS_OWNER}`}`);
          continue;
        }
        // A run that failed outside its work (no result file, a stall, a GitHub 5xx): above strict, one retry from its pushed branch.
        const failure = question || job.stopped || job.closed || job.refused || dropped.has(job) ? null
          : s.status === 'failed' && s.result === null && !job.outOfTime ? 'ended without a result file'
          : job.outOfTime && job.stalled && job.capped === undefined ? 'stalled'
          : [s.result?.reason, s.reason].some((t) => t && SERVER_ERROR.test(t)) ? 'met a GitHub 5xx' : null;
        // A question goes to the owner at every level; a stop by `cedarloom stop` is the owner's own.
        const ask = question || job.stopped ? 'strict' : askOf(job.repo);
        if (failure && ask !== 'strict' && retryOnce(job, failure, ask, (memory.self ||= ownRepository().login()))) {
          job.handled = true;
          ended(job, outcomeOf(job, s) ?? 'failed', s);
          log(`${job.repo} ${job.branch}: worker ${job.job} ${failure} without a pull request, retried once by ownerAsk ${ask}`);
          continue;
        }
        settle(job, `The CedarLoom worker for this issue ${question ? 'asked a question' : job.outOfTime ? `ran out of time (${limitOf(job)})` : s.status === 'failed' ? 'failed' : `ended (${s.status})`} without a pull request`, question || s.result?.reason || null, ask === 'bypass' ? (memory.self ||= ownRepository().login()) : undefined);
        // Nobody would answer a waiting one with no pull request to ask on.
        if (s.status === 'needs-you') provider(job.sessionProvider, 'stop', job.job);
        job.handled = true;
        ended(job, outcomeOf(job, s) ?? 'failed', s);
        log(`${job.repo} ${job.branch}: worker ${job.job} ${s.status} without a pull request`);
        continue;
      }
      if (job.pr === undefined) continue;
      if (!job.followUp) s = withPr(s, job.pr);
      if (job.outOfTime) {
        const raise = job.capped === undefined ? '' : ` To go on with a higher cap or none: \`cedarloom cap ${job.repo}#${job.pr} ${job.capped.metric === 'tokens' ? '<tokens|x2|unlimited>' : '<x2|unlimited>'}\`, or for none add the label \`${UNCAPPED}\`.`;
        // Above strict, a capped worker's pull request with no red check takes the default: no needs-owner, the usual rules. At bypass
        // every worker out of time does, also with a red check and after answering trusted text.
        const level = askOf(job.repo);
        const ask = level === 'bypass' || (job.capped !== undefined && !job.requested) ? level : 'strict';
        const viewed = ask === 'strict' ? null : repositoryOf(job.repo).pullRequest(job.repo, job.pr);
        const view = viewed && { labels: viewed.labels, checks: repositoryOf(job.repo).commitChecks(job.repo, viewed.headRefOid) };
        if (view && ask !== 'strict' && capDefault(ask, view)) {
          // cl:session and the issue's claim go first, as for a worker that ended, so held() lets the usual rules go on; a failed call
          // keeps the job for the next poll.
          dropLabel(job.repo, job.pr, SESSION);
          settle(job);
          // At bypass, a stop balanced takes too counts as the usage cap's default.
          const pr = job.pr, kind = ask !== 'bypass' || (job.capped !== undefined && !job.requested && capDefault('balanced', view)) ? 'usage cap' : 'out of time';
          defaulted({ repo: job.repo, n: pr, kind, ask, reason: `its worker ran out of time (${limitOf(job)})` }, () => comment(job.repo, pr, `${OUT_OF_TIME} (${limitOf(job)}) and was stopped. ${ask === 'bypass' ? `${BYPASS} the usual rules instead of asking: it gets no \`${NEEDS_OWNER}\`, follow-ups go on within their caps, and it merges once green.` : `No check of its pull request is red, so by \`ownerAsk\` ${ask} CedarLoom takes the default in place of asking you: it goes on by its usual rules and merges once green.`} To look first, add \`${NEEDS_OWNER}\`.${raise}`));
          job.handled = true;
          ended(job, outcomeOf(job, s), s);
          log(`${job.repo}#${job.pr}: worker ${job.job} stopped after ${limitOf(job)}${ask === 'bypass' ? '' : ', no red check'}: no ${NEEDS_OWNER} by ownerAsk ${ask}`);
          continue;
        }
        // The label first: a failed comment is posted again next poll, a posted one never twice.
        const stopped = `worker ${job.job} stopped after ${limitOf(job)}, labelled ${NEEDS_OWNER}`;
        ownerLabel(job.repo, job.pr, stopped, job.capped?.metric ?? null);
        // A capped one names the command that sets its cap again, removes this needs-owner and lets a follow-up go on (capCommand).
        comment(job.repo, job.pr, `${OUT_OF_TIME} (${limitOf(job)}) and was stopped, so it waits for you.${raise}`);
        job.handled = true;
        ended(job, outcomeOf(job, s), s);
        log(`${job.repo}#${job.pr}: ${stopped}`);
        continue;
      }
      // needs-you is a question too, posted once while the worker waits (asked); its end still gets handled, with the question of
      // its result. `stop` is the owner's: no comment on its pull request.
      const { question, taken, ended: end } = workerEnd(s, !!job.stopped, () => askOf(job.repo));
      // A worker that ended leaves its pull request to the watcher. cl:session goes first, so a failed removal posts no question twice;
      // a call that fails holds the pull request this poll (running, in the catch) and is tried again next poll.
      // A follow-up that crashed within QUICK_MINUTES costs no try (decide): it may have ended right after the last poll. Posted before
      // its end, so a failed post is posted again next poll.
      if (end && job.followUp && crashed(job, s)) job.quick ??= before - Date.parse(job.started) < QUICK_MINUTES * 60_000;
      const quick = end && job.quick === true;
      if (end) {
        dropLabel(job.repo, job.pr, SESSION);
        settle(job);
      }
      if (quick) comment(job.repo, job.pr, NO_TRY);
      const pr = job.pr;
      if (taken) defaulted({ repo: job.repo, n: pr, kind: 'worker', ask: taken.ask, reason: 'a question of its worker', choice: taken.text }, () => comment(job.repo, pr, defaultComment(taken.text, taken.ask)));
      const said = `worker ${job.job} ${job.stopped ? 'stopped by cedarloom stop' : s.status}${question ? `, question posted, labelled ${NEEDS_OWNER}` : taken ? `, its default posted by ownerAsk ${taken.ask}` : !job.stopped && s.reason ? `: ${s.reason}` : ''}${end ? `, ${SESSION} off` : ''}${quick ? ', counts no try' : ''}`;
      if (question) {
        // The question first, then the label: replies (watch.mts) reads that order back as the label's reason.
        comment(job.repo, job.pr, questionComment(question));
        ownerLabel(job.repo, job.pr, said);
      }
      if (end) {
        job.handled = true;
        ended(job, outcomeOf(job, s), s);
      } else job.asked = true;
      log(`${job.repo}#${job.pr}: ${said}`);
    } catch (e) {
      // A worker whose state cannot be read may still run: no second worker starts beside it. One whose job folder is gone runs nowhere.
      if (!dropped.has(job)) {
        running.add(live(job));
        if (job.conflict || job.regenerate) merging.add(job.repo.toLowerCase());
      }
      log(`${job.repo}${job.pr === undefined ? ` ${job.branch}` : `#${job.pr}`}: worker ${job.job}: ${message(e)}`, 'error');
    }
  }
  const host = measureMachine(DIR);
  if (throttleFollowUps(jobs, running, host)) writeJson(JOBS, jobs);
  // A job that ended this poll stops its containers, so the next workers get their memory; its cleanup removes them later. One whose
  // job folder is gone may still run: its containers stay.
  for (const job of unhandled.filter((j) => j.handled && j.worktree && !dropped.has(j))) {
    const lines = removals({ ...endContainers(job.worktree as string, cfg.containerEngine), removed: [] });
    if (lines.length) log(`${job.repo}${job.pr === undefined ? ` ${job.branch}` : `#${job.pr}`}: worker ${job.job} ended: ${lines.join('; ')}`);
  }
  // A failed end without a result file and without a pull request (a follow-up's is its starting point) adds to its agent's ends in a
  // row; any other end clears them. The NO_RESULT_ENDS-th holds the agent's starts for an hour (admitted).
  const noResult = (memory.noResult ??= new Map());
  for (const [job, s] of ends) {
    if (!job.handled || !job.agent) continue;
    const was = noResult.get(job.agent) ?? { ends: 0, until: 0 };
    const count = crashed(job, s) && (job.pr === undefined || job.followUp === true) ? was.ends + 1 : 0;
    if (count < NO_RESULT_ENDS) { noResult.set(job.agent, { ...was, ends: count }); continue; }
    noResult.set(job.agent, { ends: 0, until: Date.now() + HOUR });
    log(`${job.agent}: ${NO_RESULT_ENDS} workers in a row ended without a result, no start on ${job.agent} for an hour`, 'warn');
  }
  // An end that failed part-way keeps its job, to be ended again next poll. One with a pull request stays, handled, until it merges
  // or closes (pollRepo), so a merge still records its outcome.
  const freed = jobs.filter((j) => dropped.has(j) && j.handled && j.pr === undefined);
  if (freed.length) {
    for (const j of freed) log(`${j.repo}: worker ${j.job}: job folder gone, dropped`);
    jobs.splice(0, jobs.length, ...jobs.filter((j) => !freed.includes(j)));
    writeJson(JOBS, jobs);
  }
  // This poll's: a `poll` during it counts for the next one.
  const asked = memory.asked === true;
  memory.asked = false;
  const repos = watched(cfg, memory);
  for (const k of memory.scoped.keys()) if (!repos.some(([repo]) => repo.toLowerCase() === k)) memory.scoped.delete(k);
  readHeads(repos, memory);
  const queueDue = asked || Date.now() - (memory.issuesRead.get(QUEUE_READ) ?? 0) >= ALERT_POLL;
  if (queueDue) memory.issuesRead.set(QUEUE_READ, Date.now());
  const poll: Poll = { ...memory, begun: Date.now(), asked, cfg, jobs, caps, takes: taken, appBot, running, waiting, aside, merging, redWaits: new Set(), hostWaits: new Set(), starts: [], committed: new Map(), unguarded: new Map(), queued: queueDue ? readQueue(repos, memory) : new Map(), started: {}, handled: [], pulls: new Map() };
  // The repositories whose poll failed: the change probe keeps reading their pull requests.
  const unread: string[] = [];
  for (const [repo, path] of repos) {
    try {
      // The watcher's login, read once; without it no repository is polled, while the workers above are still handled.
      memory.self ||= ownRepository().login();
      if (!memory.self) throw new Error('gh names no login');
      pollRepo(repo, path, { ...poll, self: memory.self });
      poll.seen.delete(repo);
    } catch (e) {
      unread.push(repo.toLowerCase());
      note(poll, repo, message(e), 'error');
    }
  }
  // A repository of jobs.json that is not polled (switched off, say) still frees the jobs of its merged and closed pull requests.
  const polled = new Set(repos.map(([repo]) => repo.toLowerCase()));
  for (const repo of new Map(jobs.filter((j) => !polled.has(j.repo.toLowerCase())).map((j) => [j.repo.toLowerCase(), j.repo])).values()) {
    try {
      retireClosed(repo, repositoryOf(repo).pullRequests(repo, { state: 'open', limit: 200 }), poll);
      poll.seen.delete(`${repo} jobs`);
    } catch (e) { note(poll, `${repo} jobs`, `not retired, tried again next poll: ${message(e)}`, 'warn'); }
  }
  continueLimited(poll);
  startAll(poll);
  try { pollLeftover(poll, repos); } catch (e) { note(poll, 'leftover run', message(e), 'error'); }
  writeJson(JOBS, jobs);
  writePulls(cfg, repos, poll.pulls, memory.discovered);
  try { pruneCaps(jobs); } catch (e) { note(poll, 'caps', `not pruned, tried again next poll: ${message(e)}`, 'warn'); }
  try { pruneTaken(jobs); } catch (e) { note(poll, 'taken', `not pruned, tried again next poll: ${message(e)}`, 'warn'); }
  log(`GitHub calls this poll: ${calls.rest} REST, ${calls.unchanged} of them answered 304 (not counted by GitHub), ${calls.graphql} GraphQL`, 'debug');
  return { cfg, repos, handled: poll.handled, unread, scopes: scopesNow(poll), machine: host.machine };
}

// The machine checks (machine.mts), before each poll, on the engine the user config names (containerEngine) and no other: an unused
// Podman holds nothing. Each failed check is logged; a notification goes out at an incident's start and at its recovery, and a Podman
// that does not answer gets one `podman machine start` per incident, which the poll does not wait for.
export async function checkMachine(machine: { incident: Incident | null }) {
  const cfg = loader([]);
  if (cfg.containerEngine !== 'podman') {
    if (machine.incident) log('machine check: no containerEngine, the machine incident ends');
    machine.incident = null;
    return;
  }
  // A podman on no folder of PATH fails Podman answers.
  const run = (args: string[]) => execFileSync(program('podman'), args, { encoding: 'utf8', env: watcherEnv(), stdio: ['ignore', 'pipe', 'pipe'], timeout: 30_000, killSignal: 'SIGKILL', windowsHide: true });
  const now = readings(run, process.platform === 'linux');
  for (const r of now) if (!r.ok) log(`machine check: ${r.check} failed (${r.value})`, 'warn');
  const { incident, notification } = step(machine.incident, now);
  machine.incident = incident;
  if (incident && !incident.started && now.some((r) => r.check === ANSWERS && !r.ok)) {
    incident.started = true;
    const done = (e: unknown) => (e ? log(`machine check: podman machine start failed: ${message(e)}`, 'warn') : log('machine check: podman machine start ran'));
    try { execFile(program('podman'), ['machine', 'start'], { env: watcherEnv(), timeout: 5 * 60_000, killSignal: 'SIGKILL', windowsHide: true }, done); } catch (e) { done(e); }
  }
  if (notification) await notify(notification, cfg.files.user, log);
}

// With notify.heartbeat in the user config, one GET to that URL after a finished poll, to `<url>/fail` while a machine incident is
// open, so a service such as healthchecks.io reports a watcher that went quiet (https://healthchecks.io/docs/signaling_failures/).
// heartbeat.json keeps the last ping's time and whether it was sent, which `cedarloom doctor` shows; why one failed is in the log only,
// so no text of the response reaches the file.
export async function heartbeat(userFile: string | undefined, failing: boolean) {
  const url = notifyUrl(userFile, 'heartbeat', 'heartbeat', log);
  if (!url) return;
  const why = await send(failing ? `${url.replace(/\/+$/, '')}/fail` : url, {}, 'heartbeat', log);
  try { writeJson(HEARTBEAT, { at: new Date().toISOString(), sent: why === null }); } catch (e) { log(`heartbeat.json not written: ${message(e)}`, 'warn'); }
}

// The working folders of this machine's processes that this user can read.
const cwds = () => [...processCwds().values()];

// The worktrees of repo's clone on this machine, each folder in the case on disk, as lsof and /proc report it, with its branch or null
// when detached; none without a clone. A folder gone (prunable) is left out. MATCHABLE: a folder the process check can match, as in
// cleanAgentWorktrees.
type Worktree = { dir: string; branch: string | null };
const MATCHABLE = /^[\x20-\x5b\x5d-\x7e]+$/;
function worktreesOf(repo: string, path: string | undefined): Worktree[] {
  const clone = cloneOf(repo, path, false);
  if (clone === undefined) return [];
  return hookFreeGit(clone)('worktree', 'list', '--porcelain', '-z').split('\0\0').map((record) => record.split('\0')).flatMap((lines) => {
    const listed = lines.find((l) => l.startsWith('worktree '))?.slice('worktree '.length);
    if (!listed || lines.some((l) => l.startsWith('prunable'))) return [];
    const branch = lines.find((l) => l.startsWith('branch refs/heads/'))?.slice('branch refs/heads/'.length) ?? null;
    try { return [{ dir: realpathSync.native(listed), branch }]; } catch { return []; }
  });
}

// The paths every process of this user holds open, working folders included, from one lsof run; openPaths: none, logged, when lsof
// fails.
const lsofPaths = () => heldPaths(exec(program('lsof'), ['-n', '-P', '-w', '-F', 'n']));
const openPaths = (kept: string) => {
  try { return lsofPaths(); } catch (e) { log(`cleanup: open files not read, ${kept} kept: ${message(e)}`, 'warn'); return undefined; }
};
const MIB = 2 ** 20;
const logRemovals = (at: string, out: { removed: { path: string; bytes: number }[]; failed: { path: string; why: string }[] }) => {
  for (const r of out.removed) log(`${at}: removed ${r.path} (${(r.bytes / MIB).toFixed(1)} MiB on disk)`);
  for (const f of out.failed) log(`${at}: ${f.path} not removed: ${f.why}`, 'warn');
};
// Claude Code's session scratch root, as its CLAUDE_CODE_TMPDIR documents it, and its config folders: each ~/.claude* folder and
// CLAUDE_CONFIG_DIR.
const scratchRoot = () => {
  const set = process.env['CLAUDE_CODE_TMPDIR'];
  return join(set && isAbsolute(set) ? set : process.platform === 'darwin' ? '/tmp' : tmpdir(), `claude-${process.getuid?.()}`);
};
const configDirs = () => {
  const set = process.env['CLAUDE_CONFIG_DIR'];
  const dirs = readdirSync(homedir()).filter((name) => name.startsWith('.claude')).map((name) => join(homedir(), name))
    .filter((dir) => { try { return statSync(dir).isDirectory(); } catch { return false; } });
  return set && isAbsolute(set) ? [...dirs, set] : dirs;
};

// A row of clean --dry-run: one job folder the cleanup covers, its age in days (since its start; for a folder no jobs.json record
// lists, since its last change), the size of its worktree (of the job folder for an unlisted one; null when not read) and what the
// cleanup would do with it, why.
type CleanRow = { job: string; repo: string | null; pr: number | null; age: number; bytes: number | null; verdict: 'remove' | 'salvage' | 'prune dependencies' | 'keep'; reason: string };

// The cleanup's verdict on each job folder it covers (cleanup), changing nothing: each jobs.json job, then each job folder of
// UNLISTED_PROVIDERS that no record lists. A built-in provider answers through its cleanup's --dry-run; an extension session provider, whose
// cleanup may not know that flag, is not asked.
function cleanPlan(): CleanRow[] {
  const now = Date.now(), day = 24 * HOUR;
  const size = (path: string | undefined) => { if (!path) return null; try { return walk(path).bytes; } catch { return null; } };
  const dry = (name: string, id: string) => provider(name, 'cleanup', id, '--dry-run') as Refused;
  const date = (time: number) => new Date(time).toISOString().slice(0, 10);
  let open: string[] | undefined;
  try { open = lsofPaths(); } catch { open = undefined; }
  const { jobs } = readJobs();
  const rows: CleanRow[] = [];
  for (const job of jobs.filter((j) => !j.continued)) {
    const row = (bytes: number | null, verdict: CleanRow['verdict'], reason: string) => rows.push({ job: job.job, repo: job.repo, pr: job.pr ?? null, age: Math.floor((now - Date.parse(job.started)) / day), bytes, verdict, reason });
    try {
      if (!PROVIDERS.includes(job.sessionProvider)) { row(null, 'keep', 'not checked: an extension session provider'); continue; }
      const { daysKept: days } = loader(['--repo', job.repo]);
      const s = provider(job.sessionProvider, 'status', job.job) as Status;
      const bytes = size(s.worktree);
      const pr = job.pr === undefined ? null : repositoryOf(job.repo).pullRequest(job.repo, job.pr);
      const why = job.pr === undefined || job.closed ? retire(job, s.status, pr?.state ?? null, now, days) : null;
      if (why) {
        const out = dry(job.sessionProvider, job.job);
        const due = salvageDue(job, pr?.state ?? null, pr?.closedAt ?? null, now, days);
        if (out.wouldRemove) row(bytes, 'remove', why);
        else if (due && out.salvage === true) row(bytes, 'salvage', `${why}; ${out.reason}, saved to ${join(SALVAGE, job.job)} first`);
        else if (out.salvage === true && pr?.closedAt) row(bytes, 'keep', `${out.reason}; salvaged from ${date(Date.parse(pr.closedAt) + days * day)}`);
        else row(bytes, 'keep', [out.reason ?? 'refused', ...(typeof out.salvage === 'string' && pr?.closedAt ? [out.salvage] : [])].join('; '));
        continue;
      }
      const dependencies = s.worktree && finished(job, s.status) ? pruneDependencies(job, s.status, s.worktree, s.sandbox, s.repo, hookFreeGit(s.worktree), open ?? [], false).removed : [];
      const folders = `${dependencies.length} dependency folders, ${dependencies.reduce((sum, d) => sum + d.bytes, 0)} bytes`;
      if (dependencies.length) row(bytes, open ? 'prune dependencies' : 'keep', open ? folders : `${folders}, kept: no lsof to see the processes that hold them`);
      else row(bytes, 'keep', pr && !job.closed ? `its pull request is ${pr.state.toLowerCase()}` : finished(job, s.status) ? `ended; it goes ${days} days after its start` : `the worker is ${s.status}`);
    } catch (e) { row(null, 'keep', `not checked: ${message(e)}`); }
  }
  const { daysKept } = loader([]);
  const listed = new Set(jobs.map((j) => j.job));
  for (const name of UNLISTED_PROVIDERS) {
    for (const { job, dir, changed } of unlisted(join(DIR, '..', 'session', name), listed)) {
      let last = now;
      const row = (verdict: CleanRow['verdict'], reason: string) => rows.push({ job, repo: null, pr: null, age: Math.floor((now - last) / day), bytes: size(dir), verdict, reason });
      try {
        last = changed();
        if (now - last < unlistedKept(daysKept)) { row('keep', `no jobs.json record lists it; it goes ${daysKept} days after its last change`); continue; }
        const out = dry(name, job);
        row(out.wouldRemove ? 'remove' : 'keep', out.wouldRemove ? 'no jobs.json record lists it' : out.reason ?? 'refused');
      } catch (e) { row('keep', `not checked: ${message(e)}`); }
    }
  }
  return rows;
}

// clean: asks the running watcher for its daily cleanup at its next poll, which it wakes.
function cleanNow() {
  if (!lead(readJson<Watcher | null>(WATCHER, null))) throw new Error('the watcher is not running; it cleans up when it starts');
  writeFileSync(CLEAN_NOW, '', { mode: 0o600 });
  return { cleanup: 'requested', ...wakeNow() };
}

// The daily cleanup, on this machine only: removes ended workers through the provider (their containers, running ones stopped first, and images too), also for a
// repository whose config is refused, as daysKept is the machine's; prunes worktrees whose folder is gone,
// removes merged agent worktrees and deletes local branches of merged pull requests in the watched clones that exist; it makes no clone and deletes none. In a finished worker
// it keeps it removes the dependency folders, and it removes old Claude Code session scratch folders; without lsof both stay. Work only
// this machine holds stays, listed in the log, until a built-in provider salvages it daysKept days after its pull request merged or
// closed (salvageDue), and so do stopped containers outside the providers' state folders and low disk. Containers a worker
// started in the worktree of a plain job that no longer runs, or in a plain slot no job holds, go, running ones stopped first, and
// other stopped ones whose folder is gone a day after they stopped, each with the images built for it, and on those engines and containerEngine the shared dev container
// images and package cache volumes of the repositories it no longer covers. watched: what the last poll watched; the
// repositories of jobs.json that it no longer watches (archived, switched off, no longer pushable) get the cleanup too. A job folder of
// UNLISTED_PROVIDERS that no jobs.json record lists goes through the provider's cleanup daysKept days after its last change. While
// scripts (monitor.scripts) is on, the mishap detectors run last.
export function cleanup(watched: [string, string | undefined][], daysKept: number, scripts: boolean, containerEngine: string | null) {
  log('cleanup started');
  const open = openPaths('dependency folders');
  const { jobs } = readJobs();
  const repos = new Map(watched.map(([repo, path]) => [repo.toLowerCase(), [repo, path] as const]));
  for (const job of jobs) if (!repos.has(job.repo.toLowerCase())) repos.set(job.repo.toLowerCase(), [job.repo, undefined]);
  const clones: string[] = [];
  for (const [repo, path] of repos.values()) {
    const at = `cleanup ${repo}`;
    // The workers need only daysKept, which the project config may not set: they go also when the repository's config is refused.
    try {
      const { daysKept: days } = loader(['--repo', repo]);
      for (const job of jobs.filter((j) => j.repo.toLowerCase() === repo.toLowerCase() && !j.continued)) {
        try {
          let s: Status;
          try {
            s = provider(job.sessionProvider, 'status', job.job) as Status;
          } catch (e) {
            // A job with a pull request stays until its pull request's closed event is written (retireClosed).
            if (job.handled && job.count === undefined && (job.pr === undefined || job.closed) && missingJob(e)) {
              jobs.splice(jobs.indexOf(job), 1);
              log(`${at}: worker ${job.job}: state gone, removed from jobs.json`);
              continue;
            }
            throw e;
          }
          const pr = job.pr === undefined ? null : repositoryOf(repo).pullRequest(repo, job.pr);
          const why = job.pr === undefined || job.closed ? retire(job, s.status, pr?.state ?? null, Date.now(), days) : null;
          if (why) {
            // The provider refuses a running worker, an unfinished git operation and a worktree with uncommitted, untracked or unpushed
            // work; a built-in one salvages that work daysKept days after its pull request closed, and removes it then.
            const salvage = PROVIDERS.includes(job.sessionProvider) && salvageDue(job, pr?.state ?? null, pr?.closedAt ?? null, Date.now(), days) ? ['--salvage', join(SALVAGE, job.job)] : [];
            const out = provider(job.sessionProvider, 'cleanup', job.job, ...salvage) as Cleaned;
            log(`${at}: worker ${job.job}: ${why}, ${cleaned(out)}`);
            if (out.removed) { jobs.splice(jobs.indexOf(job), 1); continue; }
          }
          // A provider without a worktree yet reports none.
          if (open && s.worktree) logRemovals(`${at}: worker ${job.job}`, pruneDependencies(job, s.status, s.worktree, s.sandbox, s.repo, hookFreeGit(s.worktree), open));
        } catch (e) { log(`${at}: worker ${job.job}: ${message(e)}`, 'warn'); }
      }
      writeJson(JOBS, jobs);
    } catch (e) { log(`${at}: workers not checked: ${message(e)}`, 'error'); }
    try {
      const read = repoConfig(repo);
      if (!read) { log(`${at}: no commits yet, skipped`); continue; }
      const { base } = read;
      const clone = cloneOf(repo, path, false);
      if (clone === undefined) continue;
      clones.push(clone);
      const git = hookFreeGit(clone);
      // A worktree whose folder is gone holds nothing; git marks it prunable.
      const prunable = git('worktree', 'list', '--porcelain', '-z').split('\0\0').map((record) => record.split('\0'))
        .filter((lines) => lines.some((l) => l.startsWith('prunable'))).map((lines) => lines[0]?.slice('worktree '.length));
      if (prunable.length) { git('worktree', 'prune'); log(`${at}: pruned worktrees ${prunable.join(', ')}`); }
      const mergedOf = (branch: string) => repositoryOf(repo).pullRequests(repo, { state: 'merged', head: branch })
        .filter((pr) => pr.headRefName === branch && !pr.isCrossRepository && COMMIT.test(pr.headRefOid));
      try {
        const agents = cleanAgentWorktrees(hookFreeGit, clone, mergedOf, cwds);
        if (agents.removed.length) log(`${at}: removed agent worktrees ${agents.removed.join(', ')}`);
        for (const k of agents.kept) log(`${at}: kept agent worktree ${k.worktree}: ${k.why}`);
      } catch (e) { log(`${at}: agent worktrees not checked: ${message(e)}`, 'warn'); }
      const { deleted, kept } = cleanBranches(git, base, mergedOf);
      if (deleted.length) log(`${at}: deleted branches ${deleted.join('; ')}`);
      for (const k of kept) log(`${at}: kept branch ${k.branch}: ${k.why}`);
    } catch (e) { log(`${at}: ${message(e)}`, 'warn'); }
  }
  const listed = new Set(jobs.map((j) => j.job));
  for (const name of UNLISTED_PROVIDERS) {
    try {
      const { removed, kept } = cleanUnlisted(join(DIR, '..', 'session', name), listed, Date.now(), daysKept, (id) => {
        const out = provider(name, 'cleanup', id) as Cleaned;
        if (out.removed && out.containers && (out.containers.removed.length || out.containers.kept.length)) log(`cleanup: ${name} job folder ${id}: ${cleaned(out)}`);
        return out;
      });
      if (removed.length) log(`cleanup: ${name} job folders no jobs.json record lists, removed: ${removed.join(', ')}`);
      for (const k of kept) log(`cleanup: ${name} job folder ${k.job}, which no jobs.json record lists, kept: ${k.why}`);
    } catch (e) { log(`cleanup: ${name} job folders not read: ${message(e)}`, 'warn'); }
  }
  // The containers a worker started in the worktree of a plain job that no longer runs, in a plain slot no job holds, or in another
  // folder that is gone, which no job's cleanup reaches (staleContainers), and the images built for them; then the shared images and
  // volumes of the repositories this cleanup does not cover, named from each clone it covers as devcontainer.mts names them from a
  // worker's worktree. A clone that exists but cannot be
  // named stops this step, so no image or volume of a watched repository goes for it; one not cloned yet has none.
  try {
    const plain = join(DIR, '..', 'session', 'plain');
    const covered = new Set([...repos.values()].map(([repo, path]) => cloneDir(repo, path)).filter((dir) => existsSync(dir)).map((dir) => imageRepository(dir)));
    const roots = PROVIDERS.map((name) => join(DIR, '..', 'session', name));
    const jobs = jobsAt(roots);
    const lines = removals(removeContainers(staleContainers(jobContainers(roots, undefined, (folder) => { const held = jobs.jobsOf(folder); return held.length === 1 ? held[0]?.id : undefined; }), Date.now(), plain, jobs, (id) => workerRuns(readJob(plain, id))), { watched: covered, engines: containerEngine === null ? [] : [containerEngine] }));
    if (lines.length) log(`cleanup: worker containers: ${lines.join('; ')}`);
  } catch (e) { log(`cleanup: worker containers: ${message(e)}`, 'warn'); }
  for (const engine of ['podman', 'docker']) {
    let path: string;
    try { path = program(engine); } catch { continue; }
    try {
      const names = exec(path, ['ps', '-a', '--filter', 'status=exited', '--format', '{{.Names}}']).split('\n').filter(Boolean);
      if (names.length) log(`cleanup: ${names.length} stopped ${engine} containers, not removed: ${names.join(', ')}`);
    } catch (e) { log(`cleanup: ${engine} containers not read: ${message(e)}`, 'warn'); }
  }
  // Read again: the work above can take minutes.
  const openNow = process.getuid && openPaths('session scratch folders');
  if (openNow) {
    try { logRemovals('cleanup: session scratch', sweepSessions(scratchRoot(), configDirs(), openNow, Date.now())); } catch (e) { log(`cleanup: session scratch: ${message(e)}`, 'warn'); }
  }
  for (const path of new Set([DIR, ...clones])) {
    try {
      const disk = statfsSync(path);
      if (disk.bavail * disk.bsize < DISK_FLOOR) log(`cleanup: low disk: ${((disk.bavail * disk.bsize) / 2 ** 30).toFixed(1)} GiB free at ${path}, under ${DISK_FLOOR / 2 ** 30}`, 'warn');
    } catch (e) { log(`cleanup: free disk at ${path} not read: ${message(e)}`, 'warn'); }
  }
  // The mishap detectors print a line per cause they recorded.
  if (scripts) try { for (const line of exec(process.execPath, [MISHAP, 'detect']).split('\n').filter(Boolean)) log(`cleanup: mishap ${line}`); } catch (e) { log(`cleanup: mishaps not detected: ${message(e)}`, 'warn'); }
  log('cleanup done');
}

// The workers of jobs.json still alive, for an end line: those not handled, stopped, ended or waiting after a usage limit, a plain
// worker only while its process runs.
function alive(): string {
  const plain = join(DIR, '..', 'session', 'plain');
  const runs = (j: Job) => { try { return workerRuns(readJob<{ pid: number; started: string }>(plain, j.job)); } catch { return false; } };
  try {
    const n = readJobs().jobs.filter((j) => !j.handled && !j.stopped && !j.ended && !j.limited && (j.sessionProvider !== 'plain' || runs(j))).length;
    return `${n} worker${n === 1 ? '' : 's'} alive`;
  } catch (e) { return `workers alive not read: ${message(e)}`; }
}

type RateLimits = Record<'core' | 'graphql', { limit: number; remaining: number; reset: number }>;
// The account's core and GraphQL rate limits, reset in epoch ms; null when the read fails. GitHub does not count this read.
function rateLimits(): RateLimits | null {
  try {
    const r = ownRepository().rateLimits();
    return { core: { ...r.core, reset: r.core.reset * 1000 }, graphql: { ...r.graphql, reset: r.graphql.reset * 1000 } };
  } catch { return null; }
}
// Each rate limit at a poll's end with what the poll's own calls spent of it: REST calls less those answered 304, and GraphQL calls.
const budgetsOf = (after: RateLimits): Budget[] => [{ ...after.core, spent: calls.rest - calls.unchanged }, { ...after.graphql, spent: calls.graphql }];

// pulls.json: per watched repository its poll time and config, per discovered watch.owners login its poll time, and per open pull
// request (owner/repo#n) its listed fields, its checks and updatedAt. A watched repository whose poll failed this cycle keeps its previous
// entry with its old poll time so it ages out after two polls; an unwatched repository is dropped.
function writePulls(cfg: Config, repos: [string, string | undefined][], polled: Map<string, PolledRepo>, discovered: Memory['discovered']) {
  const watched = new Set(repos.map(([repo]) => repo.toLowerCase()));
  let prevRepos: Record<string, PolledEntry> = {};
  let prevPulls: Record<string, Pr> = {};
  try {
    const doc = readJson<unknown>(PULLS, null);
    if (doc && typeof doc === 'object' && !Array.isArray(doc)) {
      const r = (doc as Record<string, unknown>)['repos'];
      const p = (doc as Record<string, unknown>)['pulls'];
      if (r && typeof r === 'object' && !Array.isArray(r)) prevRepos = r as Record<string, PolledEntry>;
      if (p && typeof p === 'object' && !Array.isArray(p)) prevPulls = p as Record<string, Pr>;
    }
  } catch { /* starts over */ }
  const nextRepos: Record<string, PolledEntry> = {};
  const nextPulls: Record<string, Pr> = {};
  for (const [repo, entry] of Object.entries(prevRepos)) {
    const lower = repo.toLowerCase();
    if (!watched.has(lower) || polled.has(lower)) continue;
    nextRepos[repo] = entry;
  }
  for (const [k, pr] of Object.entries(prevPulls)) {
    const split = k.lastIndexOf('#');
    const lower = split > 0 ? k.slice(0, split).toLowerCase() : '';
    if (!watched.has(lower) || polled.has(lower)) continue;
    nextPulls[k] = pr;
  }
  for (const entry of polled.values()) {
    const { repo, prs, ...meta } = entry;
    nextRepos[repo] = meta;
    for (const pr of prs) nextPulls[`${repo}#${pr.number}`] = pr;
  }
  const recorded = new Set(Object.keys(nextRepos).map((r) => r.toLowerCase()));
  const now = new Date().toISOString();
  const owners: Record<string, string> = {};
  for (const owner of Object.keys(cfg.watch.owners)) {
    const lower = owner.toLowerCase();
    if (cfg.watch.owners[owner]?.enabled !== false && discovered.has(lower) && repos.every(([r]) => r.split('/')[0]?.toLowerCase() !== lower || recorded.has(r.toLowerCase()))) owners[owner] = now;
  }
  try { writeJson(PULLS, { owners, repos: nextRepos, pulls: nextPulls }); } catch (e) { log(`pulls.json not written: ${message(e)}`, 'error'); }
}

// notes.json at a watcher's start, empty, and after each of its polls.
const writeNotes = () => { try { writeJson(NOTES, [...notes.values()]); } catch (e) { log(`notes.json not written: ${message(e)}`, 'error'); } };

// Planned stop intent written before SIGTERM so the watcher records why a planned run ended (stop, update, restart, handover, shutdown).
// Targets match both pid and process start time (as isUp checks them) so a reused PID never inherits a stale intent.
type TargetProc = { pid: number; started: string };
type StopIntent = { reason: PlannedReason; targets: TargetProc[]; at: string };
const END_REASONS = ['restart', 'update'] as const;
const isTargetProc = (v: unknown): v is TargetProc =>
  Boolean(v && typeof v === 'object' && !Array.isArray(v) && typeof (v as TargetProc).pid === 'number' && typeof (v as TargetProc).started === 'string');
const isStopIntent = (v: unknown): v is StopIntent =>
  Boolean(v && typeof v === 'object' && !Array.isArray(v)
    && (PLANNED_REASONS as readonly string[]).includes(String((v as StopIntent).reason))
    && Array.isArray((v as StopIntent).targets) && (v as StopIntent).targets.every(isTargetProc));
const matchesTargets = (intent: StopIntent, targets: TargetProc[]) =>
  intent.targets.some((t) => targets.some((s) => s.pid === t.pid && s.started === t.started));
const hasLiveStopIntent = (): boolean => {
  try {
    const doc = readJson<unknown>(STOP_REASON, null);
    return isStopIntent(doc) && doc.targets.some((t) => isUp(t));
  } catch { return false; }
};
const readStopIntent = (targets: TargetProc[]): StopIntent | null => {
  try {
    const doc = readJson<unknown>(STOP_REASON, null);
    return isStopIntent(doc) && matchesTargets(doc, targets) ? doc : null;
  } catch { return null; }
};
const writeStopIntent = (reason: PlannedReason, targets: TargetProc[]) => {
  try { writeJson(STOP_REASON, { reason, targets, at: new Date().toISOString() }); } catch (e) { console.error(`stop-reason.json not written: ${message(e)}`); }
};
const clearStopIntent = (targets: TargetProc[]) => {
  try {
    if (!readStopIntent(targets)) return;
    unlinkSync(STOP_REASON);
  } catch (e) { if ((e as NodeJS.ErrnoException).code !== 'ENOENT') throw e; }
};
const takeStopIntent = (targets: TargetProc[]): PlannedReason | null => {
  const intent = readStopIntent(targets);
  if (!intent) return null;
  try { unlinkSync(STOP_REASON); } catch { /* already gone */ }
  return intent.reason;
};

async function run(level: LogLevel) {
  logAt(level);
  // Its supervisor names itself and when it started, and is recorded only while it is still the parent: an orphan's parent is another process.
  const [named = '', supAt = ''] = (process.env[SUPERVISOR] ?? '').split(' ');
  const sup = Number(named);
  const self: Watcher = { pid: process.pid, started: startTime(process.pid) ?? '', at: new Date().toISOString(), level, ...(sup === process.ppid ? { supervisor: { pid: sup, started: startTime(sup) ?? '', at: supAt } } : {}) };
  const selfTargets: TargetProc[] = [{ pid: process.pid, started: self.started ?? '' }, ...(self.supervisor ? [{ pid: self.supervisor.pid, started: self.supervisor.started }] : [])];
  // Drop any leftover stop intent whose targets are no longer alive (or corrupt) while keeping one targeting this run or its supervisor.
  try {
    const existing = readJson<unknown>(STOP_REASON, null);
    if (existing !== null && (!isStopIntent(existing) || (!matchesTargets(existing, selfTargets) && !existing.targets.some((t) => isUp(t))))) unlinkSync(STOP_REASON);
  } catch { /* absent or unreadable */ }
  // One line for every end the process sees (all but SIGKILL and a power loss), in the log at every level but off and in watcher.json
  // for `status`.
  let ended = false;
  const end = (why: string) => {
    if (ended) return;
    ended = true;
    const line = log(`ended: ${why} after ${took(process.uptime() * 1000)}, ${alive()}`, 'error');
    try { writeJson(WATCHER, { ...self, ended: line }); } catch { /* the log holds it */ }
  };
  process.on('exit', (code) => end(`exit code ${code}`));
  // Before Node prints the stack and exits; an unhandled rejection arrives here too.
  process.on('uncaughtExceptionMonitor', (e, origin) => end(`${origin === 'unhandledRejection' ? 'unhandled rejection' : 'uncaught exception'}: ${message(e instanceof Error ? e : new Error(String(e)))}`));
  // The polls run synchronously, so a signal ends the watcher between two of them. Only SIGTERM carries a planned stop intent.
  for (const signal of ['SIGTERM', 'SIGINT', 'SIGHUP'] as const) process.on(signal, () => {
    const planned = signal === 'SIGTERM' ? takeStopIntent(selfTargets) : null;
    end(planned ? `planned (${planned})` : `signal ${signal}`);
    process.exit(0);
  });
  const wake = waker();
  const probe = prober((repo, numbers) => repositoryOf(repo).pullRequestDigest(repo, numbers), (line) => log(line, 'warn'), budget.paused);
  const memory: Memory = { scoped: new Map(), seen: new Map(), green: new Map(), labelled: new Set(), alerted: new Map(), issuesRead: new Map(), discovered: new Map(), unanswered: new Map(), readyLabelled: new Set(), labelers: new Map(), retried: new Map(), red: new Map(), empty: new Set(), reviewsAsked: new Map(), prFiles: new Map(), readyWaits: new Map(), refused: new Map(), sessionSeen: new Map(), machine: { incident: null } };
  // The last poll of the watcher before stays in watcher.json until this one ends a poll, so a crash before then loses no unwatched time.
  const last = readJson<Watcher | null>(WATCHER, null)?.polled;
  const polled = Date.parse(last ?? '');
  if (last !== undefined && !Number.isNaN(polled)) { memory.polled = polled; self.polled = last; }
  // `poll` wakes it as a change does, and its poll reads the ready issues too; with a handler Node also opens no inspector on the signal.
  process.on('SIGUSR1', () => { memory.asked = true; wake.hint(); });
  try { writeJson(WATCHER, self); } catch (e) { log(`watcher.json not written: ${message(e)}`, 'error'); }
  writeNotes();
  // At level error with the end lines, so a log at every level but off marks where each run starts.
  log('started', 'error');
  // When the last poll ended, for `status`: once its cycle ends, before the cleanup, which can take long, or once it failed. The record
  // names this process and its supervisor, as its start wrote them.
  let pollDone = false;
  const pollEnded = () => {
    pollDone = true;
    self.polled = new Date().toISOString();
    try { writeJson(WATCHER, self); } catch (e) { log(`watcher.json not written: ${message(e)}`, 'error'); }
    writeNotes();
  };
  for (;;) {
    pollDone = false;
    try {
      try { await checkMachine(memory.machine); } catch (e) { log(`machine check failed: ${message(e)}`, 'error'); }
      const { cfg, repos, handled, unread, scopes, machine } = cycle(memory);
      self.scopes = scopes;
      self.machine = machine;
      pollEnded();
      probe.watch(handled, unread);
      // Once at start, after the catch-up, then on the first poll after each cleanupTime; a failed run waits for the next one.
      // clean asks for it at once; its request goes as it is read, so that one request runs one cleanup.
      let asked = false;
      try { unlinkSync(CLEAN_NOW); asked = true; } catch (e) { if ((e as NodeJS.ErrnoException).code !== 'ENOENT') log(`cleanup: ${CLEAN_NOW} not read: ${message(e)}`, 'warn'); }
      if (asked || memory.cleaned === undefined || Date.now() >= nextCleanup(memory.cleaned, cfg.watch.cleanupTime)) {
        memory.cleaned = Date.now();
        try { cleanup(repos, cfg.daysKept, cfg.monitor.scripts, cfg.containerEngine); } catch (e) { log(`cleanup failed: ${message(e)}`, 'error'); }
        try {
          const gone = retain(DIR, join(DIR, '..'), new Date(Date.now() - cfg.watch.logDays * 24 * HOUR).toISOString());
          if (gone.length) log(`cleanup: older than watch.logDays: ${gone.join(', ')}`);
        } catch (e) { log(`cleanup: records older than watch.logDays not deleted: ${message(e)}`, 'warn'); }
      }
      try { rotate(DIR); } catch (e) { log(`watcher.log not rotated: ${message(e)}`, 'warn'); }
      await sendNotices(cfg.files.user);
      await heartbeat(cfg.files.user, memory.machine.incident !== null);
      log(`poll done: ${repos.length} repositories`, 'debug');
    } catch (e) { log(`poll failed: ${message(e)}`, 'error'); }
    if (!pollDone) pollEnded();
    keepPoll(RESOURCES, () => resources([]), (line) => log(line, 'warn'));
    // A budget short of its reset holds every GitHub call for the wait pace gives, for workers and the owner; the polls go on, so
    // workers are still checked and stopped, and the machine check and heartbeat run.
    const after = rateLimits();
    const wait = after ? pace(budgetsOf(after), Date.now()) : POLL;
    if (after) log(`GitHub budget: core ${after.core.remaining} of ${after.core.limit} left, GraphQL ${after.graphql.remaining} of ${after.graphql.limit}`, 'debug');
    if (after && wait > POLL && budget.hold(Date.now() + wait)) log(`GitHub budget short: no GitHub call for ${Math.ceil(wait / 60_000)} minutes, core ${after.core.remaining} of ${after.core.limit} left until ${new Date(after.core.reset).toISOString()}, GraphQL ${after.graphql.remaining} of ${after.graphql.limit} until ${new Date(after.graphql.reset).toISOString()}`, 'warn');
    await wake.sleep(POLL, HINT_GAP, probe.changed);
  }
}

// The watcher's process (once it runs) and its supervisor's; polled: when its last poll ended, or the watcher's before it until its first; ended: the log line of its end, or the
// watcher runs, as ISO (at); level: the log level start gave them; polled: when its last poll ended, or the watcher's before it until its first; ended: the log line of its end, or
// the supervisor's when it gave up; scopes: each scope's use against its limits after its last poll (scopesNow); machine: the
// machine-wide memory, compressor, load and disk readings after its last poll.
type Proc = { pid: number; started: string; at?: string };
type Watcher = Partial<Proc> & { level?: LogLevel; polled?: string; ended?: string; supervisor?: Proc; scopes?: Scope[]; machine?: Machine | null };
const isUp = <T extends Partial<Proc>>(p: T | null | undefined): p is T & Proc => p?.pid !== undefined && startTime(p.pid) === p.started;
// The process a running watcher is stopped through: its supervisor, which also waits to restart it, else, once that was killed, the
// watcher itself; null when neither runs.
const lead = (w: Watcher | null): Proc | null => (isUp(w?.supervisor) ? w.supervisor : isUp(w) ? w : null);
// The variable through which the supervisor names itself and its start time to the watcher it starts: <pid> <ISO time>.
const SUPERVISOR = 'CEDARLOOM_SUPERVISOR';

// The supervisor at level, which it passes to the watcher. Its own end and each end of the watcher make an error line, so every level
// but off logs them.
async function superviseWatcher(level: LogLevel) {
  logAt(level);
  const at = new Date().toISOString();
  process.env[SUPERVISOR] = `${process.pid} ${at}`;
  let ended = false;
  const end = (why: string) => {
    if (ended) return;
    ended = true;
    log(`supervisor ended: ${why} after ${took(process.uptime() * 1000)}, ${alive()}`, 'error');
  };
  process.on('exit', (code) => end(`exit code ${code}`));
  // Set before the watcher starts: until then a signal only keeps it from starting. The supervisor ends once its watcher has.
  // Under a user service manager (launchd or systemd), an unplanned SIGTERM to the supervisor is a machine shutdown or service stop.
  const selfProc: TargetProc = { pid: process.pid, started: startTime(process.pid) ?? '' };
  let stopped = false;
  let stop = () => { stopped = true; };
  for (const signal of ['SIGTERM', 'SIGINT', 'SIGHUP'] as const) process.on(signal, () => {
    if (signal === 'SIGTERM' && process.env['CEDARLOOM_SERVICE'] && !hasLiveStopIntent()) writeStopIntent('shutdown', [selfProc]);
    end(`signal ${signal}`);
    stop();
  });
  // A watcher whose supervisor was killed runs on, and the service's manager started this one: two watchers would poll at once.
  const before = readJson<Watcher | null>(WATCHER, null);
  const left = isUp(before) ? before : null;
  // The supervisor names itself in watcher.json, with a watcher left running; the last poll of the watcher before stays, so the new
  // one counts the time since as unwatched.
  const record = () => {
    const w = readJson<Watcher | null>(WATCHER, null);
    const kept = left && isUp(left) ? { pid: left.pid, started: left.started, ...(left.level === undefined ? {} : { level: left.level }) } : {};
    writeJson(WATCHER, { ...(w?.polled === undefined ? {} : { polled: w.polled }), level, ...kept, supervisor: { ...selfProc, at } });
  };
  record();
  try {
    if (left) {
      const leftTarget: TargetProc = { pid: left.pid, started: left.started };
      log(`supervisor: the watcher ${left.pid} of an ended supervisor runs; it ends after its poll, then this supervisor starts the watcher`, 'error');
      writeStopIntent('handover', [leftTarget]);
      try { process.kill(left.pid, 'SIGTERM'); } catch (e) { if ((e as NodeJS.ErrnoException).code !== 'ESRCH') throw e; }
      while (!stopped && isUp(left)) await new Promise((resolve) => setTimeout(resolve, 1000));
      // Keep the handover intent while the orphan still polls so it logs planned (handover) when it handles SIGTERM.
      if (!isUp(left)) clearStopIntent([leftTarget]);
      if (stopped) return;
      // Its end wrote watcher.json.
      record();
    }
    const s = supervise(process.execPath, [SELF, 'run', level], (line) => log(line, 'error'), undefined, () => `, ${alive()}`);
    stop = s.stop;
    const gaveUp = await s.done;
    if (gaveUp) try { writeJson(WATCHER, { ...readJson<Watcher>(WATCHER, {}), ended: stamp('error', escaped(gaveUp)) }); } catch { /* the log holds it */ }
  } finally {
    if (!left || !isUp(left)) clearStopIntent([selfProc]);
  }
}

// The permission modes in which a worker runs unattended, asking nobody before it acts.
const UNATTENDED_MODES = ['auto', 'dontAsk', 'bypassPermissions'];

// Starts the supervisor at the user config's watch.logLevel, or with debug at debug: under the user's service manager (service.mts),
// else in the background, where a reboot or a killed supervisor leaves the watcher down. Its answer warns while unattended workers run
// without a sandbox.
function start(debug: boolean) {
  // Reads the user config once, so a bad config or loader fails here and not in the log.
  const { watch, sandbox, workerPermissionMode } = loader([]);
  const warning = sandbox === 'none' && UNATTENDED_MODES.includes(workerPermissionMode) ? { warning: `warning: sandbox is none and workerPermissionMode is ${workerPermissionMode}: unattended workers reach your whole account (home folder, SSH keys, other repositories)` } : {};
  // The cedarloom state folder (the watcher's and the providers' files) and the clones (with the worktrees beside them) hold private
  // repository names, issues, source and briefs: their owner's only.
  for (const dir of [DIR, CLONES]) mkdirSync(dir, { recursive: true, mode: 0o700 });
  chmodSync(join(DIR, '..'), 0o700);
  chmodSync(CLONES, 0o700);
  const w = readJson<Watcher | null>(WATCHER, null);
  // shortcut: two starts in the same second can both pass this check; take a lock file if that happens.
  const running = lead(w);
  if (running) throw new Error(`a watcher runs already (process ${running.pid})`);
  const log = join(DIR, 'watcher.log');
  const level = debug ? 'debug' : watch.logLevel;
  // In the state folder: a watcher started inside a worktree would count as a process working in it (staleSession). The service file
  // names this node and plugin folder; cedarloom update restarts through start, which writes it again.
  const service = manager();
  if (service.kind) return { ...load(service.kind, [process.execPath, SELF, 'supervise', level], DIR, log), log, ...warning };
  const out = openSync(log, 'a');
  // Without the Orca session tag of the agent session that starts it: Orca signals every process that carries it when it closes that
  // session, which would end the supervisor, the watcher and its workers with it.
  const env = { ...process.env };
  delete env['ORCA_PROVIDER_TREE'];
  const child = spawn(process.execPath, [SELF, 'supervise', level], { cwd: DIR, env, detached: true, stdio: ['ignore', out, out], windowsHide: true });
  child.on('error', () => {});
  closeSync(out);
  if (child.pid === undefined) throw new Error('the watcher did not start');
  child.unref();
  // The supervisor names itself in watcher.json: once it has, a second start refuses.
  const pause = new Int32Array(new SharedArrayBuffer(4));
  const named = () => readJson<Watcher | null>(WATCHER, null)?.supervisor?.pid === child.pid;
  for (const end = Date.now() + START_WAIT; !named() && Date.now() < end;) Atomics.wait(pause, 0, 0, 100);
  if (!named()) throw new Error(`the watcher did not start: its supervisor ${child.pid} wrote no watcher.json within ${START_WAIT / 1000} s; see ${log}`);
  return { pid: child.pid, log, note: service.note, ...warning };
}

// Ends the watcher process through its supervisor, which restarts nothing after it, waiting for a poll that runs, and with kill, kills it
// after STOP_WAIT. Without kill a watcher still in its poll is left to end after it (`ending`): a kill mid-poll can leave a worker
// started but not yet in jobs.json. Unloads the service start wrote (service.mts); a manager that fails it is named in service, and the
// rest still runs.
function endWatcher(kill: boolean, reason: PlannedReason): { watcher: 'not running' | 'stopped' | 'ending'; service?: string } {
  let service: string | undefined;
  const unloaded = () => { try { unload(DIR); } catch (e) { service = `not unloaded: ${message(e)}`; process.exitCode = 1; } };
  const ended = (watcher: 'not running' | 'stopped' | 'ending') => ({ watcher, ...(service === undefined ? {} : { service }) });
  const w = readJson<Watcher | null>(WATCHER, null);
  const first = lead(w);
  if (!w || !first) { unloaded(); return ended('not running'); }
  const targets: TargetProc[] = [w.supervisor, w].filter((p): p is Proc => isUp(p)).map(({ pid, started }) => ({ pid, started }));
  writeStopIntent(reason, targets);
  // A watcher that ends between the check and the signal is no error.
  const signal = (pid: number, name: NodeJS.Signals) => { try { process.kill(pid, name); } catch (e) { if ((e as NodeJS.ErrnoException).code !== 'ESRCH') throw e; } };
  signal(first.pid, 'SIGTERM');
  const pause = new Int32Array(new SharedArrayBuffer(4));
  for (const end = Date.now() + STOP_WAIT; lead(w) && Date.now() < end;) Atomics.wait(pause, 0, 0, 1000);
  // After the wait, so the manager has no supervisor to signal once the watcher ended; one still waiting for its watcher's poll gets
  // the manager's SIGTERM and SIGKILL, which leave that watcher running. Before a kill, which the manager would answer with a restart.
  unloaded();
  if (!lead(w)) { clearStopIntent(targets); return ended('stopped'); }
  if (!kill) return ended('ending');
  // The supervisor first, so it starts nothing more; the record read again names a watcher that started after the first read.
  const current = readJson<Watcher | null>(WATCHER, null);
  const aliveWatcher = isUp(current) ? current : isUp(w) ? w : null;
  for (const p of [w.supervisor, w, current]) if (isUp(p)) signal(p.pid, 'SIGKILL');
  // Its children (a GitHub call, a `podman machine start`) outlive a killed watcher: they run in the process group of the supervisor,
  // whose id is its process id (start's detached spawn, or the service manager's).
  try { process.kill(-(w.supervisor ?? first).pid, 'SIGTERM'); } catch { /* none left, or no process groups (Windows) */ }
  clearStopIntent(targets);
  if (aliveWatcher) {
    const elapsed = aliveWatcher.at ? Math.max(0, Date.now() - Date.parse(aliveWatcher.at)) : 0;
    const line = stamp('error', escaped(`ended: planned (${reason}) after ${took(elapsed)}, ${alive()}`));
    if ((current ?? w).level !== 'off') try { appendFileSync(join(DIR, 'watcher.log'), `${line}\n`); } catch { /* best effort */ }
    try { writeJson(WATCHER, { ...(current ?? w), ended: line }); } catch { /* the log holds it */ }
  }
  return ended('stopped');
}

// The watcher alone, for `cedarloom update` and restarts: its workers keep running, and the next start reads them from jobs.json.
// Exits 1 while it still ends its poll, or when the service was not unloaded.
function end() {
  const raw = process.env['CEDARLOOM_END_REASON'];
  if (raw !== undefined && !(END_REASONS as readonly string[]).includes(raw)) throw new Error(`CEDARLOOM_END_REASON takes ${END_REASONS.join(' or ')}, not ${raw}`);
  const out = endWatcher(false, (raw as (typeof END_REASONS)[number] | undefined) ?? 'restart');
  if (out.watcher === 'ending') process.exitCode = 1;
  return out;
}

function stop() {
  const { watcher, service } = endWatcher(true, 'stop');
  // A provider that cannot stop a worker (one that names a thread to stop in its app, say) fails: the others still get stopped.
  const notStopped: { job: string; repo: string; pr?: number; message: string }[] = [];
  const { jobs } = readJobs();
  const stopOne = (job: Job) => {
    try {
      const out = provider(job.sessionProvider, 'stop', job.job) as { stopped?: boolean };
      // The next start hands a stopped job over without a comment or issue (cycle).
      // A job that waits to continue after its usage limit, or one set aside, has no worker to stop: it ends as stopped, which replaces
      // its limit or set-aside end.
      if (out.stopped || job.limited || job.waitedOut) { job.stopped = true; endWaits(job, Date.now()); delete job.ended; delete job.paused; if (job.limited || job.waitedOut) delete job.outcome; delete job.waitedOut; }
      // The worker ended on its own before `stop`: keep its result for the next poll, and list no longer reports it running.
      else if (out.stopped === false && !job.stopped && !job.outOfTime) { job.ended = true; delete job.paused; endWaits(job, Date.now()); }
      return { ...job, ...out };
    } catch (e) {
      let said: unknown;
      try { said = (JSON.parse((e as { stdout?: string }).stdout ?? '') as { reason?: unknown }).reason; } catch { /* no JSON on stdout: stderr says it */ }
      const text = typeof said === 'string' && said ? escaped(said) : message(e);
      notStopped.push({ job: job.job, repo: job.repo, ...(job.pr === undefined ? {} : { pr: job.pr }), message: text });
      return { ...job, error: text };
    }
  };
  // Handled jobs have already ended; stopping them again fails when their provider state is gone. A job a person took keeps running.
  const takes = readTaken((line) => console.error(line));
  const kept = jobs.filter((j) => !j.handled && takenOf(takes, j, jobs) !== null);
  const active = jobs.filter((j) => !j.handled && !kept.includes(j));
  const workers = active.map(stopOne);
  if (active.length) writeJson(JOBS, jobs);
  if (notStopped.length) process.exitCode = 1;
  const leftover = stopLeftover('cedarloom stop');
  return { watcher, ...(service === undefined ? {} : { service }), workers, notStopped, kept: kept.map((j) => ({ job: j.job, repo: j.repo, ...(j.pr === undefined ? {} : { pr: j.pr }) })), ...(leftover ? { leftover } : {}) };
}

// What CedarLoom uses on this machine now (resources.mts): the jobs of jobs.json the watcher has not handled, and its own processes.
function resources(self?: number[]): Resources {
  const w = readJson<Watcher | null>(WATCHER, null);
  const jobs = readJson<Job[]>(JOBS, []).filter((j) => !j.handled).map((j) => ({ job: j.job, repo: j.repo, number: j.pr ?? j.issue ?? null, agent: j.agent ?? null, model: j.model ?? null, started: j.started, worktree: j.worktree ?? null }));
  return readResources({ jobs, supervisor: isUp(w?.supervisor) ? w.supervisor.pid : null, run: isUp(w) ? w.pid : null, plugin: fileURLToPath(new URL('..', import.meta.url)), self, folder: DIR });
}

// Whether the watcher runs, the process `start` started (its supervisor), when its last poll ended, each scope's use against its
// limits after it and, once it ran, the end line of its last run; when the running watcher and its supervisor started, and the runs of
// the last 7 days in the log (runsOf), and ownerAsk while the user config sets bypass. A log that cannot be read gives no runs, said
// with why; a config that cannot be read, no ownerAsk.
function status() {
  const w = readJson<Watcher | null>(WATCHER, null);
  const ended = w ? w.ended ?? null : undefined;
  const running = lead(w);
  const log = join(DIR, 'watcher.log');
  let text = '';
  // The last 7 days, and the running watcher's run from its start.
  const week = new Date(Date.now() - 7 * 24 * HOUR).toISOString();
  const since = running?.at !== undefined && running.at < week ? running.at : week;
  // shortcut: reads the log from that time whole for the runs on each status, 0.2 s with a 3.4 MB log; read its tail from the end once logs grow far past that.
  try { text = readLog(DIR, since); } catch (e) { console.error(`${log} not read, no runs: ${message(e)}`); }
  const sup = w?.supervisor;
  let bypass = false;
  // The user config alone: a refused project config of the folder status runs in must not hide it.
  try { bypass = loader(['--repository', '-'], '{}').ownerAsk === 'bypass'; } catch (e) { console.error(`config not read, no ownerAsk: ${message(e)}`); }
  const machine = w?.machine ?? readMachine();
  return {
    running: running !== null, ...(running ? { pid: running.pid } : {}), ...(ended === undefined || running ? {} : { ended }), polled: w?.polled ?? null, scopes: w?.scopes ?? [], machine, log,
    started: isUp(w) ? w.at ?? null : null, supervisor: isUp(sup) ? { pid: sup.pid, started: sup.at ?? null } : null, runs: runsOf(text, Date.now(), isUp(w) && w.level !== 'off'),
    ...(bypass ? { ownerAsk: 'bypass' } : {}),
  };
}

// `logs [--since <t>] [--level <level>] [-n <lines>]`: the log's lines since --since (sinceOf), at --level or above it (debug: all), the
// last n of them (all), with the log file, its size and the log level of the watcher's last start (null before one).
function logs(args: string[]) {
  const { values } = parseArgs({ args, options: { since: { type: 'string' }, level: { type: 'string' }, lines: { type: 'string', short: 'n' } } });
  const { level = 'debug', lines } = values;
  if (level === 'off' || !(LEVELS as readonly string[]).includes(level)) throw new Error(`--level takes error, warn, info or debug, not ${level}`);
  if (lines !== undefined && !/^\d{1,9}$/.test(lines)) throw new Error(`-n takes a count of lines, not ${lines}`);
  const file = join(DIR, 'watcher.log');
  const since = values.since === undefined ? null : sinceOf(values.since);
  const text = readLog(DIR, since);
  return { file, bytes: statSync(file, { throwIfNoEntry: false })?.size ?? 0, level: readJson<Watcher | null>(WATCHER, null)?.level ?? null, lines: logLines(text, { since, level: level as Level, n: lines === undefined ? Infinity : Number(lines) }) };
}

// The usage of each metric switched on and its cap in force, the one a stopped job passed (metricsOf): used as the last poll that
// found it running read it (null: not read yet), cap null for none.
function metricsOf(job: Job, caps: Caps, jobs: Job[], on: Metric[]): Partial<Record<Metric, { used: number | null; cap: number | null }>> {
  const cap = applied(capOf(caps, job, jobs), job.caps ?? {}, on);
  if (job.capped !== undefined) cap[job.capped.metric] = job.capped.cap;
  return Object.fromEntries(on.map((m) => [m, { used: job.used?.[m] ?? null, cap: cap[m] ?? null }]));
}

// The metrics the user config's caps switches on, for list and cap; a config the loader refuses gives the defaults, said with why, so
// its error hides no job.
function metricsOn(): Metric[] {
  try { return onOf(loader([]).caps); } catch (e) {
    console.error(`config not read, the default usage metrics apply: ${message(e)}`);
    return onOf(DEFAULT_CAPS);
  }
}

// The workers of jobs.json the watcher has not handled yet, as its last poll left them, each with its metrics (metricsOf), its active
// time and waits until now (timesOf), its last progress (null: none read) and its worktree as its provider last reported it, at its start or in a status (null: none yet).
function list() {
  const { jobs } = readJobs();
  const now = Date.now();
  const caps = readCaps((line) => console.error(line));
  const takes = readTaken((line) => console.error(line));
  const on = metricsOn();
  return jobs.filter((j) => !j.handled).map((j) => ({
    job: j.job, sessionProvider: j.sessionProvider, repo: j.repo, branch: j.branch, started: j.started,
    ...(j.pr === undefined ? {} : { pr: j.pr }), ...(j.followUp ? { followUp: true } : {}), ...(j.alerts ? { alerts: j.alerts } : {}), ...(j.red ? { red: j.red } : {}), ...(j.issue === undefined ? {} : { issue: j.issue }), ...(j.schedule ? { schedule: j.schedule } : {}),
    status: takenOf(takes, j, jobs) !== null ? 'taken' : j.stopped ? 'stopped' : j.waitedOut ? 'waited out' : j.outOfTime ? (j.capped ? 'capped' : j.stalled ? 'stalled' : 'out of time') : j.ended ? 'ended' : j.paused ? 'paused' : waitsOn(j, 'owner') ? 'needs-you' : 'running',
    metrics: metricsOf(j, caps, jobs, on), ...timesOf(j, now), lastProgress: j.lastProgress ?? null, worktree: j.worktree ?? null, session: j.session ?? null,
  }));
}

// `cap <owner/repo#n> <tokens|x2|unlimited>`: sets the owner's usage cap of a task, its issue or pull request (caps.mts), which the next
// poll enforces on its running job and the briefs of its later jobs carry, until its pull request merges or closes (pruneCaps). It
// refuses a task with no job in jobs.json, any value while no metric is on, a number while tokens is off or where its job stopped past
// another metric's cap, a cap at or under what its current job used by the last poll, and x2 where that job has no cap. On a pull request whose last worker the watcher stopped past its cap, it then removes needs-owner where that stop alone
// set it (capStopped), and decide starts the follow-up that goes on; a failed removal exits 1 with the cap set.
function capCommand(target: string, value: string) {
  const [, repo = '', n = ''] = ENTRY.exec(target) ?? [];
  if (!repo || !VALUE.test(value)) throw new Error(`usage: cedarloom.mts ${CAP_USAGE}`);
  const key = `${repo.toLowerCase()}#${n}`;
  const { jobs } = readJobs();
  const mine = jobs.filter((j) => !j.closed && keysOf(j, jobs).includes(key));
  const job = mine.findLast((j) => !j.handled) ?? mine.at(-1);
  if (!job) throw new Error(`${target}: no job of the watcher works on it`);
  const on = metricsOn();
  // Read, checked and written under the lock the watcher's own writes of caps.json take.
  const cap = edited(CAPS, () => {
    let caps: Caps = {};
    try { caps = parseCaps(readFileSync(CAPS, 'utf8')); } catch (e) { if ((e as NodeJS.ErrnoException).code !== 'ENOENT') throw new Error(`${CAPS}: not read, fix or remove it first: ${message(e)}`); }
    if (!on.length) throw new Error(`${target}: no usage metric is on in the user config's caps`);
    if (!['x2', 'unlimited'].includes(value) && !on.includes('tokens')) throw new Error(`${target}: tokens is off in the user config's caps; give x2 or unlimited`);
    if (!['x2', 'unlimited'].includes(value) && job.capped !== undefined && job.capped.metric !== 'tokens') throw new Error(`${target}: its job ${job.job} stopped past its ${NAMES[job.capped.metric]} cap, which a number does not raise; give x2 or unlimited`);
    const now = Object.fromEntries(Object.entries(metricsOf(job, caps, jobs, on)).flatMap(([m, u]) => (u.cap === null ? [] : [[m, u.cap]])));
    const set = nextCap(value, now, new Date().toISOString(), capOf(caps, job, jobs));
    const cap = applied(set, job.caps ?? {}, on);
    // A job that runs spends on; the next one starts at 0.
    const under = job.handled || job.outOfTime ? undefined : on.find((m) => cap[m] !== undefined && job.used?.[m] !== undefined && cap[m] <= job.used[m]);
    if (under !== undefined) throw new Error(`${target}: a cap of ${cap[under]} ${NAMES[under]} is at or under the ${job.used?.[under]} its job ${job.job} used by the last poll`);
    writeJson(CAPS, { ...caps, [key]: set });
    return cap;
  });
  const out = { task: key, job: job.job, metrics: Object.fromEntries(on.map((m) => [m, { used: job.used?.[m] ?? null, cap: cap[m] ?? null }])) };
  if (job.capped === undefined || job.pr === undefined) return out;
  if (!job.handled) return { ...out, needsOwner: 'not removed: the watcher still ends the stopped job; once its needs-owner is on, remove it yourself' };
  try {
    const self = ownRepository().login();
    const last = labelTimes(job.repo, job.pr);
    if (!capStopped(texts(job.repo, job.pr), self, { labelled: last('labeled', NEEDS_OWNER), unlabelled: last('unlabeled', NEEDS_OWNER) }, job.started)) return { ...out, needsOwner: 'kept: it is off, or a reason other than the cap stop set it' };
    unlabel(job.repo, job.pr);
    return { ...out, needsOwner: 'removed' };
  } catch (e) {
    process.exitCode = 1;
    return { ...out, needsOwner: `not removed: ${message(e)}` };
  }
}

// `take|release <owner/repo#n>`: a person takes the live job of a task, its issue or pull request, from the watcher, or hands it back
// (taken.json, under its lock as caps.json): from the next poll until the release the watcher holds the job's slot and its pull request
// or branch and does not stop, follow up, continue or merge it (cycle). take refuses a task with no running job of the watcher (not
// handled, stopped, out of time, set aside, waiting after its usage limit, ended or a regenerate job) and a task taken by any of its
// keys (keysOf); release refuses a task not taken, and removes every key of it.
function takeCommand(verb: string, target: string) {
  const [, repo = '', n = ''] = ENTRY.exec(target) ?? [];
  if (!repo || !['take', 'release'].includes(verb)) throw new Error(`usage: cedarloom.mts ${TAKE_USAGE}`);
  const key = `${repo.toLowerCase()}#${n}`;
  const { jobs } = readJobs();
  const mine = jobs.filter((j) => !j.closed && keysOf(j, jobs).includes(key));
  const keys = [...new Set([key, ...mine.flatMap((j) => keysOf(j, jobs))])];
  return edited(TAKEN, () => {
    let taken: Takes = {};
    try { taken = parseTaken(readFileSync(TAKEN, 'utf8')); } catch (e) { if ((e as NodeJS.ErrnoException).code !== 'ENOENT') throw new Error(`${TAKEN}: not read, fix or remove it first: ${message(e)}`); }
    const held = keys.filter((k) => Object.hasOwn(taken, k));
    if (verb === 'release') {
      if (!held.length) throw new Error(`${target}: not taken`);
      writeJson(TAKEN, Object.fromEntries(Object.entries(taken).filter(([k]) => !keys.includes(k))));
      return { task: key, released: true };
    }
    const job = mine.findLast((j) => !j.handled && !j.stopped && !j.outOfTime && !j.waitedOut && !j.limited && !j.ended && !j.regenerate);
    if (!job) throw new Error(`${target}: no running job of the watcher works on it`);
    if (held.length) throw new Error(`${target}: already taken, as ${held.join(', ')}`);
    const at = new Date().toISOString();
    writeJson(TAKEN, { ...taken, [key]: { at } });
    return { task: key, job: job.job, taken: at };
  });
}

// `queue add|move|remove <owner/repo#n> [<position>]`: the cedarloom command's edit of queue.json (queued), under the lock the watcher's
// removal of closed entries takes. Returns the queue after it.
function queueCommand(rest: string[]) {
  const [verb = '', issue = '', at] = rest;
  const position = at === undefined ? undefined : Number(at);
  if (!['add', 'move', 'remove'].includes(verb) || !ENTRY.test(issue) || rest.length > 3 || (verb === 'remove' && at !== undefined) || (position !== undefined && !(Number.isSafeInteger(position) && position >= 1))) throw new Error(`usage: cedarloom.mts ${QUEUE_USAGE}`);
  // Private repository names: the state folder is its owner's only, as the watcher's start makes it.
  mkdirSync(DIR, { recursive: true, mode: 0o700 });
  chmodSync(join(DIR, '..'), 0o700);
  return edited(QUEUE, () => {
    let list: unknown;
    try { list = readJson<unknown>(QUEUE, []); } catch (e) { throw new Error(`${QUEUE}: not read, fix or remove it first: ${message(e)}`); }
    if (!(Array.isArray(list) && list.every((e) => typeof e === 'string'))) throw new Error(`${QUEUE}: not a list of owner/repo#number, fix or remove it first`);
    const next = queued(list, { verb, issue, ...(position === undefined ? {} : { position }) } as QueueEdit);
    writeJson(QUEUE, next);
    return { queue: next };
  });
}

// Wakes a running watcher for a poll, as a change does: at the earliest a minute after its last poll ended.
function wakeNow() {
  const w = readJson<Watcher | null>(WATCHER, null);
  if (!lead(w)) return { watcher: 'not running' };
  // Only run() writes the watcher's own process (isUp), after it set its handler: in a process without one, Node opens its inspector.
  // polled, a watcher's or the one before it's, is missing until the first poll ever ended.
  if (!isUp(w) || w.polled === undefined) return { watcher: 'not woken: it has ended no poll yet' };
  try { process.kill(w.pid, 'SIGUSR1'); } catch (e) { if ((e as NodeJS.ErrnoException).code === 'ESRCH') return { watcher: 'not running' }; throw e; }
  return { watcher: 'woken', pid: w.pid };
}

// The changed files of a pull request that bring needs-owner back at its merge gate (ownerFiles), for the CLI's todo: input is
// {"files": [...], "sensitivePaths": [...], "ownerAsk": "<level>"}, the repository's config as the loader resolves it. Links of the
// base are not read: this calls no GitHub.
function sensitive(input: string): string[] {
  const doc = JSON.parse(input) as { files?: unknown; sensitivePaths?: unknown; ownerAsk?: unknown } | null;
  const strings = (v: unknown): v is string[] => Array.isArray(v) && v.every((x) => typeof x === 'string');
  if (!strings(doc?.files) || !strings(doc.sensitivePaths) || typeof doc.ownerAsk !== 'string') throw new Error('sensitive: input is {"files": [...], "sensitivePaths": [...], "ownerAsk": "<level>"}');
  return ownerFiles(doc.files, doc.sensitivePaths, doc.ownerAsk as OwnerAsk, []);
}

// The clone the watcher works in for each repository of the JSON list input (cloneDir, by its watch entry's path, case aside), and
// whether the watcher would work there: the folder is the top folder of a Git working tree whose origin names the repository, as
// cloneOf checks it, read by hook-free git. Any error or refusal gives false for that repository alone. It makes no clone and reads
// no GitHub.
function clones(input: string): Record<string, { clone: string; cloned: boolean }> {
  const repos = JSON.parse(input) as unknown;
  if (!Array.isArray(repos) || !repos.every((r): r is string => typeof r === 'string')) throw new Error('clones: input is a JSON list of owner/repo');
  const entries = watchEntries(loader([]).watch);
  return Object.fromEntries(repos.map((repo) => {
    const path = entries.get(repo.toLowerCase())?.[1];
    const clone = cloneDir(repo, path);
    let cloned = false;
    // realpathSync.native: git names the folder in its case on disk, which a configured path may not use.
    try { cloned = cloneOf(repo, path, false) !== undefined && realpathSync.native(hookFreeGit(clone)('rev-parse', '--show-toplevel').trim()) === realpathSync.native(clone); } catch { /* no folder, no working tree, another origin, or a config hook-free git refuses */ }
    return [repo, { clone, cloned }];
  }));
}

const isMain = () => { try { return realpathSync(process.argv[1] ?? '') === realpathSync(SELF); } catch { return false; } };
if (isMain()) {
  const [command = '', ...rest] = process.argv.slice(2);
  const usage = new Error(`usage: cedarloom.mts start [--debug] | stop | end | status | resources [--since <t>] | list | poll | ${CAP_USAGE} | ${QUEUE_USAGE} | ${TAKE_USAGE} | logs [--since <t>] [--level <level>] [-n <lines>] | sensitive <json> | clones <json> | clean [--dry-run]`);
  // The log level start passes on to the supervisor and the supervisor to the watcher; without one, the user config's watch.logLevel.
  const level = () => {
    if (!rest.length) return loader([]).watch.logLevel;
    const [l = ''] = rest;
    if (rest.length !== 1 || !(LEVELS as readonly string[]).includes(l)) throw usage;
    return l as LogLevel;
  };
  try {
    const commands: Record<string, () => unknown> = { stop, end, status, resources, list, poll: wakeNow };
    if (command === 'run') await run(level());
    else if (command === 'supervise') await superviseWatcher(level());
    else if (command === 'start' && (!rest.length || (rest.length === 1 && rest[0] === '--debug'))) console.log(JSON.stringify(start(rest.length === 1)));
    else if (command === 'cap' && rest.length === 2) console.log(JSON.stringify(capCommand(rest[0] ?? '', rest[1] ?? '')));
    else if (command === 'queue') console.log(JSON.stringify(queueCommand(rest)));
    else if ((command === 'take' || command === 'release') && rest.length === 1) console.log(JSON.stringify(takeCommand(command, rest[0] ?? '')));
    else if (command === 'logs') console.log(JSON.stringify(logs(rest)));
    else if (command === 'resources' && rest.length === 2 && rest[0] === '--since') console.log(JSON.stringify({ ...resources(), past: pastReadings(RESOURCES, sinceOf(rest[1] ?? '')) }));
    else if (command === 'sensitive' && rest.length === 1) console.log(JSON.stringify(sensitive(rest[0] ?? '')));
    else if (command === 'clean' && !rest.length) console.log(JSON.stringify(cleanNow()));
    else if (command === 'clean' && rest.length === 1 && rest[0] === '--dry-run') console.log(JSON.stringify({ rows: cleanPlan() }));
    else if (command === 'clones' && rest.length === 1) console.log(JSON.stringify(clones(rest[0] ?? '')));
    else if (!rest.length && Object.hasOwn(commands, command)) console.log(JSON.stringify(commands[command]?.()));
    else throw usage;
  } catch (e) {
    console.error(message(e));
    process.exitCode = 2;
  }
}
