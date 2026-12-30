// What CedarLoom knows of a host, the agent CLI a session or a worker runs on. Each host is one file beside this one, and Host makes
// each fact required, so a new host cannot leave one out; registry.mts lists them.

// The hooks of the plugin's hooks/claude-code.json: its events, and its PreToolUse hooks as "<script> <matcher>".
type HookEvent = 'SessionStart' | 'SubagentStart' | 'UserPromptExpansion' | 'UserPromptSubmit';
type ToolHook =
  | 'hooks/guard/guard.mts Bash|Monitor|PowerShell'
  | 'hooks/guard/guard.mts Write|Edit|MultiEdit|NotebookEdit'
  | 'hooks/guard/guard.mts mcp__.*'
  | 'hooks/ask/ask.mts AskUserQuestion|EnterPlanMode';
// What the host runs a Claude Code hook on (its MCP tools by a pattern of their names): its event of the same name (true), its tool or tools, or lacks: why it has no counterpart.
type RunsOn = true | string | string[] | { lacks: string };

// The folder of the lock an administrator puts on the guard (docs/plugins/guard.md): the files a host's locked settings run.
export const LOCK_FOLDER = '/etc/cedarloom';

// What a review command reviews and runs on: the commit the change starts at, the reviewer's model and effort, the file its answer goes to, and
// whether the step's worker runs hooks without stored trust, which a CLI the command starts may then do too.
type ReviewTarget = { base: string; model: string; effort?: string | undefined; answer: string; bypassHookTrust: boolean };

