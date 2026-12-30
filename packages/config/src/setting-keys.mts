// Which layer may hold which top-level key, and how the layers' values of a key count. A key's type, default, check, form and effect are
// in its kind's file (settings-*.mts). An object whose fields each have a layer of their own is also left out of SOURCE_KEYS (resolve.mts).

// The settings a repo layer (local or project) may hold besides models, and those only the user config may hold.
export const REPO_SETTINGS = ['features', 'guard', 'mode', 'reviewSpecs', 'reviewFindings', 'decisions', 'sensitivePaths', 'generated', 'ownerPaths', 'trustedAuthors', 'reviewBots', 'branchRules', 'alerts', 'resumeOnReply', 'stacks', 'daysKept', 'dispatchWorkflows', 'scoring', 'bench', 'providers', 'labels', 'flow', 'gate'];
// workerPermissionMode, workers, session, sandbox, sandboxDomains, sandboxNetwork, sandboxRuntime and terminalCommand are user-only: a project config must
// not raise what a worker may do, take it out of its sandbox, open its network, weaken its runtime or name a command this machine runs; nor may it send this machine's notifications elsewhere (notify), open it to a sender of alerts (hooks), let an account answer for its owner (chat) or name the engine whose failure holds
// its starts (containerEngine).
// agents and grades are user-only for the same reason: only the owner names an agent other than Claude. pluginAgent names the agent whose
// plugin install the cedarloom command runs on this machine. usage sets the accounts this machine's workers use up, and caps the usage
// metrics that stop them.
export const USER_ONLY = ['agents', 'accounts', 'grades', 'pluginAgent', 'usage', 'caps', 'maxWorkers', 'maxOpenPullRequests', 'maxNeedsOwner', 'maxTokensPerWeek', 'mergeHours', 'workerPermissionMode', 'workers', 'session', 'sandbox', 'sandboxDomains', 'sandboxNetwork', 'sandboxRuntime', 'terminalCommand', 'worktreesBesideClone', 'sessionHours', 'watch', 'notify', 'hooks', 'chat', 'containerEngine', 'modelServers', 'app'];
// daysKept decides what this machine deletes, mode whether its sessions ask the user, and dispatchWorkflows which workflows the
// guard lets a session dispatch: a project config, which any merged pull request can change, may set none of them. Of scoring, it
// sets only scorers: sample decides how much of this machine's usage the judge spends. bench sets what a bench run spends, as
// features.bench does. try names commands this machine runs outside any sandbox. providers picks the host the watcher merges on and the tracker whose labels it trusts, and labels the names
// the guard and the watcher trust as the owner's. reviewFindings decides whether the details of a security finding are published.
export const NOT_PROJECT = [...USER_ONLY, 'daysKept', 'mode', 'reviewFindings', 'dispatchWorkflows', 'bench', 'providers', 'labels', 'rules', 'try'];
// The user config's keys; `monitor` holds the monitor's switches and the mishap log's folder, which the kaizen skill's mishap.mts reads and checks alone, and `rules` the
// organization's rules file (organizationRules), and in a repos section that repository's local rules file (localRules). A project config holds
// neither: it must not add instructions to every session.
// autonomy holds in every repository; an owners or repos entry's goes over it, and a project config's only asks more.
export const USER_KEYS = ['$schema', 'models', 'monitor', 'owners', 'repos', 'rules', 'autonomy', 'kaizen', ...REPO_SETTINGS, ...USER_ONLY];
const SHARED_KEYS = ['models', 'rules', ...REPO_SETTINGS];
// What only the watcher, the autonomy and cedarloom try read of a repos entry, which the project config's own keys of these names (priority, autonomy, limits) only tighten.
export const ENTRY_KEYS = ['path', 'watched', 'workMode', 'whoseWork', 'priority', 'autonomy', 'session', 'maxWorkers', 'maxOpenPullRequests', 'maxTokensPerWeek', 'areas', 'try'];
export const REPO_KEYS = [...SHARED_KEYS, ...ENTRY_KEYS];
// An owner section holds a repos section's keys but rules, path, watched, areas and try: a local rules file, a clone, whether it is left alone, its areas and the commands that run it belong to one repository.
export const OWNER_KEYS = REPO_KEYS.filter((k) => !['rules', 'path', 'watched', 'areas', 'try'].includes(k));
// The keys of an owner's or a repository's section that hold a value of their own there: the top-level ones of these names hold for the whole
// machine, and the sections' under limits.
export const MACHINE_LIMITS = ['maxWorkers', 'maxOpenPullRequests', 'maxTokensPerWeek'];
// The keys of watch that held a project's settings, which the loader refuses: they lie in owners and repos alone.
export const PLACED = ['owners', 'repos', 'paused'];
// The project config holds only these keys; priority, autonomy and limits, its repository's watcher limits, for which the user
// config's repos entry has keys of its own. Which layer may set which step at a flow point is POINTS' (packages/config/src/flow.mts).
export const PROJECT_KEYS = ['$schema', 'priority', 'autonomy', 'extensions', ...SHARED_KEYS.filter((k) => !NOT_PROJECT.includes(k)), 'limits'];
// The switches a project config only turns off, and the lists that add up over the layers (resolveConfig).
export const OFF_ONLY = ['alerts.enabled', 'resumeOnReply', 'stacks'];
export const ADDED_UP = ['sensitivePaths', 'generated', 'trustedAuthors', 'reviewBots.logins', 'dispatchWorkflows'];
