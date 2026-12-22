// Usage: node config.mts [<project path> | [--repository <file>] [--repo <owner/repo>]] [--json | --get <key>]   or   node config.mts --repos   or
// node config.mts --schema   or   node config.mts [<project path>] --capabilities   or   node config.mts [<project path>] --hook [--agent <agent>]
// Resolves CedarLoom's config key by key, each layer over the one before: the defaults (models.json beside this file), the user
// config, its repos["<owner/repo>"] section (the local config) and the project config: <project path>/cedarloom.json, or the
// --repository file (- for stdin). The project's owner/repo comes from its origin, or from --repo. Prints each model role with the
// layer that set it, then the features, the mode and the watcher's settings, and the layer that set each of them; a file it refuses prints each error and exits 1.
// --get <key> prints one value of the --json object, key a dotted path of its object keys (trustedAuthors, labels.ready; a
// list's items are no keys): a string or number as is, a list one item per line, an object as JSON; a key it lacks exits 2. With --hook, it prints the
// SessionStart hook's JSON, its context holding the active capability line, the model roles line, the gates line of each risk class and the agent notes: a refused user config or project config is named in one warning and left out, and the other layers apply. On Claude Code it also appends export CEDARLOOM_ACTIVE=1 to CLAUDE_ENV_FILE when set.
// --capabilities prints the active plugin's version, features, providers and active skills as JSON with zero network or model calls.
// --agent (claude, codex, antigravity or opencode) names the models the hook's agent runs: a graded role's row on that agent, else its
// first candidate there, and each reviewer as pickReviewer() picks it; the hook adds that agent's notes (packages/hosts/src/agent/<agent>-notes.md).
// --schema prints one JSON Schema of every key of the three layers, with the scopes and effects of each (configSchema).
import { execFileSync } from 'node:child_process';
import { closeSync, constants, existsSync, fstatSync, lstatSync, openSync, readdirSync, readFileSync, readSync, realpathSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { basename, dirname, isAbsolute, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { gitProgram, hookFreeGit, program } from '@cedarloom/shared/git';
import { escaped } from '@cedarloom/shared/child';
import { PLUGIN } from '@cedarloom/shared/plugin-folder';
import { OWNER_KIND_NAMES, OWNER_KINDS, type OwnerKind } from '@cedarloom/contracts/owner-paths';
import { PROVIDERS, type GithubApp, type Secret } from '@cedarloom/contracts/session';
import { CONTAINER_SANDBOXES, NETWORK, SANDBOXES } from '@cedarloom/contracts/sandbox';
import { EXTENSION_PROVIDER, HOSTED, ID, isExtensionProvider, names, originRepository, parseUrl, refusal, REPO_NAME, status, TRACKER_KEY, type Hosted } from '@cedarloom/contracts/names';
import { githubHost, HOST_NAME } from '@cedarloom/contracts/origins';
import { openRoutes, readAccounts } from './provider-reads.mts';
import { DEFAULT_TRIGGERS, defaultTriggerErrors, defaultTriggers, mergeTriggers, TRIGGERS_SCHEMA, triggerShapeErrors, type TriggerLayer, type TriggerSpec } from './triggers.mts';
import { RULES, styleBody, withSharedRiskClasses } from './hook-config.mts';
import { roomOf, urgencyOf, type Usage } from './account-usage.mts';
import { fold } from '@cedarloom/shared/fold';
import { onlyInLowerLevel } from './model-pick.mts';
import { AGENT_ACCOUNTS_PROVIDERS, pickAccountsProvider, type AccountProviderName, type AccountsConfig } from '@cedarloom/contracts/accounts';
import { AGENTS, type Agent } from '@cedarloom/hosts/registry';
import { agent, type AgentUsage } from '@cedarloom/hosts/agent/contract';
import { CODEX_EFFORTS } from '@cedarloom/hosts/codex';
import { EFFORTS, MODELS, rank, WORKER_MODES } from '@cedarloom/hosts/claude';
import { LOW, VENDOR_MODEL } from '@cedarloom/hosts/host';
import { OPENCODE_MODEL } from '@cedarloom/hosts/opencode';
import { CAPS, METRICS, WAIT_HOURS, type Metric } from '@cedarloom/shared/metrics';
import { HOURS, MERGE_HOURS } from './grade.mts';
import { LEVELS, type LogLevel } from '@cedarloom/shared/log';
import { actionsOf, HOST_OPEN, limitsOf, needsHumanOf, PRIORITY, sessionOf, SHARED, type Limits, type Priority, type Watch as Watched } from '@cedarloom/shared/order';
import { ANSWERS, NEEDS_HUMAN, rankOf, REPO_LEVELS, SIZES, type Answer, type Level, type NeedsHuman } from '@cedarloom/shared/ranks';
import { mergeSelectRules, SELECT_SCHEMA, type LayeredRule, type SelectLayer } from './flow-select.mts';
import { globMatcher } from '@cedarloom/shared/glob';
import { AT_NEVER, FLOW, FLOW_RANGES, GATE_FIELDS, issueRisk, looser, MAX_STEPS, MODEL_ROLES, MONITOR_ROLES, POINT_NAMES, POINTS, PROGRAM, POINT_STEP_KINDS, BATCH_RISKS, BUILTIN_TEMPLATES, TEMPLATE_ID, type Batch, type Conflict, type Flow, type MergeStep, type ModelFloor, type PointLayer, type PointStep, type PointName, type Points, type RunStep } from './flow.mts';
import { RECHECKS, RISKS, type Risk } from '@cedarloom/shared/ranks';
import { served, skippedNotice } from './skipped-candidates.mts';
import { configHome, userFolder } from '@cedarloom/shared/state';
import { sameRepo } from '@cedarloom/shared/repository';

// A role's grade, weakest first: the grade table maps each to a model and effort per agent.
export const GRADES = ['fast', 'standard', 'frontier'] as const;
const ROLES = [...MODEL_ROLES, 'fableFallback'] as const;
// The roles of one grade or candidate list; review holds a list of reviewers, verify is optional (derives from review when unset),
// and fableFallback is "wait" or one candidate.
const LIST_ROLES = ['build', 'light', ...MONITOR_ROLES] as const;
// An open model in OpenCode's grade rows: its Hugging Face repo id, owner/name.
const OPEN_MODEL = /^[A-Za-z0-9][A-Za-z0-9._-]{0,95}\/[A-Za-z0-9][A-Za-z0-9._-]{0,95}$/;
// A command line: one line with a non-space character and no control or format character.
const COMMAND = /^(?=.*\S)[^\p{Cc}\p{Cf}\p{Zl}\p{Zp}]{1,1000}$/u;
// A build candidate's citation of the bench run that chose it for its size: one line of 1 to 200 characters.
const BENCH = /^(?=.*\S)[^\p{Cc}\p{Cf}\p{Zl}\p{Zp}]{1,200}$/u;
const AGENT_NAMES = { claude: 'Claude', codex: 'Codex', antigravity: 'Antigravity', opencode: 'OpenCode' };
// The model a role without a candidate on agent runs there, as the model line and review.mts name it.
export const defaultModel = (agent: Agent) => `the ${AGENT_NAMES[agent]} default model`;
const DEFAULTS = fileURLToPath(new URL('models.json', import.meta.url));
// The plugin's version, the same in every host's bundle (release.json, which the release bumps).
const PLUGIN_VERSION = (JSON.parse(readFileSync(join(PLUGIN, 'release.json'), 'utf8')) as { version: string }).version;
const SKILLS_DIR = join(PLUGIN, 'skills');
const AGENT_RUN = fileURLToPath(new URL('../../hosts/src/agent/run.mts', import.meta.url));
// The label of each role by default (docs/watcher/config.md#labels): ready marks an issue a build worker may start, session an item a
// worker holds, needsHuman one that waits for the owner, decision an issue whose question waits for the owner's answer, triage one
// filed through the issue template, shape one a shape run may plan and refine, plan one CedarLoom may plan but not start, planAccepted the owner's acceptance of a plan, deferred
// one the owner parked, followUp one found during other work, removalOk the owner's consent to a removal, fromBacklog, fromMaintain
// and fromImprove a plan's source, and uncapped the lift of a task's usage caps. model, effort and vendor are prefixes: a label <prefix>:<value>
// overrides a task's models (model-override.mts).
export const LABELS = {
  ready: 'cl:ready-for-agent',
  session: 'cl:session',
  needsHuman: 'cl:needs-human',
  decision: 'cl:needs-decision',
  triage: 'cl:needs-triage',
  shape: 'cl:shape',
  plan: 'cl:plan',
  planAccepted: 'cl:plan-accepted',
  deferred: 'cl:deferred',
  followUp: 'cl:follow-up',
  removalOk: 'cl:removal-ok',
  fromBacklog: 'cl:from-backlog',
  fromMaintain: 'cl:from-maintain',
  fromImprove: 'cl:from-improve',
  uncapped: 'cl:uncapped',
  model: 'cl:model',
  effort: 'cl:effort',
  vendor: 'cl:vendor',
  risk: 'cl:risk',
} as const;
// The vendor role's name while another role's explicit name takes its default: an explicit setting wins over a default.
const VENDOR_YIELDS = 'cl:vendor-pick';
export type LabelRole = keyof typeof LABELS;
export type Labels = Record<LabelRole, string>;
const LABEL_ROLES = Object.keys(LABELS) as LabelRole[];
// The settings a repo layer (local or project) may hold besides models, and those only the user config may hold.
const REPO_SETTINGS = ['features', 'mode', 'merge', 'reviewSpecs', 'reviewFindings', 'decisions', 'sensitivePaths', 'generated', 'ownerPaths', 'trustedAuthors', 'reviewBots', 'alerts', 'resumeOnReply', 'stacks', 'daysKept', 'dispatchWorkflows', 'scoring', 'bench', 'providers', 'labels', 'flow', 'gate'];
// workerPermissionMode, workers, session, sandbox, sandboxDomains, sandboxNetwork and terminalCommand are user-only: a project config must
// not raise what a worker may do, take it out of its sandbox, open its network or name a command this machine runs; nor may it send this machine's notifications elsewhere (notify) or name the engine whose failure holds
// its starts (containerEngine).
// agents and grades are user-only for the same reason: only the owner names an agent other than Claude. pluginAgent names the agent whose
// plugin install the cedarloom command runs on this machine. usage sets the accounts this machine's workers use up, and caps the usage
// metrics that stop them. levels names the owner's own needsHuman levels, tables of what CedarLoom does without the owner.
const USER_ONLY = ['agents', 'accounts', 'grades', 'pluginAgent', 'usage', 'caps', 'maxWorkers', 'maxOpenPullRequests', 'maxNeedsOwner', 'mergeHours', 'workerPermissionMode', 'workers', 'session', 'sandbox', 'sandboxDomains', 'sandboxNetwork', 'terminalCommand', 'worktreesBesideClone', 'levels', 'scheduleHours', 'sessionHours', 'watch', 'notify', 'containerEngine', 'modelServers', 'app'];
// daysKept decides what this machine deletes, mode whether its sessions ask the user, and dispatchWorkflows which workflows the
// guard lets a session dispatch: a project config, which any merged pull request can change, may set none of them. Of scoring, it
// sets only scorers: sample decides how much of this machine's usage the judge spends. bench sets what a bench run spends, as
// features.bench does. providers picks the host the watcher merges on and the tracker whose labels it trusts, and labels the names
// the guard and the watcher trust as the owner's. reviewFindings decides whether the details of a security finding are published.
const NOT_PROJECT = [...USER_ONLY, 'daysKept', 'mode', 'reviewFindings', 'dispatchWorkflows', 'bench', 'providers', 'labels', 'rules'];
// The features each hook (scores: the usage scan and the task score; judge: the rubric scorers of score.mts; bench: bench.mts;
// kaizen: the kaizen skill's improvement step) checks first, with their defaults and whether they call a model, as config show's
// featureDetails gives them; parts: the sub switches of what the watcher starts by itself with the feature on, each off by default
// (bench.auto: its leftover and new-model bench runs; scoring.auto: its leftover scoring batches); the schema's features are the ones that call none (.github/scripts/skills-doc.mjs checks it). A project
// config may turn a feature on, never off: a cloned repository must not weaken a check or what the owner set on this machine. A feature
// that calls a model spends this machine's usage: only the user or local config sets it; a userOnly one, kaizen, which files issues
// from this machine, only the user config.
export const FEATURES = {
  rules: { default: true, model: false },
  guard: { default: true, model: false },
  away: { default: true, model: false },
  scores: { default: true, model: false },
  judge: { default: false, model: true, parts: ['scoring.auto'] },
  bench: { default: false, model: true, parts: ['bench.auto'] },
  kaizen: { default: false, model: true, userOnly: true },
};
const featureDefaults = () => Object.fromEntries(Object.entries(FEATURES).map(([key, f]) => [key, f.default])) as Features;
// The percent of finished jobs the judge grades, by default.
const SAMPLE = 20;
// What a bench run takes by default: its suites (the first one bench run runs without a suite, all of them the watcher's leftover
// runs in turn) and its runs per task and configuration. A suite name: a file name of the suite folders without .json (bench.mts).
const BENCH_DEFAULTS = { suites: ['default'], k: 3, retainTrials: 100 };
export const SUITE_NAME = /^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/;
// The monitor's switches in the user config, with their defaults: scripts runs the usage scan, the task tokens, the session's
// repository line and the watcher's daily mishap detectors; mishaps adds the mishap line to each session; analyze runs the watcher's
// weekly analysis, which spends this machine's usage and files issues from its logs; context adds to the usage scan what fills each
// session's context (the startup prompt, cache rewrites by cause, the largest tool results); issues files an issue in the analysis
// repository for each health check that names a fix.
const MONITOR = { scripts: true, mishaps: false, analyze: false, context: true, issues: false };
// The days a flow point step runs without a hold before kaizen.mts --propose proposes its removal (kaizen.unusedFenceDays).
const UNUSED_FENCE_DAYS = 30;
// How a session starts: here (the user answers its questions) or away.
const MODES = ['here', 'away'];
// How the watcher posts the findings of its review follow-ups: in full, or as a summary that leaves out the details of security findings.
const REVIEW_FINDINGS = ['full', 'summary'] as const;
export type ReviewFindings = (typeof REVIEW_FINDINGS)[number];
// Where opt-in decision records are written: off (default) or repo (docs/decisions/).
const DECISION_TARGETS = ['off', 'repo'] as const;
export type DecisionTarget = (typeof DECISION_TARGETS)[number];
// The user config's keys; `monitor` holds the monitor's switches and the mishap log's folder, which mishap.mts reads and checks alone, and `rules` the
// organization's rules file (organizationRules), and in a repos section that repository's local rules file (localRules). A project config holds
// neither: it must not add instructions to every session.
// needsHuman at its top level takes only never or a level of levels, which overrides every repository's level (watch entries and project
// configs take the others); actions there overrides rows of every repository's level, and a watch entry's actions its own.
const USER_KEYS = ['$schema', 'models', 'monitor', 'owners', 'repos', 'rules', 'needsHuman', 'actions', 'kaizen', ...REPO_SETTINGS, ...USER_ONLY];
const REPO_KEYS = ['models', 'rules', ...REPO_SETTINGS];
// An owner section holds a repos section's keys but rules: a local rules file belongs to one repository.
const OWNER_KEYS = REPO_KEYS.filter((k) => k !== 'rules');
// The project config holds only these keys; priority, needsHuman, actions and limits, its repository's watcher limits, only there, as the user
// config's watch entry sets them on this machine. Which layer may set which step at a flow point is POINTS' (packages/config/src/flow.mts).
const PROJECT_KEYS = ['$schema', 'priority', 'needsHuman', 'actions', 'extensions', ...REPO_KEYS.filter((k) => !NOT_PROJECT.includes(k)), 'limits'];
// The keys sources names: each feature and each setting, labels by their fields; the model roles carry their own layer.
const SOURCE_KEYS = [
  ...Object.keys(FEATURES).map((k) => `features.${k}`),
  ...REPO_SETTINGS.filter((k) => !['features', 'alerts', 'bench', 'providers', 'labels', 'reviewBots', 'flow', 'gate', 'decisions'].includes(k)),
  'decisions.target', 'gate.minutes',
  'flow.followUps', 'flow.recheckShare', 'flow.default', 'flow.batch.enabled', 'flow.batch.flow', 'flow.batch.issues', 'flow.batch.softFiles', 'flow.batch.hardFiles', ...RISKS.flatMap((r) => GATE_FIELDS.map((f) => `flow.gates.${r}.${f}`)),
  'providers.repository', 'providers.issues', 'providers.issueMap', ...Object.keys(LABELS).map((r) => `labels.${r}`), 'reviewBots.logins', ...RISKS.map((r) => `reviewBots.fix.${r}`),
  'bench.suites', 'bench.k', 'bench.maxTokens', 'bench.auto', 'bench.retainTrials', 'scoring.auto', 'alerts.enabled', 'alerts.fix',
  ...USER_ONLY, 'priority', ...Object.keys(MONITOR).map((k) => `monitor.${k}`),
];
// The switches any layer turns off, and the lists that add up over the layers (resolveConfig).
const OFF_WINS = ['merge', 'alerts.enabled', 'alerts.fix', 'resumeOnReply', 'stacks', ...RISKS.map((r) => `reviewBots.fix.${r}`)];
const ADDED_UP = ['sensitivePaths', 'generated', 'trustedAuthors', 'reviewBots.logins', 'dispatchWorkflows'];
const DAYS_KEPT = 7;
const CLEANUP_TIME = '03:00';
const LOG_DAYS = 90;
const LOG_LEVEL: LogLevel = 'info';
// The hours a scheduled run of the watcher runs before the watcher stops it.
// The minutes one gate command of the workflow may run (skills/workflow/scripts/gate.mts).
const GATE_MINUTES = 60;
const SCHEDULE_HOURS = 8;
// The hours a pull request with cl:session and no worker on it stays unchanged, or an issue claim goes without a heartbeat, before the watcher removes the label.
const SESSION_HOURS = 2;
// When the app's Home marks the watcher's last poll red (older than these minutes), a task that gave up red (within these hours)
// and an account amber (within these points of its usage line).
const APP_THRESHOLDS = { stalePollMinutes: 10, failedTaskHours: 24, usageNearPoints: 5 };
type AppThresholds = typeof APP_THRESHOLDS;
const APP_KEYS = Object.keys(APP_THRESHOLDS) as (keyof AppThresholds)[];
// The agents whose plugin install the cedarloom command runs (pluginAgent), claude by default.
const PLUGIN_AGENTS = ['claude', 'codex', 'antigravity'];
// The used percent of an account's 5-hour and weekly windows at which the watcher starts no more workers on it, by default, for each
// agent with a usage reader (AGENTS of packages/hosts/src/agent/contract.mts).
const USAGE_LINES = { fiveHour: 90, weekly: 95 };
// The most workers maxWorkers may allow: HARD_MAX of packages/watcher/src/capacity.mts.
const MAX_WORKERS = 64;
// The most open pull requests a maxOpenPullRequests may allow.
const MAX_OPEN = 1000;
// The default maxNeedsOwner: the watcher's open pull requests with the needs-human label at which no ready issue starts.
const NEEDS_OWNER_MAX = 10;
// The range of each bounded number, which the loader checks and --schema prints: [lowest, highest].
const RANGE = { ...FLOW_RANGES, unusedFenceDays: [1, 365], sample: [0, 100], gateMinutes: [1, 1440], benchK: [1, 99], daysKept: [0, 365], retainTrials: [0, 1000], usageLine: [1, 100], hours: [1, 168], logDays: [7, 365], maxTokens: [1, Number.MAX_SAFE_INTEGER], positive: [1, Number.MAX_SAFE_INTEGER] } as const;
const TIME_OF_DAY = /^([01]\d|2[0-3]):[0-5]\d$/;
// The credentials a sandboxed worker gets (packages/providers/src/session/plain.mts), each named by a file or a command, never given as the secret:
// these, and workers.tokens, the token of each repository and issue provider by its name (TOKEN_PROVIDERS).
export const SECRETS = ['signingKey', 'claudeToken', 'codexToken', 'antigravityToken'] as const;
const TOKEN_PROVIDERS = [...new Set(HOSTED.flatMap((c) => names(c)))];
type AppSource = { app: GithubApp };
type TokenSource = Secret | AppSource;
const APP_CLIENT = /^Iv[0-9A-Za-z.]{2,64}$/;
const SECRET_RULE = 'must be { "file": "<absolute path>" } or { "command": ["<absolute program>", "<arg>", ...] }, which name the secret and never hold it';
const GITHUB_TOKEN_RULE = `${SECRET_RULE}, or { "app": { "client": "<GitHub App client ID>", "key": <file or command> } }`;
// Whether v names a secret by a file or a command, each by an absolute path. The error for it never shows v, which may be the secret.
const isSecret = (v: unknown): v is Secret => isObject(v) && Object.keys(v).length === 1
  && ((typeof v['file'] === 'string' && v['file'].startsWith('/')) || (isStrings(v['command']) && (v['command'] as string[])[0]?.startsWith('/') === true));
const isAppSource = (v: unknown): v is AppSource => isObject(v) && Object.keys(v).length === 1 && isObject(v['app'])
  && Object.keys(v['app']).length === 2 && typeof v['app']['client'] === 'string' && APP_CLIENT.test(v['app']['client']) && isSecret(v['app']['key']);
// Whether v is notify.command: a program by its absolute path and its arguments, run with no shell. The error for it never shows v,
// which may hold a webhook's secret.
export const isNotifyCommand = (v: unknown): v is string[] => isStrings(v) && (v as string[])[0]?.startsWith('/') === true;
// Whether v is notify.providers: notify providers of approved extensions, each <extension id>/<provider> once.
export const isNotifyProviders = (v: unknown): v is string[] => Array.isArray(v) && v.every((p) => typeof p === 'string' && EXTENSION_PROVIDER.test(p)) && new Set(v).size === v.length;
// A GitHub user or organization login.
export const LOGIN = /^[A-Za-z0-9][A-Za-z0-9-]{0,38}$/;
// A workflow file name as gh workflow run takes it: no folder, no leading - or ., no character a shell expands.
const WORKFLOW_FILE = /^[A-Za-z0-9_][A-Za-z0-9._-]*\.ya?ml$/;
// The entry of an outside tracker's key in providers.issueMap (TRACKER_KEY): the issue provider that serves it and the watched repository
// its issues build in.
export type TrackerEntry = { issues: string; repo: string };
// A GitHub label name: at most 50 characters, no comma (gh's --label splits on it), no space at either end, no leading - (gh would
// read an option), no control or format character.
const LABEL = /^(?![\s-])(?!.*\s$)[^,\p{Cc}\p{Cf}\p{Zl}\p{Zp}]{1,50}$/u;
const LABEL_RULE = 'must be a label name of 1 to 50 characters, without a comma, a control character, a leading - or a space at either end';
// The roles of labels that share a name, case aside, in pairs.
// A name that is no string is the label rule's to refuse.
const sharedLabels = (labels: Partial<Record<LabelRole, unknown>>) => LABEL_ROLES.flatMap((a, i) => LABEL_ROLES.slice(i + 1).flatMap((b) => {
  const [x, y] = [labels[a], labels[b]];
  return typeof x === 'string' && typeof y === 'string' && x.toLowerCase() === y.toLowerCase() ? [`${a} and ${b}`] : [];
}));

type ListRole = (typeof LIST_ROLES)[number];
// A model on an agent; an Antigravity candidate has no effort, its slug names it, and an OpenCode one's effort is an optional variant. run, on a reviewer's Codex candidate, is the command
// line that reads the brief and the diff on stdin and prints its findings.
type Candidate = { agent: Agent; model: string; effort?: string; run?: string[] };
// The sizes a model candidate is benched at; a ticket's size L is not one of them.
type Size = Exclude<(typeof SIZES)[number], 'L'>;
const BENCH_SIZES = SIZES.filter((s): s is Size => s !== 'L');
// A build candidate for the issues of one size, with the bench run that chose it.
type Sized = Candidate & { size: Size; bench: string };
export type Grade = (typeof GRADES)[number];
type Row = { model: string; effort?: string };
// A role's effort as its grade names it: a step starts at low and moves one effort up, to high at most; low and high are equal for one effort.
export type EffortRange = { low: string; high: string };
// Per agent, each grade's model and effort. Antigravity's grade lists its models instead, each a candidate of its own that a pick scores
// against its own quota group of `agy usage`. OpenCode's lists open models, each by its Hugging Face repo id, which a pick runs on the
// route it finds (rowsOn).
export type Grades = { [A in Agent]?: Record<Grade, A extends 'opencode' | 'antigravity' ? Row[] : Row> };
// The OpenCode model of each open model, null where no route takes it now (packages/providers/src/model/run.mts).
export type Routes = (models: string[]) => Record<string, string | null>;
type Layer = 'default' | 'user' | 'owner' | 'local' | 'project';
// A role named by a grade keeps it beside its candidates, one per agent of the user config's agents. sized: build's candidates for one
// issue size each, kept out of candidates (buildFor).
// byRisk: true when this role came from a per-risk-level map (models.build.<risk>, models.review.<risk>, models.verify.<risk>).
// shadowed: a reviewer a later layer (owner, local or project) sets too, which the list keeps once.
type Role = { grade?: Grade; effort?: EffortRange; candidates: Candidate[]; layer: Layer; sized?: Sized[]; byRisk?: true; shadowed?: true };
// One reviewer as resolved: a grade or candidate list, or a command with its run line: a shell line that pipes review.txt of the
// folder it runs in into sh -c, so a $(cat) in the command reads the brief and never the session's terminal. Without the file the
// line exits 1 before the command runs, so a reviewer never reviews an empty brief.
export type Reviewer = Role | { command: string; run: string; layer: Layer; byRisk?: true; shadowed?: true };
type ModelLevels = { build: Record<Risk, Role>; review: Record<Risk, Reviewer[]>; verify: Record<Risk, Role> };
// One layer's models section; at is its key path in the file, for errors; settings is the checked object that holds it; ignored, the
// project config's keys this version does not know (projectErrors).
type Found = { layer: Layer; path: string; at: string; models: unknown; settings: Record<string, unknown>; ignored?: string[] };
type Watch = Watched & { paused: string[]; cleanupTime: string; logLevel: LogLevel; logDays: number };
export type Features = Record<keyof typeof FEATURES, boolean>;
type Monitor = Record<keyof typeof MONITOR, boolean>;
type Resolved = {
  files: Partial<Record<Layer, string>>;
  // The layer that set each feature (features.<key>) and setting, see SOURCE_KEYS, and each limit (limits.<key>) and needsHuman where
  // repo names one.
  sources: Record<string, Layer>;
  ignored: string[];
  // The errors that leave one value out and keep the rest of its file, each named by its file and path: a features.improve, a flat
  // models.build below the critical class's model, which critical work keeps, and a model list whose every candidate is skipped, whose
  // own work holds.
  errors: string[];
  // The notice for the model candidates of the user config, its owners and repos sections included, that the loader skips
  // (skipped-candidates.mts); empty where it skips none.
  skipped: string[];
  agents: Agent[];
  grades: Grades;
  models: Record<ListRole, Role> & { review: Reviewer[]; verify?: Role; levels: ModelLevels; fableFallback: 'wait' | Candidate };
  verifier: Candidate;
  features: Features;
  monitor: Monitor;
  // kaizen.mts's settings, from the user config alone.
  kaizen: { unusedFenceDays: number };
  mode: string;
  merge: boolean;
  reviewSpecs: string;
  // null where no layer sets it: summary on a public repository, full on a private one.
  reviewFindings: ReviewFindings | null;
  // Opt-in decision records: target "off" (default) or "repo" (docs/decisions/).
  decisions: { target: DecisionTarget };
  sensitivePaths: string[];
  // The built-in owner-only list's allow and block paths by kind, added up over the layers (packages/contracts/src/owner-paths.mts).
  ownerPaths: OwnerPaths;
  // Path globs of the files a conflict follow-up regenerates without an agent, besides the built-in generated files.
  generated: string[];
  trustedAuthors: string[];
  // The review bots whose threads and texts the watcher's follow-ups fix, and whether they do at each risk class of a pull request.
  reviewBots: { logins: string[]; fix: Record<Risk, boolean> };
  dispatchWorkflows: string[];
  // The review gates per risk class and the follow-up cap (packages/config/src/flow.mts), field by field from the last layer that sets it; the steps
  // of each point, each with its layer: gate.before's from every layer in order, followUp.conflict's from the project config alone.
  flow: Flow;
  // The repository and issue providers of the repository (packages/contracts/src/names.mts), each from the last layer that sets it, else github.
  providers: Record<Hosted, string>;
  // providers.issueMap: each key of an outside tracker with its issue provider (packages/contracts/src/names.mts) and the watched repository its
  // issues build in, as the last layer that sets a key gives the map; none by default.
  issueMap: Record<string, TrackerEntry>;
  // The capabilities whose provider is experimental, untested against a live account.
  experimental: Hosted[];
  // Whether the watcher reads the repository's security alerts, and whether it starts a fix flow run for a fixable one (else the
  // alert gets an owner issue as the others do).
  alerts: { enabled: boolean; fix: boolean };
  // The minutes one gate command of the workflow may run before it is ended.
  gate: { minutes: number };
  daysKept: number;
  pluginAgent: string;
  accounts: Record<Agent, { provider: AccountProviderName; layer: 'user' | 'default' }>;
  usage: { lines: Record<Agent, { fiveHour: number; weekly: number; layer: 'user' | 'default' }> };
  // The usage metrics whose caps stop a watcher's job (packages/shared/src/metrics.mts), each switched on or off, waits, the hours of waits
  // after which the watcher sets a job aside (false: never), and progress, whether a worker without progress stalls.
  caps: Record<Metric, boolean> & { waits: number | false; progress: boolean };
  maxWorkers: number | 'auto';
  maxOpenPullRequests: number;
  maxNeedsOwner: number;
  mergeHours: string;
  workerPermissionMode: string;
  // The source of each credential of a sandboxed worker, null when unset:
  // tokens holds the set ones by provider name.
  workers: { tokens: Record<string, TokenSource> } & Record<typeof SECRETS[number], Secret | null>;
  session: string;
  // The sandbox a plain session worker's agent CLI runs in (providers/sandbox): none, srt, podman or docker; the only hosts an srt worker
  // reaches, none for its open network; and the engine network a container sandbox joins, null for the engine's own.
  sandbox: string;
  sandboxDomains: string[];
  sandboxNetwork: string | null;
  terminalCommand: string[] | null;
  containerEngine: string | null;
  // The model servers of approved extensions, <extension id>/<provider>, by the OpenCode provider id whose candidates run on them.
  modelServers: Record<string, string>;
  worktreesBesideClone: boolean;
  scheduleHours: number;
  sessionHours: number;
  app: AppThresholds;
  resumeOnReply: boolean;
  stacks: boolean;
  // The name of each label role (LABELS), each from the last layer that sets it.
  labels: Labels;
  priority: Priority | null;
  // The user config's top-level needsHuman, else the repository's level, null where neither is set and no repository is named.
  needsHuman: string | null;
  // What each action does without the owner, by risk class (answersOf): the repository's where one is named.
  answers: Answers;
  // Whether the guard passes each of its actions for a session: these answers and every context of the user config pass it at critical.
  passes: Record<Guarded, boolean>;
  // The things each scoped action may take without the owner (inScope): a thing out of scope is asked. The guard's actions take every
  // context's lists of the user config, dependencies the repository's.
  scopes: Record<Scoped, ActionScope>;
  // The strictest answer of the ready action per risk class over the resolved row and every context of the user config, as the guard
  // cannot tell which repository a call reaches.
  readyAt: Record<Risk, Answer>;
  // The repository's watcher limits, null where no repository is named.
  limits: Limits | null;
  // The project config's requested extensions (catalog ids or git URLs); CedarLoom only reports missing or unapproved ones and never installs them.
  extensions: string[];
  // The judge's sample of finished jobs in percent, the scorers it runs by name, null for all of them, and whether the watcher
  // starts leftover scoring batches (with features.judge on).
  scoring: { sample: number; scorers: string[] | null; auto: boolean };
  // What a bench run takes: its suites, its runs per task and configuration, the tokens one bench run may spend (null: no budget),
  // and whether the watcher starts leftover and new-model bench runs (with features.bench on).
  bench: { suites: string[]; k: number; maxTokens: number | null; auto: boolean; retainTrials: number };
  watch: Watch;
};
type Env = Record<string, string | undefined>;

// file: the error is that file's alone, which the hook leaves out.
type FileLayer = 'user' | 'project';
export class Refused extends Error {
  readonly file: FileLayer | undefined;
  constructor(message: string, file?: FileLayer) {
    super(message);
    this.file = file;
  }
}

export { configHome, userFolder };
const userFile = (env: Env) => join(userFolder(env), 'cedarloom.json');

// The project's folder .cedarloom/<name> under its root top (scorers, bench). It is refused when .cedarloom or it is a link or a file:
// a cloned repository could point it outside itself.
export function projectFolder(top: string, name: string): string {
  for (const folder of [join(top, '.cedarloom'), join(top, '.cedarloom', name)]) {
    try { if (!lstatSync(folder).isDirectory()) throw new Error(`${folder} is no folder but a link or a file`); } catch (e) { if (codeOf(e) !== 'ENOENT') throw e; }
  }
  return join(top, '.cedarloom', name);
}

// A plain file's text, null when it does not exist; a link or anything but a plain file is refused. One open that follows no link and
// waits for no writer, then a check of what it opened: the file cannot change in between.
export function plainFile(file: string): string | null {
  let fd: number;
  try { fd = openSync(file, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK); } catch (e) {
    if (codeOf(e) === 'ENOENT') return null;
    if (codeOf(e) === 'ELOOP') throw new Error(`${file} is a link or no plain file`);
    throw e;
  }
  try {
    if (!fstatSync(fd).isFile()) throw new Error(`${file} is a link or no plain file`);
    return readFileSync(fd, 'utf8');
  } finally { closeSync(fd); }
}

const isObject = (v: unknown): v is Record<string, unknown> => v !== null && typeof v === 'object' && !Array.isArray(v);
// Comment keys start with //, as in cedarloom.json.
// An OpenCode provider id that modelServers maps to an extension's model server.
export const MODEL_SERVER_ID = /^[a-z0-9][a-z0-9_-]{0,63}$/;
const entries = (o: Record<string, unknown>) => Object.entries(o).filter(([k]) => !k.startsWith('//'));
// A key from a file on its way to the terminal: a control or format character becomes a ?.
const shown = (key: string) => key.replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu, '?');

// The unknown keys of an object at path, each "<path>.<key>: <rule>", or the one error that it is no object. Given ignored (the
// project config's), each unknown key goes there as "<path>.<key>" instead: a newer version's setting, which this one never reads.
function unknownKeys(value: unknown, path: string, allowed: string[], ignored?: string[]): string[] {
  if (!isObject(value)) return [`${path}: must be an object`];
  const unknown = entries(value).filter(([k]) => !allowed.includes(k)).map(([k]) => `${path}.${shown(k)}`);
  // A loop, not push(...unknown): spreading a file's 100,000s of keys overflows the stack.
  if (ignored) { for (const at of unknown) ignored.push(at); return []; }
  return unknown.map((at) => `${at}: unknown key, expected one of ${allowed.join(', ')}`);
}

const isGrade = (v: unknown): v is Grade => GRADES.includes(v as Grade);
// A role names its grade alone, or with an effort or an effort range: { "grade": "frontier", "effort": ["medium", "high"] }.
type GradeEffort = { grade: Grade; effort: string | [string, string] };
const isSpec = (v: unknown): v is GradeEffort => isObject(v) && 'grade' in v;
const isGraded = (v: unknown): v is Grade | GradeEffort => isGrade(v) || isSpec(v);
const gradeOf = (v: Grade | GradeEffort): Grade => (isGrade(v) ? v : v.grade);
const rangeOf = (v: Grade | GradeEffort): EffortRange | undefined => {
  if (isGrade(v)) return undefined;
  const [low = '', high = low] = [v.effort].flat();
  return { low, high };
};
const GRADE_RULE = `a grade (${GRADES.join(', ')})`;

// The errors of a role's grade at path: a grade, or { grade, effort } whose effort is one of EFFORTS or a range [low, high], low first.
function specErrors(value: Grade | GradeEffort, path: string): string[] {
  if (isGrade(value)) return [];
  const bad = unknownKeys(value, path, ['grade', 'effort']);
  if (bad.length) return bad;
  const { grade, effort } = value as Record<string, unknown>;
  const found = isGrade(grade) ? [] : [`${path}.grade: must be one of ${GRADES.join(', ')}`];
  const named = (e: unknown) => EFFORTS.includes(e as string);
  if (!Array.isArray(effort)) return named(effort) ? found : [...found, `${path}.effort: must be one of ${EFFORTS.join(', ')}, or a range [low, high] of them`];
  if (effort.length !== 2 || !effort.every(named)) return [...found, `${path}.effort: a range is [low, high], each one of ${EFFORTS.join(', ')}`];
  return EFFORTS.indexOf(effort[0] as string) > EFFORTS.indexOf(effort[1] as string) ? [...found, `${path}.effort: the range ${effort.join(' to ')} is inverted, name the lower effort first`] : found;
}

// The errors of a review role at path: a grade, or a non-empty list of reviewers, each a grade, a candidate list or { command }. A
// project config adds Claude reviewers only, so a cloned repository neither runs a command nor sends code to an agent the owner did not
// choose.
function reviewErrors(value: unknown, path: string, inProject: boolean, ignored?: string[]): string[] {
  if (isGraded(value)) return specErrors(value, path);
  if (!Array.isArray(value) || !value.length) return [`${path}: must be ${GRADE_RULE} or a non-empty list of reviewers, each a grade, a candidate list or { command }`];
  const found: string[] = [];
  for (const [i, entry] of value.entries()) {
    const at = `${path}[${i}]`;
    if (isGraded(entry)) { found.push(...specErrors(entry, at)); continue; }
    if (Array.isArray(entry)) { found.push(...candidateErrors(entry, at, inProject, ignored)); continue; }
    if (!isObject(entry) || entry['command'] === undefined) { found.push(`${at}: must be ${GRADE_RULE}, a candidate list or { command }`); continue; }
    found.push(...unknownKeys(entry, at, ['command']));
    if (!(typeof entry['command'] === 'string' && COMMAND.test(entry['command']))) found.push(`${at}.command: must be a command line of 1 to 1000 characters, not only spaces, without a control character`);
    if (inProject) found.push(`${at}.command: a project config adds Claude reviewers only, set it in the user or local config`);
  }
  return found;
}

// The errors of one model on agent at path: a candidate { agent, model, effort }, or a grade table row without agent.
export function modelOnAgent(agent: Agent, entry: Record<string, unknown>, at: string, row = false, ignored?: string[]): string[] {
  const bad = unknownKeys(entry, at, [...(row ? [] : ['agent']), 'model', ...(agent === 'antigravity' ? [] : ['effort'])], ignored);
  if (bad.length) return bad;
  const { model, effort } = entry;
  if (agent === 'claude') return [
    ...(MODELS.includes(model as string) ? [] : [`${at}.model: must be one of ${MODELS.join(', ')}`]),
    ...(EFFORTS.includes(effort as string) ? [] : [`${at}.effort: must be one of ${EFFORTS.join(', ')}`]),
  ];
  if (agent === 'opencode') return [
    ...(typeof model === 'string' && OPENCODE_MODEL.test(model) ? [] : [`${at}.model: must be provider/model of letters, digits, ., _, :, - and /`]),
    ...(effort === undefined || (typeof effort === 'string' && VENDOR_MODEL.test(effort) && !LOW.test(effort)) ? [] : [`${at}.effort: must be a variant name of letters, digits, ., _, : and -, not below medium`]),
  ];
  const found = typeof model === 'string' && VENDOR_MODEL.test(model) ? [] : [`${at}.model: must be a model name of letters, digits, ., _, : and -`];
  if (agent === 'antigravity' && typeof model === 'string' && LOW.test(model)) found.push(`${at}.model: names an effort below medium`);
  if (agent === 'codex' && !CODEX_EFFORTS.includes(effort as string)) found.push(`${at}.effort: must be one of ${CODEX_EFFORTS.join(', ')}`);
  return found;
}

// The errors of a build candidate's size and bench at at.
function sizeErrors(size: unknown, bench: unknown, at: string): string[] {
  if (size === undefined) return bench === undefined ? [] : [`${at}.bench: cites the bench run of a size's candidate, set size`];
  return [
    ...(BENCH_SIZES.includes(size as Size) ? [] : [`${at}.size: must be one of ${BENCH_SIZES.join(', ')}`]),
    ...(typeof bench === 'string' && BENCH.test(bench) ? [] : [`${at}.bench: must cite the bench run that chose the candidate for its size, one line of 1 to 200 characters`]),
  ];
}

// The errors of a candidate list at path: a non-empty list of { agent, model, effort }, first one first. A project config names
// Claude candidates only: another agent's model names have no rank, and a cloned repository must not send code to an agent the owner
// did not choose. sized (build's list) also takes { size, bench } on a candidate for the issues of that size, the bench run that
// chose it cited, and needs a candidate without size, which every other issue starts on.
function candidateErrors(value: unknown, path: string, inProject: boolean, ignored?: string[], graded = true, sized = false): string[] {
  if (!Array.isArray(value) || !value.length) return [`${path}: must be ${graded ? `${GRADE_RULE} or ` : ''}a non-empty list of candidates { agent, model, effort }`];
  const found: string[] = [];
  for (const [i, given] of value.entries()) {
    const at = `${path}[${i}]`;
    if (!isObject(given)) { found.push(`${at}: must be an object`); continue; }
    // Another role's size or bench is an unknown key of its candidate (modelOnAgent).
    const { size, bench, ...rest } = given;
    const entry = sized ? rest : given;
    if (sized) found.push(...sizeErrors(size, bench, at));
    const agent = entry['agent'];
    const unknown = refusal('agent', agent);
    if (unknown) { found.push(`${at}.${unknown}`); continue; }
    if (inProject && agent !== 'claude') { found.push(`${at}.agent: a project config names Claude candidates only, set it in the user or local config`); continue; }
    found.push(...modelOnAgent(agent as Agent, entry, at, false, ignored));
  }
  if (sized && value.every((c) => isObject(c) && c['size'] !== undefined)) found.push(`${path}: needs a candidate without size, which the issues of every other size start on`);
  return found;
}

// The errors of a single candidate object at path (fableFallback).
function singleCandidateErrors(value: unknown, path: string, inProject: boolean, ignored?: string[]): string[] {
  if (!isObject(value)) return [`${path}: must be "wait" or a candidate { agent, model, effort }`];
  const agent = value['agent'];
  const unknown = refusal('agent', agent);
  if (unknown) return [`${path}.${unknown}`];
  if (inProject && agent !== 'claude') return [`${path}.agent: a project config names Claude candidates only, set it in the user or local config`];
  return modelOnAgent(agent as Agent, value, path, false, ignored);
}

// The errors of a per-risk-level map or flat value at path: when value is an object, each key must be a risk class (routine,
// elevated, critical), at least one present, and each entry passes checkEntry. A bare candidate object ({ agent, model }) falls
// through to checkEntry so the error names the expected grade or list form.
function riskRoleErrors(value: unknown, path: string, ignored: string[] | undefined, checkEntry: (entry: unknown, at: string) => string[]): string[] {
  if (!isObject(value) || isSpec(value)) return checkEntry(value, path);
  const present = entries(value).filter(([k]) => (RISKS as readonly string[]).includes(k));
  if (!present.length && ('agent' in value || 'model' in value)) return checkEntry(value, path);
  const bad = unknownKeys(value, path, [...RISKS], ignored);
  if (!bad.length && !present.length) return [`${path}: must set at least one risk level (${RISKS.join(', ')})`];
  return [...bad, ...present.flatMap(([risk, entry]) => checkEntry(entry, `${path}.${risk}`))];
}

// The errors of one models section at path, each "<path>...: <rule>"; inProject applies the project config's agent rule, ignored
// takes its unknown keys (unknownKeys).
function modelErrors(models: unknown, path: string, inProject = false, ignored?: string[]): string[] {
  const found = unknownKeys(models, path, [...ROLES], ignored);
  if (!isObject(models)) return found;
  if (models['review'] !== undefined) found.push(...riskRoleErrors(models['review'], `${path}.review`, ignored, (e, at) => reviewErrors(e, at, inProject, ignored)));
  if (models['build'] !== undefined) found.push(...riskRoleErrors(models['build'], `${path}.build`, ignored, (e, at) => (isGraded(e) ? specErrors(e, at) : candidateErrors(e, at, inProject, ignored, true, true))));
  if (models['verify'] !== undefined) found.push(...riskRoleErrors(models['verify'], `${path}.verify`, ignored, (e, at) => (isGraded(e) ? specErrors(e, at) : candidateErrors(e, at, inProject, ignored, true, false))));
  for (const role of LIST_ROLES.filter((r) => r !== 'build')) if (models[role] !== undefined) found.push(...(isGraded(models[role]) ? specErrors(models[role], `${path}.${role}`) : candidateErrors(models[role], `${path}.${role}`, inProject, ignored, true, false)));
  if (models['fableFallback'] !== undefined) {
    if (inProject) found.push(`${path}.fableFallback: a project config may not set it, as it spends this machine's usage; set it in the user or local config`);
    else if (models['fableFallback'] !== 'wait') found.push(...singleCandidateErrors(models['fableFallback'], `${path}.fableFallback`, false, ignored));
  }
  if (inProject) for (const role of MONITOR_ROLES) if (models[role] !== undefined) found.push(`${path}.${role}: a project config may not set it, as it spends this machine's usage; set it in the user or local config`);
  return found;
}

// The errors of OpenCode's grade at at: a non-empty list of { model }, each an open model's Hugging Face repo id.
function openErrors(row: unknown, at: string): string[] {
  if (!Array.isArray(row) || !row.length) return [`${at}: must be a non-empty list of open models { model }`];
  return row.flatMap((entry, i) => {
    const bad = unknownKeys(entry, `${at}[${i}]`, ['model']);
    if (bad.length || !isObject(entry)) return bad;
    return typeof entry['model'] === 'string' && OPEN_MODEL.test(entry['model']) ? [] : [`${at}[${i}].model: must be a Hugging Face repo id, owner/name of letters, digits, ., _ and -`];
  });
}

// The errors of the user config's grade table at path: per agent, per grade, the row { model, effort } that replaces the default's;
// Antigravity's, the list of its models { model }; OpenCode's, the list of open models.
function gradeErrors(grades: unknown, path: string): string[] {
  const bad = unknownKeys(grades, path, [...AGENTS]);
  if (bad.length || !isObject(grades)) return bad;
  return entries(grades).flatMap(([agent, rows]) => {
    const badRows = unknownKeys(rows, `${path}.${agent}`, [...GRADES]);
    if (badRows.length || !isObject(rows)) return badRows;
    return entries(rows).flatMap(([grade, row]) => {
      const at = `${path}.${agent}.${grade}`;
      if (agent === 'opencode') return openErrors(row, at);
      if (agent === 'antigravity') {
        if (!Array.isArray(row) || !row.length) return [`${at}: must be a non-empty list of models { model }`];
        return row.flatMap((entry, i) => (isObject(entry) ? modelOnAgent('antigravity', entry, `${at}[${i}]`, true) : [`${at}[${i}]: must be an object { model }`]));
      }
      if (!isObject(row)) return [`${at}: must be an object { model, effort }`];
      return modelOnAgent(agent as Agent, row, at, true);
    });
  });
}

// The errors of the user config's agents at path: the agents a grade names, in order. The defaults hold a row of every grade on each.
function agentsErrors(agents: unknown, path: string): string[] {
  return Array.isArray(agents) && agents.every((h) => AGENTS.includes(h)) && new Set(agents).size === agents.length && agents.includes('claude') ? [] : [`${path}: must be a list of agents from ${AGENTS.join(', ')}, each once, claude among them`];
}

// The grade table: the defaults', each row the user config sets replacing its own.
function gradeTable(defaults: Grades, user: unknown): Grades {
  const table: Grades = structuredClone(defaults);
  for (const [agent, rows] of entries(isObject(user) ? user : {})) (table as Record<string, object>)[agent] = { ...table[agent as Agent], ...(rows as object) };
  return table;
}

// A grade's rows on agent: Antigravity's and OpenCode's list, else its one row; none where the agent has no row.
const rowsOf = (table: Grades, agent: Agent, grade: Grade): Row[] => {
  const row = table[agent]?.[grade];
  return row === undefined ? [] : Array.isArray(row) ? row : [row];
};

// The candidates a grade names: its rows on each agent, in the order of agents. OpenCode's grade names none: a session there runs the
// open model a route takes when it starts (rowsOn).
const graded = (grade: Grade, agents: Agent[], table: Grades): Candidate[] => agents.flatMap((agent) => (agent === 'opencode' ? [] : rowsOf(table, agent, grade).map((row) => ({ ...row, agent }))));

// The candidates a grade runs on agent: its rows there; on OpenCode, the first open model of its list that a route takes now (routes),
// as that route's OpenCode model. None where the agent has no row, or no open model of the grade has a route: a pick treats an
// unavailable model as absent and never takes another grade's.
export function rowsOn(table: Grades, agent: Agent, grade: Grade, routes: Routes): Candidate[] {
  if (agent !== 'opencode') return rowsOf(table, agent, grade).map((row) => ({ ...row, agent }));
  const rows = table.opencode?.[grade] ?? [];
  if (!rows.length) return [];
  const found = routes(rows.map((r) => r.model));
  const model = rows.map((r) => found[r.model]).find((m) => typeof m === 'string');
  return model ? [{ agent, model }] : [];
}

// Each candidate of a checked models section at path, with its key path; a grade names none.
function candidatesOf(models: unknown, path: string): [string, Candidate][] {
  const section = models as Record<string, unknown>;
  const out: [string, Candidate][] = [];
  const pushList = (at: string, list: unknown) => {
    if (Array.isArray(list)) for (const [i, c] of list.entries()) out.push([`${at}[${i}]`, c as Candidate]);
  };
  const pushReview = (at: string, value: unknown) => {
    if (Array.isArray(value)) for (const [i, entry] of value.entries()) if (Array.isArray(entry)) pushList(`${at}[${i}]`, entry);
  };
  for (const role of ['build', 'verify'] as const) {
    const v = section[role];
    if (isObject(v) && !isSpec(v)) for (const [risk, entry] of entries(v)) pushList(`${path}.${role}.${risk}`, entry);
    else pushList(`${path}.${role}`, v);
  }
  const rev = section['review'];
  if (isObject(rev) && !isSpec(rev)) for (const [risk, entry] of entries(rev)) pushReview(`${path}.review.${risk}`, entry);
  else pushReview(`${path}.review`, rev);
  for (const role of LIST_ROLES.filter((r) => r !== 'build')) pushList(`${path}.${role}`, section[role]);
  if (isObject(section['fableFallback'])) out.push([`${path}.fableFallback`, section['fableFallback'] as Candidate]);
  return out;
}

// The model names agent lists, or undefined where the list cannot be read: its program is missing, or the call fails or times out.
// Claude Code and OpenCode have no list.
export function listedModels(name: Agent, env: Env, timeoutMs = 15_000): string[] | undefined {
  const provider = agent(name);
  const file = provider.models && program(provider.program, env['PATH'] ?? '');
  if (!file) return undefined;
  try {
    const parsed: unknown = JSON.parse(execFileSync(process.execPath, [AGENT_RUN, 'models', name, file], { env, cwd: homedir(), encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], timeout: timeoutMs, killSignal: 'SIGKILL', windowsHide: true }));
    return Array.isArray(parsed) && parsed.length > 0 && parsed.every((m) => typeof m === 'string' && m.length > 0) ? parsed : undefined;
  } catch {
    return undefined;
  }
}

