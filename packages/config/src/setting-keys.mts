// Which layer may hold which top-level key, and how the layers' values of a key count. A key's type, default, check, form and effect are
// in its kind's file (settings-*.mts). An object whose fields each have a layer of their own is also left out of SOURCE_KEYS (resolve.mts).
import { RISKS } from '@cedarloom/shared/ranks';

// The settings a repo layer (local or project) may hold besides models, and those only the user config may hold.
export const REPO_SETTINGS = ['features', 'mode', 'merge', 'reviewSpecs', 'reviewFindings', 'decisions', 'sensitivePaths', 'generated', 'ownerPaths', 'trustedAuthors', 'reviewBots', 'alerts', 'resumeOnReply', 'stacks', 'daysKept', 'dispatchWorkflows', 'scoring', 'bench', 'providers', 'labels', 'flow', 'gate'];
// workerPermissionMode, workers, session, sandbox, sandboxDomains, sandboxNetwork and terminalCommand are user-only: a project config must
// not raise what a worker may do, take it out of its sandbox, open its network or name a command this machine runs; nor may it send this machine's notifications elsewhere (notify) or name the engine whose failure holds
// its starts (containerEngine).
// agents and grades are user-only for the same reason: only the owner names an agent other than Claude. pluginAgent names the agent whose
// plugin install the cedarloom command runs on this machine. usage sets the accounts this machine's workers use up, and caps the usage
// metrics that stop them. levels names the owner's own needsHuman levels, tables of what CedarLoom does without the owner.
export const USER_ONLY = ['agents', 'accounts', 'grades', 'pluginAgent', 'usage', 'caps', 'maxWorkers', 'maxOpenPullRequests', 'maxNeedsOwner', 'mergeHours', 'workerPermissionMode', 'workers', 'session', 'sandbox', 'sandboxDomains', 'sandboxNetwork', 'terminalCommand', 'worktreesBesideClone', 'levels', 'scheduleHours', 'sessionHours', 'watch', 'notify', 'containerEngine', 'modelServers', 'app'];
// daysKept decides what this machine deletes, mode whether its sessions ask the user, and dispatchWorkflows which workflows the
// guard lets a session dispatch: a project config, which any merged pull request can change, may set none of them. Of scoring, it
// sets only scorers: sample decides how much of this machine's usage the judge spends. bench sets what a bench run spends, as
// features.bench does. providers picks the host the watcher merges on and the tracker whose labels it trusts, and labels the names
// the guard and the watcher trust as the owner's. reviewFindings decides whether the details of a security finding are published.
export const NOT_PROJECT = [...USER_ONLY, 'daysKept', 'mode', 'reviewFindings', 'dispatchWorkflows', 'bench', 'providers', 'labels', 'rules'];
// The user config's keys; `monitor` holds the monitor's switches and the mishap log's folder, which mishap.mts reads and checks alone, and `rules` the
// organization's rules file (organizationRules), and in a repos section that repository's local rules file (localRules). A project config holds
// neither: it must not add instructions to every session.
// needsHuman at its top level takes only never or a level of levels, which overrides every repository's level (watch entries and project
// configs take the others); actions there overrides rows of every repository's level, and a watch entry's actions its own.
export const USER_KEYS = ['$schema', 'models', 'monitor', 'owners', 'repos', 'rules', 'needsHuman', 'actions', 'kaizen', ...REPO_SETTINGS, ...USER_ONLY];
export const REPO_KEYS = ['models', 'rules', ...REPO_SETTINGS];
// An owner section holds a repos section's keys but rules: a local rules file belongs to one repository.
export const OWNER_KEYS = REPO_KEYS.filter((k) => k !== 'rules');
// The project config holds only these keys; priority, needsHuman, actions and limits, its repository's watcher limits, only there, as the user
// config's watch entry sets them on this machine. Which layer may set which step at a flow point is POINTS' (packages/config/src/flow.mts).
export const PROJECT_KEYS = ['$schema', 'priority', 'needsHuman', 'actions', 'extensions', ...REPO_KEYS.filter((k) => !NOT_PROJECT.includes(k)), 'limits'];
// The keys of a repository's watch entry, under watch.repos or an owner's watch.owners.<login>.repos.
export const WATCH_REPO_KEYS = ['path', 'priority', 'needsHuman', 'actions', 'enabled', 'session', 'maxWorkers', 'maxOpenPullRequests', 'areas'];
// The switches any layer turns off, and the lists that add up over the layers (resolveConfig).
export const OFF_WINS = ['merge', 'alerts.enabled', 'alerts.fix', 'resumeOnReply', 'stacks', ...RISKS.map((r) => `reviewBots.fix.${r}`)];
export const ADDED_UP = ['sensitivePaths', 'generated', 'trustedAuthors', 'reviewBots.logins', 'dispatchWorkflows'];