export type Host = {
  // The name people read.
  name: string;
  // The CLI's program on PATH.
  program: string;
  // The other name the CLI's process runs under and a folder of its path then, since another program has that name too; null: it has none.
  otherProcess: { name: string; folder: string } | null;
  // The folder of the host's built plugin, plugins/<bundle>.
  bundle: string;
  // The plugin's files only this host loads, by path from the plugin folder: a folder ends in /.
  files: string[];
  // The one of them that names its hooks: a plugin folder that holds it serves the host.
  hookFile: string;
  // The permission modes a worker runs in.
  modes: string[];
  // Why a worker takes no such model or effort, as the end of a usage error; null where it does.
  modelProblem: (model: string) => string | null;
  effortProblem: (effort: string) => string | null;
  // A model candidate as the config names it. model and effort: what is wrong with its value, each as the end of a config error; effort
  // null: a candidate has none, as the model's name holds it.
  candidate: { model: (model: unknown) => string[]; effort: ((effort: unknown) => string[]) | null };
  // What a grade lists on the host: one model with its effort, a list of models, or a list of open models, which run on the route a pick finds.
  grade: 'model' | 'models' | 'openModels';
  // The efforts a role's effort sets on a candidate, the weakest first; null: a candidate keeps its own.
  efforts: string[] | null;
  // A candidate's rank for "never lower"; null: the host's model names have none, so its candidates set no floor and a project config names none.
  rank: ((c: { model: string; effort?: string | undefined }) => number) | null;
  // The vendor of a model it serves, by the agent of that vendor.
  vendor: (model: string) => string;
  // What the usage windows of its accounts count: every model together, or each model alone.
  quota: 'account' | 'model';
  // The variable that names a file whose exports each shell command of a session gets; null: it has none.
  envFile: string | null;
  // The effort of a worker whose start names a model and none; null: the CLI's own default.
  defaultEffort: string | null;
  // The user config key under workers of a sandboxed worker's token and the variable the CLI reads it from (experimental: untested
  // live); null: the host runs in no sandbox but none.
  token: { key: 'claudeToken' | 'codexToken' | 'antigravityToken'; env: string; experimental?: true } | null;
  // folder: whether a tool hook's input names the folder the shell command runs in. asks: whether the host puts a tool hook's question
  // (permissionDecision ask) to the user and runs the call only on a yes; false also where that is not known, as another host may run it.
  hooks: { events: Record<HookEvent, RunsOn>; tools: Record<ToolHook, RunsOn>; folder: boolean; asks: boolean };
  // The host's file of a plugin agent, by path from the plugin folder. tools: Claude Code's tool names as the file names them, a tool
  // without a counterpart left out; null: the file takes Claude Code's names or none.
  agents: { file: (agent: string) => string; tools: Record<string, string> | null };
  // The commands that install the plugin from ref, a generated branch or tag, in order.
  install: (ref: string) => string[];
  // How a person renews the installed plugin, as an order; null: cedarloom update renews it.
  repair: string | null;
  // The CLI's own sign-in, to its one account. args: the command a person runs in a terminal, none where the CLI asks as it starts; also: its
  // other commands that store or print a sign-in, which the guard refuses with it. state: the command that says whether it is signed in, by a
  // line of its output; null: it has none. app: CedarLoom runs args for the owner without a terminal: pages, the hosts its sign-in link leads
  // to, and code, whether it then reads the code that page shows on its standard input; null: a person runs it by hand.
  signIn: {
    args: string[]; also: string[][];
    state: { args: string[]; signedIn: RegExp; signedOut: RegExp } | null;
    app: { pages: string[]; code: boolean } | null;
  };
  // Whether the CLI keeps a folder per project with its sessions' transcripts and its auto memory, as CedarLoom reads them.
  projectFolders: boolean;
  // Whether the token rows of a subagent are marked as one; false: it runs as a session of its own, unmarked. true where CedarLoom reads no rows.
  marksSubagents: boolean;
  // The CLI's version as it names it in the environment of what it starts; null: the environment names none.
  envVersion: (env: NodeJS.ProcessEnv) => string | null;
  // The folder the CLI keeps its settings and plugins in.
  stateFolder: (env: NodeJS.ProcessEnv) => string;
  // Why a worker does not run in the CLI's main interface, as the end of a start error; null: it does.
  noMainInterface: string | null;
  // The folder that holds the scratch folder the CLI gives each session, as root/<project>/<session>/, or as root/<session>/<folder>/ in the
  // folder of a session's conversation, which stays; null: the CLI documents none of a session's own that a cleanup may take.
  scratch: { root: (env: NodeJS.ProcessEnv) => string; folder: string | null } | null;
  // The variable that names stateFolder; null: none moves it.
  stateVar: string | null;
  // Whether the CLI takes a worker's settings and plugin folders as options (--settings, --plugin-dir). Such a worker runs with settings
  // CedarLoom writes, its hooks and pinned environment among them, loads extension agent plugins, and can run on another account.
  workerSettings: boolean;
  // Whether the CLI starts a sandbox of its own around its commands, which does not start inside another one.
  ownSandbox: boolean;
  // The oldest version of the CLI a worker runs on: its key in the plugin's release.json, and update, how to get a newer one, as the end of
  // a start error; null: any version.
  minimum: { key: string; update: string } | null;
  // What a worker's container gives the CLI, its paths below the worker's HOME: the folder it loads the plugin from (null: the worker's
  // options name it), a config file with its text, its variables and its first arguments; null: the host runs in no container.
  container: { plugin: string | null; config: { path: string; text: string } | null; env: (home: string) => Record<string, string>; args: string[] } | null;
  // The variables the host sets for a hook: its process id, how the session was started and the plugin's data folder; null: it sets none.
  process: { id: string; entrypoint: string; data: string } | null;
  // What switches the plugin and its hooks on, for the guard (packages/guard/src/host-switches.mts). settings: the user's settings files;
  // unmade: whether one counts before it is made. project: a project's settings files, as patterns of their path's end, and folders, the
  // folders that hold them. plugins: the plugin as the CLI installed it, and lists, its lists of installed plugins. vars: the variables
  // that lead it to other settings or plugins. bare: those that start it without hooks. packages: the npm packages that run it, by last name, or with
  // their scope where the last name alone says too little.
  switches: {
    settings: (env: NodeJS.ProcessEnv) => string[]; unmade: boolean; project: string[]; folders: string[];
    plugins: (env: NodeJS.ProcessEnv) => string[]; lists: (env: NodeJS.ProcessEnv) => string[];
    vars: string[]; bare: string[]; packages: string[];
  };
  // The settings only an administrator writes, where the CLI runs a hook from them whatever the user's settings say. file: where they
  // stand; shared: whether other settings of the administrator stand in the same file; text: the settings that run the command line run
  // before each shell, file and MCP tool; holds: whether a file's text has them; shell: whether the CLI starts the command line through the user's shell; broken: what a file the CLI cannot read does; null: the CLI
  // has none CedarLoom uses.
  lock: { file: (platform: NodeJS.Platform) => string; shared: boolean; text: (run: string[]) => string; holds: (text: string, run: string[]) => boolean; shell: boolean; broken: string } | null;
  // The CLI's own setting for short answers: its key and the value for them, the file in stateFolder that holds it, project, a
  // project's own files that hold it too (local, kept out of git, wins over shared, and the main checkout's local over a linked worktree's),
  // own, the value in such a file's text, and gone, a value of it that names nothing any more; null: the CLI documents none a user or start sets.
  shortAnswers: { key: string; value: string; file: string; project?: { local: string; shared: string }; own: (text: string) => string | undefined; gone?: string } | null;
  // The CLI's own command for a review and for a security review of a change, as a worker's brief says how to run it; null: its
  // documentation names none a worker can start, so CedarLoom's skill makes the review. against: the ref the command compares with in
  // place of the change's base. replacedIn: the folders of a repository whose files can replace the command by its name.
  reviewCommands: Record<'review' | 'securityReview', { how: (on: ReviewTarget) => string; against?: string } | null> & { replacedIn: string[] };
};

export const REPOSITORY = 'CedarLoom/cedarloom';
// The plugin's id in a marketplace.
export const PLUGIN_ID = 'cedarloom@cedarloom';

// Codex, Antigravity, OpenCode and Copilot CLI run a worker unattended in these permission modes only.
export const UNATTENDED = ['auto', 'bypassPermissions'];
// An effort below medium in an Antigravity slug's suffix or an OpenCode variant, and a vendor model name.
export const LOW = /(?:^|-)(?:minimal|low)$/i;
export const VENDOR_MODEL = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,63}$/;
export const vendorModelProblem = (model: string, agent: string) => (VENDOR_MODEL.test(model) ? null : `--model must be a model name of letters, digits, ., _, : and - for ${agent}`);
// The errors of a candidate's vendor model name and of an effort off list, as a config error ends.
export const vendorModelErrors = (model: unknown) => (typeof model === 'string' && VENDOR_MODEL.test(model) ? [] : ['must be a model name of letters, digits, ., _, : and -']);
export const listErrors = (value: unknown, list: string[]) => (list.includes(value as string) ? [] : [`must be one of ${list.join(', ')}`]);
export const listProblem = (flag: string, value: string, list: string[], agent: string) => (list.includes(value) ? null : `${flag} must be one of ${list.join(', ')} for ${agent}`);