// The errors of an object at path keyed by owner/repo, each repository once ignoring case as GitHub names do; value checks an entry.
function repoKeyErrors(repos: unknown, path: string, value: (entry: unknown, at: string) => string[]): string[] {
  if (!isObject(repos)) return [`${path}: must be an object`];
  const found: string[] = [];
  const seen = new Map<string, string>();
  for (const [name, entry] of entries(repos)) {
    const at = `${path}[${JSON.stringify(shown(name))}]`;
    // An origin's .git suffix is dropped before the lookup, so a key with one would never match.
    if (!REPO_NAME.test(name)) { found.push(`${at}: must name a repository as owner/repo, without .git`); continue; }
    const twin = seen.get(name.toLowerCase());
    if (twin !== undefined) found.push(`${at}: names the same repository as ${path}[${JSON.stringify(twin)}]`);
    seen.set(name.toLowerCase(), name);
    found.push(...value(entry, at));
  }
  return found;
}

const isStrings = (v: unknown) => Array.isArray(v) && v.every((s) => typeof s === 'string' && s.length > 0);
// Each entry once, ignoring case as GitHub names do.
const once = (list: string[]) => new Set(list.map((s) => s.toLowerCase())).size === list.length;
// A path from the repository root as the watcher matches it, by prefix: no leading / or ./, no . or .. segment, no empty segment,
// no wildcard, backslash or control character, which would match nothing.
const PATH = /^(?!\/)(?!(?:.*\/)?\.{1,2}(?:\/|$))(?!.*\/\/)[^*?\\\p{Cc}\p{Cf}\p{Zl}\p{Zp}]+$/u;
const isPaths = (v: unknown) => isStrings(v) && (v as string[]).every((p) => PATH.test(p));
const PATHS = 'must be a list of paths from the repository root, without a leading / or ./, . or .. segments or wildcards';
const isWhole = (v: unknown, [min, max]: readonly [number, number]) => typeof v === 'number' && Number.isInteger(v) && v >= min && v <= max;
const wholeRule = ([min, max]: readonly [number, number]) => `must be a whole number from ${min} to ${max}`;

// A watcher switch at path: true or false, and in a project config only false, so a cloned repository switches nothing on.
const switchErrors = (value: unknown, path: string, inProject: boolean) =>
  value === undefined ? [] : typeof value !== 'boolean' ? [`${path}: must be true or false`] : inProject && value ? [`${path}: a project config may only switch off; switch it on in the user or local config`] : [];
// A value only the user or local config sets.
const ownerOnly = (value: unknown, path: string, inProject: boolean) => (inProject && value !== undefined ? [`${path}: set it in the user or local config`] : []);


// The errors of flow at path; ignored takes the project config's unknown keys (unknownKeys). Whether a project config's value is
// tighter is checked against the layers before it on resolving.
function flowErrors(flow: unknown, path: string, layer: PointLayer, ignored?: string[]): string[] {
  const bad = unknownKeys(flow, path, ['gates', 'followUps', 'recheckShare', 'points', 'default', 'select', 'triggers', 'batch'], ignored);
  if (bad.length || !isObject(flow)) return bad;
  const found = flow['followUps'] === undefined || isWhole(flow['followUps'], RANGE.followUps) ? [] : [`${path}.followUps: ${wholeRule(RANGE.followUps)}`];
  const share = flow['recheckShare'];
  if (share !== undefined && !(typeof share === 'number' && share >= 0 && share <= 1)) found.push(`${path}.recheckShare: must be a number from 0 to 1`);
  // A cloned repository does not pick the flow its own changes follow.
  const template = flow['default'];
  if (layer === 'project') found.push(...ownerOnly(template, `${path}.default`, true));
  else if (template !== undefined && (typeof template !== 'string' || !BUILTIN_TEMPLATES.includes(template))) found.push(`${path}.default: must be a shipped flow template: ${BUILTIN_TEMPLATES.join(', ')}`);
  found.push(...batchErrors(flow['batch'], `${path}.batch`, layer, ignored));
  if (flow['points'] !== undefined) found.push(...pointsErrors(flow['points'], `${path}.points`, layer, ignored));
  // A project's rules pick among the templates a flow run follows; selectTemplate holds them to the owner's pick.
  found.push(...mergeSelectRules([], flow['select'], layer, (v, at, allowed) => unknownKeys(v, at, allowed, ignored), `${path}.select`).errors);
  if (flow['triggers'] !== undefined && !isObject(flow['triggers'])) found.push(`${path}.triggers: must be an object`);
  const gates = flow['gates'];
  if (gates === undefined) return found;
  const badGates = unknownKeys(gates, `${path}.gates`, [...RISKS], ignored);
  if (badGates.length || !isObject(gates)) return [...found, ...badGates];
  for (const risk of RISKS.filter((r) => gates[r] !== undefined)) {
    const gate = gates[risk];
    const at = `${path}.gates.${risk}`;
    const badGate = unknownKeys(gate, at, GATE_FIELDS, ignored);
    if (badGate.length || !isObject(gate)) { found.push(...badGate); continue; }
    for (const key of ['review', 'fixRounds'] as const) if (gate[key] !== undefined && !isWhole(gate[key], RANGE[key])) found.push(`${at}.${key}: ${wholeRule(RANGE[key])}`);
    for (const key of ['spec', 'securityReview'] as const) if (gate[key] !== undefined && typeof gate[key] !== 'boolean') found.push(`${at}.${key}: must be true or false`);
    found.push(...oneOf(gate['recheck'], RECHECKS, `${at}.recheck`));
  }
  return found;
}

// The errors of flow.batch at path: the owner's settings, which a cloned repository must not set, as it would choose what its own
// issues build together. flow is one template or chain id, or one per class that batches.
function batchErrors(batch: unknown, path: string, layer: PointLayer, ignored?: string[]): string[] {
  if (batch === undefined) return [];
  if (layer === 'project') return ownerOnly(batch, path, true);
  const bad = unknownKeys(batch, path, ['enabled', 'flow', 'issues', 'softFiles', 'hardFiles'], ignored);
  if (bad.length || !isObject(batch)) return bad;
  const found: string[] = [];
  if (batch['enabled'] !== undefined && typeof batch['enabled'] !== 'boolean') found.push(`${path}.enabled: must be true or false`);
  if (batch['issues'] !== undefined && !isWhole(batch['issues'], RANGE.batchIssues)) found.push(`${path}.issues: ${wholeRule(RANGE.batchIssues)}`);
  for (const key of ['softFiles', 'hardFiles'] as const) if (batch[key] !== undefined && !isWhole(batch[key], RANGE.batchFiles)) found.push(`${path}.${key}: ${wholeRule(RANGE.batchFiles)}`);
  if (isWhole(batch['softFiles'], RANGE.batchFiles) && isWhole(batch['hardFiles'], RANGE.batchFiles) && (batch['softFiles'] as number) > (batch['hardFiles'] as number)) found.push(`${path}.softFiles: must not be more than hardFiles`);
  const id = (v: unknown) => typeof v === 'string' && TEMPLATE_ID.test(v);
  const flow = batch['flow'];
  if (isObject(flow)) {
    found.push(...unknownKeys(flow, `${path}.flow`, [...BATCH_RISKS], ignored));
    for (const r of BATCH_RISKS) if (flow[r] !== undefined && !id(flow[r])) found.push(`${path}.flow.${r}: must be a flow id, as builtin/build`);
  } else if (flow !== undefined && !id(flow)) found.push(`${path}.flow: must be a flow id, as builtin/build, or an object with one for routine and elevated`);
  return found;
}

// The errors of flow.points at path from layer: each point a list of at most MAX_STEPS steps of the kinds POINTS lets that layer set,
// followUp.conflict { steps, gate } instead; a step of a kind its layer may not set there is refused.
function pointsErrors(points: unknown, path: string, layer: PointLayer, ignored?: string[]): string[] {
  const steps = [...new Set(POINT_NAMES.map((n) => n.split('.')[0] as string))];
  const bad = unknownKeys(points, path, steps, ignored);
  if (bad.length || !isObject(points)) return bad;
  const found: string[] = [];
  for (const [step, value] of entries(points)) {
    if (!steps.includes(step)) continue;
    const names = POINT_NAMES.filter((n) => n.startsWith(`${step}.`));
    const badStep = unknownKeys(value, `${path}.${step}`, names.map((n) => n.split('.')[1] as string), ignored);
    if (badStep.length || !isObject(value)) { found.push(...badStep); continue; }
    for (const [point, set] of entries(value)) {
      const name = `${step}.${point}` as PointName;
      if (!Object.hasOwn(POINTS, name)) continue;
      const at = `${path}.${name}`;
      if (name === 'followUp.conflict') { found.push(...conflictErrors(set, at, layer, ignored)); continue; }
      if (!Array.isArray(set) || set.length > MAX_STEPS) { found.push(`${at}: must be a list of at most ${MAX_STEPS} steps`); continue; }
      found.push(...set.flatMap((s: unknown, i) => stepErrors(name, s, `${at}[${i}]`, layer, ignored)));
    }
  }
  return found;
}

// The errors of one step of point at path from layer: exactly one kind, one POINTS lets layer set there.
function stepErrors(point: PointName, step: unknown, at: string, layer: PointLayer, ignored?: string[]): string[] {
  if (!isObject(step)) return [`${at}: must be an object`];
  const kinds = POINT_STEP_KINDS.filter((k) => step[k] !== undefined);
  if (kinds.length !== 1) return [`${at}: must set one of ${POINT_STEP_KINDS.join(', ')}`];
  const kind = kinds[0]!;
  const rule: Partial<Record<string, readonly PointLayer[]>> = POINTS[point].kinds;
  if (!rule[kind]?.includes(layer)) return [`${at}.${kind}: ${point} takes no ${kind} step from the ${layer} config${kind === 'run' && layer === 'project' && POINTS[point].runner.startsWith('the watcher') ? '; a cloned repository must not choose a command the watcher runs on this machine' : ''}`];
  if (kind === 'container') return [...unknownKeys(step, at, ['container'], ignored), ...(containerLine(step['container']) ? [] : [`${at}.container: must be ${CONTAINER_RULE}`])];
  // A merge.before step's own key: its atNever (AT_NEVER); only gate.before passes changed files.
  const merge = point === 'merge.before';
  const atNever = merge && step['atNever'] !== undefined && !(AT_NEVER as readonly unknown[]).includes(step['atNever']) ? [`${at}.atNever: must be one of ${AT_NEVER.join(', ')}`] : [];
  if (kind === 'ext') return [...unknownKeys(step, at, ['ext', ...(merge ? ['atNever'] : [])], ignored), ...atNever, ...(typeof step['ext'] === 'string' && EXTENSION_PROVIDER.test(step['ext']) ? [] : [`${at}.ext: must be an approved extension's check, <extension id>/<check>`])];
  const bad = unknownKeys(step, at, ['run', ...(point === 'gate.before' ? ['files'] : []), ...(merge ? ['atNever'] : [])], ignored);
  if (bad.length) return bad;
  const { run, files } = step;
  return [
    ...atNever,
    ...(Array.isArray(run) && typeof run[0] === 'string' && PROGRAM.test(run[0]) && run.every((a) => typeof a === 'string') ? [] : [`${at}.run: must be a list of strings, the first a program's name on PATH`]),
    ...(files === undefined || (isStrings(files) && (files as string[]).length > 0) ? [] : [`${at}.files: must be a non-empty list of git pathspecs`]),
  ];
}
// A container step's command line, which the plain provider's regenerate command checks again.
const CONTAINER_LENGTH = 500;
export const containerLine = (v: unknown) => typeof v === 'string' && v.length <= CONTAINER_LENGTH && COMMAND.test(v);
const CONTAINER_RULE = `a command line of 1 to ${CONTAINER_LENGTH} characters, not only spaces, without a control character`;

// The errors of followUp.conflict at path: { steps, gate }, 1 to MAX_STEPS container steps that regenerate the files, and the gate's.
function conflictErrors(value: unknown, at: string, layer: PointLayer, ignored?: string[]): string[] {
  const bad = unknownKeys(value, at, ['steps', 'gate'], ignored);
  if (bad.length || !isObject(value)) return bad;
  const { steps, gate } = value;
  const found = Array.isArray(steps) && steps.length >= 1 && steps.length <= MAX_STEPS ? steps.flatMap((s: unknown, i) => stepErrors('followUp.conflict', s, `${at}.steps[${i}]`, layer, ignored)) : [`${at}.steps: must be a list of 1 to ${MAX_STEPS} container steps`];
  return [...found, ...(gate === undefined ? [`${at}.gate: must be a container step`] : stepErrors('followUp.conflict', gate, `${at}.gate`, layer, ignored))];
}

// The steps of the points over the checked layers, each with its fields alone (a comment key goes) and its layer.
function pointsOf(found: { layer: Layer; settings: Record<string, unknown> }[]): Points {
  const at = (settings: Record<string, unknown>, step: string, point: string): unknown => {
    const flow = settings['flow'], points = isObject(flow) ? flow['points'] : undefined, steps = isObject(points) ? points[step] : undefined;
    return isObject(steps) ? steps[point] : undefined;
  };
  const before = found.filter(({ layer }) => layer !== 'default').flatMap(({ layer, settings }) => ((at(settings, 'gate', 'before') as RunStep[] | undefined) ?? [])
    .map(({ run, files }) => ({ run, ...(files ? { files } : {}), layer: layer as PointLayer })));
  const conflict = at(found.find(({ layer }) => layer === 'project')?.settings ?? {}, 'followUp', 'conflict') as Conflict | undefined;
  const merge = found.filter(({ layer }) => layer !== 'default').flatMap(({ layer, settings }) => ((at(settings, 'merge', 'before') as ({ run?: string[]; ext?: string; atNever?: MergeStep['atNever'] })[] | undefined) ?? [])
    .map(({ run, ext, atNever }) => ({ ...(run ? { run } : { ext: ext as string }), layer: layer as PointLayer, atNever: atNever ?? 'hold' })));
  // A run or ext step of step.point from every layer, its fields alone.
  const steps = (step: string, point: string): PointStep[] => found.filter(({ layer }) => layer !== 'default').flatMap(({ layer, settings }) => ((at(settings, step, point) as ({ run?: string[]; ext?: string })[] | undefined) ?? [])
    .map(({ run, ext }) => ({ ...(run ? { run } : { ext: ext as string }), layer: layer as PointLayer })));
  return { ready: { before: steps('ready', 'before') }, gate: { before }, followUp: { conflict: conflict ? { steps: conflict.steps.map(({ container }) => ({ container })), gate: { container: conflict.gate.container }, layer: 'project' } : null, redCi: steps('followUp', 'redCi') }, merge: { before: merge }, review: { before: steps('review', 'before'), findings: steps('review', 'findings') }, pr: { before: steps('pr', 'before') } };
}

// The errors of the repo settings in section, their key paths after prefix. In the project config a user-only key is refused;
// ignored takes its unknown keys (unknownKeys).
function settingErrors(section: Record<string, unknown>, prefix: string, layer: Layer, ignored?: string[]): string[] {
  const found: string[] = [];
  const features = section['features'];
  if (features !== undefined) {
    // features.improve refuses no file and is never read: its error in errors (resolveConfig) names features.kaizen.
    const bad = unknownKeys(features, `${prefix}features`, [...Object.keys(FEATURES), 'improve'], ignored);
    if (bad.length || !isObject(features)) found.push(...bad);
    else for (const [key, on] of entries(features).filter(([k]) => Object.hasOwn(FEATURES, k))) {
      if (typeof on !== 'boolean') found.push(`${prefix}features.${key}: must be true or false`);
      else if (layer !== 'user' && 'userOnly' in FEATURES[key as keyof Features]) found.push(`${prefix}features.${key}: only the user config may set it, as it files issues from this machine`);
      else if (layer === 'project' && FEATURES[key as keyof Features].model) found.push(`features.${key}: a project config may not set it, as it spends this machine's usage; set it in the user or local config`);
      else if (layer === 'project' && !on) found.push(`features.${key}: a project config may only turn a feature on; turn it off in the user or local config`);
    }
  }
  if (section['mode'] !== undefined && !MODES.includes(section['mode'] as string)) found.push(`${prefix}mode: must be one of ${MODES.join(', ')}`);
  if (section['merge'] !== undefined && typeof section['merge'] !== 'boolean') found.push(`${prefix}merge: must be true or false`);
  if (section['reviewSpecs'] !== undefined && (typeof section['reviewSpecs'] !== 'string' || !PATH.test(section['reviewSpecs']))) found.push(`${prefix}reviewSpecs: expected a repository-relative folder`);
  if (section['reviewFindings'] !== undefined) found.push(...oneOf(section['reviewFindings'], REVIEW_FINDINGS, `${prefix}reviewFindings`));
  const decisions = section['decisions'];
  if (decisions !== undefined) {
    const bad = unknownKeys(decisions, `${prefix}decisions`, ['target'], ignored);
    if (bad.length || !isObject(decisions)) found.push(...bad);
    else found.push(...oneOf(decisions['target'], DECISION_TARGETS, `${prefix}decisions.target`));
  }
  if (section['sensitivePaths'] !== undefined && !isPaths(section['sensitivePaths'])) found.push(`${prefix}sensitivePaths: ${PATHS}`);
  const owned = section['ownerPaths'];
  if (owned !== undefined) {
    const bad = unknownKeys(owned, `${prefix}ownerPaths`, [...OWNER_KIND_NAMES], ignored);
    if (bad.length || !isObject(owned)) found.push(...bad);
    else for (const [kind, lists] of entries(owned)) {
      const worse = unknownKeys(lists, `${prefix}ownerPaths.${kind}`, ['allow', 'block'], ignored);
      if (worse.length || !isObject(lists)) { found.push(...worse); continue; }
      for (const [list, paths] of entries(lists)) if ((list === 'allow' || list === 'block') && !isPaths(paths)) found.push(`${prefix}ownerPaths.${kind}.${list}: ${PATHS}`);
      if (layer === 'project' && lists['allow'] !== undefined) found.push(`ownerPaths.${kind}.allow: a project config may only add to the block list; set allow in the user or local config`);
    }
  }
  if (section['generated'] !== undefined && !(isStrings(section['generated']) && (section['generated'] as string[]).every((g) => GLOB.test(g)))) found.push(`${prefix}generated: must be a list of path globs from the repository root, such as **/*-snapshots/*.png, without a leading / or ./, a trailing / or . or .. segments`);
  if (section['trustedAuthors'] !== undefined && !isStrings(section['trustedAuthors'])) found.push(`${prefix}trustedAuthors: must be a list of non-empty strings`);
  const dispatch = section['dispatchWorkflows'];
  if (dispatch !== undefined && !(Array.isArray(dispatch) && dispatch.every((f) => typeof f === 'string' && WORKFLOW_FILE.test(f)))) found.push(`${prefix}dispatchWorkflows: must be a list of workflow file names as snapshots.yml, without a folder`);
  const bots = section['reviewBots'];
  if (bots !== undefined) {
    const bad = unknownKeys(bots, `${prefix}reviewBots`, ['logins', 'fix'], ignored);
    if (bad.length || !isObject(bots)) found.push(...bad);
    else {
      if (bots['logins'] !== undefined && !isStrings(bots['logins'])) found.push(`${prefix}reviewBots.logins: must be a list of non-empty strings`);
      const fix = bots['fix'];
      if (fix !== undefined) {
        const badFix = unknownKeys(fix, `${prefix}reviewBots.fix`, [...RISKS], ignored);
        if (badFix.length || !isObject(fix)) found.push(...badFix);
        else for (const r of RISKS) if (fix[r] !== undefined && typeof fix[r] !== 'boolean') found.push(`${prefix}reviewBots.fix.${r}: must be true or false`);
      }
    }
  }
  if (section['flow'] !== undefined) found.push(...flowErrors(section['flow'], `${prefix}flow`, layer as PointLayer, ignored));
  const providers = section['providers'];
  if (providers !== undefined) {
    const bad = unknownKeys(providers, `${prefix}providers`, [...HOSTED, 'issueMap'], ignored);
    if (bad.length || !isObject(providers)) found.push(...bad);
    else {
      for (const c of HOSTED) if (providers[c] !== undefined) { const why = refusal(c, providers[c]); if (why) found.push(`${prefix}providers.${why}`); }
      const map = providers['issueMap'];
      const tracker = (key: string, entry: unknown) => isObject(entry) && !unknownKeys(entry, `${prefix}providers.issueMap.${shown(key)}`, ['issues', 'repo'], ignored).length && refusal('issues', entry['issues']) === null && typeof entry['repo'] === 'string' && REPO_NAME.test(entry['repo']);
      if (map !== undefined && !(isObject(map) && entries(map).every(([key, entry]) => TRACKER_KEY.test(key) && tracker(key, entry)) && once(entries(map).map(([, entry]) => (entry as TrackerEntry).repo)) && !entries(map).some(([key]) => entries(map).some(([, entry]) => sameRepo((entry as TrackerEntry).repo, key))))) {
        found.push(`${prefix}providers.issueMap: must map tracker keys (a team or project key, as ENG, or a tracker path, as owner/repo) to { "issues": <issue provider>, "repo": <owner/repo> }, each repository once and never as a key; issues: one of ${names('issues').join(', ')}`);
      }
    }
  }
  if (section['resumeOnReply'] !== undefined && typeof section['resumeOnReply'] !== 'boolean') found.push(`${prefix}resumeOnReply: must be true or false`);
  if (section['stacks'] !== undefined && typeof section['stacks'] !== 'boolean') found.push(`${prefix}stacks: must be true or false`);
  const days = section['daysKept'];
  const inProject = layer === 'project';
  const alerts = section['alerts'];
  if (alerts !== undefined) {
    const bad = unknownKeys(alerts, `${prefix}alerts`, ['enabled', 'fix'], ignored);
    if (bad.length || !isObject(alerts)) found.push(...bad);
    else found.push(...switchErrors(alerts['enabled'], `${prefix}alerts.enabled`, inProject), ...switchErrors(alerts['fix'], `${prefix}alerts.fix`, inProject));
  }
  const gate = section['gate'];
  if (gate !== undefined) {
    const bad = unknownKeys(gate, `${prefix}gate`, ['minutes'], ignored);
    if (bad.length || !isObject(gate)) found.push(...bad);
    else if (gate['minutes'] !== undefined && !isWhole(gate['minutes'], RANGE.gateMinutes)) found.push(`${prefix}gate.minutes: ${wholeRule(RANGE.gateMinutes)}`);
  }
  const labels = section['labels'];
  if (labels !== undefined && !inProject) {
    const bad = unknownKeys(labels, `${prefix}labels`, LABEL_ROLES, ignored);
    if (bad.length || !isObject(labels)) found.push(...bad);
    else {
      for (const r of LABEL_ROLES) if (labels[r] !== undefined && !(typeof labels[r] === 'string' && LABEL.test(labels[r]))) found.push(`${prefix}labels.${r}: ${LABEL_RULE}`);
      for (const pair of sharedLabels(labels)) found.push(`${prefix}labels: ${pair} share a name: each role needs its own`);
    }
  }
  const scoring = section['scoring'];
  if (scoring !== undefined) {
    const bad = unknownKeys(scoring, `${prefix}scoring`, ['sample', 'scorers', 'auto'], ignored);
    if (bad.length || !isObject(scoring)) found.push(...bad);
    else {
      found.push(...ownerOnly(scoring['sample'], `${prefix}scoring.sample`, inProject));
      if (scoring['auto'] !== undefined && layer !== 'user') found.push(`${prefix}scoring.auto: only the user config sets it: the watcher reads it there`);
      else if (scoring['auto'] !== undefined && typeof scoring['auto'] !== 'boolean') found.push(`${prefix}scoring.auto: must be true or false`);
      if (scoring['sample'] !== undefined && !isWhole(scoring['sample'], RANGE.sample)) found.push(`${prefix}scoring.sample: ${wholeRule(RANGE.sample)}`);
      const scorers = scoring['scorers'];
      if (scorers !== undefined && !(isStrings(scorers) && (scorers as string[]).length > 0 && once(scorers as string[]))) found.push(`${prefix}scoring.scorers: must be a non-empty list of scorer names, each once`);
    }
  }
  const bench = section['bench'];
  if (bench !== undefined && !inProject) {
    const bad = unknownKeys(bench, `${prefix}bench`, ['suites', 'k', 'maxTokens', 'auto', 'retainTrials']);
    if (bad.length || !isObject(bench)) found.push(...bad);
    else {
      const suites = bench['suites'];
      if (suites !== undefined && !(Array.isArray(suites) && suites.length > 0 && suites.every((n) => typeof n === 'string' && SUITE_NAME.test(n)) && new Set(suites).size === suites.length)) found.push(`${prefix}bench.suites: must be a non-empty list of suite names, each once, of letters, digits, - and _`);
      if (bench['k'] !== undefined && !isWhole(bench['k'], RANGE.benchK)) found.push(`${prefix}bench.k: ${wholeRule(RANGE.benchK)}`);
      if (bench['maxTokens'] !== undefined && !isWhole(bench['maxTokens'], RANGE.maxTokens)) found.push(`${prefix}bench.maxTokens: must be a whole number of tokens above 0`);
      if (bench['auto'] !== undefined && layer !== 'user') found.push(`${prefix}bench.auto: only the user config sets it: the watcher reads it there`);
      else if (bench['auto'] !== undefined && typeof bench['auto'] !== 'boolean') found.push(`${prefix}bench.auto: must be true or false`);
      if (bench['retainTrials'] !== undefined && layer !== 'user') found.push(`${prefix}bench.retainTrials: only the user config sets it: the bench stores worker transcripts there`);
      else if (bench['retainTrials'] !== undefined && !isWhole(bench['retainTrials'], RANGE.retainTrials)) found.push(`${prefix}bench.retainTrials: ${wholeRule(RANGE.retainTrials)}`);
    }
  }
  if (days !== undefined && !isWhole(days, RANGE.daysKept)) found.push(`${prefix}daysKept: ${wholeRule(RANGE.daysKept)}`);
  if (layer === 'project') for (const key of NOT_PROJECT) if (section[key] !== undefined) found.push(`${key}: ${USER_ONLY.includes(key) ? 'user-only, set it in the user config' : 'set it in the user or local config'}`);
  return found;
}

// An https URL with a path and nothing else: the path is the secret, as an ntfy topic name (https://docs.ntfy.sh/publish/) or a
// healthchecks.io ping URL is, so it travels encrypted. A bare `?` or `#`, which URL drops, and white space, which it trims, are refused too.
export function secretUrl(value: unknown): boolean {
  if (typeof value !== 'string' || /[?#\s\p{Cc}]/u.test(value) || !URL.canParse(value)) return false;
  const url = new URL(value);
  return url.protocol === 'https:' && !url.username && !url.password && /[^/]/.test(url.pathname);
}

// The errors of the limits of a watch entry or the project config at path: maxWorkers and maxOpenPullRequests, each a whole number.
const limitErrors = (entry: Record<string, unknown>, path: string) => [
  ...(entry['maxWorkers'] !== undefined && !isWhole(entry['maxWorkers'], [1, MAX_WORKERS]) ? [`${path}.maxWorkers: must be a whole number from 1 to ${MAX_WORKERS}`] : []),
  ...(entry['maxOpenPullRequests'] !== undefined && !isWhole(entry['maxOpenPullRequests'], [1, MAX_OPEN]) ? [`${path}.maxOpenPullRequests: must be a whole number from 1 to ${MAX_OPEN}`] : []),
];

// A path glob from the repository root as an area names it: * and ? within a segment, ** across segments; no leading or trailing /,
// no . or .. segment, no empty segment, backslash or control character.
const GLOB = /^(?!\/)(?!.*\/$)(?!(?:.*\/)?\.{1,2}(?:\/|$))(?!.*\/\/)[^\\\p{Cc}\p{Cf}\p{Zl}\p{Zp}]+$/u;
const AREA = /^[A-Za-z0-9][A-Za-z0-9_-]{0,49}$/;
// The errors of a repository entry's areas at path: each area a name and its path globs, as a list or as { paths } with the area's own limits.
function areaErrors(areas: unknown, path: string): string[] {
  if (!isObject(areas)) return [`${path}: must be an object of areas, each a list of path globs`];
  return entries(areas).flatMap(([name, area]) => {
    const at = `${path}[${JSON.stringify(shown(name))}]`;
    if (!AREA.test(name) || name.toLowerCase() === SHARED) return [`${at}: must be a name of 1 to 50 letters, digits, - and _ that starts with a letter or digit, other than ${SHARED}, which holds the paths outside every area`];
    const bad = Array.isArray(area) ? [] : unknownKeys(area, at, ['paths', 'maxWorkers', 'maxOpenPullRequests']);
    if (bad.length) return bad;
    const paths = Array.isArray(area) ? area : (area as Record<string, unknown>)['paths'];
    return [
      ...(isStrings(paths) && (paths as string[]).length && (paths as string[]).every((g) => GLOB.test(g)) ? [] : [`${at}${Array.isArray(area) ? '' : '.paths'}: must be a list of path globs from the repository root, such as apps/web/**, without a leading / or ./, a trailing / or . or .. segments`]),
      ...(Array.isArray(area) ? [] : limitErrors(area as Record<string, unknown>, at)),
    ];
  });
}

// The errors of a value at path that must be one of list, where set.
const oneOf = (value: unknown, list: readonly string[], path: string) => (value !== undefined && !(list as readonly unknown[]).includes(value) ? [`${path}: must be one of ${list.join(', ')}`] : []);
// The errors of a repository's needsHuman at path: one of REPO_LEVELS or, outside the project config, a level of the user config's levels
// (named); never only at the user config's top level.
const askErrors = (value: unknown, path: string, named: string[] = []) => (value === 'never' ? [`${path}: "never" is set only as the user config's top-level needsHuman`]
  : value === 'every' && !named.includes(value) ? [`${path}: "every" is now "always"`] : oneOf(value, [...REPO_LEVELS, ...named], path));

export type OwnerPaths = Record<OwnerKind, { allow: string[]; block: string[] }>;
// The actions a needsHuman level answers for (docs/watcher/config.md#needs-human). Each is judged at the risk class of its check: questions
// (worker defaults at the class their level lets a worker decide; the retry of a failed build worker at routine; every other stop at
// critical), merge (a high-grade merge and merge.before holds, critical), sensitivePaths (critical), the six kinds of the built-in owner-only list (ciPaths, hookPaths,
// gatePaths, trustPaths, providerPaths and supplyChainPaths, packages/contracts/src/owner-paths.mts: critical, asked at every built-in level), closes (as completed on passing
// checks, critical), removals (the guard, critical), cappedStop (routine without a red check, critical with one), release (the guard's
// releases and tags and the watcher's merge of a release pull request, critical, asked at every built-in level), dispatch (the guard's workflow and pipeline runs outside dispatchWorkflows, critical), dependencies (a
// merge that adds a package.json dependency, critical), configEdits (the guard's cedarloom config set of a key that is no owner
// setting, outside the project scope, critical), ready (the guard's addition of the ready label, at the issue's class) and plans (the watcher's acceptance of a backlog or maintain plan, elevated, asked at every built-in level). Owner labels and owner settings are no action: they stay the owner's at every level.
export const ACTIONS = ['questions', 'merge', 'sensitivePaths', ...OWNER_KIND_NAMES, 'closes', 'removals', 'cappedStop', 'release', 'dispatch', 'dependencies', 'configEdits', 'ready', 'plans'] as const;
export type Action = (typeof ACTIONS)[number];
// The actions the guard decides for a session, which cannot tell the repository a call reaches: each passes only where every context of
// the user config passes it (passesEverywhere).
export const GUARDED = ['removals', 'release', 'dispatch', 'configEdits'] as const;
export type Guarded = (typeof GUARDED)[number];
type AnswerRow = Record<Risk, Answer>;
export type Answers = Record<Action, AnswerRow>;
// The match fields of each action whose row scopes it by allow and block lists: a list entry is an object of one or more of them, each a
// glob; it matches a thing that matches every field it names.
const MATCH_FIELDS = { dependencies: ['package'], configEdits: ['key'], dispatch: ['workflow'], release: ['tag', 'provider', 'branch', 'label', 'title'], ready: ['repo', 'label'], plans: ['kind'] } as const;
export type Scoped = keyof typeof MATCH_FIELDS;
const SCOPED = Object.keys(MATCH_FIELDS) as Scoped[];
type Match = Record<string, string>;
type Lists = { allow?: Match[]; block?: Match[] };
// A row as the config writes it: one answer for every class, or some classes' answers over the row below it, with the action's allow
// and block lists where it has a match field.
type RowSet = Answer | (Partial<AnswerRow> & Lists);
// The entries a thing of an action must match: one of each allow list, and none of block.
export type ActionScope = { allow: Match[][]; block: Match[] };
const BUILT_IN: readonly string[] = NEEDS_HUMAN;
const OPT_IN: readonly Action[] = ['release', 'plans', ...OWNER_KIND_NAMES];
// A built-in level's row: ask from the class it names up, notify below; never notifies at every class.
const presetRow = (level: NeedsHuman): AnswerRow => Object.fromEntries(RISKS.map((r, i) => [r, i >= rankOf(level) ? 'ask' : 'notify'])) as AnswerRow;
const rowOver = (base: AnswerRow, set: RowSet | undefined): AnswerRow => (set === undefined ? base : typeof set === 'string' ? Object.fromEntries(RISKS.map((r) => [r, set])) as AnswerRow : Object.fromEntries(RISKS.map((r) => [r, set[r] ?? base[r]])) as AnswerRow);
const ALLOW_ROW = rowOver(presetRow('never'), 'allow');
const stricter = (a: Answer, b: Answer) => (rankOf(a, ANSWERS) >= rankOf(b, ANSWERS) ? a : b);
type Overrides = Partial<Record<Action, RowSet>>;
// action's row of level (a built-in one, else a table of levels, whose missing cells take always's), then replaced by each layer of
// overrides in turn, the most specific last. release, plans and the owner-only kinds ask at every built-in level, never included: only actions passes them.
const mergedRow = (level: string, levels: Record<string, Overrides>, overrides: (Overrides | undefined)[], a: Action): AnswerRow =>
  overrides.reduce((r, layer) => rowOver(r, layer?.[a]), BUILT_IN.includes(level) ? presetRow(OPT_IN.includes(a) ? 'always' : level as NeedsHuman) : rowOver(presetRow('always'), levels[level]?.[a]));
// The error of a merged row at path in which a higher class answers looser than a lower one, else null.
const disorder = (row: AnswerRow, path: string) => (RISKS.some((r, i) => i > 0 && ANSWERS.indexOf(row[r]) < ANSWERS.indexOf(row[RISKS[i - 1] as Risk]))
  ? `${path}: resolves to ${RISKS.map((r) => `${r} ${row[r]}`).join(', ')}, a higher risk class looser than a lower one; set the lower classes too` : null);
type Context = [level: string, layers: [path: string, Overrides | undefined][]];
// The contexts the user config doc resolves rows in: the top level's actions over its level, then each watch entry's (repositories,
// owners and owners' repositories) over its own level, each layer with its path.
function contextsOf(doc: Record<string, unknown>): Context[] {
  const top = doc['needsHuman'] as string | undefined;
  const watch: Watched = { owners: {}, repos: {}, ...(doc['watch'] as object | undefined) };
  const entries: [string, string][] = [
    ...Object.keys(watch.repos).map((r): [string, string] => [r, `watch.repos[${JSON.stringify(r)}]`]),
    ...Object.entries(watch.owners).flatMap(([login, o]): [string, string][] => [[`${login}/*`, `watch.owners[${JSON.stringify(login)}]`], ...Object.keys(o.repos ?? {}).map((r): [string, string] => [r, `watch.owners[${JSON.stringify(login)}].repos[${JSON.stringify(r)}]`])]),
  ];
  return [[top ?? 'always', [['actions', doc['actions'] as Overrides]]], ...entries.map(([repo, path]): Context => {
    const [owner, own] = actionsOf(watch, repo);
    return [top ?? needsHumanOf(watch, repo), [['actions', doc['actions'] as Overrides], [`watch.owners[${JSON.stringify(repo.split('/')[0])}].actions`, owner], [`${path}.actions`, own]]];
  })];
}
// The errors of the user config doc, valid in shape, whose rows merge out of order: each level alone and each context, each named by
// the most specific layer that sets the action.
function rowOrderErrors(doc: Record<string, unknown>): string[] {
  const levels = (doc['levels'] ?? {}) as Record<string, Overrides>;
  const found = new Set<string>();
  for (const [level, layers] of [...Object.keys(levels).map((name): Context => [name, []]), ...contextsOf(doc)]) {
    for (const a of ACTIONS) {
      const by = layers.findLast(([, l]) => l?.[a] !== undefined)?.[0] ?? `levels.${level}`;
      const error = disorder(mergedRow(level, levels, layers.map(([, l]) => l), a), `${by}.${a}`);
      if (error) found.add(error);
    }
  }
  return [...found];
}
const same = (a: Match, b: Match) => Object.keys(a).length === Object.keys(b).length && Object.entries(a).every(([field, glob]) => b[field] === glob);
// The scope of action a in one context's layers, the most specific last: their block lists add up, the nearest allow list replaces.
function scopeOf(a: Scoped, layers: (Overrides | undefined)[]): ActionScope {
  const rows = layers.map((l) => l?.[a]).filter((r): r is Partial<AnswerRow> & Lists => isObject(r));
  const allow = rows.findLast((r) => r.allow !== undefined)?.allow;
  const block = rows.flatMap((r) => r.block ?? []);
  return { allow: allow === undefined ? [] : [allow], block: block.filter((e, i) => block.findIndex((o) => same(o, e)) === i) };
}
// The scope a thing must pass in every context of the user config doc and in the resolved one (current), as the guard cannot tell which
// repository a call reaches.
const everywhere = (doc: Record<string, unknown>, a: Scoped, current: ActionScope): ActionScope => {
  const scopes = [current, ...contextsOf(doc).map(([level, layers]) => scopeOf(a, [((doc['levels'] ?? {}) as Record<string, Overrides>)[level], ...layers.map(([, l]) => l)]))];
  const block = scopes.flatMap((s) => s.block);
  return { allow: scopes.flatMap((s) => s.allow), block: block.filter((e, i) => block.findIndex((o) => same(o, e)) === i) };
};
// A thing of a multi-field action by field: a value or several (an issue's labels), null where the call names the field and the guard
// cannot read it, absent where the thing has no such field. repo, label and provider match case-blind, as GitHub reads the first two.
export type Thing = Record<string, string | string[] | null>;
const CASE_BLIND = ['repo', 'label', 'provider'];
const hit = (field: string, glob: string, value: string) => (CASE_BLIND.includes(field) ? globMatcher(glob.toLowerCase())(value.toLowerCase()) : globMatcher(glob)(value));
// Whether an entry matches a thing: each field it names is there, and one of its values matches the glob; an unread field (null)
// matches where unread is set, which a block entry counts so that it refuses what it may match.
const matches = (entry: Match, thing: Thing, unread: boolean) => Object.entries(entry).every(([field, glob]) => {
  const value = thing[field];
  return value === undefined ? false : value === null ? unread : [value].flat().some((v) => hit(field, glob, v));
});
// Whether value, a thing of a scoped action, is in scope: no block glob matches it and each allow list has a glob that does. A thing
// the caller cannot name (undefined) is in scope only where no list is set. A dotted config key (nested) is also matched by each key
// above it, as a write of models sets models.build too, and is blocked where a block glob may match a key below it, which the write
// sets whole: by the glob's text up to its first wildcard.
// A thing of several fields (Thing) is in scope where no block entry matches it, an unread field counted a match, and each allow list has an entry that does.
export function inScope(scope: ActionScope, value: string | Thing | undefined, nested = false): boolean {
  if (value === undefined) return !scope.allow.length && !scope.block.length;
  if (typeof value === 'object') return !scope.block.some((e) => matches(e, value, true)) && scope.allow.every((list) => list.some((e) => matches(e, value, false)));
  const glob = (e: Match) => Object.values(e)[0]!;
  const parts = value.split('.');
  const keys = nested ? parts.map((_, i) => parts.slice(0, i + 1).join('.')) : [value];
  const hits = (e: Match) => keys.some((k) => globMatcher(glob(e))(k));
  const below = (e: Match) => {
    const g = glob(e);
    const head = g.split(/[*?]/)[0]!;
    return nested && (head.startsWith(`${value}.`) || (head !== g && `${value}.`.startsWith(head)));
  };
  return !scope.block.some((e) => hits(e) || below(e)) && scope.allow.every((list) => list.some(hits));
}
// Whether no context of the user config doc asks for action at critical: the guard cannot tell which repository a call reaches.
const passesEverywhere = (doc: Record<string, unknown>, action: Guarded) =>
  contextsOf(doc).every(([level, layers]) => mergedRow(level, (doc['levels'] ?? {}) as Record<string, Overrides>, layers.map(([, l]) => l), action).critical !== 'ask');
// The answers of level, each action's row merged with each layer of overrides (mergedRow), which the user config's validation keeps
// in order (rowOrderErrors). tighten, the project config's level and actions, only moves a cell toward ask, and each class at least
// as far as the one below it.
export function answersOf(level: string, levels: Record<string, Overrides>, overrides: (Overrides | undefined)[], tighten: { needsHuman?: string; actions?: Overrides } = {}): Answers {
  return Object.fromEntries(ACTIONS.map((a) => {
    const row = mergedRow(level, levels, overrides, a);
    const floor = tighten.needsHuman === undefined ? ALLOW_ROW : presetRow(tighten.needsHuman as NeedsHuman);
    const own = rowOver(ALLOW_ROW, tighten.actions?.[a]);
    let below: Answer = 'allow';
    return [a, Object.fromEntries(RISKS.map((r) => [r, below = stricter(stricter(stricter(row[r], floor[r]), own[r]), below)]))];
  })) as Answers;
}
// The built-in level an action's row reaches: always where routine asks, else elevated where elevated asks, else critical where
// critical asks, else never. The watcher's checks compare this level as they compare needsHuman.
export const rowLevel = (row: AnswerRow): NeedsHuman => {
  const from = RISKS.findIndex((r) => row[r] === 'ask');
  return NEEDS_HUMAN[from < 0 ? RISKS.length : from]!;
};
export const levelFor = (answers: Answers, action: Action): NeedsHuman => rowLevel(answers[action]);
// The level a check below critical compares for a task of class risk: always where the action's row (level, levelFor) asks at that
// class, so the check asks, as it reads its row at the higher of its own class and the task's; else level.
export const levelAt = (level: NeedsHuman, risk: Risk): NeedsHuman => (rankOf(level) <= RISKS.indexOf(risk) ? 'always' : level);

// The shape of an entry of action a as an error names it.
const shapeOf = (a: Scoped) => `{ ${MATCH_FIELDS[a].map((f) => `"${f}": "<glob>"`).join(', ')} }${MATCH_FIELDS[a].length > 1 ? ' of one or more of these fields' : ''}`;
// The errors of a list of action a at path: objects of one or more of its match fields, each a glob.
// A workflow glob is lower case, as the guard reads only lower-case workflow file names, and a plan kind's, as the kinds are. A release entry of a tag names no other field: a
// tag has no pull request field, so such an entry would match nothing.
const listErrors = (value: unknown, path: string, a: Scoped): string[] => (Array.isArray(value) && value.every((e) => isObject(e) && Object.keys(e).length > 0 && Object.entries(e).every(([field, glob]) => (MATCH_FIELDS[a] as readonly string[]).includes(field) && typeof glob === 'string' && glob !== '' && ((a !== 'dispatch' && a !== 'plans') || glob === glob.toLowerCase())) && (a !== 'release' || !('tag' in e) || Object.keys(e).length === 1))
  ? [] : [`${path}: must be a list of objects ${shapeOf(a)}${a === 'dispatch' || a === 'plans' ? ', each glob in lower case' : ''}${a === 'release' ? ', an entry of tag naming no other field' : ''}`]);
// The errors of action a's row at path: one answer, or an object of risk classes to answers in which no class answers looser than one
// below it, with the allow and block lists of a scoped action (MATCH_FIELDS); a project config (project) sets block lists only.
function rowErrors(value: unknown, path: string, a: string, project = false): string[] {
  if (typeof value === 'string') return oneOf(value, ANSWERS, path);
  const scoped = (SCOPED as string[]).includes(a) ? a as Scoped : null;
  const bad = unknownKeys(value, path, [...RISKS, ...(scoped ? ['allow', 'block'] : [])]);
  if (bad.length || !isObject(value)) return bad.length ? bad : [`${path}: must be ${ANSWERS.join(', ')} or an object of ${RISKS.join(', ')}`];
  const set = RISKS.filter((r) => value[r] !== undefined);
  const lists = scoped ? (['allow', 'block'] as const).flatMap((l) => (value[l] === undefined ? [] : listErrors(value[l], `${path}.${l}`, scoped))) : [];
  const wrong = [...set.flatMap((r) => oneOf(value[r], ANSWERS, `${path}.${r}`)), ...lists, ...(project && value['allow'] !== undefined ? [`${path}.allow: a project config may only add to the block list; set allow in the user config`] : [])];
  if (wrong.length) return wrong;
  return set.some((r, i) => i > 0 && ANSWERS.indexOf(value[r] as Answer) < ANSWERS.indexOf(value[set[i - 1] as Risk] as Answer)) ? [`${path}: a higher risk class may not answer looser than a lower one`] : [];
}
// The errors of an actions object at path: its keys ACTIONS, each a row; project: the project config's.
const actionsErrors = (value: unknown, path: string, project = false): string[] => {
  if (value === undefined) return [];
  const bad = unknownKeys(value, path, [...ACTIONS]);
  return bad.length || !isObject(value) ? bad : entries(value).flatMap(([a, row]) => rowErrors(row, `${path}.${a}`, a, project));
};
// The errors of the user config's levels: each a name no built-in level holds, with an actions object.
const levelsErrors = (value: unknown): string[] => {
  if (value === undefined) return [];
  if (!isObject(value)) return ['levels: must be an object of level names to their actions'];
  return entries(value).flatMap(([name, table]) => (BUILT_IN.includes(name) || !/^[a-z][A-Za-z0-9-]{0,31}$/.test(name) ? [`levels[${JSON.stringify(shown(name))}]: must be a name of letters, digits and - that starts with a lowercase letter and is not ${BUILT_IN.join(', ')}`] : actionsErrors(table, `levels.${name}`)));
};

// Why sandbox cannot hold the workers of session (unset: plain), or null where it can: every sandbox holds the plain provider's, and
// srt the terminal provider's on Linux only, where bubblewrap gives the worker a terminal of its own; on macOS it would need srt's
// allowPty, which opens every terminal of the user to the worker.
export function sandboxSessionWhy(sandbox: string, session: string | undefined, platform: string = process.platform): string | null {
  const name = session ?? 'plain';
  if (sandbox === 'none' || name === 'plain') return null;
  if (name === 'terminal' && sandbox === 'srt') return platform === 'linux' ? null : `srt holds a terminal session's worker on Linux only, as on ${platform} it would reach every terminal of the user: use session plain for a sandboxed worker there`;
  return `${sandbox} runs the plain session provider's workers only${name === 'terminal' ? ', and the terminal one\'s under srt on Linux' : ''}`;
}

// The errors of a watch entry at path: only the keys allowed, a priority of PRIORITY, a needsHuman of NEEDS_HUMAN or of named (the user
// config's levels), its actions, enabled true or false, a session provider, its limits, and a repository's path absolute.
function watchEntryErrors(entry: unknown, path: string, allowed: string[], named: string[], sandbox?: string): string[] {
  const bad = unknownKeys(entry, path, allowed);
  if (bad.length || !isObject(entry)) return bad;
  const sessionWhy = entry['session'] === undefined ? null : refusal('session', entry['session']);
  const why = !sessionWhy && sandbox !== undefined && entry['session'] !== undefined ? sandboxSessionWhy(sandbox, String(entry['session'])) : null;
  const sandboxWhy = why ? `sandbox: ${why}, and ${path}.session is ${shown(String(entry['session']))}` : null;
  return [
    ...oneOf(entry['priority'], PRIORITY, `${path}.priority`),
    ...askErrors(entry['needsHuman'], `${path}.needsHuman`, named),
    ...actionsErrors(entry['actions'], `${path}.actions`),
    ...(entry['enabled'] !== undefined && typeof entry['enabled'] !== 'boolean' ? [`${path}.enabled: must be true or false`] : []),
    ...(sessionWhy ? [`${path}.${sessionWhy}`] : []),
    ...(sandboxWhy ? [sandboxWhy] : []),
    ...limitErrors(entry, path),
    ...(entry['path'] !== undefined && !(typeof entry['path'] === 'string' && isAbsolute(entry['path'])) ? [`${path}.path: must be the absolute path of the repository's clone`] : []),
    ...(entry['areas'] !== undefined ? areaErrors(entry['areas'], `${path}.areas`) : []),
  ];
}

// The errors of the user config: only its own keys, repos keyed by owner/repo, watch.owners keyed by login with their repositories,
// watch.repos keyed by owner/repo, and the watch.paused list.
function userErrors(doc: unknown): string[] {
  if (!isObject(doc)) return ['must be a JSON object'];
  const found = entries(doc).filter(([k]) => !USER_KEYS.includes(k)).map(([k]) => `${shown(k)}: unknown key, expected one of ${USER_KEYS.join(', ')}`);
  if (doc['models'] !== undefined) found.push(...modelErrors(doc['models'], 'models'));
  if (doc['grades'] !== undefined) found.push(...gradeErrors(doc['grades'], 'grades'));
  if (doc['agents'] !== undefined) found.push(...agentsErrors(doc['agents'], 'agents'));
  found.push(...settingErrors(doc, '', 'user'));
  if (doc['rules'] !== undefined) found.push(...rulesErrors(doc['rules']));
  const monitor = doc['monitor'];
  if (monitor !== undefined) {
    const bad = unknownKeys(monitor, 'monitor', ['folder', ...Object.keys(MONITOR)]);
    if (bad.length || !isObject(monitor)) found.push(...bad);
    else for (const key of Object.keys(MONITOR)) if (monitor[key] !== undefined && typeof monitor[key] !== 'boolean') found.push(`monitor.${key}: must be true or false`);
  }
  const kaizen = doc['kaizen'];
  if (kaizen !== undefined) {
    const bad = unknownKeys(kaizen, 'kaizen', ['unusedFenceDays']);
    if (bad.length || !isObject(kaizen)) found.push(...bad);
    else if (kaizen['unusedFenceDays'] !== undefined && !isWhole(kaizen['unusedFenceDays'], RANGE.unusedFenceDays)) found.push(`kaizen.unusedFenceDays: ${wholeRule(RANGE.unusedFenceDays)}`);
  }
  if (doc['pluginAgent'] !== undefined && !PLUGIN_AGENTS.includes(doc['pluginAgent'] as string)) found.push(`pluginAgent: must be one of ${PLUGIN_AGENTS.join(', ')}`);
  const accounts = doc['accounts'];
  if (accounts !== undefined) {
    const badAgents = unknownKeys(accounts, 'accounts', [...AGENTS]);
    found.push(...badAgents);
    for (const [agent, provider] of badAgents.length ? [] : entries(accounts as Record<string, unknown>)) {
      const allowed = AGENT_ACCOUNTS_PROVIDERS[agent as Agent];
      if (typeof provider !== 'string' || !((allowed as readonly string[]).includes(provider) || EXTENSION_PROVIDER.test(provider))) found.push(`accounts.${agent}: must be one of ${allowed.join(', ')}, or an accounts provider of an approved extension, <extension id>/<provider>`);
    }
  }
  const usage = doc['usage'];
  if (usage !== undefined) {
    const bad = unknownKeys(usage, 'usage', ['lines']);
    const lines = isObject(usage) ? usage['lines'] : undefined;
    if (bad.length || lines === undefined) found.push(...bad);
    else {
      const badAgents = unknownKeys(lines, 'usage.lines', [...AGENTS]);
      found.push(...badAgents);
      for (const [agent, entry] of badAgents.length ? [] : entries(lines as Record<string, unknown>)) {
        const badLines = unknownKeys(entry, `usage.lines.${agent}`, ['fiveHour', 'weekly']);
        found.push(...badLines);
        if (!badLines.length) for (const [key, pct] of entries(entry as Record<string, unknown>)) if (!(typeof pct === 'number' && pct >= RANGE.usageLine[0] && pct <= RANGE.usageLine[1])) found.push(`usage.lines.${agent}.${key}: must be a percent from ${RANGE.usageLine[0]} to ${RANGE.usageLine[1]}`);
      }
    }
  }
  const caps = doc['caps'];
  if (caps !== undefined) {
    const bad = unknownKeys(caps, 'caps', [...METRICS, 'waits', 'progress']);
    if (bad.length || !isObject(caps)) found.push(...bad);
    else {
      for (const key of [...METRICS, 'progress']) if (caps[key] !== undefined && typeof caps[key] !== 'boolean') found.push(`caps.${key}: must be true or false`);
      if (caps['waits'] !== undefined && caps['waits'] !== false && !isWhole(caps['waits'], RANGE.hours)) found.push(`caps.waits: must be false or a whole number of hours from ${RANGE.hours[0]} to ${RANGE.hours[1]}`);
    }
  }
  const max = doc['maxWorkers'];
  if (max !== undefined && max !== 'auto' && !(typeof max === 'number' && Number.isInteger(max) && max >= 1 && max <= MAX_WORKERS)) found.push(`maxWorkers: must be "auto" or a whole number from 1 to ${MAX_WORKERS}`);
  if (doc['maxOpenPullRequests'] !== undefined && !isWhole(doc['maxOpenPullRequests'], [1, MAX_OPEN])) found.push(`maxOpenPullRequests: must be a whole number from 1 to ${MAX_OPEN}`);
  if (doc['maxNeedsOwner'] !== undefined && !isWhole(doc['maxNeedsOwner'], [1, MAX_OPEN])) found.push(`maxNeedsOwner: must be a whole number from 1 to ${MAX_OPEN}`);
  const hours = doc['mergeHours'];
  if (hours !== undefined && !(typeof hours === 'string' && HOURS.test(hours) && hours.slice(0, 5) !== hours.slice(6))) found.push('mergeHours: must be a window of local time as HH:MM-HH:MM, its start and end different');
  const mode = doc['workerPermissionMode'];
  if (mode !== undefined && !WORKER_MODES.includes(mode as string)) found.push(`workerPermissionMode: must be one of ${WORKER_MODES.join(', ')}`);
  const workers = doc['workers'];
  if (workers !== undefined) {
    const bad = unknownKeys(workers, 'workers', ['tokens', ...SECRETS]);
    if (bad.length || !isObject(workers)) found.push(...bad);
    else {
      for (const key of SECRETS) if (workers[key] !== undefined && !isSecret(workers[key])) found.push(`workers.${key}: ${SECRET_RULE}`);
      const tokens = workers['tokens'];
      if (tokens !== undefined) {
        const badTokens = unknownKeys(tokens, 'workers.tokens', TOKEN_PROVIDERS);
        if (badTokens.length || !isObject(tokens)) found.push(...badTokens);
        else for (const [name, source] of entries(tokens)) if (!(isSecret(source) || (name === 'github' && isAppSource(source)))) found.push(`workers.tokens.${name}: ${name === 'github' ? GITHUB_TOKEN_RULE : SECRET_RULE}`);
      }
    }
  }
  const session = doc['session'];
  // Extension store approval is verified where the provider runs, not during config load.
  const unknownSession = session === undefined ? null : refusal('session', session);
  if (unknownSession) found.push(unknownSession);
  // A sandbox wraps the plain session provider's workers, srt the terminal one's on Linux too (sandboxSessionWhy); srt runs on macOS and
  // Linux.
  const box = doc['sandbox'];
  const unknownBox = box === undefined ? null : refusal('sandbox', box);
  if (unknownBox) found.push(unknownBox);
  else if (box !== undefined && box !== 'none') {
    const why = sandboxSessionWhy(box as string, session === undefined ? undefined : String(session));
    if (why) found.push(`sandbox: ${why}, and session is ${shown(String(session))}`);
    if (box === 'srt' && process.platform !== 'darwin' && process.platform !== 'linux') found.push(`sandbox: srt runs workers on macOS and Linux only, and this machine runs ${process.platform}`);
  }
  const domains = doc['sandboxDomains'];
  // An empty list would read as no hosts and open the network: only a missing key means open.
  if (domains !== undefined && !(Array.isArray(domains) && domains.length > 0 && domains.every((d) => typeof d === 'string' && HOST_NAME.test(d)))) found.push('sandboxDomains: must be a non-empty list of host names, as api.example.com or *.example.com, with no scheme, port or path; leave it out for the open network');
  else if (domains !== undefined && box !== 'srt') found.push('sandboxDomains: only a worker with sandbox "srt" is held to these hosts; set sandbox to "srt" or remove the list');
  const network = doc['sandboxNetwork'];
  if (network !== undefined && !(typeof network === 'string' && NETWORK.test(network))) found.push('sandboxNetwork: must be the name of an engine network, as none, of letters, digits, ., _ and -');
  else if (network !== undefined && !CONTAINER_SANDBOXES.includes(box as string)) found.push(`sandboxNetwork: only a worker in a container sandbox (${CONTAINER_SANDBOXES.join(', ')}) joins this network; set sandbox to one or remove the key`);
  if (doc['terminalCommand'] !== undefined && !(isStrings(doc['terminalCommand']) && (doc['terminalCommand'] as string[]).length > 0)) found.push('terminalCommand: must be a list of non-empty strings, the program first');
  if (doc['worktreesBesideClone'] !== undefined && typeof doc['worktreesBesideClone'] !== 'boolean') found.push('worktreesBesideClone: must be true or false');
  found.push(...levelsErrors(doc['levels']), ...actionsErrors(doc['actions'], 'actions'));
  const named = isObject(doc['levels']) ? Object.keys(doc['levels']) : [];
  if (doc['needsHuman'] !== undefined && doc['needsHuman'] !== 'never' && !named.includes(doc['needsHuman'] as string)) found.push('needsHuman: the user config takes only "never" or a level of levels here; set a repository\'s level on its watch entry');
  for (const key of ['scheduleHours', 'sessionHours']) {
    const hours = doc[key];
    if (hours !== undefined && !isWhole(hours, RANGE.hours)) found.push(`${key}: ${wholeRule(RANGE.hours)}`);
  }
  const app = doc['app'];
  if (app !== undefined) {
    const bad = unknownKeys(app, 'app', APP_KEYS);
    if (bad.length || !isObject(app)) found.push(...bad);
    else for (const key of APP_KEYS) if (app[key] !== undefined && !isWhole(app[key], RANGE.positive)) found.push(`app.${key}: must be a whole number of 1 or more`);
  }
  if (doc['containerEngine'] !== undefined && !CONTAINER_SANDBOXES.includes(doc['containerEngine'] as string)) found.push(`containerEngine: must be ${CONTAINER_SANDBOXES.map((e) => `"${e}"`).join(' or ')}, the engines the machine checks know`);
  const servers = doc['modelServers'];
  if (servers !== undefined) {
    if (!isObject(servers)) found.push('modelServers: must map an OpenCode provider id to a model server of an approved extension, <extension id>/<provider>');
    else for (const [id, ref] of entries(servers)) {
      if (!MODEL_SERVER_ID.test(id)) found.push(`modelServers: ${escaped(id.slice(0, 80))} is no OpenCode provider id`);
      else if (!isExtensionProvider(ref)) found.push(`modelServers.${id}: must be a model server of an approved extension, <extension id>/<provider>`);
    }
  }
  const notify = doc['notify'];
  if (notify !== undefined) {
    const bad = unknownKeys(notify, 'notify', ['ntfy', 'heartbeat', 'command', 'providers']);
    if (bad.length || !isObject(notify)) found.push(...bad);
    else {
      if (notify['ntfy'] !== undefined && !secretUrl(notify['ntfy'])) found.push('notify.ntfy: must be the https URL of an ntfy topic, as https://ntfy.sh/<topic>');
      if (notify['heartbeat'] !== undefined && !secretUrl(notify['heartbeat'])) found.push('notify.heartbeat: must be the https ping URL of a heartbeat check, as https://hc-ping.com/<uuid>');
      if (notify['command'] !== undefined && !isNotifyCommand(notify['command'])) found.push('notify.command: must be a list of non-empty strings, the absolute path of the program first');
      if (notify['providers'] !== undefined && !isNotifyProviders(notify['providers'])) found.push('notify.providers: must be a list of <extension id>/<provider>, each once');
    }
  }
  const watch = doc['watch'];
  if (watch !== undefined) {
    const bad = unknownKeys(watch, 'watch', ['owners', 'repos', 'paused', 'cleanupTime', 'logLevel', 'logDays']);
    if (bad.length || !isObject(watch)) found.push(...bad);
    else {
      if (watch['cleanupTime'] !== undefined && !(typeof watch['cleanupTime'] === 'string' && TIME_OF_DAY.test(watch['cleanupTime']))) found.push('watch.cleanupTime: must be a time of day as HH:MM, 00:00 to 23:59');
      if (watch['logLevel'] !== undefined && !(LEVELS as readonly unknown[]).includes(watch['logLevel'])) found.push(`watch.logLevel: must be one of ${LEVELS.join(', ')}`);
      const days = watch['logDays'];
      if (days !== undefined && !isWhole(days, RANGE.logDays)) found.push(`watch.logDays: ${wholeRule(RANGE.logDays)}`);
      // The owners with an entry, in lower case.
      const owners = new Set<string>();
      const activeBox = unknownBox ? undefined : typeof box === 'string' ? box : undefined;
      const repoEntries = (repos: unknown, at: string, owner?: string) => repoKeyErrors(repos, at, (entry, where) => watchEntryErrors(entry, where, ['path', 'priority', 'needsHuman', 'actions', 'enabled', 'session', 'maxWorkers', 'maxOpenPullRequests', 'areas'], named, activeBox))
        .concat(isObject(repos) ? entries(repos).flatMap(([name]) => (owner === undefined || name.toLowerCase().startsWith(`${owner.toLowerCase()}/`) ? [] : [`${at}[${JSON.stringify(shown(name))}]: not a repository of ${shown(owner)}`])) : []);
      const ownerMap = watch['owners'];
      if (ownerMap !== undefined && !isObject(ownerMap)) found.push('watch.owners: must be an object keyed by GitHub user or organization login');
      for (const [login, entry] of isObject(ownerMap) ? entries(ownerMap) : []) {
        const at = `watch.owners[${JSON.stringify(shown(login))}]`;
        if (!LOGIN.test(login)) { found.push(`${at}: must name a GitHub user or organization login`); continue; }
        if (owners.has(login.toLowerCase())) found.push(`${at}: names the same owner as another key`);
        owners.add(login.toLowerCase());
        found.push(...watchEntryErrors(entry, at, ['priority', 'needsHuman', 'actions', 'enabled', 'session', 'maxWorkers', 'maxOpenPullRequests', 'repos'], named, activeBox));
        if (isObject(entry) && entry['repos'] !== undefined) found.push(...repoEntries(entry['repos'], `${at}.repos`, login));
      }
      if (watch['repos'] !== undefined) {
        found.push(...repoEntries(watch['repos'], 'watch.repos'));
        // One place per repository: a watched owner's repository goes under its owner.
        for (const [name] of isObject(watch['repos']) ? entries(watch['repos']) : []) {
          const owner = name.split('/')[0] ?? '';
          if (owners.has(owner.toLowerCase())) found.push(`watch.repos[${JSON.stringify(shown(name))}]: its owner is in watch.owners, put it under watch.owners[${JSON.stringify(shown(owner))}].repos`);
        }
      }
      const paused = watch['paused'];
      if (paused !== undefined && !(isStrings(paused) && (paused as string[]).every((r) => REPO_NAME.test(r)) && once(paused as string[]))) found.push('watch.paused: must be a list of repositories as owner/repo, without .git, each once');
    }
  }
  if (doc['owners'] !== undefined) found.push(...ownerKeyErrors(doc['owners'], (entry, at) => sectionErrors(entry, at, 'owner')));
  if (doc['repos'] === undefined) return found;
  return [...found, ...repoKeyErrors(doc['repos'], 'repos', (entry, at) => sectionErrors(entry, at, 'local'))];
}

// The errors of an owners or repos section of the user config at at: a repository section's keys, checked as layer sets them.
function sectionErrors(entry: unknown, at: string, layer: 'owner' | 'local'): string[] {
  const bad = unknownKeys(entry, at, layer === 'owner' ? OWNER_KEYS : REPO_KEYS);
  if (bad.length || !isObject(entry)) return bad;
  return [...(entry['models'] !== undefined ? modelErrors(entry['models'], `${at}.models`) : []), ...(entry['rules'] !== undefined ? rulesErrors(entry['rules']).map((e) => `${at}.${e}`) : []), ...settingErrors(entry, `${at}.`, layer)];
}

// The errors of owners, keyed by a GitHub login, each owner once ignoring case; value checks an entry.
function ownerKeyErrors(owners: unknown, value: (entry: unknown, at: string) => string[]): string[] {
  if (!isObject(owners)) return ['owners: must be an object'];
  const seen = new Map<string, string>();
  return entries(owners).flatMap(([login, entry]) => {
    const at = `owners[${JSON.stringify(shown(login))}]`;
    if (!LOGIN.test(login)) return [`${at}: must name a GitHub user or organization login`];
    const twin = seen.get(login.toLowerCase());
    seen.set(login.toLowerCase(), login);
    return [...(twin === undefined ? [] : [`${at}: names the same owner as owners[${JSON.stringify(twin)}]`]), ...value(entry, at)];
  });
}

// The errors of rules in the user config or a repos section: { extra }, the absolute path of the organization's or that repository's rules file.
function rulesErrors(rules: unknown): string[] {
  const bad = unknownKeys(rules, 'rules', ['extra']);
  if (bad.length || !isObject(rules)) return bad;
  return rules['extra'] === undefined || (typeof rules['extra'] === 'string' && isAbsolute(rules['extra'])) ? [] : ['rules.extra: must be the absolute path of a rules file'];
}

// The largest file read; the SessionStart hook reads the repository's file in every session.
const MAX_FILE = 1_000_000;

// A regular file's text. The open waits on no FIFO, so a FIFO or a link to a device is refused, not read; the read stops past
// MAX_FILE, as a procfs file reads as a regular file of size 0.
function readFile(path: string): string {
  const fd = openSync(path, constants.O_RDONLY | (constants.O_NONBLOCK ?? 0));
  try {
    const refused = new Refused(`${path}: is no regular file of at most ${MAX_FILE} bytes`);
    if (!fstatSync(fd).isFile()) throw refused;
    const buffer = Buffer.alloc(MAX_FILE + 1);
    let size = 0;
    for (let read = 1; read > 0 && size < buffer.length; size += read) read = readSync(fd, buffer, size, buffer.length - size, null);
    if (size > MAX_FILE) throw refused;
    return buffer.toString('utf8', 0, size);
  } finally {
    closeSync(fd);
  }
}

const codeOf = (error: unknown) => (error instanceof Error && 'code' in error ? String(error.code) : undefined);

// A file as errors name it; - is the project config on stdin.
const named = (path: string) => (path === '-' ? 'cedarloom.json from stdin' : path);

// The parsed file, or undefined when it does not exist; path - is stdin, unless its text is given.
function readJson(path: string, given?: string): unknown {
  let text;
  try {
    text = given ?? (path === '-' ? readFileSync(0, 'utf8') : readFile(path));
  } catch (error) {
    if (error instanceof Refused) throw error;
    if (codeOf(error) === 'ENOENT') return undefined;
    throw new Refused(`${named(path)}: cannot be read: ${codeOf(error) ?? (error as Error).message}`);
  }
  try {
    return JSON.parse(text);
  } catch (error) {
    // Its place only: the parser's message can quote the text, which may hold a secret put there by mistake.
    const at = /at position \d+(?: \(line \d+ column \d+\))?/.exec((error as Error).message)?.[0];
    throw new Refused(`${named(path)}: not valid JSON${at ? ` ${at}` : ''}`);
  }
}

// Variables that point git at another repository than the project's, and the -c settings of the command whose git hook runs this.
const REPO_VARS = /^GIT_(DIR|WORK_TREE|COMMON_DIR|INDEX_FILE|OBJECT_DIRECTORY|ALTERNATE_OBJECT_DIRECTORIES|NAMESPACE|PREFIX)$/;
const CONFIG_VARS = /^GIT_CONFIG_(PARAMETERS|COUNT|KEY_\d+|VALUE_\d+)$/;

// git's environment without the caller's repository variables, and inside a git hook without its -c settings; no prompt.
export function gitEnv() {
  const fromHook = Object.keys(process.env).some((k) => REPO_VARS.test(k));
  return { ...Object.fromEntries(Object.entries(process.env).filter(([k]) => !REPO_VARS.test(k) && !(fromHook && CONFIG_VARS.test(k)))), GIT_TERMINAL_PROMPT: '0' };
}
export const runGit = (git: string, folder: string, args: string[]) => execFileSync(git, ['-C', folder, ...args], { env: gitEnv(), encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], timeout: 10_000, killSignal: 'SIGKILL', windowsHide: true }).trim();

// The repository the project's origin names, as any registered repository provider parses it, or undefined without
// git, a repository or an origin. The origin picks the user config's repos entry, and with it the providers, so it cannot wait for them.
export function originRepo(project: string): string | undefined {
  const git = gitProgram();
  if (!git) return undefined;
  try {
    return originRepository(runGit(git, project, ['remote', 'get-url', 'origin']));
  } catch (error) {
    // Exit 2: no remote named origin; 128: no git repository there.
    const status = (error as { status?: number }).status;
    if (status === 2 || status === 128) return undefined;
    throw new Refused(`${project}: git could not read origin's URL: ${shown((error as Error).message.split('\n')[0] ?? '')}`);
  }
}

// A repository name the usage scan stores: two words of letters, digits and . _ - joined by a slash.
export const USAGE_REPO = /^(?!\.\.?\/)[\w.-]{1,100}\/(?!\.\.?$)[\w.-]{1,100}$/;
// The repository a folder belongs to, for the usage scan: owner/repo from the last two parts of the path of its origin's URL on any
// host, else (no origin, or one that is a local path or a file: URL) local/<the folder name of its main work tree>, so its worktrees
// count as one; in lower case, as GitHub ignores the case of a name; null when the URL's path has fewer than two parts or the name
// other characters, undefined when the folder is no git work tree (or git is missing or fails there). A sandboxed worker writes its
// folder's git config, so git runs there without hooks or a config that runs a command (hookFreeGit).
export function usageRepo(folder: string): string | null | undefined {
  const bin = gitProgram();
  if (!bin || !existsSync(folder)) return undefined;
  const git = hookFreeGit(folder, bin, 10_000);
  let name = '';
  try {
    const url = git('remote', 'get-url', 'origin').trim();
    // The path after the host of a URL with a scheme other than file:, or after the colon of the scp form [user@]host:path.
    const path = /^(?!file:)[a-z][a-z0-9+.-]*:\/\/[^/?#\\]*\/(.*)$/i.exec(url)?.[1] ?? (/^[a-z][a-z0-9+.-]*:\/\/|^file:|^[a-z]:[\\/]/i.test(url) ? undefined : /^(?:[^@/:\s]+@)?[^@/:\s]+:(.*)$/.exec(url)?.[1]);
    if (path !== undefined) {
      const parts = path.replace(/^\/+|\/+$/g, '').replace(/\.git$/i, '').split('/');
      if (parts.length < 2) return null;
      name = parts.slice(-2).join('/');
    }
  } catch (error) {
    if ((error as { status?: number }).status !== 2) return undefined;
  }
  if (!name) {
    try {
      const common = git('rev-parse', '--path-format=absolute', '--git-common-dir').trim();
      name = `local/${basename(common) === '.git' ? basename(dirname(common)) : basename(common).replace(/\.git$/, '')}`;
    } catch {
      return undefined;
    }
  }
  return USAGE_REPO.test(name) ? name.toLowerCase() : null;
}

// text: the --repository file's text, read already. lists: the agents' model lists read already, which the lookup adds to.
type Lookup = { project?: string | null; repository?: string | undefined; text?: string | undefined; repo?: string | undefined; env?: Env | undefined; skipUser?: boolean | undefined; skipProject?: boolean | undefined; listAgents?: boolean | undefined; lists?: Map<Agent, string[] | undefined> | undefined };

// The errors of the project config: user config keys it may not hold, the repo settings and models. The keys this plugin version
// does not know, at any depth, go to ignored by their paths: a newer version's settings, which this one never reads, so they are
// named instead of refusing the file. A user config key the project config may not hold is known and refused.
function projectErrors(doc: Record<string, unknown>, ignored: string[]): string[] {
  for (const [k] of entries(doc)) if (!PROJECT_KEYS.includes(k) && !USER_KEYS.includes(k)) ignored.push(shown(k));
  const userOnly = USER_KEYS.filter((k) => doc[k] !== undefined && !PROJECT_KEYS.includes(k) && !NOT_PROJECT.includes(k)).map((k) => `${k}: user config only, set it there`);
  const limits = doc['limits'] === undefined ? [] : unknownKeys(doc['limits'], 'limits', ['maxWorkers', 'maxOpenPullRequests'], ignored);
  if (!limits.length && isObject(doc['limits'])) limits.push(...limitErrors(doc['limits'], 'limits'));
  return [...userOnly, ...oneOf(doc['priority'], PRIORITY, 'priority'), ...askErrors(doc['needsHuman'], 'needsHuman'), ...actionsErrors(doc['actions'], 'actions', true), ...extensionsErrors(doc['extensions']), ...limits, ...settingErrors(doc, '', 'project', ignored), ...(doc['models'] === undefined ? [] : modelErrors(doc['models'], 'models', true, ignored))];
}

// The errors of project extensions: a list of unique catalog ids or git URLs. Never installs or fetches anything.
function extensionsErrors(value: unknown): string[] {
  if (value === undefined) return [];
  if (!Array.isArray(value)) return ['extensions: must be a list of extension catalog ids or git URLs'];
  const errors: string[] = [];
  const seen = new Set<string>();
  value.forEach((entry, i) => {
    const at = `extensions[${i}]`;
    if (typeof entry !== 'string' || !entry.length || entry.length > 1000) {
      errors.push(`${at}: must be an extension catalog id or git URL`);
      return;
    }
    if (!ID.test(entry) && parseUrl(entry) === null) {
      errors.push(`${at}: must be an extension catalog id or git URL`);
      return;
    }
    const norm = (() => {
      const s = entry.trim().replace(/\/+$/, '').replace(/\.git$/, '');
      const scheme = /^([A-Za-z][A-Za-z0-9+.-]*:\/\/)([^/]*)(.*)$/.exec(s);
      if (scheme) return `${scheme[1]!.toLowerCase()}${scheme[2]!.toLowerCase()}${scheme[3]!}`;
      const scp = /^([^/:@]+@[^/:]+):(.*)$/.exec(s);
      if (scp) return `${scp[1]!.toLowerCase()}:${scp[2]!}`;
      return s;
    })();
    if (seen.has(norm)) errors.push(`${at}: duplicate extension request ${shown(entry)}`);
    else seen.add(norm);
  });
  return errors;
}

// The parsed project config and its ignored keys, or undefined when it does not exist; every refusal is marked as the project config's.
function readProject(path: string, text?: string): { doc: Record<string, unknown>; ignored: string[] } | undefined {
  try {
    const doc = readJson(path, text);
    if (doc === undefined) return undefined;
    if (!isObject(doc)) throw new Refused(`${named(path)}: must be a JSON object`);
    const ignored: string[] = [];
    const errors = projectErrors(doc, ignored);
    if (errors.length) throw new Refused(errors.map((e) => `${named(path)}: ${e}`).join('\n'));
    return { doc, ignored };
  } catch (error) {
    throw error instanceof Refused ? new Refused(error.message, 'project') : error;
  }
}

// Claude Code replaces a SessionStart context above 10,000 characters with a preview (https://code.claude.com/docs/en/hooks), so the
// working rules, the heading and the organization's file together stay below it, with room for the hook's notice line. Counted in
// bytes, which is stricter than characters for text outside ASCII.
const CONTEXT_CAP = 9_500;
// The headings the working rules hook puts before the organization's file and the repository's local file, so the model reads each as that file.
export const ORGANIZATION_HEADING = '# Organization rules\n\n';
export const LOCAL_HEADING = '# Local rules\n\n';
type RulesLayer = { file: string; text: string } | { file: string; error: string } | undefined;

// The user config's text, parsed: undefined where it does not exist, else the document or the error that keeps it from being read.
function userRulesDoc(user: string): { doc: unknown } | { error: string; raw?: string } | undefined {
  let raw: string;
  try {
    raw = readFile(user);
  } catch (error) {
    if (codeOf(error) === 'ENOENT') return undefined;
    return { error: error instanceof Refused ? error.message : `${shown(user)}: cannot be read: ${codeOf(error) ?? (error as Error).message}` };
  }
  try {
    return { doc: JSON.parse(raw) };
  } catch {
    return { error: `${shown(user)}: not valid JSON, so its rules.extra cannot be read`, raw };
  }
}

// The text of a rules file, or the error that keeps it out: one that cannot be read, or one longer than room bytes.
function rulesText(file: string, room: number): RulesLayer {
  let text: string;
  try {
    text = readFile(file);
  } catch (error) {
    return { file, error: error instanceof Refused ? error.message : `${shown(file)}: cannot be read: ${codeOf(error) ?? (error as Error).message}` };
  }
  const size = Buffer.byteLength(text);
  if (size > room) return { file, error: `${shown(file)}: has ${size} bytes, more than the ${room} the session context has room for beside the working rules` };
  return { file, text };
}

// The room in the session context for the rules files and their headings: the cap less the working rules as the hook adds them (with
// the shared risk classes) and Write for the reader, which the hook adds wherever Claude Code's settings select no output style.
function rulesRoom(): number {
  let room = CONTEXT_CAP - 1;
  try { room -= Buffer.byteLength(withSharedRiskClasses(readFileSync(RULES, 'utf8'))) + 1 + Buffer.byteLength(styleBody()); } catch { /* the working rules hook warns of its own files */ }
  return room;
}

// The organization layer: rules.extra of the user config with its text, read alone as mishap.mts reads monitor.folder, so a user
// config refused for another key still loads it. None when there is no user config, or none that sets rules.extra. A user
// config that cannot be read, or no JSON that names "rules", a malformed setting (file: the user config), a file that cannot be
// read or one too long for the session context gives the error instead of the text, so a broken layer is never skipped unseen.
export function organizationRules(env: Env = process.env): RulesLayer {
  const user = userFile(env);
  const read = userRulesDoc(user);
  if (!read) return undefined;
  if ('error' in read) {
    if (read.raw === undefined) return { file: user, error: read.error };
    // The key may be cut off before its colon or spelled with \u escapes; decoding them catches every spelling of "rules".
    const namesRules = /"rules"/.test(read.raw.replace(/\\u([0-9a-fA-F]{4})/g, (_, hex: string) => String.fromCharCode(parseInt(hex, 16))));
    return namesRules ? { file: user, error: read.error } : undefined;
  }
  const rules = isObject(read.doc) ? read.doc['rules'] : undefined;
  if (rules === undefined) return undefined;
  const errors = rulesErrors(rules);
  if (errors.length) return { file: user, error: `${shown(user)}: ${errors.join('; ')}` };
  const file = (rules as { extra?: string }).extra;
  return file === undefined ? undefined : rulesText(file, rulesRoom() - Buffer.byteLength(ORGANIZATION_HEADING));
}

// The local layer: rules.extra of the user config's repos section for the repository repo() names (owner/repo, matched without case,
// as the local config is), for sessions in that repository alone. repo runs only where a section sets rules, so a session elsewhere
// reads no git; a repo() that throws is this layer's error, as a section's rules may be the ones it keeps out. None without a
// repository, a user config, a section or the key; a user config that cannot be read is the organization layer's error. Its room is
// what the working rules and the organization file leave.
export function localRules(repo: () => string | undefined, env: Env = process.env): RulesLayer {
  const user = userFile(env);
  const read = userRulesDoc(user);
  if (!read || 'error' in read || !isObject(read.doc) || !isObject(read.doc['repos'])) return undefined;
  const repos = read.doc['repos'];
  if (!Object.entries(repos).some(([k, entry]) => !k.startsWith('//') && isObject(entry) && entry['rules'] !== undefined)) return undefined;
  let name: string | undefined;
  try {
    name = repo();
  } catch (error) {
    return { file: user, error: `the repository's origin could not be read, so its local rules file cannot be picked: ${(error as Error).message.split('\n')[0] ?? ''}` };
  }
  if (!name) return undefined;
  const key = Object.keys(repos).find((k) => !k.startsWith('//') && sameRepo(k, name));
  const entry = key === undefined ? undefined : repos[key];
  const rules = isObject(entry) ? entry['rules'] : undefined;
  if (rules === undefined) return undefined;
  const at = `repos[${JSON.stringify(key)}]`;
  const errors = rulesErrors(rules);
  if (errors.length) return { file: user, error: `${shown(user)}: ${errors.map((e) => `${at}.${e}`).join('; ')}` };
  const file = (rules as { extra?: string }).extra;
  if (file === undefined) return undefined;
  const org = organizationRules(env);
  const used = org && 'text' in org ? Buffer.byteLength(ORGANIZATION_HEADING) + Buffer.byteLength(org.text) + 1 : 0;
  return rulesText(file, rulesRoom() - used - Buffer.byteLength(LOCAL_HEADING));
}

// The instruction layers the working rules hook adds for repo, each with its file, and an organization or local layer's error that
// keeps it out; none with the rules feature off.
function instructionLayers(features: Features, env: Env, repo: string | undefined): { name: string; file: string; error?: string }[] {
  if (!features.rules) return [];
  const extra = ([['organization', organizationRules(env)], ['local', localRules(() => repo, env)]] as const).filter(([, layer]) => layer);
  return [{ name: 'working rules', file: RULES }, ...extra.map(([name, layer]) => ({ name, file: layer!.file, ...('error' in layer! ? { error: layer.error } : {}) }))];
}

// The layers in order; a file that does not exist is left out, and so are the user config without env, the local section
// without its repository or with skipUser, and the project config without project or repository, or with skipProject.
function layers({ project, repository: given, text, repo, env, skipUser, skipProject, listAgents, lists = new Map() }: Lookup): Found[] {
  const defaults = readJson(DEFAULTS) as { models: unknown; grades: Grades };
  const found: Found[] = [{ layer: 'default', path: DEFAULTS, at: 'models', models: defaults.models, settings: { grades: defaults.grades } }];
  const user = env && !skipUser ? userFile(env) : undefined;
  let userDoc: unknown;
  try {
    userDoc = user ? readJson(user) : undefined;
  } catch (error) {
    throw error instanceof Refused ? new Refused(error.message, 'user') : error;
  }
  if (user && userDoc !== undefined) {
    const shape = userErrors(userDoc);
    const errors = shape.length ? shape : rowOrderErrors(userDoc as Record<string, unknown>);
    if (errors.length) throw new Refused(errors.map((e) => `${user}: ${e}`).join('\n'), 'user');
    const { models, owners, repos } = userDoc as { models?: unknown; owners?: Record<string, unknown>; repos?: Record<string, unknown> };
    found.push({ layer: 'user', path: user, at: 'models', models: models ?? {}, settings: userDoc as Record<string, unknown> });
    // The owner section of the repository's owner, then its repos section, each matched without case as GitHub names are.
    const sections = (map: Record<string, unknown> | undefined) => Object.keys(map ?? {}).filter((k) => !k.startsWith('//'));
    const ownerNames = sections(owners), names = sections(repos);
    const name = ownerNames.length || names.length ? (repo ?? (project ? originRepo(project) : undefined)) : undefined;
    const login = name?.split('/')[0];
    const ownerKey = login && ownerNames.find((k) => k.toLowerCase() === login.toLowerCase());
    if (ownerKey) found.push({ layer: 'owner', path: user, at: `owners[${JSON.stringify(ownerKey)}].models`, models: (owners![ownerKey] as Record<string, unknown>)['models'] ?? {}, settings: owners![ownerKey] as Record<string, unknown> });
    const key = name && names.find((k) => sameRepo(k, name));
    const entry = key ? (repos?.[key] as Record<string, unknown>) : undefined;
    if (key && entry) found.push({ layer: 'local', path: user, at: `repos[${JSON.stringify(key)}].models`, models: entry['models'] ?? {}, settings: entry });
  }
  const projectPath = skipProject ? undefined : (given ?? (project ? join(resolve(project), 'cedarloom.json') : undefined));
  const read = projectPath ? readProject(projectPath, text) : undefined;
  if (projectPath && read) found.push({ layer: 'project', path: named(projectPath), at: 'models', models: read.doc['models'] ?? {}, settings: read.doc, ignored: read.ignored });
  // readProject has checked the project models already.
  const errors = found.flatMap(({ layer, path, at, models }) => (layer === 'project' ? [] : modelErrors(models, at).map((e) => `${path}: ${e}`)));
  if (errors.length) throw new Refused(errors.join('\n'));
  // Only the user and local config name another agent, so a model an agent does not list is that file's error. The
  // Reads skip it (listAgents unset), as the watcher and the hooks read the loader on every poll and tool call.
  if (!listAgents) return found;
  const unlisted: string[] = [];
  for (const { path, at, models } of found) {
    for (const [key, c] of candidatesOf(models, at)) {
      if (c.agent === 'claude') continue;
      if (!lists.has(c.agent)) lists.set(c.agent, listedModels(c.agent, env ?? {}));
      const known = lists.get(c.agent);
      if (known && known.length > 0 && !known.includes(c.model)) unlisted.push(`${path}: ${key}.model: ${AGENT_NAMES[c.agent]} lists no model ${c.model}`);
    }
  }
  // The grade rows of the user config's other agents.
  const userFound = found.find(({ layer }) => layer === 'user');
  const { agents, grades } = (userFound?.settings ?? {}) as { agents?: Agent[]; grades?: unknown };
  const table = gradeTable(defaults.grades, grades);
  // OpenCode lists no models: its grades name open models, which run on the route a pick finds.
  for (const agent of (agents ?? []).filter((h) => h !== 'claude' && h !== 'opencode')) {
    for (const grade of GRADES) {
      if (!lists.has(agent)) lists.set(agent, listedModels(agent, env ?? {}));
      const known = lists.get(agent);
      const listForm = Array.isArray(table[agent]?.[grade]);
      for (const [i, { model }] of rowsOf(table, agent, grade).entries()) {
        if (known && known.length > 0 && !known.includes(model)) unlisted.push(`${userFound?.path}: grades.${agent}.${grade}${listForm ? `[${i}]` : ''}.model: ${AGENT_NAMES[agent]} lists no model ${model}; set that row in the user config`);
      }
    }
  }
  if (unlisted.length) throw new Refused(unlisted.join('\n'), 'user');
  return found;
}

// The key paths of the candidates served() skips in a user config, its owners and repos sections included.
function skippedIn(user: Record<string, unknown>, modelServers: Record<string, string>): string[] {
  const skipped: string[] = [];
  const sections = (['owners', 'repos'] as const).flatMap((map) => entries((user[map] ?? {}) as Record<string, unknown>).map(([name, section]) => ({ at: `${map}[${JSON.stringify(name)}].`, section: section as Record<string, unknown> })));
  for (const { at, section } of [{ at: '', section: user }, ...sections]) {
    served(section['models'], `${at}models`, modelServers, skipped);
    served((section['flow'] as { triggers?: unknown } | undefined)?.triggers, `${at}flow.triggers`, modelServers, skipped);
  }
  return skipped;
}

const firstClaude = (list: Candidate[]) => list.find((c) => c.agent === 'claude');
// The floor of each model role a project flow template's step may run on (packages/config/src/flow.mts verifyProjectModels): the role's strongest Claude
// candidate over the risk classes, a review role's over its reviewers, as a template's step runs in every class. A role with no Claude
// candidate has none.
export function modelFloors(models: Resolved['models']): ModelFloor {
  const strongest = (list: (Candidate | undefined)[]) => list.reduce<Candidate | undefined>((a, b) => (b === undefined || (a !== undefined && rank(a) >= rank(b)) ? a : b), undefined);
  const claudeOf = (reviewers: Reviewer[]) => reviewers.flatMap((r) => ('candidates' in r ? r.candidates.filter((c) => c.agent === 'claude') : []));
  const floors = {
    build: strongest(RISKS.map((risk) => firstClaude(models.levels.build[risk].candidates))),
    review: strongest(RISKS.flatMap((risk) => claudeOf(models.levels.review[risk]))),
    verify: strongest(RISKS.map((risk) => firstClaude(models.levels.verify[risk].candidates))),
    light: firstClaude(models.light.candidates),
  };
  return Object.fromEntries(Object.entries(floors).filter(([, c]) => c !== undefined)) as ModelFloor;
}
export const described = (c: Candidate) => [c.agent, c.model, c.effort].filter(Boolean).join(' ');
// A command reviewer by its command line, cut at 100 characters: shown in full it would fill every session's context; its run line is in --json.
export const commandLabel = (r: { command: string }) => `command \`${shown(r.command.length > 100 ? `${r.command.slice(0, 100)}...` : r.command)}\``;

// Inside a sandbox (CEDARLOOM_SANDBOX, which each sandbox provider but none sets) Codex and Antigravity cannot review by a run line:
// each starts a sandbox of its own, which neither srt nor a container can hold. The session's own agent reviews as its subagent, which
// starts none.
const NESTED: string[] = ['codex', 'antigravity'];
export const SANDBOXED_REVIEW = 'cannot run inside the sandbox, which holds neither Codex\'s nor Antigravity\'s own sandbox';

// The candidate a reviewer runs from a session on agent: a candidate list's first one that runs there, on agent or by its run line. A
// grade runs one of its rows on agent or another agent's row with a run line; another agent's row takes the review when its usage room
// (read, only for two or more, roomOf()) is more than the first row's, or on equal room, as another vendor than the session's builder,
// and the session agent's next row when its room is more. Inside a sandbox (env) the pick leaves out Codex and Antigravity but on the session's agent: null when that leaves none. On OpenCode the row is the
// grade's first open model a route takes now (rowsOn, routes).
export function pickReviewer(r: Role, agent: Agent, grades: Grades, read: (agents: Agent[]) => AgentUsage[] = readAccounts, env: Env = process.env, routes: Routes = (models) => openRoutes(models, env)): Candidate | null | undefined {
  const runs = (c: Candidate) => !env['CEDARLOOM_SANDBOX'] || !NESTED.includes(c.agent) || c.agent === agent;
  if (r.grade === undefined) {
    const found = r.candidates.filter((c) => c.agent === agent || c.run);
    const runnable = found.filter(runs);
    if (!runnable.length) return found.length ? null : undefined;
    if (!r.byRisk || runnable.length < 2) return runnable[0];
    const now = Date.now();
    const usage: Usage = { state: 'on', agents: read([...new Set(runnable.map((c) => c.agent))]) };
    const room = (c: Candidate) => roomOf(usage, c);
    const available = runnable.filter((c) => room(c) !== 0);
    if (!available.length) return runnable[0];
    const pace = (c: Candidate) => urgencyOf(usage, c, now);
    const knownPace = available.filter((c) => pace(c) !== null);
    if (knownPace.length) {
      const most = Math.max(...knownPace.map((c) => pace(c) as number));
      return knownPace.find((c) => pace(c) === most) ?? available[0];
    }
    const known = available.filter((c) => room(c) !== null);
    if (!known.length) return available[0];
    const most = Math.max(...known.map((c) => room(c) as number));
    return known.find((c) => room(c) === most) ?? available[0];
  }
  const own = rowsOn(grades, agent, r.grade, routes).map((c) => candidate(r.effort ? withEffort(c, r.effort.low) : c));
  const all = [...own, ...r.candidates.filter((c) => c.agent !== agent && c.run)];
  const [first, ...others] = all.filter(runs);
  if (!first) return all.length ? null : undefined;
  if (!others.length) return first;
  const runnable = [first, ...others];
  const usage: Usage = { state: 'on', agents: read([...new Set(runnable.map((c) => c.agent))]) };
  const room = (c: Candidate) => roomOf(usage, c);
  const base = room(first);
  if (base === null) return first;
  const most = Math.max(base, ...others.flatMap((c) => room(c) ?? []));
  // Antigravity serves Claude models too, so an equal-room tie only leaves the session's agent for another model vendor.
  const vendorOf = (c: Candidate) => (c.agent === 'antigravity' && /^claude-/i.test(c.model) ? 'claude' : c.agent);
  return others.find((c) => c.agent !== agent && vendorOf(c) !== vendorOf(first) && room(c) === most) ?? runnable.find((c) => room(c) === most) ?? first;
}

// The build role an issue of size (its Size line, issue-text.mts size()) starts on: its size's candidates, else the role itself, whose
// candidates have no size.
export function buildFor<R extends { sized?: { size: string }[] }>(build: R, size: string | null): R | { candidates: NonNullable<R['sized']> } {
  const own = (build.sized ?? []).filter((c) => c.size === size) as NonNullable<R['sized']>;
  return own.length ? { candidates: own } : build;
}

// A grade's candidate at an effort, on an agent that takes one: Codex has no max and takes its highest. Antigravity's and OpenCode's models
// carry the effort in their name, so a role's effort leaves them as they are.
export const withEffort = (c: Candidate, effort: string): Candidate =>
  c.agent === 'claude' ? { ...c, effort } : c.agent === 'codex' ? { ...c, effort: CODEX_EFFORTS.includes(effort) ? effort : CODEX_EFFORTS.at(-1)! } : c;

// A role's candidates one effort above the low end of its range, to the high end at most, where up; the role's own otherwise or where it names
// no range.
export function candidatesAt(role: { effort?: EffortRange; candidates: Candidate[] }, up: boolean): Candidate[] {
  const { effort, candidates } = role;
  if (!up || !effort) return candidates;
  const next = EFFORTS[Math.min(EFFORTS.indexOf(effort.low) + 1, EFFORTS.indexOf(effort.high))] ?? effort.high;
  return candidates.map((c) => (c.effort === withEffort(c, effort.low).effort ? withEffort(c, next) : c));
}

// A checked candidate as resolved; a reviewer's candidate gets its agent's run line, where the agent has one.
function candidate({ agent: name, model, effort }: Candidate, reviews = false): Candidate {
  const run = reviews ? agent(name).reviewRun?.(model, effort) : undefined;
  return { agent: name, model, ...(effort === undefined ? {} : { effort }), ...(run ? { run } : {}) };
}

// The same candidates or command, whether a grade or a list names them, ignoring derived run lines; a grade on OpenCode includes its open-model list, which graded leaves out.
const reviewerKey = (r: Reviewer, agents: Agent[], grades: Grades) =>
  JSON.stringify('command' in r ? r.command : [r.candidates.map(({ agent: a, model, effort }) => ({ agent: a, model, effort })), r.grade && agents.includes('opencode') ? (grades.opencode?.[r.grade] ?? []).map((row) => row.model) : []]);
const sameReviewer = (a: Reviewer, b: Reviewer, agents: Agent[], grades: Grades) =>
  ('command' in a) === ('command' in b) && reviewerKey(a, agents, grades) === reviewerKey(b, agents, grades);

// { files, ignored, errors, skipped, agents, grades, models, verifier, features, monitor, mode, merge, sensitivePaths, generated, trustedAuthors, reviewBots, dispatchWorkflows, alerts, daysKept, pluginAgent, usage, caps, maxWorkers, maxOpenPullRequests, maxNeedsOwner, workerPermissionMode, workers, session, terminalCommand,
// containerEngine, worktreesBesideClone, scheduleHours, sessionHours, app, resumeOnReply, priority, needsHuman, answers, scoring, bench, limits, watch }: build's, light's and each monitor role's { grade, candidates, layer }, each layer replacing the ones before it role by role, the project config's
// list keeping the other agents' candidates before it. A grade names its row of the grade table on each of the user config's agents,
// in their order (claude alone by default); the user config's grades replace the default rows one by one. A repo
// layer (local or project) may raise a role above the layers before it, never lower it: each of its Claude candidates, a grade's by its row, ranks at least
// the first Claude candidate before it, as a cloned repository must not weaken a check or a worker, nor a project config what the
// owner set for the repository on this machine. review is the list of reviewers: the user layer's list replaces the default's,
// and a repo layer adds reviewers, each once, never removing one. verifier, the Claude candidate of the verifier and the critical
// recheck, is the strongest Claude candidate of the reviewers, the default's counting too while only the project config names one,
// so that file can raise it, never lower it. For the same reason merge is on only where the
// user or local layer turns it on and no layer turns it off; sensitivePaths and generated add up over the layers, alerts.enabled and
// resumeOnReply and stacks are on only while no layer turns them off, alerts.fix is on only where the user, owner or local layer turns it on and no layer turns it off, and a project limit only lowers. trustedAuthors adds up over
// the layers too, so a repo layer adds logins and never drops the user config's; so does dispatchWorkflows, which only the user and
// local config set. Each feature, mode, daysKept and each field of scoring and bench come from the last
// layer that sets them; monitor comes from the user config alone. priority: the project config's, which only lowers the watch entry's (order.mts priorityOf), else null. needsHuman: never where the user config sets it, else the level of the repository repo names, its watch entry's
// made stricter by the project config's (order.mts needsHumanOf), else null. ignored: the project config's keys this version does not know, each by its path (projectErrors). errors and skipped: see Resolved.
export function resolveConfig(lookup: Lookup = {}): Resolved {
  return resolveFull(lookup).result;
}

// The providers for a script that reads nothing else of the config: a refused user config is no reason not to read a pull request or
// an issue, so it warns and the default providers apply. A refused project config still stops.
export function resolveProviders(lookup: Lookup = {}): Resolved['providers'] {
  try { return resolveConfig(lookup).providers; } catch (e) {
    if (!(e instanceof Refused) || e.file !== 'user') throw e;
    console.error(`warning: user config refused, the default providers apply: ${escaped((e.message.split('\n')[0] ?? '').trim())}`);
    return resolveConfig({ ...lookup, skipUser: true }).providers;
  }
}

function resolveFull({ project = '.', repository, text, repo, env = process.env, skipUser, skipProject, listAgents, lists }: Lookup = {}): { result: Resolved; defaultSession: string } {
  const read = layers({ project, repository, text, repo, env, skipUser, skipProject, listAgents, lists });
  const userFound = read.find(({ layer }) => layer === 'user');
  const user = userFound?.settings ?? {};
  const modelServers = Object.fromEntries(entries((user['modelServers'] as Record<string, string> | undefined) ?? {})) as Record<string, string>;
  const skipped = skippedNotice(userFound?.path ?? '', skippedIn(user, modelServers));
  // The project config names Claude candidates only, so it has none to skip, and its unknown keys, any text, are not walked.
  const found = read.map((layer) => (layer.layer === 'project' ? layer : { ...layer, models: served(layer.models, layer.at, modelServers) }));
  const agents = (user['agents'] as Agent[] | undefined) ?? ['claude'];
  const grades = gradeTable(found[0]?.settings['grades'] as Grades, user['grades']);
  // A checked grade or candidate list as resolved: a grade names its rows on each agent; a reviewer's candidate gets its agent's run line;
  // a build candidate with a size goes to sized. Another role's size is a project config's ignored key (modelErrors).
  const resolved = (value: Grade | GradeEffort | (Candidate & Partial<Sized>)[], layer: Layer, reviews = false, build = false): Role => {
    if (isGraded(value)) {
      const effort = rangeOf(value);
      return { grade: gradeOf(value), ...(effort ? { effort } : {}), candidates: graded(gradeOf(value), agents, grades).map((c) => candidate(effort ? withEffort(c, effort.low) : c, reviews)), layer };
    }
    const sized = build ? value.flatMap((c) => (c.size === undefined ? [] : [{ ...candidate(c), size: c.size, bench: c.bench as string }])) : [];
    // A project config's Claude candidate gets no run line, so on another agent's session a cloned repository never spawns claude -p.
    return { candidates: value.filter((c) => !build || c.size === undefined).map((c) => candidate(c, reviews && layer !== 'project')), layer, ...(sized.length ? { sized } : {}) };
  };
  const reviewer = (entry: Grade | GradeEffort | Candidate[] | { command: string }, layer: Layer): Reviewer =>
    isGraded(entry) || Array.isArray(entry) ? resolved(entry, layer, true) : { command: entry.command, run: `test -r review.txt && cat review.txt | sh -c '${entry.command.replaceAll("'", "'\\''")}'`, layer };
  const label = (c: Candidate, grade?: Grade) => (grade ? `${grade} (${c.model} ${c.effort})` : `${c.model} ${c.effort}`);
  const models: Partial<Resolved['models']> = {};
  // Per role, the first Claude candidate of the last layer that names one: a layer naming another agent only keeps the floor before it.
  type Floor = { c: Candidate; name: string; layer: Layer };
  const floors: Partial<Record<ListRole, Floor>> = {};
  const buildLevels = {} as Record<Risk, Role>;
  const buildFloors: Partial<Record<Risk, Floor>> = {};
  const verifyLevels: Partial<Record<Risk, Role>> = {};
  const verifyFloors: Partial<Record<Risk, Floor>> = {};
  const reviewLevels: Record<Risk, Reviewer[]> = { routine: [], elevated: [], critical: [] };
  const reviewDefaults: Record<Risk, Candidate[]> = { routine: [], elevated: [], critical: [] };
  let fableFallback: 'wait' | Candidate = 'wait';
  let fableFallbackAt: { path: string; at: string; layer: Layer } | null = null;
  const claudeOf = (list: Reviewer[]) => list.flatMap((r) => ('candidates' in r ? r.candidates.filter((c) => c.agent === 'claude').map((c) => ({ c, layer: r.layer })) : []));
  const low: string[] = [];
  const lowLayers: Layer[] = [];
  const keptStricter: string[] = [];
  const applyListRole = (
    target: Partial<Record<Risk, Role>>,
    targetFloors: Partial<Record<Risk, Floor>>,
    roleName: 'build' | 'verify',
    raw: unknown,
    layer: Layer,
    at: string,
    lowered: string[],
    stays: string[],
  ) => {
    if (raw === undefined) return;
    const byRisk = isObject(raw) && !isSpec(raw);
    type Entry = Grade | GradeEffort | (Candidate & Partial<Sized>)[];
    const items: [Risk, Entry, string][] = byRisk
      ? entries(raw).filter(([k]) => (RISKS as readonly string[]).includes(k)).map(([k, v]) => [k as Risk, v as Entry, `${at}.${roleName}.${k}`])
      : RISKS.map((r) => [r, raw as Entry, `${at}.${roleName}`]);
    const repoLayer = layer === 'owner' || layer === 'local' || layer === 'project';
    const critical: string[] = [];
    let elsewhere = false;
    for (const [risk, value, keyPath] of items) {
      const next = resolved(value, layer, false, roleName === 'build');
      const floor = targetFloors[risk];
      const below = !floor || !repoLayer ? [] : isGraded(value)
        ? next.candidates.filter((c) => c.agent === 'claude' && rank(c) < rank(floor.c)).map((c) => `${keyPath} is ${label(c, gradeOf(value))}, below ${floor.name} from the ${floor.layer} layer`)
        : value.flatMap((c, i) => (c.agent === 'claude' && rank(c) < rank(floor.c) ? [`${keyPath}[${i}] is ${label(c)}, below ${floor.name} from the ${floor.layer} layer`] : []));
      if (below.length) {
        if (byRisk) lowered.push(...below);
        else if (risk === 'critical') critical.push(...below);
        else elsewhere = true;
        continue;
      }
      const kept = layer === 'project' ? (target[risk]?.candidates ?? []).filter((c) => !next.candidates.some((n) => n.agent === c.agent)) : [];
      target[risk] = { ...next, candidates: [...next.candidates, ...kept], ...(byRisk ? { byRisk: true as const } : {}) };
      const first = firstClaude(next.candidates);
      if (first) targetFloors[risk] = { c: first, name: label(first, next.grade), layer };
    }
    // A flat build value only critical work refuses does not set out to lower it, whose shipped build model is above the others':
    // critical keeps the stricter one. One another class refuses too, and a flat verify value, refuse the config.
    if (roleName === 'build' && !elsewhere) stays.push(...critical);
    else lowered.push(...critical);
  };
  for (const { layer, path, at, models: section } of found) {
    const sec = section as Record<string, unknown>;
    const listed = sec['review'];
    if (listed !== undefined) {
      const byRisk = isObject(listed) && !isSpec(listed);
      type Listed = Grade | GradeEffort | (Grade | GradeEffort | Candidate[] | { command: string })[];
      const revItems: [Risk, Listed][] = byRisk
        ? entries(listed).filter(([k]) => (RISKS as readonly string[]).includes(k)).map(([k, v]) => [k as Risk, v as Listed])
        : RISKS.map((r) => [r, listed as Listed]);
      for (const [risk, value] of revItems) {
        const list = reviewLevels[risk];
        if (layer === 'default' || layer === 'user') list.length = 0;
        for (const r of (Array.isArray(value) ? value : [value]).map((e) => {
          const item = reviewer(e, layer);
          return byRisk ? { ...item, byRisk: true as const } : item;
        })) {
          const same = list.find((s) => sameReviewer(s, r, agents, grades));
          if (same === undefined) list.push(r);
          else if (layer !== 'default' && layer !== 'user') same.shadowed = true;
        }
        if (layer === 'default') reviewDefaults[risk] = claudeOf(list).map(({ c }) => c);
      }
    }
    const lowered: string[] = [];
    const stays: string[] = [];
    applyListRole(buildLevels, buildFloors, 'build', sec['build'], layer, at, lowered, stays);
    applyListRole(verifyLevels, verifyFloors, 'verify', sec['verify'], layer, at, lowered, stays);
    keptStricter.push(...stays.map((why) => `${path}: ${why}: critical work keeps the stricter model`));
    for (const role of LIST_ROLES.filter((r) => r !== 'build')) {
      const value = (section as Partial<Record<ListRole, Grade | GradeEffort | Candidate[]>>)[role];
      if (!value) continue;
      const next = resolved(value, layer, false, false);
      const floor = floors[role];
      const repoLayer = layer === 'owner' || layer === 'local' || layer === 'project';
      const below = !floor || !repoLayer ? [] : isGraded(value)
        ? next.candidates.filter((c) => c.agent === 'claude' && rank(c) < rank(floor.c)).map((c) => `${at}.${role} is ${label(c, gradeOf(value))}, below ${floor.name} from the ${floor.layer} layer`)
        : value.flatMap((c, i) => (c.agent === 'claude' && rank(c) < rank(floor.c) ? [`${at}.${role}[${i}] is ${label(c)}, below ${floor.name} from the ${floor.layer} layer`] : []));
      if (below.length) { lowered.push(...below); continue; }
      // The project config names no other agent itself, so the owner's candidates before it on the agents its value leaves out stay after its own.
      const kept = layer === 'project' ? (models[role]?.candidates ?? []).filter((c) => !next.candidates.some((n) => n.agent === c.agent)) : [];
      models[role] = { ...next, candidates: [...next.candidates, ...kept] };
      const first = firstClaude(next.candidates);
      if (first) floors[role] = { c: first, name: label(first, next.grade), layer };
    }
    if (sec['fableFallback'] !== undefined) {
      const fb = sec['fableFallback'];
      fableFallback = fb === 'wait' ? 'wait' : candidate(fb as Candidate);
      fableFallbackAt = { path, at: `${at}.fableFallback`, layer };
    }
    if (lowered.length) {
      low.push(`${path}: ${lowered.join('; ')}: a repo config cannot lower a role`);
      lowLayers.push(layer);
    }
  }
  // A local section that lowers a role is the user config's error.
  if (low.length) throw new Refused(low.join('\n'), lowLayers.every((l) => l === 'project') ? 'project' : 'user');
  models.build = buildLevels.critical;
  const verifierOf = (risk: Risk): Candidate => {
    const claude = claudeOf(reviewLevels[risk]);
    const pool = claude.some(({ layer }) => layer !== 'project') ? claude.map(({ c }) => c) : [...reviewDefaults[risk], ...claude.map(({ c }) => c)];
    return pool.reduce((a, b) => (rank(b) > rank(a) ? b : a));
  };
  const resolvedVerify = Object.fromEntries(RISKS.map((risk) => [risk, verifyLevels[risk] ?? { candidates: [verifierOf(risk)], layer: 'default' }])) as Record<Risk, Role>;
  if (verifyLevels.critical) models.verify = verifyLevels.critical;
  const verifier = firstClaude(verifyLevels.critical?.candidates ?? []) ?? verifierOf('critical');
  // Validate fableFallback against per-risk levels: it must never name a model listed only in a lower level than a level listing fable.
  if (fableFallback !== 'wait' && fableFallbackAt) {
    const buildMap = Object.fromEntries(RISKS.map((r) => [r, buildLevels[r].candidates])) as Record<Risk, Candidate[]>;
    const verifyMap = Object.fromEntries(RISKS.map((r) => [r, resolvedVerify[r].candidates])) as Record<Risk, Candidate[]>;
    for (const [roleName, map] of [['build', buildMap], ['verify', verifyMap]] as const) {
      for (const risk of RISKS) {
        if (map[risk].some((c) => c.agent === 'claude' && c.model.toLowerCase() === 'fable') && onlyInLowerLevel(map, risk, fableFallback)) {
          throw new Refused(`${fableFallbackAt.path}: ${fableFallbackAt.at}: ${described(fableFallback)} is listed only in a lower risk level than ${roleName}.${risk}; a level never uses a model only a lower level lists`, 'user');
        }
      }
    }
  }
  models.levels = { build: buildLevels, review: reviewLevels, verify: resolvedVerify };
  models.fableFallback = fableFallback;
  const files: Resolved['files'] = {};
  for (const { layer, path, at } of found) files[layer] = layer === 'owner' || layer === 'local' ? `${path} ${at.replace(/\.models$/, '')}` : path;
  // A checked list names a candidate, so an empty one lost them all to served(): its own work holds, as no default model steps in, and
  // a reviewer without one leaves the reviewers, as it would review on the agent's default model. Where only the project config's reviewers
  // are left, none is: a repository adds reviewers to the owner's and never reviews alone.
  const holds = 'every candidate is skipped, so CedarLoom starts no work on this list until it names another model';
  const holdsUnsized = 'every candidate without a size is skipped, so CedarLoom starts only work of the sizes this list still names, and no critical work or retry';
  const isEmpty = (r: Reviewer) => 'candidates' in r && !r.candidates.length;
  const roles: [string, Reviewer][] = [
    ...(['build', 'review', 'verify'] as const).flatMap((role) => RISKS.flatMap((risk) => [models.levels![role][risk]].flat().map((r): [string, Reviewer] => [`${role}${r.byRisk ? `.${risk}` : ''}`, r]))),
    ...LIST_ROLES.filter((r) => r !== 'build').map((r): [string, Reviewer] => [r, models[r]!]),
  ];
  const emptied = [...new Set(roles.flatMap(([key, r]) => (isEmpty(r) ? [`${files[r.layer]}: models.${key}: ${'sized' in r && r.sized?.length ? holdsUnsized : holds}`] : [])))];
  for (const risk of RISKS) {
    const left = reviewLevels[risk].filter((r) => !isEmpty(r));
    reviewLevels[risk] = left.length < reviewLevels[risk].length && left.every((r) => r.layer === 'project') ? [] : left;
  }
  const merges = found.flatMap(({ layer, settings }) => (typeof settings['merge'] === 'boolean' ? [{ layer, on: settings['merge'] }] : []));
  const merge = merges.some(({ layer, on }) => on && layer !== 'project') && merges.every(({ on }) => on);
  // The watcher's switches and values, field by field over the layers.
  const valueAt = (settings: Record<string, unknown>, keys: string[]) => keys.reduce<unknown>((o, k) => (isObject(o) ? o[k] : undefined), settings);
  const valuesIn = (layers: Found[], keys: string[]) => layers.flatMap(({ settings }) => {
    const value = valueAt(settings, keys);
    return value === undefined ? [] : [value];
  });
  const switched = (keys: string[], fallback: boolean) => {
    const set = valuesIn(found, keys);
    return set.includes(false) ? false : set.includes(true) || fallback;
  };
  const lastOf = <T,>(layers: Found[], keys: string[], fallback: T) => (valuesIn(layers, keys).at(-1) as T | undefined) ?? fallback;
  const owners = found.filter(({ layer }) => layer !== 'project');
  const repoFile = found.find(({ layer }) => layer === 'project');
  // The project config only tightens the flow: each of its values is held against the value of the layers before it.
  const loosened: string[] = [];
  const flowValue = <T,>(keys: string[], fallback: T, why: (value: T, before: T) => string | null): T => {
    const before = lastOf(owners, ['flow', ...keys], fallback);
    const value = repoFile ? lastOf([repoFile], ['flow', ...keys], before) : before;
    const reason = why(value, before);
    if (reason) loosened.push(`flow.${keys.join('.')}: ${String(value)} ${reason}`);
    return value;
  };
  const labels = Object.fromEntries(LABEL_ROLES.map((r) => [r, lastOf<string>(owners, ['labels', r], LABELS[r])])) as Labels;
  // A role holds a name when it is the name, or model or effort holds a prefix of it: the vendor's longer prefix would else take the labels that role's prefix took before.
  const named = (name: string, prefixed = true) => LABEL_ROLES.some((r) => r !== 'vendor' && typeof labels[r] === 'string' && (labels[r].toLowerCase() === name || (prefixed && ['model', 'effort'].includes(r) && name.startsWith(`${labels[r].toLowerCase()}:`))));
  if (named(LABELS.vendor) && !named(VENDOR_YIELDS, false) && lastOf<string | undefined>(owners, ['labels', 'vendor'], undefined) === undefined) labels.vendor = VENDOR_YIELDS;
  const shared = sharedLabels(labels);
  if (shared.length) throw new Refused(shared.map((pair) => `labels: ${pair} share a name over the layers: each role needs its own`).join('\n'), 'user');
  const defaultFlow = lastOf(owners, ['flow', 'default'], FLOW.default);
  // flow.batch from the owner layers, each field the last layer's; flow gives one id to every class or one per class, the last layer's
  // own class first, else flow.default; softFiles never passes hardFiles.
  const batchOf = (): Batch => {
    const own = <K extends 'enabled' | 'issues' | 'softFiles' | 'hardFiles'>(key: K) => lastOf<Batch[K]>(owners, ['flow', 'batch', key], FLOW.batch[key]);
    const flows = valuesIn(owners, ['flow', 'batch', 'flow']);
    const flowOf = (risk: (typeof BATCH_RISKS)[number]) => flows.map((f) => (typeof f === 'string' ? f : isObject(f) ? f[risk] : undefined)).findLast((f): f is string => typeof f === 'string') ?? defaultFlow;
    const hardFiles = own('hardFiles');
    return { enabled: own('enabled'), flow: { routine: flowOf('routine'), elevated: flowOf('elevated') }, issues: own('issues'), softFiles: Math.min(own('softFiles'), hardFiles), hardFiles };
  };
  const mergedTriggers: Record<string, TriggerSpec> = defaultTriggers(labels, defaultFlow);
  const triggerLayer = new Map<string, TriggerLayer>();
  const triggerPath = new Map<string, string>();
  const triggerSources: [string, Layer][] = Object.keys(mergedTriggers).map((name) => [`flow.triggers.${name}`, 'default']);
  const triggerEnabledSources: [string, Layer][] = Object.keys(mergedTriggers).map((name) => [`flow.triggers.${name}.enabled`, 'default']);
  const defaultsSwitched = new Set<string>();
  // The user config's refused triggers of every layer, so one refusal names them all.
  const refusedTriggers: string[] = [];
  for (const { layer, path, at, settings } of found) {
    if (layer === 'default') continue;
    // The project config is another file, read only once the user config's triggers pass.
    if (layer === 'project' && refusedTriggers.length) break;
    const raw = valueAt(settings, ['flow', 'triggers']);
    if (raw === undefined) continue;
    // An owners or repos section is named before its key (at ends in models), so a refusal says which one holds it.
    const key = `${at.slice(0, -'models'.length)}flow.triggers`;
    const res = mergeTriggers(mergedTriggers, raw, layer, key);
    res.errors.push(...defaultTriggerErrors(raw, key, defaultsSwitched));
    const lines = res.errors.map((e) => `${path}: ${e}`);
    if (lines.length && layer === 'project') throw new Refused(lines.join('\n'), 'project');
    refusedTriggers.push(...lines);
    for (const [k, v] of Object.entries(res.triggers)) mergedTriggers[k] = v;
    if (isObject(raw)) {
      for (const name of Object.keys(raw)) {
        if (!Object.hasOwn(mergedTriggers, name)) continue;
        triggerLayer.set(name, layer);
        triggerPath.set(name, path);
        triggerSources.push([`flow.triggers.${name}`, layer]);
        if (isObject(raw[name]) && typeof raw[name]['enabled'] === 'boolean') triggerEnabledSources.push([`flow.triggers.${name}.enabled`, layer]);
      }
    }
  }
  if (refusedTriggers.length) throw new Refused(refusedTriggers.join('\n'), 'user');
  // Every default trigger but build, which ships on, is off until a layer switches it.
  for (const name of DEFAULT_TRIGGERS) if (name !== 'build' && !defaultsSwitched.has(name)) mergedTriggers[name]!.enabled = false;
  for (const [name, spec] of Object.entries(mergedTriggers)) {
    const errs = triggerShapeErrors(spec, `flow.triggers.${name}`);
    if (errs.length) throw new Refused(errs.map((e) => `${triggerPath.get(name) ?? 'cedarloom.json'}: ${e}`).join('\n'), triggerLayer.get(name) === 'project' ? 'project' : 'user');
    // Models come from the user, owner or local config alone: a bad one names the last of them that set it.
    const badModels = spec.models === undefined ? [] : candidateErrors(spec.models, `flow.triggers.${name}.models`, false, undefined, false);
    const from = owners.filter(({ settings }) => valueAt(settings, ['flow', 'triggers', name, 'models']) !== undefined).at(-1);
    if (badModels.length) throw new Refused(badModels.map((e) => `${from?.path ?? 'cedarloom.json'}: ${e}`).join('\n'), 'user');
    // A trigger whose every candidate is skipped stays off: without models, its runs would build on the default ones.
    if (spec.models) {
      const left = served(spec.models, `flow.triggers.${name}.models`, modelServers);
      mergedTriggers[name] = { ...spec, models: left, enabled: spec.enabled && left.length > 0 };
      if (!left.length && from) emptied.push(`${from.path}: ${from.at.slice(0, -'models'.length)}flow.triggers.${name}.models: ${holds}`);
    }
  }
  const flow: Flow = {
    followUps: flowValue(['followUps'], FLOW.followUps, (value, before) => (value > before ? `is looser than ${String(before)} from the layers before it; a project config may only lower it` : null)),
    recheckShare: flowValue(['recheckShare'], FLOW.recheckShare, (value, before) => (value > before ? `is looser than ${String(before)} from the layers before it; a project config may only lower it` : null)),
    gates: Object.fromEntries(RISKS.map((risk) => [risk, Object.fromEntries(GATE_FIELDS.map((field) => [field, flowValue(['gates', risk, field], FLOW.gates[risk][field], (value, before) => looser(risk, field, value, before))]))])) as Flow['gates'],
    points: pointsOf(found),
    default: defaultFlow,
    select: found.filter(({ layer }) => layer !== 'default').reduce<LayeredRule[]>((rules, { layer, settings }) => mergeSelectRules(rules, valueAt(settings, ['flow', 'select']), layer as SelectLayer, (v, at, allowed) => unknownKeys(v, at, allowed, layer === 'project' ? [] : undefined)).rules, []),
    triggers: mergedTriggers,
    batch: batchOf(),
  };
  const given = (user['watch'] as Partial<Watch> | undefined) ?? {};
  const watch: Watch = {
    owners: Object.fromEntries(entries(given.owners ?? {}).map(([login, o]) => {
      const { repos, ...rest } = o as Watched['owners'][string];
      return [login, { ...rest, repos: Object.fromEntries(entries(repos ?? {})) }];
    })) as Watch['owners'],
    repos: Object.fromEntries(entries(given.repos ?? {})) as Watch['repos'],
    paused: given.paused ?? [],
    cleanupTime: given.cleanupTime ?? CLEANUP_TIME,
    logLevel: given.logLevel ?? LOG_LEVEL,
    logDays: given.logDays ?? LOG_DAYS,
  };
  // The repository's limits where repo names it: its watch entry's, else its priority's, each the smaller of that and the project
  // config's, so the file only lowers them. A higher project value is not refused: the bound differs from machine to machine.
  const lowered = repoFile?.settings['limits'] as Partial<Limits> | undefined;
  const limits = repo ? limitsOf(watch, repo, repoFile?.settings['priority'] as Priority | undefined).repo : null;
  for (const key of ['maxWorkers', 'maxOpenPullRequests'] as const) {
    const value = lowered?.[key];
    if (limits && value !== undefined) limits[key] = Math.min(limits[key], value);
  }
  const refused = loosened;
  if (refused.length && repoFile) throw new Refused(refused.map((e) => `${repoFile.path}: ${e}`).join('\n'), 'project');
  const scoring = { sample: lastOf(found, ['scoring', 'sample'], SAMPLE), scorers: lastOf<string[] | null>(found, ['scoring', 'scorers'], null), auto: lastOf(found, ['scoring', 'auto'], false) };
  const bench = { suites: lastOf(found, ['bench', 'suites'], BENCH_DEFAULTS.suites), k: lastOf(found, ['bench', 'k'], BENCH_DEFAULTS.k), maxTokens: lastOf<number | null>(found, ['bench', 'maxTokens'], null), auto: lastOf(found, ['bench', 'auto'], false), retainTrials: lastOf(found, ['bench', 'retainTrials'], BENCH_DEFAULTS.retainTrials) };
  const features = featureDefaults();
  for (const key of Object.keys(FEATURES) as (keyof Features)[]) {
    const on = found.findLast(({ settings }) => typeof (settings['features'] as Partial<Features> | undefined)?.[key] === 'boolean')?.settings['features'] as Features | undefined;
    if (on) features[key] = on[key];
  }
  const monitorSet = user['monitor'] as Partial<Monitor> | undefined;
  const monitor = Object.fromEntries(Object.entries(MONITOR).map(([key, on]) => [key, monitorSet?.[key as keyof Monitor] ?? on])) as Monitor;
  const kaizen = { unusedFenceDays: (user['kaizen'] as { unusedFenceDays?: number } | undefined)?.unusedFenceDays ?? UNUSED_FENCE_DAYS };
  const mode = (found.findLast(({ settings }) => settings['mode'] !== undefined)?.settings['mode'] as string | undefined) ?? 'here';
  const sensitivePaths = [...new Set(found.flatMap(({ settings }) => (settings['sensitivePaths'] as string[] | undefined) ?? []))];
  const ownerPaths = Object.fromEntries(OWNER_KIND_NAMES.map((kind) => [kind, Object.fromEntries((['allow', 'block'] as const).map((list) => [list, [...new Set(found.flatMap(({ settings }) => (settings['ownerPaths'] as Partial<Record<OwnerKind, Partial<Record<'allow' | 'block', string[]>>>> | undefined)?.[kind]?.[list] ?? []))]]))])) as OwnerPaths;
  const generated = [...new Set(found.flatMap(({ settings }) => (settings['generated'] as string[] | undefined) ?? []))];
  const trustedAuthors = [...new Set(found.flatMap(({ settings }) => (settings['trustedAuthors'] as string[] | undefined) ?? []))];
  const reviewBots = {
    logins: [...new Set(found.flatMap(({ settings }) => (settings['reviewBots'] as { logins?: string[] } | undefined)?.logins ?? []))],
    fix: Object.fromEntries(RISKS.map((r) => [r, found.every(({ settings }) => (settings['reviewBots'] as { fix?: Partial<Record<Risk, boolean>> } | undefined)?.fix?.[r] !== false)])) as Record<Risk, boolean>,
  };
  const dispatchWorkflows = [...new Set(found.flatMap(({ settings }) => (settings['dispatchWorkflows'] as string[] | undefined) ?? []))];
  const alerts = { enabled: switched(['alerts', 'enabled'], true), fix: switched(['alerts', 'fix'], false) };
  const gate = { minutes: (found.map(({ settings }) => valueAt(settings, ['gate', 'minutes'])).findLast((v) => v !== undefined) as number | undefined) ?? GATE_MINUTES };
  const resumeOnReply = found.every(({ settings }) => settings['resumeOnReply'] !== false);
  const stacks = found.every(({ settings }) => settings['stacks'] !== false);
  // The layer that decides each key, as it resolves: a switch any layer turns off names the first layer turning it off, merge the
  // last user or local layer turning it on, a list the last layer adding to it, any other key the last layer that sets it (an object
  // with no field set sets nothing); else default.
  const setsField = (value: unknown): boolean => (isObject(value) ? Object.values(value).some(setsField) : value !== undefined);
  const sourceOf = (key: string): Layer => {
    const keys = key.split('.');
    const set = found.filter(({ layer, settings }) => {
      const value = valueAt(settings, keys);
      return layer !== 'default' && (ADDED_UP.includes(key) ? Array.isArray(value) && value.length > 0 : setsField(value));
    });
    const off = OFF_WINS.includes(key) ? set.find(({ settings }) => valueAt(settings, keys) === false) : undefined;
    return (off ?? set.findLast(({ layer }) => key !== 'merge' || layer !== 'project'))?.layer ?? 'default';
  };
  // A limit names the layer whose value holds: the project config where its value lowers it, else the user config where its watch
  // entries change it, else the project config where its priority does, else default.
  const committed = repoFile?.settings['priority'] as Priority | undefined;
  const none = { owners: {}, repos: {} };
  const limitSources = limits && repo ? (['maxWorkers', 'maxOpenPullRequests'] as const).map((key) => {
    const value = lowered?.[key];
    const layer: Layer = value !== undefined && value === limits[key] ? 'project'
      : limitsOf(none, repo, committed).repo[key] !== limitsOf(watch, repo, committed).repo[key] ? 'user'
      : limitsOf(none, repo, committed).repo[key] !== limitsOf(none, repo).repo[key] ? 'project' : 'default';
    return [`limits.${key}`, layer];
  }) : [];
  // needsHuman: the user config's top-level level, which overrides every repository's; else, where repo names it, its watch entry's, which
  // a stricter built-in level of the project config replaces. Its source names the user config wherever the top level sets it; else the
  // project config where its level is stricter than the watch entry's, else the user config where the entry's level differs from the
  // default, else default.
  const asked = repoFile?.settings['needsHuman'] as Level | undefined;
  const top = user['needsHuman'] as string | undefined;
  const own = repo ? needsHumanOf(watch, repo) : null;
  const level = top ?? (own !== null && asked !== undefined && (REPO_LEVELS as readonly string[]).includes(own) && rankOf(asked) < rankOf(own as Level) ? asked : own);
  const askSource: [string, Layer][] = top !== undefined ? [['needsHuman', 'user']] : own !== null ? [['needsHuman', level !== own ? 'project' : own !== needsHumanOf(none, repo ?? '') ? 'user' : 'default']] : [];
  // What each action does without the owner: the level's table, the user config's actions over it, each watch entry's over those, and
  // the project config's needsHuman (where the top level sets none) and actions, which only move a cell toward ask.
  type Layered = NonNullable<Parameters<typeof answersOf>[2][number]>;
  const answers = answersOf(top ?? own ?? 'always', (user['levels'] ?? {}) as Parameters<typeof answersOf>[1], [user['actions'] as Layered, ...(repo ? actionsOf(watch, repo) as Layered[] : [])],
    { ...(top === undefined && asked !== undefined ? { needsHuman: asked } : {}), ...(repoFile?.settings['actions'] === undefined ? {} : { actions: repoFile.settings['actions'] as Layered }) });
  // Each scoped action's lists: the named level's table, the user config's actions, each watch entry's and the project config's block lists.
  const levelName = top ?? own ?? 'always';
  const scopeLayers = [((user['levels'] ?? {}) as Record<string, Layered>)[levelName], user['actions'] as Layered, ...(repo ? actionsOf(watch, repo) as Layered[] : []), repoFile?.settings['actions'] as Layered | undefined];
  const scopes = Object.fromEntries(SCOPED.map((a) => [a, a === 'dependencies' || a === 'plans' ? scopeOf(a, scopeLayers) : everywhere(user, a, scopeOf(a, scopeLayers))])) as Record<Scoped, ActionScope>;
  const defaultSession = (user['session'] as string | undefined) ?? 'plain';
  const session = repo ? sessionOf(watch, repo, defaultSession) : defaultSession;
  const sessionSource: [string, Layer][] = repo && session !== defaultSession ? [['session', 'user']] : [];
  const sources = Object.fromEntries([...SOURCE_KEYS.map((key) => [key, sourceOf(key)]), ...limitSources, ...askSource, ...sessionSource, ...triggerSources, ...triggerEnabledSources]);
  const daysKept = (found.findLast(({ settings }) => settings['daysKept'] !== undefined)?.settings['daysKept'] as number | undefined) ?? DAYS_KEPT;
  const providers = Object.fromEntries(HOSTED.map((c) => [c, (found.findLast(({ settings }) => isObject(settings['providers']) && settings['providers'][c] !== undefined)?.settings['providers'] as Record<Hosted, string> | undefined)?.[c] ?? 'github'])) as Record<Hosted, string>;
  return {
    defaultSession,
    result: {
      files,
    sources,
    ignored: repoFile?.ignored ?? [],
    errors: [...keptStricter, ...found.flatMap(({ path, at, settings }) => (isObject(settings['features']) && Object.hasOwn(settings['features'], 'improve') ? [`${path}: ${at.replace(/models$/, '')}features.improve: no such key, ignored; the kaizen skill's switch is features.kaizen`] : [])), ...emptied],
    skipped,
    agents,
    grades,
    models: { ...models, review: reviewLevels.critical } as Resolved['models'],
    verifier: candidate(verifier),
    features,
    monitor,
    kaizen,
    mode,
    merge,
    reviewSpecs: lastOf(found, ['reviewSpecs'], ''),
    reviewFindings: lastOf<ReviewFindings | null>(found, ['reviewFindings'], null),
    decisions: { target: lastOf<DecisionTarget>(found, ['decisions', 'target'], 'off') },
    sensitivePaths,
    ownerPaths,
    generated,
    trustedAuthors,
    reviewBots,
    dispatchWorkflows,
    flow,
    providers,
    issueMap: Object.fromEntries(entries((found.findLast(({ settings }) => setsField(valueAt(settings, ['providers', 'issueMap'])))?.settings['providers'] as { issueMap: Record<string, TrackerEntry> } | undefined)?.issueMap ?? {}).map(([key, entry]) => [key, { issues: (entry as TrackerEntry).issues, repo: (entry as TrackerEntry).repo }])) as Record<string, TrackerEntry>,
    experimental: HOSTED.filter((c) => status(c, providers[c]).experimental),
    alerts,
    gate,
    daysKept,
    pluginAgent: (user['pluginAgent'] as string | undefined) ?? 'claude',
    accounts: Object.fromEntries(AGENTS.map((agent) => {
      const set = (user['accounts'] as AccountsConfig | undefined)?.[agent];
      const configured = set === undefined ? undefined : ({ [agent]: set } as AccountsConfig);
      return [agent, { provider: pickAccountsProvider(agent, configured, env['PATH'] ?? ''), layer: set === undefined ? 'default' : 'user' }];
    })) as Resolved['accounts'],
    usage: { lines: Object.fromEntries(AGENTS.map((agent) => {
      const set = (user['usage'] as { lines?: Record<string, Partial<typeof USAGE_LINES>> } | undefined)?.lines?.[agent];
      return [agent, { fiveHour: set?.fiveHour ?? USAGE_LINES.fiveHour, weekly: set?.weekly ?? USAGE_LINES.weekly, layer: set?.fiveHour !== undefined || set?.weekly !== undefined ? 'user' : 'default' }];
    })) as Resolved['usage']['lines'] },
    caps: { ...Object.fromEntries(METRICS.map((m) => [m, (user['caps'] as Partial<Record<Metric, boolean>> | undefined)?.[m] ?? CAPS[m]])), waits: (user['caps'] as { waits?: number | false } | undefined)?.waits ?? WAIT_HOURS, progress: (user['caps'] as { progress?: boolean } | undefined)?.progress ?? true } as Resolved['caps'],
    maxWorkers: (user['maxWorkers'] as number | 'auto' | undefined) ?? 'auto',
    maxOpenPullRequests: (user['maxOpenPullRequests'] as number | undefined) ?? HOST_OPEN,
    maxNeedsOwner: (user['maxNeedsOwner'] as number | undefined) ?? NEEDS_OWNER_MAX,
    mergeHours: (user['mergeHours'] as string | undefined) ?? MERGE_HOURS,
    workerPermissionMode: (user['workerPermissionMode'] as string | undefined) ?? 'auto',
    workers: { tokens: Object.fromEntries(entries((user['workers'] as { tokens?: Record<string, TokenSource> } | undefined)?.tokens ?? {})) as Record<string, TokenSource>, ...Object.fromEntries(SECRETS.map((key) => [key, (user['workers'] as Record<string, Secret> | undefined)?.[key] ?? null])) as Record<typeof SECRETS[number], Secret | null> },
    session,
    sandbox: (user['sandbox'] as string | undefined) ?? 'none',
    sandboxDomains: (user['sandboxDomains'] as string[] | undefined) ?? [],
    sandboxNetwork: (user['sandboxNetwork'] as string | undefined) ?? null,
    terminalCommand: (user['terminalCommand'] as string[] | undefined) ?? null,
    containerEngine: (user['containerEngine'] as string | undefined) ?? null,
    modelServers,
    worktreesBesideClone: user['worktreesBesideClone'] === true,
    scheduleHours: (user['scheduleHours'] as number | undefined) ?? SCHEDULE_HOURS,
    sessionHours: (user['sessionHours'] as number | undefined) ?? SESSION_HOURS,
    app: Object.fromEntries(APP_KEYS.map((key) => [key, (user['app'] as Partial<AppThresholds> | undefined)?.[key] ?? APP_THRESHOLDS[key]])) as AppThresholds,
    resumeOnReply,
    stacks,
    labels,
    priority: (repoFile?.settings['priority'] as Priority | undefined) ?? null,
    needsHuman: level,
    answers,
    passes: Object.fromEntries(GUARDED.map((a) => [a, answers[a].critical !== 'ask' && passesEverywhere(user, a)])) as Record<Guarded, boolean>,
    scopes,
    readyAt: Object.fromEntries(RISKS.map((r) => [r, [answers.ready[r], ...contextsOf(user).map(([level, layers]) => mergedRow(level, (user['levels'] ?? {}) as Record<string, Overrides>, layers.map(([, l]) => l), 'ready')[r])].reduce(stricter)])) as Record<Risk, Answer>,
    extensions: (repoFile?.settings['extensions'] as string[] | undefined) ?? [],
    scoring,
    bench,
    limits,
    watch,
    },
  };
}

const modelOf = (c: Candidate) => [c.model, c.effort].filter(Boolean).join(' ');

// What modelLine() and configFacts() read of a resolved config.
export type Facts = Pick<Resolved, 'grades' | 'models' | 'verifier' | 'features' | 'trustedAuthors' | 'reviewBots' | 'needsHuman' | 'answers' | 'passes' | 'flow'> & { accounts?: Resolved['accounts'] };

// Extracts the per-agent accounts provider map from a resolved config's accounts section.
export const accountsMap = (accounts?: Resolved['accounts']): AccountsConfig | undefined =>
  accounts ? Object.fromEntries(AGENTS.map((a) => [a, accounts[a].provider])) as AccountsConfig : undefined;

// The SessionStart hook's model line for a session on agent: each role's model there, else the agent's default model, and each
// reviewer as pickReviewer() picks it there, each agent's usage read once by read for all reviewers. A read that gives null has no
// reading of those agents: a pick that needs one names the reviewer's candidates, picked by usage room at review time.
export function modelLine(result: Omit<Facts, 'trustedAuthors' | 'reviewBots' | 'flow'>, agent: Agent, read: (agents: Agent[]) => AgentUsage[] | null = (agents) => readAccounts(agents, accountsMap(result.accounts)), routes: Routes = openRoutes): string {
  const fallback = defaultModel(agent);
  // The routes of every open model of the grade table, found in one search for all roles at their first use.
  let found: Record<string, string | null> | undefined;
  const routed: Routes = () => (found ??= routes([...new Set(GRADES.flatMap((g) => (result.grades.opencode?.[g] ?? []).map((r) => r.model)))]));
  // A role's model on agent, without reading usage: a grade's first row there (rowsOn), else a list's first candidate there.
  const onAgent = (r: Role) => {
    const [c] = r.grade === undefined ? r.candidates.filter((c) => c.agent === agent) : rowsOn(result.grades, agent, r.grade, routed).map((c) => (r.effort ? withEffort(c, r.effort.low) : c));
    return c ? modelOf(c) : fallback;
  };
  const readings = new Map<string, AgentUsage>();
  let unread = false;
  const once = (agents: Agent[]) => {
    const got = read(agents.filter((h) => !readings.has(h)));
    if (!got) {
      unread = true;
      return agents.map((h): AgentUsage => ({ agent: h, reader: 'none', state: 'unknown', why: 'not read' }));
    }
    for (const h of got) readings.set(h.agent, h);
    return agents.map((h) => readings.get(h) as AgentUsage);
  };
  const runs = (r: Reviewer) => {
    if (!('candidates' in r)) return commandLabel(r);
    unread = false;
    const c = pickReviewer(r, agent, result.grades, once, process.env, routed);
    if (c === null) return `${r.grade ? `${r.grade}: ` : ''}${r.candidates.map(described).join(' or ')} ${SANDBOXED_REVIEW}`;
    if (unread) return `${r.grade}: ${r.candidates.map(described).join(' or ')}, picked by usage room at review time`;
    return c ? described(c) : `review agent ${fallback}`;
  };
  const verifier = agent === 'claude' ? modelOf(result.verifier) : fallback;
  // Kept short, as it loads in every session.
  const levels = RISKS.map((r) => onAgent(result.models.levels.build[r]));
  const build = new Set(levels).size === 1 ? levels[0] : levels[0] === levels[1] ? `routine and elevated ${levels[0]}, critical ${levels[2]}` : `routine ${levels[0]}, elevated ${levels[1]}, critical ${levels[2]}`;
  return `CedarLoom model roles: build ${build} (a session CedarLoom starts; yours runs on your model), reviewers ${result.models.review.map(runs).join('; ') || 'none'} (each reviews: one on a model of this agent or as review agent in a review subagent; the others by their run lines, all in one review.mts run), verifier ${verifier} (verify, and the recheck when critical), light ${onAgent(result.models.light)} (research). Critical work runs this agent's reviewers and the verifier at effort high, or their own when higher.`;
}

// The active skills shipped in this plugin folder; away stays out while features.away is off.
function activeSkills(features: Pick<Features, 'away'>): string[] {
  try {
    return readdirSync(SKILLS_DIR, { withFileTypes: true })
      .filter((e) => e.isDirectory() && (e.name !== 'away' || features.away))
      .map((e) => e.name)
      .sort((a, b) => a.localeCompare(b));
  } catch (error) {
    if (codeOf(error) === 'ENOENT') return [];
    throw error;
  }
}

// The capabilities payload for cedarloom capabilities --json: active plugin version, features, providers, active skills, and the
// GitHub host its links lead to.
function capabilitiesOf(result: Pick<Resolved, 'features' | 'providers'>) {
  return {
    active: true as const,
    version: PLUGIN_VERSION,
    features: result.features,
    providers: result.providers,
    skills: activeSkills(result.features),
    githubHost: githubHost(),
  };
}

// The SessionStart active capability line emitted across all agents so external skills can detect CedarLoom.
function activeLine(result: Pick<Resolved, 'features' | 'providers'>): string {
  const on = Object.entries(result.features).filter(([, enabled]) => enabled).map(([key]) => key);
  return `CedarLoom: active (v${PLUGIN_VERSION}; skills: ${activeSkills(result.features).join(', ') || 'none'}; tracker: ${result.providers.issues}; features: ${on.join(', ') || 'none'})`;
}

// Claude Code sources CLAUDE_ENV_FILE before each shell command; returns a warning message on failure so the hook stays non-blocking.
function writeClaudeEnv(env: Env): string | undefined {
  const file = env['CLAUDE_ENV_FILE'];
  if (!file) return undefined;
  let fd: number | undefined;
  try {
    fd = openSync(file, constants.O_WRONLY | constants.O_APPEND | constants.O_CREAT | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0), 0o600);
    if (!fstatSync(fd).isFile()) return `CedarLoom config: could not write CLAUDE_ENV_FILE: ${shown(file)} is not a regular file`;
    writeFileSync(fd, 'export CEDARLOOM_ACTIVE=1\n', 'utf8');
    return undefined;
  } catch (error) {
    return `CedarLoom config: could not write CLAUDE_ENV_FILE: ${(error as Error).message}`;
  } finally {
    if (fd !== undefined) closeSync(fd);
  }
}

// The gates of each risk class by their names in flow.gates, as the workflow skill reads them: for a session and in a worker's brief.
export const gatesLine = ({ gates }: Flow) => `CedarLoom gates: ${RISKS.map((r) => {
  const { review, fixRounds, recheck, spec, securityReview } = gates[r];
  return `${r} review ${review}, fixRounds ${fixRounds}, recheck ${recheck}${spec ? ', spec' : ''}${securityReview ? ', securityReview' : ''}`;
}).join('; ')}.`;

// What a worker may decide in place of asking at each needsHuman level (docs/watcher/config.md#needs-human), the one place a brief takes it from.
const OWNER_STEPS = 'A critical-risk task, and a question on security, data, money, publishing, access or a gate, still goes in `question`.';
const ASK_RULES: Record<NeedsHuman, string> = {
  always: 'a question goes in `question`.',
  elevated: `a question about reading the issue's text (a done check's path or wording, the scope a done check settles) that has a reversible recommendation is not asked: build that reading and write it as \`default\` in the result file. ${OWNER_STEPS}`,
  critical: `as elevated, and a reversible product choice with a recommendation is taken the same way, as \`default\`. ${OWNER_STEPS}`,
  never: 'ask nothing: build your recommendation, else the safest reversible choice, and write it as `default` in the result file. Only work the owner alone can do (secrets, settings, removals while actions.removals asks, files the guard keeps from you) goes in `question`.',
};

// The config facts of a watcher's worker brief for a worker on agent (watch.mts brief, ready.mts workerBrief): the model line, the gates line, each
// reviewer with its run line where it has one, trustedAuthors and the needsHuman level with what it lets the worker decide, so the
// worker reads no config for them. usage: the reading the watcher's poll took for the start; it reads none of its own, so a reviewer
// pick needing an agent the reading lacks is left open.
export function configFacts(result: Facts, agent: Agent, usage: Usage): string {
  const read = (agents: Agent[]) => {
    const got = agents.map((h) => (usage.state === 'on' ? usage.agents.find((u) => u.agent === h) : undefined));
    return got.every((u) => u !== undefined) ? got : null;
  };
  const reviewer = (r: Reviewer) => ('candidates' in r
    ? `${r.grade ? `${r.grade}: ` : ''}${r.candidates.map((c) => `${described(c)} ${c.run && c.agent !== agent ? `by run line \`${c.run.join(' ')}\`` : 'as review agent'}`).join(' or ')}`
    : `${commandLabel(r)} by run line \`${r.run}\``);
  return [
    'Config facts, from the user config and the default branch\'s `cedarloom.json`; `node <workflow skill folder>/../../hooks/config.mts . --get <key>` prints any other value:',
    `- ${modelLine(result, agent, read)}`,
    `- ${gatesLine(result.flow)}`,
    ...result.models.review.map((r) => `- Reviewer ${reviewer(r)}`),
    `- trustedAuthors: ${result.trustedAuthors.join(', ') || 'none'}`,
    `- reviewBots: ${result.reviewBots.logins.join(', ') || 'none'}; follow-ups fix their findings at ${RISKS.filter((r) => result.reviewBots.fix[r]).join(', ') || 'no risk class'}`,
    `- needsHuman: ${result.needsHuman ?? 'always'}: ${ASK_RULES[levelFor(result.answers, 'questions')]}`,
    `- actions.removals: ${result.passes.removals ? 'on: the guard lets you remove an issue or a Done when item without the consent label; first comment on the issue what you remove and why.' : 'off: a removal of an issue or a Done when item is the owner\'s.'}`,
  ].join('\n');
}

type Warning = { shown: string; layer: FileLayer };
// A warning's file text, cut short: a project config is the repository's text, so only the user sees it, never the model.
const cut = (text: string) => (text.length > 300 ? `${text.slice(0, 300)}...` : text);
const ignoredLine = (result: Resolved) => `CedarLoom config: ${result.files.project}: keys this plugin version does not know, ignored: ${cut(result.ignored.join(', '))}. A newer version's setting needs a plugin update; remove a stale key.`;

// The config of project for a hook: a refused user config or project config does not fail a session, it is left out with a
// warning and the other layers apply.
function leftOut(project: string, env: Env = process.env): { result: Resolved; warnings: Warning[] } {
  const skip = { skipUser: false, skipProject: false };
  const warnings: Warning[] = [];
  for (;;) {
    try {
      return { result: resolveConfig({ project, env, ...skip }), warnings };
    } catch (error) {
      const key = error instanceof Refused && error.file ? (error.file === 'user' ? 'skipUser' : 'skipProject') : undefined;
      if (!key || skip[key]) throw error;
      skip[key] = true;
      // The first error (cut).
      const first = ((error as Refused).message.split('\n')[0] ?? '').trim();
      warnings.push({ shown: `CedarLoom config: left out ${cut(first)}. Fix that file; the other config layers apply.`, layer: (error as Refused).file as FileLayer });
    }
  }
}

// The owner's labels by role, folded (packages/shared/src/fold.mts): each name the defaults, the user config or any of its owners and repos sections give the
// role, so a session cannot add one in any repository whatever folder it runs in.
// model, effort and vendor hold prefixes: any label <prefix>:<value> is the owner's (overrideLabel). risk holds prefixes too: a label
// <prefix>:<class> sets a task's risk class (riskLabel), so a session may add only <prefix>:critical, which lowers nothing, and remove none.
// ready holds the ready label, which a session adds only where actions.ready passes it (not an owner's label).
export type OwnerLabels = Record<'removalOk' | 'planAccepted' | 'uncapped' | 'ready' | 'model' | 'effort' | 'vendor' | 'risk', string[]>;
export const overrideLabel = (o: Pick<OwnerLabels, 'model' | 'effort' | 'vendor'>, name: string) => [...o.model, ...o.effort, ...o.vendor].some((prefix) => fold(name).startsWith(`${prefix}:`));
export const riskLabel = (o: OwnerLabels, name: string) => o.risk.some((prefix) => fold(name).startsWith(`${prefix}:`));
// The classes an issue's risk labels (<prefix>:<class>) name, as indexes of RISKS.
const riskIndexes = (o: OwnerLabels | null, labels: string[]) => labels.flatMap((l) => (o?.risk ?? []).map((p) => (fold(l).startsWith(`${p}:`) ? RISKS.indexOf(fold(l).slice(p.length + 1) as Risk) : -1))).filter((i) => i >= 0);
// The class the guard judges a ready label at: the highest risk label, raised to the class the issue's Risk line names where a label gives less, critical without a risk label or where the owner's labels are unread. The
// watcher's class is the Risk line's (elevated without one) over which a risk label counts, a lower one only where the watcher's login
// added it, as the guard cannot see who did: so the guard never judges an issue lower than the watcher runs it.
export const readyClass = (o: OwnerLabels | null, labels: string[], body: string): Risk => {
  const found = riskIndexes(o, labels);
  return found.length ? RISKS[Math.max(...found, RISKS.indexOf(issueRisk(body)))]! : 'critical';
};
// Whether a session may not add a label, its name folded.
export const ownerOnlyLabel = (o: OwnerLabels, name: string) =>
  [...o.removalOk, ...o.planAccepted, ...o.uncapped].includes(name) || overrideLabel(o, name) || (riskLabel(o, name) && !o.risk.some((prefix) => name === `${prefix}:critical`));
function ownersOf(env: Env): OwnerLabels {
  type Sections = Record<string, { labels?: Partial<Labels> } | undefined>;
  const doc = (readJson(userFile(env)) ?? {}) as { labels?: Partial<Labels>; owners?: Sections; repos?: Sections };
  const sections = [doc.labels, ...[...Object.values(doc.owners ?? {}), ...Object.values(doc.repos ?? {})].map((entry) => entry?.labels)];
  const names = (role: keyof OwnerLabels) => [...new Set([LABELS[role], ...sections.map((l) => l?.[role])].filter((n) => typeof n === 'string').map(fold))];
  // The hook reads the user file only, so it guards the yielded vendor name too, whichever layer makes the vendor role yield.
  return { removalOk: names('removalOk'), planAccepted: names('planAccepted'), uncapped: names('uncapped'), ready: names('ready'), model: names('model'), effort: names('effort'), vendor: [...names('vendor'), VENDOR_YIELDS], risk: names('risk') };
}

// The removalOk label name for repo alone (user and local layers, never project config), in lower case, or null if the user config is refused.
export function removalOkFor(repo: string, env: Env = process.env): string | null {
  try {
    return resolveConfig({ project: '.', repo, skipProject: true, env }).labels.removalOk.toLowerCase();
  } catch {
    return null;
  }
}

// The features, the monitor's switches, mode, dispatchWorkflows, whether each guarded action passes (passes) and the owner's labels a hook
// in project reads before anything else. A refused file is left out, as for the SessionStart hook, which warns of it; a config that
// cannot be resolved at all gives the defaults, no workflow, no passed action and the error. owners is null where the user config is
// left out or not read, as its names are then unknown: the guard counts every label as the owner's.
export function hookSettings(project = '.', env: Env = process.env): { features: Features; monitor: Monitor; mode: string; dispatchWorkflows: string[]; passes: (action: Guarded, thing?: string | null) => boolean; ready: (thing: Thing, risk: Risk) => { answer: Answer; level: NeedsHuman }; owners: OwnerLabels | null; error?: string } {
  try {
    const { result: { features, monitor, mode, dispatchWorkflows }, warnings } = leftOut(project, env);
    const user = warnings.some((w) => w.layer === 'user');
    let read: Pick<Resolved, 'passes' | 'scopes' | 'readyAt'> | undefined;
    // thing: the workflow or key a call names, undefined where it names none; null reads the action's row alone. A key is matched as
    // its setting's path, below a repos.<owner/repo> or owners.<login> section; a key that names a whole section names no setting.
    const passes = (action: Guarded, thing?: string | null) => {
      read ??= passesIn(project, env);
      const named = action === 'configEdits' && typeof thing === 'string' ? settingPath(thing.split('.')).join('.') || undefined : thing;
      if (!read.passes[action]) return false;
      if (named === null || !(action in MATCH_FIELDS)) return true;
      // A release call names a tag: one field of the row's things, as a release pull request has the others.
      return inScope(read.scopes[action as Scoped], action === 'release' && typeof named === 'string' ? { tag: named } : named, action === 'configEdits');
    };
    // The ready label's answer for an issue's repository and labels at its class; the user config left out asks.
    const ready = (thing: Thing, risk: Risk) => {
      read ??= passesIn(project, env);
      return { answer: user || !inScope(read.scopes.ready, thing) ? 'ask' : read.readyAt[risk], level: rowLevel(read.readyAt) };
    };
    return { features, monitor, mode, dispatchWorkflows, passes: (action, thing) => !user && passes(action, thing), ready, owners: user ? null : ownersOf(env) };
  } catch (error) {
    return { features: featureDefaults(), monitor: { ...MONITOR }, mode: 'here', dispatchWorkflows: [], passes: () => false, ready: () => ({ answer: 'ask', level: 'always' }), owners: null, error: error instanceof Error ? error.message : String(error) };
  }
}
// Which guarded actions a session in project may take without the owner (GUARDED). The guard cannot tell which repository a call
// reaches (gh reads GH_REPO, the set default, a cd, a node id), so an action passes only where the user config's top level and every
// watch entry (owners and repositories) answer other than ask at critical, each with project's project config, which only tightens, and
// a scoped action's thing only where every context's lists pass it (Resolved.scopes). A target repository's own committed config is not
// read. A config that cannot be read asks.
function passesIn(project: string, env: Env): Pick<Resolved, 'passes' | 'scopes' | 'readyAt'> {
  try {
    const { passes, scopes, readyAt } = resolveConfig({ project, env });
    return { passes, scopes, readyAt };
  } catch {
    return { passes: Object.fromEntries(GUARDED.map((a) => [a, false])) as Record<Guarded, boolean>, readyAt: Object.fromEntries(RISKS.map((r) => [r, 'ask'])) as Record<Risk, Answer>, scopes: Object.fromEntries(SCOPED.map((a): [Scoped, ActionScope] => [a, { allow: [], block: [] }])) as Record<Scoped, ActionScope> };
  }
}

// VENDOR_MODEL excluding LOW suffixes (minimal, low, ignoring case), as modelOnAgent checks Antigravity models and OpenCode efforts.
const VENDOR_MODEL_NOT_LOW = `^(?!(?:.*-)?(?:[Mm][Ii][Nn][Ii][Mm][Aa][Ll]|[Ll][Oo][Ww])$)${VENDOR_MODEL.source.slice(1)}`;

// Known models, valid effort levels and accepted name patterns per supported agent, as modelOnAgent checks them.
// For codex and antigravity, models takes the agent's live list when already read and non-empty (excluding low-effort antigravity
// slugs), else the default grades' models from models.json.
type AgentModels = { models: string[]; efforts: string[] | null; modelPattern?: string; effortPattern?: string };
function agentModelsOf(defaults: Grades, lists?: Map<Agent, string[] | undefined>): Record<Agent, AgentModels> {
  const gradeModels = (a: 'codex' | 'antigravity') => [...new Set(GRADES.flatMap((g) => rowsOf(defaults, a, g).map((r) => r.model)))];
  const listed = (a: 'codex' | 'antigravity', keep: (m: string) => boolean = () => true) => {
    const found = lists?.get(a)?.filter(keep);
    return found?.length ? [...new Set(found)] : gradeModels(a);
  };
  return {
    claude: { models: [...MODELS], efforts: [...EFFORTS] },
    codex: { models: listed('codex'), efforts: [...CODEX_EFFORTS], modelPattern: VENDOR_MODEL.source },
    antigravity: { models: listed('antigravity', (m) => !LOW.test(m)), efforts: [], modelPattern: VENDOR_MODEL_NOT_LOW },
    opencode: { models: [], efforts: null, modelPattern: OPENCODE_MODEL.source, effortPattern: VENDOR_MODEL_NOT_LOW },
  };
}

// The --json object of a resolved config.
function printedOf(result: Resolved, repo: string | undefined, lists?: Map<Agent, string[] | undefined>) {
  const instructions = instructionLayers(result.features, process.env, repo);
  // featureDetails: each feature's config key (null when only its parts switch), value, default, the layer that set it, whether it
  // calls a model, the scopes it may be set in, any project-layer direction rule, and its parts (the automatic runs under it).
  type Scope = Exclude<Layer, 'default'>;
  type ProjectRule = 'on-only' | 'off-only' | null;
  const USER_SCOPE: Scope[] = ['user'];
  const OWNER_SCOPES: Scope[] = ['user', 'owner', 'local'];
  const ALL_SCOPES: Scope[] = ['user', 'owner', 'local', 'project'];
  const partOf = (key: string, scopes: Scope[], project: ProjectRule) => ({
    key,
    value: key.split('.').reduce<unknown>((o, k) => (isObject(o) ? o[k] : undefined), result) === true,
    default: false,
    layer: result.sources[key] ?? 'default',
    model: true,
    scopes,
    project,
    offWins: OFF_WINS.includes(key),
  });
  const scheduleParts = (['maintain', 'backlog', 'maintain-merges', 'backlog-merges'] as const).map((name) => ({
    key: `flow.triggers.${name}.enabled`,
    value: result.flow.triggers[name]?.enabled === true,
    default: false,
    layer: result.sources[`flow.triggers.${name}.enabled`] ?? 'default',
    model: true,
    scopes: ALL_SCOPES,
    project: 'off-only' as ProjectRule,
    offWins: false,
  }));
  const featureDetails = {
    ...Object.fromEntries(Object.entries(FEATURES).map(([key, f]) => {
      const scopes = 'userOnly' in f ? USER_SCOPE : f.model ? OWNER_SCOPES : ALL_SCOPES;
      const project: ProjectRule = f.model || 'userOnly' in f ? null : 'on-only';
      return [key, { key: `features.${key}`, value: result.features[key as keyof Features], default: f.default, layer: result.sources[`features.${key}`], model: f.model, scopes, project, offWins: false, parts: ('parts' in f ? f.parts : []).map((p) => partOf(p, USER_SCOPE, null)) }];
    })),
    alerts: {
      key: 'alerts.enabled',
      value: result.alerts.enabled,
      default: true,
      layer: result.sources['alerts.enabled'],
      model: false,
      scopes: ALL_SCOPES,
      project: 'off-only' as ProjectRule,
      offWins: true,
      parts: [partOf('alerts.fix', ALL_SCOPES, 'off-only')],
    },
    monitor: {
      key: 'monitor.scripts',
      value: result.monitor.scripts,
      default: true,
      layer: result.sources['monitor.scripts'],
      model: false,
      scopes: USER_SCOPE,
      project: null as ProjectRule,
      offWins: false,
      parts: [partOf('monitor.analyze', USER_SCOPE, null)],
    },
    schedules: {
      key: null,
      value: scheduleParts.some((p) => p.value),
      default: false,
      layer: 'default' as Layer,
      model: false,
      scopes: [] as Scope[],
      project: null as ProjectRule,
      offWins: false,
      parts: scheduleParts,
    },
  };
  // A credential's command shows its program alone: its arguments stay out, as in the text.
  const shownSecret = (source: Secret | null) => (source && 'command' in source ? { command: source.command[0] ?? '' } : source);
  const shownSource = (source: TokenSource | null) => (source && 'app' in source ? { app: { client: source.app.client, key: shownSecret(source.app.key) } } : shownSecret(source));
  const workers = { ...result.workers, tokens: Object.fromEntries(Object.entries(result.workers.tokens).map(([name, source]) => [name, shownSource(source)])), ...Object.fromEntries(SECRETS.map((key) => [key, shownSecret(result.workers[key])])) };
  const defaults = (readJson(DEFAULTS) as { grades: Grades }).grades;
  // repo: the owner/repo of the local layer, which cedarloom config set --scope local writes.
  return { ...result, workers, featureDetails, agentModels: agentModelsOf(defaults, lists), instructions, repo: repo ?? null };
}

// --repos: the config of each repository stdin names, with the cedarloom.json text of its default branch (null without one), as
// --repository - --repo <owner/repo> --json gives it one at a time, or { error } with the refusal.
function printRepos(usage: string, alone: boolean) {
  if (!alone) throw new Refused(`--repos: takes no other argument\n${usage}`);
  let input: unknown;
  try { input = JSON.parse(readFileSync(0, 'utf8')); } catch (error) { throw new Refused(`--repos: stdin is no JSON: ${(error as Error).message}\n${usage}`); }
  if (!isObject(input) || !Object.entries(input).every(([name, text]) => REPO_NAME.test(name) && (text === null || typeof text === 'string'))) throw new Refused(`--repos: stdin must be an object of owner/repo keys, each the text of its cedarloom.json or null\n${usage}`);
  const printed = Object.fromEntries(Object.entries(input).map(([repo, text]) => {
    try {
      const result = resolveConfig({ project: null, repo, ...(text === null ? {} : { repository: '-', text: text as string }) });
      for (const e of result.errors) console.error(`error: ${repo}: ${e}`);
      return [repo, printedOf(result, repo)];
    } catch (error) {
      if (!(error instanceof Refused)) throw error;
      return [repo, { error: error.message }];
    }
  }));
  console.log(JSON.stringify(printed));
}

function main() {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: { repository: { type: 'string' }, repo: { type: 'string' }, repos: { type: 'boolean' }, schema: { type: 'boolean' }, capabilities: { type: 'boolean' }, json: { type: 'boolean' }, get: { type: 'string' }, hook: { type: 'boolean' }, models: { type: 'boolean' }, agent: { type: 'string', default: 'claude' } },
  });
  const { repository, repo, repos, schema, capabilities, json, get, hook, models, agent: name } = values;
  const usage = 'usage: node config.mts [<project path> | [--repository <file>] [--repo <owner/repo>]] [--models] [--json | --get <key>] | node config.mts --repos | node config.mts --schema | node config.mts [<project path>] --capabilities | node config.mts [<project path>] --hook [--agent claude|codex|antigravity|opencode]\n<key>: a dotted path into the --json object, such as trustedAuthors or labels.ready\n--models: ask the CLI of each other agent for its model list and refuse a model it does not list (slow; config show and doctor pass it)\n--repos: stdin holds { "<owner/repo>": <its cedarloom.json text or null> }';
  if (schema) {
    if (process.argv.length > 3) throw new Refused(`--schema: takes no other argument\n${usage}`);
    return console.log(JSON.stringify(configSchema(), null, 2));
  }
  if (repos) return printRepos(usage, !positionals.length && repository === undefined && repo === undefined && !capabilities && !json && get === undefined && !hook && !models && name === 'claude');
  if (positionals.length > 1 || ((repository !== undefined || repo !== undefined) && positionals.length) || (json && get !== undefined) || (hook && (repository !== undefined || repo !== undefined || capabilities || json || get !== undefined || models)) || (capabilities && (repository !== undefined || repo !== undefined || json || get !== undefined || models)) || !AGENTS.includes(name as Agent) || (!hook && name !== 'claude')) throw new Refused(usage);
  if (repo !== undefined && !REPO_NAME.test(repo)) throw new Refused(`--repo: must name a repository as owner/repo\n${usage}`);
  const project = positionals[0] ?? null;
  if (capabilities) {
    const result = resolveConfig({ project: project ?? '.', env: process.env, listAgents: false });
    for (const e of result.errors) console.error(`error: ${e}`);
    return console.log(JSON.stringify(capabilitiesOf(result), null, 2));
  }
  // The repository: --repo, else the project folder's origin, so needsHuman and limits show for the folder config show runs in.
  const lookup = { project, repository, repo: repo ?? (project && !hook ? originRepo(project) : undefined) };
  const lists = new Map<Agent, string[] | undefined>();
  const { result, warnings, defaultSession } = hook ? { ...leftOut(lookup.project ?? '.', process.env), defaultSession: 'plain' } : { ...resolveFull({ ...lookup, listAgents: models === true, lists }), warnings: [] };
  if (hook) {
    // Claude Code shows systemMessage to the user as a warning, not as a hook failure.
    const envWarning = name === 'claude' ? writeClaudeEnv(process.env) : undefined;
    const roles = modelLine(result, name as Agent);
    // The agent notes: what differs per agent, which the shared rules, skills and agents leave out.
    const notes = readFileSync(fileURLToPath(new URL(`../../hosts/src/agent/${name}-notes.md`, import.meta.url)), 'utf8').trim();
    const additionalContext = [...warnings.map(({ layer }) => `CedarLoom config: the ${layer} config was refused and left out.`), activeLine(result), roles, gatesLine(result.flow), notes].join('\n');
    const messages = [...warnings.map(({ shown }) => shown), ...(envWarning ? [envWarning] : []), ...result.errors.map((e) => `CedarLoom config: ${e}`), ...(result.ignored.length ? [ignoredLine(result)] : [])];
    return console.log(JSON.stringify({ ...(messages.length ? { systemMessage: messages.join('\n') } : {}), hookSpecificOutput: { hookEventName: 'SessionStart', additionalContext } }));
  }
  for (const e of result.errors) console.error(`error: ${e}`);
  for (const s of result.skipped) console.error(`warning: ${s}`);
  const printed = printedOf(result, lookup.repo, lists);
  const { instructions } = printed;
  if (json) return console.log(JSON.stringify(printed, null, 2));
  if (get !== undefined) {
    // Each step of the path an own key of an object, never a list's index or a string's property.
    const value = get.split('.').reduce<unknown>((o, k) => (isObject(o) && Object.hasOwn(o, k) ? o[k] : undefined), printed);
    if (value === undefined) {
      console.error(`${shown(get)}: no such key\n${usage}`);
      process.exitCode = 2;
      return;
    }
    const plain = (v: unknown) => (typeof v === 'string' ? v : JSON.stringify(v));
    for (const line of Array.isArray(value) ? value : [value]) console.log(plain(line));
    return;
  }
  console.log(`Files: ${Object.entries(result.files).map(([layer, path]) => `${layer} ${path}`).join('; ')}`);
  console.log(`instructions: ${instructions.length ? instructions.map((l) => `${l.name} ${shown(l.file)}${l.error ? ` (not added: ${l.error})` : ''}`).join('; ') : 'none, the rules feature is off'}`);
  if (result.ignored.length) console.log(ignoredLine(result));
  // Each candidate list in its order of preference.
  const ranked = (candidates: Candidate[]) => candidates.map(described).join(' or ');
  // A grade first, then the candidates it names.
  const shownRole = (r: Role) => `${r.grade ? `${r.grade}${r.effort ? ` ${r.effort.low === r.effort.high ? r.effort.low : `${r.effort.low} to ${r.effort.high}`}` : ''}: ` : ''}${ranked(r.candidates)}${(r.sized ?? []).map((c) => `; size ${c.size}: ${described(c)} (bench ${shown(c.bench)})`).join('')}`;
  console.log(`agents: ${result.agents.join(', ')}`);
  for (const role of LIST_ROLES) console.log(`${role}: ${shownRole(result.models[role])} (${result.models[role].layer})`);
  console.log(`review: ${result.models.review.map((r) => `${'candidates' in r ? shownRole(r) : commandLabel(r)} (${r.layer})`).join(', ')}`);
  console.log(`verifier: ${modelOf(result.verifier)}`);
  // Each risk level of each role; the role lines above are its critical level.
  const levelLines = (['build', 'review', 'verify'] as const).flatMap((role) => RISKS.map((risk) => {
    const level: Reviewer[] = [result.models.levels[role][risk]].flat();
    return { role, risk, level };
  }));
  for (const { role, risk, level } of levelLines) console.log(`${role}.${risk}: ${level.map((r) => `${'candidates' in r ? shownRole(r) : commandLabel(r)} (${r.layer})`).join(', ')}`);
  const list = (values: string[]) => (values.length ? values.map(shown).join(', ') : 'none');
  console.log(`features: ${Object.entries(result.features).map(([key, on]) => `${key} ${on ? 'on' : 'off'}`).join(', ')}`);
  console.log(`monitor: ${Object.entries(result.monitor).map(([key, on]) => `${key} ${on ? 'on' : 'off'}`).join(', ')}`);
  console.log(`kaizen: unusedFenceDays ${result.kaizen.unusedFenceDays}`);
  console.log(`mode: ${result.mode}`);
  console.log(`merge: ${result.merge ? 'on' : 'off'}`);
  console.log(`decisions: target ${result.decisions.target}`);
  console.log(`reviewFindings: ${result.reviewFindings ?? 'summary on a public repository, full on a private one'}`);
  console.log(`sensitivePaths, besides the built-in list: ${list(result.sensitivePaths)}`);
  for (const kind of OWNER_KIND_NAMES) console.log(`ownerPaths.${kind}: allow ${list(result.ownerPaths[kind].allow)}; block ${list(result.ownerPaths[kind].block)}`);
  console.log(`generated, besides the built-in list: ${list(result.generated)}`);
  console.log(`trustedAuthors: ${list(result.trustedAuthors)}`);
  console.log(`reviewBots: ${list(result.reviewBots.logins)}; fix at ${RISKS.map((r) => `${r} ${result.reviewBots.fix[r] ? 'on' : 'off'}`).join(', ')}`);
  const layerOf = (key: string) => result.sources[`flow.${key}`];
  console.log(`flow: followUps ${result.flow.followUps} (${layerOf('followUps')}), recheckShare ${result.flow.recheckShare} (${layerOf('recheckShare')})`);
  console.log(`flow.default: ${result.flow.default} (${layerOf('default')})`);
  const batch = result.flow.batch;
  console.log(`flow.batch: ${batch.enabled ? 'on' : 'off'} (${layerOf('batch.enabled')}), flow routine ${batch.flow.routine}, elevated ${batch.flow.elevated} (${layerOf('batch.flow')}), at most ${batch.issues} issues (${layerOf('batch.issues')}), soft ${batch.softFiles} (${layerOf('batch.softFiles')}) and hard ${batch.hardFiles} files (${layerOf('batch.hardFiles')})`);
  for (const [i, r] of result.flow.select.entries()) {
    const when = Object.entries(r.when).map(([k, v]) => `${k} ${(v as string[]).map(shown).join(', ')}`).join('; ') || 'any run';
    console.log(`flow.select[${i}] (${r.layer}): ${when} -> ${r.template}${r.step !== undefined ? ` at ${r.step}` : ''}`);
  }
  for (const [name, t] of Object.entries(result.flow.triggers)) {
    console.log(`flow.triggers.${name} (${result.sources[`flow.triggers.${name}`]}): ${t.enabled ? 'on' : 'off'}, ${t.trigger}${t.at ? ` ${t.at}` : ''}${t.count === undefined ? '' : ` ${t.count}`}${t.filter?.labels ? ` ${t.filter.labels.map(shown).join(', ')}` : ''} -> ${t.flow}${t.models ? `, models ${t.models.map((c) => `${c.agent}/${c.model}${c.effort ? ` ${c.effort}` : ''}`).join(', ')}` : ''}`);
  }
  for (const r of RISKS) console.log(`flow.gates.${r}: ${GATE_FIELDS.map((f) => `${f} ${result.flow.gates[r][f]} (${layerOf(`gates.${r}.${f}`)})`).join(', ')}`);
  const p = result.flow.points, { before } = p.gate, { conflict } = p.followUp;
  for (const name of POINT_NAMES) {
    const steps = name === 'gate.before' ? before.map((s) => `run ${s.run.map(shown).join(' ')}${s.files ? ` on ${s.files.map(shown).join(' ')}` : ''} (${s.layer})`)
      : name === 'followUp.conflict' && conflict ? [...conflict.steps.map((s) => `container ${shown(s.container)} (project)`), `gate container ${shown(conflict.gate.container)} (project)`]
      : name === 'merge.before' ? p.merge.before.map((s) => `${'run' in s ? `run ${s.run.map(shown).join(' ')}` : `ext ${s.ext}`}, atNever ${s.atNever} (${s.layer})`)
      : name === 'followUp.conflict' ? []
      : ({ 'ready.before': p.ready.before, 'followUp.redCi': p.followUp.redCi, 'review.before': p.review.before, 'review.findings': p.review.findings, 'pr.before': p.pr.before })[name].map((s) => `${'run' in s ? `run ${s.run.map(shown).join(' ')}` : `ext ${s.ext}`} (${s.layer})`);
    console.log(`flow.points.${name}: ${steps.length ? steps.join('; ') : 'none'}`);
  }
  console.log(`dispatchWorkflows: ${list(result.dispatchWorkflows)}`);
  console.log(`providers: ${HOSTED.map((c) => `${c} ${result.providers[c]}${result.experimental.includes(c) ? ' (experimental)' : ''}`).join(', ')}`);
  console.log(`gate: minutes ${result.gate.minutes}`);
  console.log(`alerts: ${result.alerts.enabled ? 'on' : 'off'}, fix ${result.alerts.fix ? 'on' : 'off'}`);
  console.log(`daysKept: ${result.daysKept}`);
  console.log(`pluginAgent: ${result.pluginAgent}`);
  console.log(`accounts: ${Object.entries(result.accounts).map(([agent, a]) => `${agent} ${a.provider} (${a.layer})`).join(', ')}`);
  console.log(`usage.lines: ${Object.entries(result.usage.lines).map(([agent, l]) => `${agent} ${l.fiveHour}/${l.weekly} (${l.layer})`).join(', ')}`);
  console.log(`caps: ${METRICS.map((m) => `${m} ${result.caps[m] ? 'on' : 'off'}`).join(', ')}, waits ${result.caps.waits === false ? 'off' : `${result.caps.waits} hours`}, progress ${result.caps.progress ? 'on' : 'off'}`);
  console.log(`maxWorkers: ${result.maxWorkers}`);
  console.log(`maxOpenPullRequests: ${result.maxOpenPullRequests}`);
  console.log(`maxNeedsOwner: ${result.maxNeedsOwner}`);
  console.log(`mergeHours: ${result.mergeHours}`);
  if (result.limits) console.log(`limits: maxWorkers ${result.limits.maxWorkers}, maxOpenPullRequests ${result.limits.maxOpenPullRequests}`);
  console.log(`workerPermissionMode: ${result.workerPermissionMode}`);
  // The form and its path or program only: a command's arguments stay out.
  const experimentalSecrets = new Set<string>(AGENTS.flatMap((a) => { const t = agent(a).token; return t?.experimental ? [t.key] : []; }));
  const form = (source: TokenSource | null): string => (!source ? 'not set' : 'app' in source ? `app ${shown(source.app.client)} (${form(source.app.key)})` : 'file' in source ? `file ${shown(source.file)}` : `command ${shown(source.command[0] ?? '')}`);
  for (const key of SECRETS) console.log(`workers.${key}: ${form(result.workers[key])}${result.workers[key] && experimentalSecrets.has(key) ? ' (experimental)' : ''}`);
  const tokens = Object.entries(result.workers.tokens);
  if (!tokens.length) console.log('workers.tokens: none');
  for (const [name, source] of tokens) console.log(`workers.tokens.${name}: ${form(source)}`);
  console.log(`session: ${shown(result.session)}`);
  console.log(`sandbox: ${result.sandbox}`);
  console.log(`sandboxDomains: ${result.sandboxDomains.length ? list(result.sandboxDomains) : 'open network'}`);
  console.log(`sandboxNetwork: ${result.sandboxNetwork ?? 'the engine\'s own'}`);
  console.log(`terminalCommand: ${result.terminalCommand ? result.terminalCommand.map(shown).join(' ') : 'the platform default'}`);
  console.log(`containerEngine: ${result.containerEngine ?? 'none'}`);
  const servers = Object.entries(result.modelServers);
  console.log(`modelServers: ${servers.length ? servers.map(([id, ref]) => `${id} ${ref}`).join(', ') : 'none'}`);
  console.log(`worktreesBesideClone: ${result.worktreesBesideClone ? 'on' : 'off'}`);
  console.log(`scheduleHours: ${result.scheduleHours}`);
  console.log(`sessionHours: ${result.sessionHours}`);
  console.log(`app: stalePollMinutes ${result.app.stalePollMinutes}, failedTaskHours ${result.app.failedTaskHours}, usageNearPoints ${result.app.usageNearPoints}`);
  console.log(`resumeOnReply: ${result.resumeOnReply ? 'on' : 'off'}`);
  console.log(`stacks: ${result.stacks ? 'on' : 'off'}`);
  const on = (value: boolean) => (value ? 'on' : 'off');
  console.log(`labels: ${LABEL_ROLES.map((r) => `${r} ${shown(result.labels[r])}`).join(', ')}`);
  console.log(`priority, the project config's: ${result.priority ?? 'none'}`);
  if (result.needsHuman) console.log(`needsHuman: ${result.needsHuman}`);
  const matchText = (e: Match) => (Object.keys(e).length === 1 ? Object.values(e)[0]! : Object.entries(e).map(([k, v]) => `${k}=${v}`).join(' '));
  const scoped = (a: Action) => (a in MATCH_FIELDS ? `; allow ${result.scopes[a as Scoped].allow.map((l) => list(l.map(matchText))).join(' and ') || 'any'}; block ${list(result.scopes[a as Scoped].block.map(matchText))}` : '');
  for (const a of ACTIONS) console.log(`actions.${a}: ${RISKS.map((r) => `${r} ${result.answers[a][r]}`).join(', ')}${scoped(a)}`);
  console.log(`scoring: sample ${result.scoring.sample}%, scorers ${result.scoring.scorers ? list(result.scoring.scorers) : 'all'}, auto ${on(result.scoring.auto)}`);
  console.log(`bench: suites ${list(result.bench.suites)}, k ${result.bench.k}, maxTokens ${result.bench.maxTokens ?? 'none'}, auto ${on(result.bench.auto)}, retainTrials ${result.bench.retainTrials}`);
  console.log(`watch.cleanupTime: ${result.watch.cleanupTime}`);
  console.log(`watch.logLevel: ${result.watch.logLevel}`);
  console.log(`watch.logDays: ${result.watch.logDays}`);
  // An entry as its name, then off or on, its priority, needsHuman, session, limits, path and area names where set.
  const entry = (name: string, e: Partial<Limits> & { enabled?: boolean; priority?: string; needsHuman?: string; session?: string; path?: string; areas?: Record<string, unknown> }, resolvedSession?: string) => [name, e.enabled === undefined ? '' : e.enabled ? 'on' : 'off', e.priority, e.needsHuman === undefined ? '' : `needsHuman ${e.needsHuman}`, (resolvedSession ?? e.session) === undefined ? '' : `session ${shown(resolvedSession ?? e.session!)}`, e.maxWorkers === undefined ? '' : `maxWorkers ${e.maxWorkers}`, e.maxOpenPullRequests === undefined ? '' : `maxOpenPullRequests ${e.maxOpenPullRequests}`, e.path, Object.keys(e.areas ?? {}).filter((k) => !k.startsWith('//')).map(shown).join(', ').replace(/^(?=.)/, 'areas ')].filter(Boolean).join(' ');
  console.log(`watch.owners: ${list(Object.entries(result.watch.owners).map(([login, o]) => `${entry(login, o)}${Object.keys(o.repos ?? {}).length ? ` (${Object.entries(o.repos ?? {}).map(([r, e]) => entry(r, e, sessionOf(result.watch, r, defaultSession))).join(', ')})` : ''}`))}`);
  console.log(`watch.repos: ${list(Object.entries(result.watch.repos).map(([repo, e]) => entry(repo, e, sessionOf(result.watch, repo, defaultSession))))}`);
  console.log(`watch.paused: ${list(result.watch.paused)}`);
  // The model roles carry their own layer, so models counts once per layer that sets a role or a level.
  const modelRoles: Reviewer[] = [...LIST_ROLES.map((r) => result.models[r]), ...result.models.review, ...(result.models.verify ? [result.models.verify] : []), ...levelLines.flatMap(({ level }) => level)];
  const modelLayers = [...new Set(modelRoles.map((r) => r.layer).filter((l) => l !== 'default'))].map((layer) => `models (${layer})`);
  console.log(`set outside the defaults: ${list([...Object.entries(result.sources).filter(([, layer]) => layer !== 'default').map(([key, layer]) => `${key} (${layer})`), ...modelLayers])}`);
}

// What a key changes: what an agent session may do on GitHub, post there from this machine or run on it (security), or what the
// watcher merges or what lifts a hold on a merge (merging).
type Effect = 'security' | 'merging';
// The keys of each effect, as --schema labels them; features and repos carry the effects of what they hold.
const EFFECTS: Record<string, Effect[]> = {
  'features.guard': ['security'],
  'features.rules': ['security'],
  'features.kaizen': ['security'],
  monitor: ['security'],
  models: ['security'],
  agents: ['security'],
  workerPermissionMode: ['security'],
  workers: ['security'],
  session: ['security'],
  sandbox: ['security'],
  sandboxDomains: ['security'],
  sandboxNetwork: ['security'],
  terminalCommand: ['security'],
  notify: ['security'],
  rules: ['security'],
  levels: ['security', 'merging'],
  actions: ['security', 'merging'],
  dispatchWorkflows: ['security'],
  reviewFindings: ['security'],
  providers: ['security', 'merging'],
  labels: ['security'],
  extensions: ['security'],
  trustedAuthors: ['security', 'merging'],
  reviewBots: ['merging'],
  flow: ['security', 'merging'],
  merge: ['merging'],
  needsHuman: ['security', 'merging'],
  resumeOnReply: ['merging'],
  stacks: ['merging'],
  reviewSpecs: ['merging'],
  sensitivePaths: ['merging'],
  ownerPaths: ['security', 'merging'],
  generated: ['merging'],
  mergeHours: ['merging'],
  watch: ['security', 'merging'],
};
// The settings only the owner changes, as dotted paths: what CedarLoom may do without the owner, what it spends, whose work it takes and
// what steers its sessions; EFFECTS's keys but models, monitor, rules (a rules file only adds instructions) and the flows a session picks. The guard refuses a session's cedarloom
// config set of one, or of a key above one, in the user, owner and local scopes (packages/guard/src/guard-core.mts); a project config, a file
// the owner merges unless actions.trustPaths passes it (packages/contracts/src/owner-paths.mts), may change them only through a pull request. The watcher notes each change.
export const OWNER_SETTINGS = ['needsHuman', 'levels', 'actions', 'merge', 'mergeHours', 'trustedAuthors', 'reviewBots', 'resumeOnReply', 'stacks', 'sensitivePaths', 'generated', 'ownerPaths', 'dispatchWorkflows', 'reviewFindings', 'labels', 'providers', 'agents', 'session', 'extensions', 'workerPermissionMode', 'sandbox', 'sandboxDomains', 'sandboxNetwork', 'terminalCommand', 'workers', 'notify', 'caps', 'usage', 'watch', 'features.guard', 'features.rules', 'features.kaizen', 'flow.gates', 'flow.points'];
const OWNER_PATHS = OWNER_SETTINGS.map((s) => s.split('.'));
// A path below a repos or owners entry, from its first repository-level key: a repository name may hold dots.
function settingPath(path: string[]): string[] {
  const rest = path[0] === 'owners' ? path.slice(2) : path;
  if (rest[0] !== 'repos') return rest;
  const at = rest.findIndex((part, i) => i > 0 && REPO_KEYS.includes(part));
  return at < 0 ? [] : rest.slice(at);
}
const startsWith = (path: string[], prefix: string[]) => prefix.every((part, i) => path[i] === part);
// Whether a config path (its dotted segments relative to its scope's section) is an owner setting or lies inside one.
export const ownerPath = (path: string[]): boolean => OWNER_PATHS.some((p) => startsWith(settingPath(path), p));
// Whether config set of key changes an owner setting: key is one or lies inside one, or lies above one, whose value then replaces or
// deletes it. A repository named like a setting refuses more, never less.
export const ownerSetting = (key: string[]): boolean => ownerPath(key) || OWNER_PATHS.some((p) => startsWith(p, settingPath(key)));
type Schema = Record<string, unknown>;
const SECRET_DESCRIPTIONS: Record<typeof SECRETS[number], string> = {
  signingKey: 'The private SSH key a sandboxed worker signs commits with, without a passphrase.',
  claudeToken: 'A sandboxed Claude worker\'s token, from claude setup-token.',
  codexToken: 'A container-sandboxed Codex worker\'s OpenAI API key, billed at API rates.',
  antigravityToken: 'A container-sandboxed Antigravity worker\'s Gemini API key, billed at API rates (experimental, untested live).',
};
// A credential's source: a file or a command that prints it.
const secretSchema = (description: string): Schema => ({ anyOf: [
  { type: 'object', additionalProperties: false, required: ['file'], properties: { file: pattern(ABSOLUTE, 'The absolute path of a file only you can read.') } },
  { type: 'object', additionalProperties: false, required: ['command'], properties: { command: { type: 'array', minItems: 1, prefixItems: [pattern(ABSOLUTE, 'The absolute path of the program.')], items: strings, description: 'A program and its arguments, run with no shell, that prints the secret.' } } },
], description });
const bool = (description: string, value?: boolean): Schema => ({ type: 'boolean', ...(value === undefined ? {} : { default: value }), description });
const whole = ([minimum, maximum]: readonly [number, number], description: string, value?: number): Schema => ({ type: 'integer', minimum, maximum, ...(value === undefined ? {} : { default: value }), description });
const pattern = (re: RegExp, description: string): Schema => ({ type: 'string', pattern: re.source, description });
const strings: Schema = { type: 'string', minLength: 1 };
// An object of the given keys and comment keys (//), as unknownKeys reads it.
const fields = (properties: Record<string, Schema>, description: string): Schema => ({ type: 'object', additionalProperties: false, patternProperties: { '^//': {} }, properties, description });
// An object whose keys match key, each value of form.
const keyed = (key: RegExp, form: Schema, description: string): Schema => ({ type: 'object', additionalProperties: false, patternProperties: { '^//': {}, [key.source]: form }, description });
const ABSOLUTE = /^\//;
// REPO_NAME already rejects trailing .git in any case, as repoKeyErrors and watch.paused take it.
const REPOSITORY = REPO_NAME;

// The JSON Schema --schema prints: every top-level key of USER_KEYS, REPO_KEYS and PROJECT_KEYS, and each features.<name>, with
// x-scopes, the layers cedarloom config set --scope writes it in, from those lists and FEATURES; x-on-only where a project config may
// only turn it on; x-effect from EFFECTS; and, where the project config takes it in another form, x-project, a reference to that form
// in cedarloom.schema.json, which $defs.project holds whole. Each key's own form is the user and local config's: never narrower than
// the loader's checks, it leaves some to them (a model and effort per agent, a scorer's name), and a write the form takes may still be
// refused. Defaults come from the loader's resolved defaults.
export function configSchema(): Schema {
  const d = resolveConfig({ project: null, skipUser: true });
  const project = JSON.parse(readFileSync(fileURLToPath(new URL('cedarloom.schema.json', import.meta.url)), 'utf8').replaceAll('"#/$defs/', '"#/$defs/project/$defs/')) as { properties: Record<string, Schema> } & Schema;
  const effortName: Schema = { enum: [...EFFORTS] };
  const grade: Schema = { anyOf: [{ enum: [...GRADES] }, { type: 'object', required: ['grade', 'effort'], additionalProperties: false, properties: { grade: { enum: [...GRADES] }, effort: { anyOf: [effortName, { type: 'array', minItems: 2, maxItems: 2, items: effortName }] } } }], description: `a grade (${GRADES.join(', ')}), or { grade, effort } with one effort or a range [low, high] a step starts at the low end of` };
  const candidate = (extra: Record<string, Schema> = {}): Schema => ({ type: 'object', required: ['agent', 'model'], properties: { agent: { enum: [...AGENTS] }, model: { type: 'string' }, effort: { type: 'string' }, ...extra } });
  const candidates = (extra?: Record<string, Schema>): Schema => ({ type: 'array', minItems: 1, items: candidate(extra) });
  const role: Schema = { anyOf: [grade, candidates()] };
  const limits = { maxWorkers: whole([1, MAX_WORKERS], 'The most workers the watcher runs at once there.'), maxOpenPullRequests: whole([1, MAX_OPEN], 'The most open pull requests there at which the watcher still starts a build.') };
  const sessionSchema: Schema = { anyOf: [{ enum: [...PROVIDERS] }, pattern(EXTENSION_PROVIDER, 'A session provider of an approved extension, <extension id>/<provider>.')], description: 'Where the watcher runs a worker\'s session.' };
  const answer: Schema = { enum: [...ANSWERS] };
  const risks = Object.fromEntries(RISKS.map((r) => [r, { ...answer, description: `The answer for ${r} work.` }]));
  const ROW = 'Answers by risk class; a higher class may not answer looser than a lower one.';
  const match = (names: readonly string[]): Schema => ({ type: 'array', items: { type: 'object', additionalProperties: false, minProperties: 1, properties: Object.fromEntries(names.map((field) => [field, { type: 'string', minLength: 1, ...(field === 'workflow' ? { pattern: '^[^A-Z]*$' } : {}), description: `A glob of the ${field}.` }])) } });
  const scopedRow = (a: Scoped): Schema => ({ anyOf: [answer, fields({ ...risks,
    allow: { ...match(MATCH_FIELDS[a]), description: `The ${MATCH_FIELDS[a].join(' and ')} ${a} may take without the owner; any other is asked. An entry names one or more of these fields and matches a thing that matches each. The nearest layer's list replaces the others'; a project config may not set it.` },
    block: { ...match(MATCH_FIELDS[a]), description: `The ${MATCH_FIELDS[a].join(' and ')} of ${a} that are always asked; block wins over allow. The lists add up over the layers, a project config's too.` },
  }, `${ROW} allow and block scope it by ${MATCH_FIELDS[a].join(' and ')}.`)] });
  const row: Schema = { anyOf: [answer, fields(risks, ROW)] };
  // One field per map, keyed by action: a Settings view edits it whole, also below a repository name with dots. allOf gives each
  // action its own row, which a validator reads and the Settings view does not.
  const actions = (description: string): Schema => ({ type: 'object', propertyNames: { enum: [...ACTIONS] }, additionalProperties: { anyOf: [row, ...SCOPED.map(scopedRow)] }, allOf: [{ type: 'object', properties: Object.fromEntries(ACTIONS.map((a) => [a, a in MATCH_FIELDS ? scopedRow(a as Scoped) : row])) }], description });
  const entry = { priority: { enum: [...PRIORITY], description: 'Its priority in the watcher\'s start order.' }, needsHuman: { anyOf: [{ enum: [...REPO_LEVELS] }, { type: 'string', description: 'A name of levels.' }], description: `How much the watcher asks the owner there: ${REPO_LEVELS.join(', ')} or a level of levels.` }, actions: actions('Rows over its level\'s, per action; the repository\'s entry\'s over its owner\'s.'), enabled: bool('false switches it off.'), session: sessionSchema, ...limits };
  const repoEntry = fields({ path: pattern(ABSOLUTE, 'The absolute path of the repository\'s clone.'), ...entry, areas: { type: 'object', description: 'Areas of the repository, each a list of path globs or { paths, maxWorkers, maxOpenPullRequests }.' } }, 'A watched repository.');
  const riskMap = (entry: Schema): Schema => fields(Object.fromEntries(RISKS.map((r) => [r, entry])), 'One entry per risk level (routine, elevated, critical).');
  const buildEntry: Schema = { anyOf: [grade, candidates({ size: { enum: [...BENCH_SIZES] }, bench: { type: 'string' } })] };
  const reviewEntry: Schema = { anyOf: [grade, { type: 'array', minItems: 1, items: { anyOf: [grade, candidates(), fields({ command: pattern(COMMAND, 'A command line that reads the brief on stdin.') }, 'A command reviewer.')] } }] };
  const forms: Record<string, Schema> = {
    models: fields({
      build: { anyOf: [buildEntry, riskMap(buildEntry)] },
      review: { anyOf: [reviewEntry, riskMap(reviewEntry)] },
      verify: { anyOf: [role, riskMap(role)] },
      fableFallback: { anyOf: [{ const: 'wait' }, candidate()], default: 'wait', description: 'What runs when every account\'s Fable bucket is full: "wait" (default) or a candidate of the same risk level.' },
      ...Object.fromEntries(['light', ...MONITOR_ROLES].map((r) => [r, role])),
    }, 'The model of each role: a grade, candidates { agent, model, effort }, or a per-risk-level map for build, review and verify; a reviewer may also be a command. The loader checks each model and effort for its agent.'),
    monitor: fields({
      folder: pattern(ABSOLUTE, 'The absolute path of the mishap log\'s folder.'),
      ...Object.fromEntries(Object.keys(MONITOR).map((k) => [k, bool(`The monitor's ${k} switch.`, d.monitor[k as keyof Monitor])])),
    }, 'The monitor\'s switches and the mishap log\'s folder.'),
    kaizen: fields({ unusedFenceDays: whole(RANGE.unusedFenceDays, 'The days a flow point step runs without a hold before kaizen.mts --propose proposes its removal.', d.kaizen.unusedFenceDays) }, 'kaizen.mts\'s settings.'),
    rules: fields({ extra: pattern(ABSOLUTE, 'The absolute path of a rules file outside any clone: in the user config the organization\'s, added to each session; in a repos section that repository\'s local one, added to its sessions alone.') }, 'The organization\'s or a repository\'s local rules.'),
    needsHuman: { anyOf: [{ enum: ['never'] }, { type: 'string', description: 'A name of levels.' }], description: 'never or a level of levels, which overrides every repository\'s needsHuman level; a repository\'s level goes on its watch entry or in its project config.' },
    actions: actions('What CedarLoom does without you, per action: ask, notify or allow, or one of them per risk class, over the level\'s rows in every repository; a watch entry\'s actions go over these.'),
    levels: { type: 'object', additionalProperties: actions('A level\'s rows per action; a row or class it leaves out asks.'), description: 'Your own needsHuman levels by name: tables of what CedarLoom does without you per action and risk class.' },
    features: fields(Object.fromEntries(Object.entries(FEATURES).map(([name, f]) => [name, {
      ...bool(`The ${name} feature.`, f.default),
      'x-scopes': ['user', ...('userOnly' in f ? [] : ['owner', 'local']), ...(f.model ? [] : ['project'])],
      ...(f.model ? {} : { 'x-on-only': true }),
      ...(EFFECTS[`features.${name}`] ? { 'x-effect': EFFECTS[`features.${name}`] } : {}),
    }])), 'The hooks and features, each on or off.'),
    mode: { enum: [...MODES], default: d.mode, description: 'How a session starts: here (you answer its questions) or away.' },
    merge: bool('true lets the watcher merge where no layer turns it off.', d.merge),
    reviewSpecs: pattern(PATH, 'Folder of intended behavior specs for review.'),
    reviewFindings: { enum: [...REVIEW_FINDINGS], description: 'How the watcher posts the findings of its review follow-ups: "full", or "summary", which leaves out the details of security findings. Unset: summary on a public repository, full on a private one.' },
    decisions: fields({
      target: { enum: [...DECISION_TARGETS], default: d.decisions.target, description: 'Where flow runs write numbered decision records: "off" (default) or "repo" (docs/decisions/).' },
    }, 'Opt-in decision records for spec steps, critical runs and issue groups.'),
    sensitivePaths: { type: 'array', items: pattern(PATH, 'A path from the repository root.'), default: d.sensitivePaths, description: 'Paths the watcher never merges a change to, besides its built-in list; they add up over the layers.' },
    ownerPaths: fields(Object.fromEntries(OWNER_KIND_NAMES.map((kind) => [kind, fields({
      allow: { type: 'array', items: pattern(PATH, 'A path from the repository root.'), default: d.ownerPaths[kind].allow, description: `Built-in ${kind} entries the watcher no longer holds, at or under each path; they add up over the layers. A project config may not set it.` },
      block: { type: 'array', items: pattern(PATH, 'A path from the repository root.'), default: d.ownerPaths[kind].block, description: `Paths held as ${kind} besides the built-in ones; they add up over the layers, a project config's too.` },
    }, `The built-in owner-only list of the ${kind} kind (${OWNER_KINDS[kind].paths.length} paths, ${OWNER_KINDS[kind].names.length} names): the row actions.${kind} decides it.`)])), 'The allow and block lists of each kind of the built-in owner-only list.'),
    generated: { type: 'array', items: pattern(GLOB, 'A path glob from the repository root: * and ? within a segment, ** across segments.'), default: d.generated, description: 'Path globs of generated files, besides the built-in lockfiles, *.generated.* files and screenshot folders: a conflict in these files alone starts a regenerate job instead of a worker; they add up over the layers.' },
    trustedAuthors: { type: 'array', items: strings, default: d.trustedAuthors, description: 'Logins whose review text the watcher acts on and whose pull requests it may merge; they add up over the layers.' },
    reviewBots: fields({
      logins: { type: 'array', items: strings, default: d.reviewBots.logins, description: 'The review bots whose threads and texts the watcher\'s follow-ups fix; they add up over the layers.' },
      fix: fields(Object.fromEntries(RISKS.map((r) => [r, bool(`true: follow-ups fix the review bots' findings on ${r === 'elevated' ? 'an' : 'a'} ${r} pull request; false sends them to you. Off where any layer turns it off.`, d.reviewBots.fix[r])])), 'Whether follow-ups fix the review bots\' findings, per risk class of the pull request.'),
    }, 'The review bots and the risk classes at which follow-ups fix their findings.'),
    flow: fields({
      gates: fields(Object.fromEntries(RISKS.map((r) => [r, fields({
        review: whole(RANGE.review, `The reviews of ${r === 'elevated' ? 'an' : 'a'} ${r} change: 0 skips the review and its fix rounds.`, d.flow.gates[r].review),
        fixRounds: whole(RANGE.fixRounds, `The fix rounds after the review of ${r === 'elevated' ? 'an' : 'a'} ${r} change.`, d.flow.gates[r].fixRounds),
        recheck: { enum: [...RECHECKS], default: d.flow.gates[r].recheck, description: 'When a fix round is reviewed again: never, blocking (only after it fixed a Blocking finding or rejected a finding or review bot comment) or always.' },
        spec: bool('true: a spec with an acceptance table comes first.', d.flow.gates[r].spec),
        securityReview: bool('true: a Claude reviewer adds the security review command.', d.flow.gates[r].securityReview),
      }, `The gates of ${r === 'elevated' ? 'an' : 'a'} ${r} change.`)])), 'The review gates per risk class.'),
      followUps: whole(RANGE.followUps, 'The follow-ups a pull request gets before the watcher hands it to you.', d.flow.followUps),
      recheckShare: { type: 'number', minimum: 0, maximum: 1, default: d.flow.recheckShare, description: 'The most of a pull request\'s changed lines, lockfiles left out, a new head may move and still get a recheck of the moved files in place of a full review.' },
      default: { enum: [...BUILTIN_TEMPLATES], description: 'The flow template a run follows when no rule picks another; the user and local configs set it.', default: d.flow.default },
      batch: fields({
        enabled: bool('true: the watcher builds related ready issues as one flow run and one pull request that closes each; a critical issue keeps its own run. Issues group by a cl:batch:<name> label or milestone first, else by the area their text names.', d.flow.batch.enabled),
        flow: { oneOf: [pattern(TEMPLATE_ID, 'The flow template or chain id every batch follows, as builtin/build.'), fields(Object.fromEntries(BATCH_RISKS.map((r) => [r, pattern(TEMPLATE_ID, `The flow template or chain id a batch of ${r} issues follows.`)])), 'A flow id per class of the batch, its highest; a critical issue never batches.')], default: d.flow.batch.flow, description: 'The flow template or chain id a batch follows, one for every class or one per class (routine, elevated); a class that names none follows flow.default.' },
        issues: whole(RANGE.batchIssues, 'The most issues in one batch.', d.flow.batch.issues),
        softFiles: whole(RANGE.batchFiles, 'The files the issues of a batch name together before it takes no more issues.', d.flow.batch.softFiles),
        hardFiles: whole(RANGE.batchFiles, 'The most files a batch may change: a run past it opens no pull request and gives its issues back.', d.flow.batch.hardFiles),
      }, 'Batches of related ready issues; the user, owner and local configs set it.'),
      select: SELECT_SCHEMA,
      triggers: TRIGGERS_SCHEMA,
      points: fields({
        ready: fields({ before: { type: 'array', maxItems: MAX_STEPS, items: { ...fields({ run: { type: 'array', minItems: 1, prefixItems: [pattern(PROGRAM, 'A program\'s name on PATH.')], items: { type: 'string' }, description: 'The program and its arguments, which reads the issue as JSON on stdin and prints its verdict.' }, ext: pattern(EXTENSION_PROVIDER, 'An approved extension\'s check, <extension id>/<check>.') }, 'A run or ext step.'), oneOf: [{ required: ['run'] }, { required: ['ext'] }] }, description: `Checks the watcher runs before a ready issue's worker starts, the local config's after the user's and the project config's ext steps last; each stops after ${POINTS['ready.before'].timeout} seconds, and one that does not pass holds the start.` } }, 'The ready step\'s points.'),
        gate: fields({
          before: { type: 'array', maxItems: MAX_STEPS, items: { ...fields({ run: { type: 'array', minItems: 1, prefixItems: [pattern(PROGRAM, 'A program\'s name on PATH.')], items: { type: 'string' }, description: 'The program and its arguments; the changed files follow.' }, files: { type: 'array', minItems: 1, items: strings, description: 'Git pathspecs of the changed files the step takes; all without it.' } }, 'A run step.'), required: ['run'] }, description: `Checks gate.mts runs in order before the gate on the changed files, the project config's after them; each stops after ${POINTS['gate.before'].timeout / 60} minutes and a failure fails the gate.` },
        }, 'The gate step\'s points.'),
        followUp: fields({ redCi: { type: 'array', maxItems: MAX_STEPS, items: { ...fields({ run: { type: 'array', minItems: 1, prefixItems: [pattern(PROGRAM, 'A program\'s name on PATH.')], items: { type: 'string' }, description: 'The program and its arguments, which reads the red checks as JSON on stdin and prints its verdict.' }, ext: pattern(EXTENSION_PROVIDER, 'An approved extension\'s check, <extension id>/<check>.') }, 'A run or ext step.'), oneOf: [{ required: ['run'] }, { required: ['ext'] }] }, description: `Checks the watcher runs before a follow-up on red checks starts, the local config's after the user's and the project config's ext steps last; each stops after ${POINTS['followUp.redCi'].timeout} seconds. The text of each that passes goes to the follow-up's brief; one that does not pass is logged.` } }, 'The follow-up step\'s points; conflict is the project config\'s alone.'),
        merge: fields({
          before: { type: 'array', maxItems: MAX_STEPS, items: { ...fields({ run: { type: 'array', minItems: 1, prefixItems: [pattern(PROGRAM, 'A program\'s name on PATH.')], items: { type: 'string' }, description: 'The program and its arguments, which reads the merge as JSON on stdin and prints its verdict.' }, ext: pattern(EXTENSION_PROVIDER, 'An approved extension\'s check, <extension id>/<check>.'), atNever: { enum: [...AT_NEVER], default: 'hold', description: 'At needsHuman never: hold keeps the pull request open on its hold; merge merges past it and names the step.' } }, 'A run or ext step.'), oneOf: [{ required: ['run'] }, { required: ['ext'] }] }, description: `Checks the watcher runs after its built-in merge checks, the local config's after the user's and the project config's ext steps last; each stops after ${POINTS['merge.before'].timeout} seconds and a failure holds the merge.` },
        }, 'The merge step\'s points.'),
        review: fields(Object.fromEntries((['before', 'findings'] as const).map((point) => [point, { type: 'array', maxItems: MAX_STEPS, items: { ...fields({ run: { type: 'array', minItems: 1, prefixItems: [pattern(PROGRAM, 'A program\'s name on PATH.')], items: { type: 'string' }, description: 'The program and its arguments, which reads the review as JSON on stdin and prints its verdict.' }, ext: pattern(EXTENSION_PROVIDER, 'An approved extension\'s check, <extension id>/<check>.') }, 'A run or ext step.'), oneOf: [{ required: ['run'] }, { required: ['ext'] }] }, description: point === 'before' ? `Checks review.mts before runs before the reviewers, whose text goes to them as context; each stops after ${POINTS['review.before'].timeout / 60} minutes. One that fails is a warning, and stops the review of a critical change.` : `Checks review.mts findings runs after the reviewers, which may raise a finding to Important or Blocking, never lower one; each stops after ${POINTS['review.findings'].timeout / 60} minutes. One that fails is a warning, and fails the call for a critical change.` }])), 'The review step\'s points.'),
        pr: fields({ before: { type: 'array', maxItems: MAX_STEPS, items: { ...fields({ run: { type: 'array', minItems: 1, prefixItems: [pattern(PROGRAM, 'A program\'s name on PATH.')], items: { type: 'string' }, description: 'The program and its arguments, which reads the branch as JSON on stdin and prints its verdict.' }, ext: pattern(EXTENSION_PROVIDER, 'An approved extension\'s check, <extension id>/<check>.') }, 'A run or ext step.'), oneOf: [{ required: ['run'] }, { required: ['ext'] }] }, description: `Checks gate.mts runs after the gate passed, on the committed head; each stops after ${POINTS['pr.before'].timeout / 60} minutes. One that does not pass fails the gate, so the session opens no pull request.` } }, 'The pull request step\'s points.'),
      }, 'Steps at the flow\'s hook points (packages/config/src/flow.mts POINTS); followUp.conflict is the project config\'s alone.'),
    }, 'The review gates per risk class, the follow-up cap and the hook points\' steps; a project config may only tighten the gates and add steps.'),
    alerts: fields({
      enabled: bool('false keeps the watcher from reading the repository\'s security alerts.', d.alerts.enabled),
      fix: bool('true lets the watcher start a fix flow run by itself for each fixable alert, which spends usage; false opens an owner issue for it instead, as for the other alerts.', d.alerts.fix),
    }, 'The watcher\'s security alerts.'),
    gate: fields({
      minutes: whole(RANGE.gateMinutes, 'The minutes one gate command of the workflow may run before it is ended.', d.gate.minutes),
    }, 'The workflow\'s gate commands.'),
    resumeOnReply: bool('true lets your reply to a worker\'s question resume it.', d.resumeOnReply),
    stacks: bool('false keeps the watcher from stacking pull requests here: an issue behind one with an open pull request waits for it to merge, and every pull request goes against the default branch.', d.stacks),
    daysKept: whole(RANGE.daysKept, 'The days the watcher keeps finished worktrees and their logs.', d.daysKept),
    labels: fields(Object.fromEntries(LABEL_ROLES.map((r) => [r, { ...pattern(LABEL, `The name of the ${r} label.`), default: d.labels[r] }])), 'The name of each label role, each unique, case aside; the user and local configs set them.'),
    dispatchWorkflows: { type: 'array', items: pattern(WORKFLOW_FILE, 'A workflow file name, as snapshots.yml.'), default: d.dispatchWorkflows, description: 'The workflows the guard lets a session dispatch; they add up over the layers.' },
    providers: fields({
      ...Object.fromEntries(HOSTED.map((c) => [c, { enum: [...names(c)], default: d.providers[c], description: `The ${c} provider.` }])),
      issueMap: keyed(TRACKER_KEY, { ...fields({ issues: { enum: [...names('issues')], description: 'The issue provider that serves the tracker.' }, repo: pattern(REPOSITORY, 'The watched repository its issues build in, as owner/repo.') }, 'An outside tracker.'), required: ['issues', 'repo'] }, 'Each key of an outside tracker (a team or project key, as ENG, or a tracker path) with its issue provider and the watched repository its issues build in, each repository once.'),
    }, 'The repository and issue providers of the repository; the watcher starts no worker on one the guard does not cover.'),
    scoring: fields({
      sample: whole(RANGE.sample, 'The percent of finished jobs the judge grades.', d.scoring.sample),
      scorers: { type: 'array', items: strings, minItems: 1, uniqueItems: true, description: 'The rubric scorers the judge runs, by name; all of them when unset.' },
      auto: bool('true lets the watcher start leftover scoring batches by itself, with features.judge on; cedarloom score runs either way. Only the user config sets it.', d.scoring.auto),
    }, 'The judge\'s grading.'),
    bench: fields({
      suites: { type: 'array', items: pattern(SUITE_NAME, 'A suite name.'), minItems: 1, uniqueItems: true, default: d.bench.suites, description: 'The suites a bench run takes.' },
      k: whole(RANGE.benchK, 'The runs per task and configuration.', d.bench.k),
      maxTokens: whole(RANGE.maxTokens, 'The tokens one bench run may spend; no budget when unset.'),
      auto: bool('true lets the watcher start leftover bench runs and a run for each new Claude model by itself, with features.bench on; cedarloom bench run runs either way. Only the user config sets it.', d.bench.auto),
      retainTrials: whole(RANGE.retainTrials, 'The newest runs per suite whose diff, check output and secret-redacted transcript the bench keeps for diagnosis and cedarloom bench rescore; 0 keeps none. Only the user config sets it.', d.bench.retainTrials),
    }, 'What a bench run takes.'),
    agents: { type: 'array', items: { enum: [...AGENTS] }, uniqueItems: true, contains: { const: 'claude' }, default: d.agents, description: 'The agents a graded role runs on, claude among them; each needs a grades row.' },
    grades: fields(Object.fromEntries(AGENTS.map((agent) => [agent, agent === 'opencode'
      ? fields(Object.fromEntries(GRADES.map((g) => [g, { type: 'array', minItems: 1, items: { type: 'object', required: ['model'], additionalProperties: false, properties: { model: { type: 'string', pattern: OPEN_MODEL.source } } } }])), 'The open models of each grade, each by its Hugging Face repo id, first one first; each runs on the first model provider that takes it.')
      : agent === 'antigravity'
        ? fields(Object.fromEntries(GRADES.map((g) => [g, { type: 'array', minItems: 1, items: { type: 'object', required: ['model'], additionalProperties: false, properties: { model: { type: 'string' } } } }])), 'The antigravity models of each grade, each scored against its own quota group.')
        : fields(Object.fromEntries(GRADES.map((g) => [g, { type: 'object', required: ['model'], properties: { model: { type: 'string' }, effort: { type: 'string' } } }])), `The ${agent} model and effort of each grade.`)])), 'The model and effort of each grade per agent, over the defaults; Antigravity\'s models and OpenCode\'s open models.'),
    pluginAgent: { enum: [...PLUGIN_AGENTS], default: d.pluginAgent, description: 'The agent whose plugin install the cedarloom command runs.' },
    accounts: fields(Object.fromEntries(AGENTS.map((agent) => [agent, { anyOf: [{ enum: [...AGENT_ACCOUNTS_PROVIDERS[agent]] }, pattern(EXTENSION_PROVIDER, 'An accounts provider of an approved extension, <extension id>/<provider>.')], description: `The accounts provider that reads ${agent} account usage.` }])), 'The accounts provider per worker agent.'),
    usage: fields({ lines: fields(Object.fromEntries(AGENTS.map((agent) => [agent, fields(Object.fromEntries(Object.entries(USAGE_LINES).map(([w, pct]) => [w, { type: 'number', minimum: RANGE.usageLine[0], maximum: RANGE.usageLine[1], default: pct, description: `The used percent of the ${w} window at which the watcher starts no more workers.` }])), `The ${agent} account's lines.`)])), 'The usage lines per agent.') }, 'The usage of this machine\'s accounts.'),
    caps: fields({
      ...Object.fromEntries(METRICS.map((m) => [m, bool(`true stops a job at its ${m} cap.`, d.caps[m])])),
      waits: { anyOf: [{ const: false }, whole(RANGE.hours, 'Hours')], default: d.caps.waits, description: 'The hours of waits after which the watcher sets a job aside; false: never.' },
      progress: bool('true stops a worker that makes no progress.', d.caps.progress),
    }, 'The usage caps that stop a job.'),
    maxWorkers: { anyOf: [{ const: 'auto' }, whole([1, MAX_WORKERS], 'Workers')], default: d.maxWorkers, description: 'The most workers the watcher runs at once on this machine.' },
    maxOpenPullRequests: whole([1, MAX_OPEN], 'The most open pull requests per repository at which the watcher still starts a build.', d.maxOpenPullRequests),
    maxNeedsOwner: whole([1, MAX_OPEN], 'The open pull requests of the watcher\'s workers with the needs-human label at which no ready issue starts.', d.maxNeedsOwner),
    mergeHours: { ...pattern(HOURS, 'The daily window of local time, HH:MM-HH:MM, in which a pull request of merge grade medium merges; an end before the start runs across midnight.'), default: d.mergeHours },
    workerPermissionMode: { enum: [...WORKER_MODES], default: d.workerPermissionMode, description: 'The permission mode a Claude worker runs in.' },
    workers: fields({
      tokens: fields(Object.fromEntries(TOKEN_PROVIDERS.map((name) => [name, name === 'github'
        ? { anyOf: [secretSchema('A sandboxed worker\'s token for the github provider, narrowed to the watched repositories.'), { ...fields({ app: { ...fields({ client: pattern(APP_CLIENT, 'The GitHub App client ID.'), key: secretSchema('The GitHub App RSA private key.') }, 'A GitHub App that mints short-lived repository-scoped tokens.'), required: ['client', 'key'] } }, 'A GitHub App credential.'), required: ['app'] }], description: 'A sandboxed worker\'s GitHub token source: a secret file/command or a GitHub App { app: { client, key } }.' }
        : secretSchema(`A sandboxed worker's token for the ${name} provider, narrowed to the watched repositories.`)])), 'A sandboxed worker\'s token for each repository and issue provider of its repository, by provider name.'),
      ...Object.fromEntries(SECRETS.map((key) => [key, secretSchema(SECRET_DESCRIPTIONS[key])])),
    }, 'The credentials of a sandboxed worker.'),
    session: { ...sessionSchema, default: d.session },
    sandbox: { enum: [...SANDBOXES], default: d.sandbox, description: 'What a plain session worker runs inside: none, srt (macOS and Linux, Claude workers only), or podman or docker, a container of the repository\'s shared dev container image (Claude, Codex or experimental Antigravity workers).' },
    sandboxDomains: { type: 'array', minItems: 1, items: pattern(HOST_NAME, 'A host name, as api.example.com or *.example.com.'), description: 'The only hosts a worker with sandbox srt reaches; unset, its network stays open.' },
    sandboxNetwork: { ...pattern(NETWORK, 'An engine network name, as none.'), description: 'The engine network a worker in a container sandbox joins, as none; unset, the engine\'s own, which is open.' },
    terminalCommand: { type: 'array', items: strings, minItems: 1, description: 'The command that opens a terminal, the program first; the platform default when unset.' },
    worktreesBesideClone: bool('true puts worker worktrees beside the clone.', d.worktreesBesideClone),
    scheduleHours: whole(RANGE.hours, 'The hours a scheduled run runs before the watcher stops it.', d.scheduleHours),
    sessionHours: whole(RANGE.hours, 'The hours a pull request with cl:session and no worker, or an issue claim without a heartbeat, keeps the label.', d.sessionHours),
    watch: fields({
      owners: keyed(LOGIN, fields({ ...entry, repos: keyed(REPOSITORY, repoEntry, 'Its repositories with settings of their own.') }, 'A watched owner.'), 'The owners whose repositories the watcher polls, by login.'),
      repos: keyed(REPOSITORY, repoEntry, 'The repositories the watcher polls, by owner/repo.'),
      paused: { type: 'array', items: pattern(REPOSITORY, 'A repository as owner/repo.'), uniqueItems: true, description: 'The repositories where the watcher starts and merges nothing.' },
      cleanupTime: { ...pattern(TIME_OF_DAY, 'The daily cleanup\'s time, HH:MM.'), default: d.watch.cleanupTime },
      logLevel: { enum: [...LEVELS], default: d.watch.logLevel, description: 'The watcher\'s log level.' },
      logDays: whole(RANGE.logDays, 'The days the watcher keeps its log and task records.', d.watch.logDays),
    }, 'What the watcher polls and how it logs.'),
    notify: fields({ ntfy: pattern(/^https:\/\//, 'The https URL of an ntfy topic.'), heartbeat: pattern(/^https:\/\//, 'The https ping URL of a heartbeat check.'), command: { type: 'array', minItems: 1, prefixItems: [pattern(ABSOLUTE, 'The absolute path of the program.')], items: strings, description: 'A program and its arguments, run with no shell, that gets each notification as one JSON line on stdin.' }, providers: { type: 'array', uniqueItems: true, items: pattern(EXTENSION_PROVIDER, 'A notify provider of an approved extension, as <extension id>/<provider>.'), description: 'Notify providers of approved extensions, each of which gets every notification.' } }, 'Where the watcher sends notifications.'),
    containerEngine: { enum: [...CONTAINER_SANDBOXES], description: 'The container engine whose failure holds the watcher\'s starts.' },
    modelServers: keyed(MODEL_SERVER_ID, pattern(EXTENSION_PROVIDER, 'A model server of an approved extension, <extension id>/<provider>.'), 'The model servers of approved extensions by the OpenCode provider id whose candidates run on them: a routine job\'s candidate <provider id>/<model> starts its server.'),
    app: fields({
      stalePollMinutes: whole(RANGE.positive, 'The minutes after which Home marks the watcher\'s last poll red.', d.app.stalePollMinutes),
      failedTaskHours: whole(RANGE.positive, 'The hours within which Home marks a task that gave up red.', d.app.failedTaskHours),
      usageNearPoints: whole(RANGE.positive, 'The points below its usage line within which Home marks an account amber.', d.app.usageNearPoints),
    }, 'The thresholds of the app\'s Home.'),
  };
  forms['repos'] = keyed(REPOSITORY, fields(Object.fromEntries(REPO_KEYS.map((k) => [k, forms[k] ?? {}])), 'A repository\'s settings.'), 'The local config: each repository\'s settings, by owner/repo.');
  forms['owners'] = keyed(LOGIN, fields(Object.fromEntries(OWNER_KEYS.map((k) => [k, forms[k] ?? {}])), 'An owner\'s settings, for each of its repositories.'), 'The owner config: settings each repository of an owner takes, by login, under its repos section.');
  const effects: Record<string, Effect[]> = {
    ...EFFECTS,
    features: [...new Set(Object.keys(FEATURES).flatMap((k) => EFFECTS[`features.${k}`] ?? []))],
  };
  effects['repos'] = [...new Set(REPO_KEYS.flatMap((k) => effects[k] ?? []))];
  effects['owners'] = [...new Set(OWNER_KEYS.flatMap((k) => effects[k] ?? []))];
  const keys = [...new Set([...USER_KEYS, ...REPO_KEYS, ...PROJECT_KEYS])].filter((k) => k !== '$schema');
  const named = [...keys, ...Object.keys(FEATURES).map((k) => `features.${k}`)];
  for (const key of Object.keys(effects)) if (!named.includes(key)) throw new Refused(`--schema: EFFECTS names ${key}, which no layer takes`);
  const properties = Object.fromEntries(keys.map((key) => {
    const own = PROJECT_KEYS.includes(key) ? project.properties[key] : undefined;
    if (PROJECT_KEYS.includes(key) && !own) throw new Refused(`--schema: cedarloom.schema.json has no ${key}`);
    const form = USER_KEYS.includes(key) ? forms[key] : { $ref: `#/$defs/project/properties/${key}` };
    if (!form) throw new Refused(`--schema: no definition of ${key}`);
    return [key, {
      ...form,
      'x-scopes': [...(USER_KEYS.includes(key) ? ['user'] : []), ...(OWNER_KEYS.includes(key) ? ['owner'] : []), ...(REPO_KEYS.includes(key) ? ['local'] : []), ...(PROJECT_KEYS.includes(key) ? ['project'] : [])],
      ...(effects[key]?.length ? { 'x-effect': effects[key] } : {}),
      ...(own && USER_KEYS.includes(key) ? { 'x-project': { $ref: `#/$defs/project/properties/${key}` } } : {}),
    }];
  }));
  for (const key of Object.keys(forms)) if (!keys.includes(key)) throw new Refused(`--schema: a definition of ${key}, which no layer takes`);
  const defs = Object.fromEntries(Object.entries(project).filter(([k]) => !['$schema', '$id', 'title'].includes(k)));
  const defaults = (readJson(DEFAULTS) as { grades: Grades }).grades;
  return { $schema: project['$schema'], title: 'CedarLoom config', description: 'Every key of the user config, an owner\'s and a repository\'s section in it (owner, local) and the project config.', type: 'object', 'x-agents': agentModelsOf(defaults), $defs: { project: defs }, properties };
}

// Compared as real paths, so the command line also runs through a symlinked folder.
const isMain = () => { try { return realpathSync(process.argv[1] ?? '') === realpathSync(fileURLToPath(import.meta.url)); } catch { return false; } };
/** The loader's command line, over this process's arguments. */
export function runCommand() {
  try {
    main();
  } catch (error) {
    if (!(error instanceof Refused) && codeOf(error) !== 'ERR_PARSE_ARGS_UNKNOWN_OPTION' && codeOf(error) !== 'ERR_PARSE_ARGS_INVALID_OPTION_VALUE') throw error;
    console.error((error as Error).message);
    process.exitCode = 1;
  }
}
if (isMain()) runCommand();
