import { readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { json } from '@cedarloom/shared/jsonc';
import { type Host, listErrors, listProblem, PLUGIN_ID, REPOSITORY, UNATTENDED, vendorModelErrors, vendorModelProblem } from './host.mts';

// --effort also takes low, below what CedarLoom starts (https://docs.github.com/en/copilot/reference/copilot-cli-reference/cli-command-reference#command-line-options).
export const COPILOT_EFFORTS = ['medium', 'high', 'xhigh', 'max'];

// The shell, file and agent tools that only read, so no hook runs on them. A tool of the reference is here or in hooks.tools below
// (https://docs.github.com/en/copilot/reference/copilot-cli-reference/cli-command-reference#tool-availability-values).
export const COPILOT_READS = ['list_bash', 'list_powershell', 'read_bash', 'read_powershell', 'view', 'list_agents', 'read_agent'];

// The tools that write and run workflows, which a worker starts without.
export const WORKFLOW_TOOLS = ['run_dynamic_workflow', 'dynamic_workflows_manage'];

// The facts are from https://docs.github.com/en/copilot/reference/copilot-cli-reference; what a real run has shown: docs/plugins/copilot.md.
const copilotFolder = (env: NodeJS.ProcessEnv) => env['COPILOT_HOME'] || join(env['HOME'] || homedir(), '.copilot');

export const copilot = {
  name: 'Copilot CLI',
  program: 'copilot',
  otherProcess: null,
  bundle: 'copilot',
  files: ['plugin.json', 'copilot/', 'hooks/copilot.mts'],
  hookFile: 'copilot/hooks.json',
  modes: UNATTENDED,
  modelProblem: (model) => vendorModelProblem(model, 'copilot'),
  effortProblem: (effort) => listProblem('--effort', effort, COPILOT_EFFORTS, 'copilot'),
  // Not every model has effort levels.
  candidate: { model: vendorModelErrors, effort: (effort) => (effort === undefined ? [] : listErrors(effort, COPILOT_EFFORTS)) },
  grade: 'model',
  efforts: COPILOT_EFFORTS,
  rank: null,
  // Copilot serves the models of several vendors.
  vendor: (model) => (/^claude-/i.test(model) ? 'claude' : /^gpt-/i.test(model) ? 'codex' : /^gemini-/i.test(model) ? 'antigravity' : 'copilot'),
  quota: 'account',
  envFile: null,
  defaultEffort: null,
  token: null,
  // https://docs.github.com/en/copilot/reference/hooks-reference
  hooks: {
    events: {
      SessionStart: true,
      SubagentStart: true,
      UserPromptExpansion: { lacks: 'Copilot CLI has no prompt-expansion event; the away skill runs the away script' },
      UserPromptSubmit: { lacks: 'Copilot CLI drops what a prompt hook prints; the question switch reads the away state at each ask_user call' },
    },
    tools: {
      // With the tools that act on a running shell or a subagent, which Claude Code's hooks have no group for.
      'hooks/guard/guard.mts Bash|Monitor|PowerShell': ['bash', 'powershell', 'write_bash', 'write_powershell', 'stop_bash', 'stop_powershell', 'task', 'write_agent', ...WORKFLOW_TOOLS],
      // Some models write files with apply_patch instead of create and edit.
      'hooks/guard/guard.mts Write|Edit|MultiEdit|NotebookEdit': ['create', 'edit', 'str_replace_editor', 'apply_patch'],
      // <server>-<tool>; no tool of its own has a hyphen (https://docs.github.com/en/copilot/reference/hooks-reference).
      'hooks/guard/guard.mts mcp__.*': '.+-.+',
      'hooks/ask/ask.mts AskUserQuestion|EnterPlanMode': 'ask_user',
    },
    folder: false,
    asks: false,
  },
  // The tools are Copilot's aliases, which cover each shell and edit tool (https://docs.github.com/en/copilot/reference/custom-agents-configuration#tool-aliases).
  agents: {
    file: (agent) => `copilot/agents/cedarloom-${agent}.agent.md`,
    tools: { Read: 'read', Grep: 'search', Glob: 'search', Edit: 'edit', Write: 'edit', Bash: 'execute', WebFetch: 'web', WebSearch: 'web', Agent: 'agent', Skill: 'skill' },
  },
  // In the home folder, as Copilot also reads the settings of the project it runs in.
  install: (ref) => ['cd ~', `copilot plugin marketplace add ${REPOSITORY}#${ref}`, `copilot plugin install ${PLUGIN_ID}`],
  repair: null,
  signIn: { args: ['login'], also: [], state: null, app: null },
  projectFolders: false,
  marksSubagents: true,
  envVersion: () => null,
  stateFolder: copilotFolder,
  noMainInterface: 'Copilot CLI runs unattended with -p alone',
  // A session's files in session-state are the user's plans, checkpoints and results
  // (https://docs.github.com/en/copilot/reference/copilot-cli-reference/cli-config-dir-reference).
  scratch: null,
  stateVar: 'COPILOT_HOME',
  workerSettings: false,
  ownSandbox: false,
  // An older one may skip a plugin's hooks, the guard among them, in a folder the user has not trusted, as a new worktree is.
  minimum: { key: 'copilotCli', update: 'run copilot update' },
  container: null,
  process: null,
  switches: {
    settings: (env) => [join(copilotFolder(env), 'settings.json')],
    // Copilot keeps its list of installed plugins in config.json, which it alone writes, so its settings.json may not be there yet.
    unmade: true,
    project: ['\\.github\\/copilot\\/settings(?:\\.local)?\\.json'],
    folders: ['/.github', '/.github/copilot'],
    plugins: (env) => [join(copilotFolder(env), 'installed-plugins', 'cedarloom', 'cedarloom')],
    lists: (env) => [join(copilotFolder(env), 'config.json')],
    vars: ['COPILOT_HOME'],
    bare: [],
    packages: [],
  },
  lock: null,
  shortAnswers: null,
  // https://docs.github.com/en/copilot/reference/copilot-cli-reference/cli-command-reference: the agents /review and /security-review run.
  reviewCommands: {
    review: { how: ({ base }) => `your built-in \`code-review\` agent, started on \`git diff ${base}...HEAD\`` },
    securityReview: { how: ({ base }) => `your built-in \`security-review\` agent, started on \`git diff ${base}...HEAD\`` },
    replacedIn: ['.github/agents', '.claude/agents'],
  },
} satisfies Host;

// A settings file as an object, empty where there is none, or null for one that parse does not take.
function settingsIn(file: string, parse: (text: string) => unknown): object | null {
  let settings: unknown;
  try { settings = parse(readFileSync(file, 'utf8')); } catch (e) { return (e as NodeJS.ErrnoException).code === 'ENOENT' ? {} : null; }
  return !settings || typeof settings !== 'object' || Array.isArray(settings) ? null : settings;
}

/** Whether a settings file turns every hook off: the user's settings.json in folder (Copilot's state folder), those of the project at
 * root, none for null, and those in also. off is null for a file that is not read, and file names the one that gave the answer.
 * Copilot takes the key in snake_case too, and comments.
 * shortcut: the user's file is read as plain JSON, as a worker's start refuses one with comments; read it with json once a user keeps comments. */
export function hooksDisabled(folder: string, root: string | null, read?: (file: string) => object | null, also: string[] = []): { off: boolean | null; file: string } {
  const user = join(folder, 'settings.json');
  const project = root === null ? [] : ['.github/copilot', '.claude'].flatMap((dir) => ['settings.json', 'settings.local.json'].map((name) => join(root, dir, name)));
  let unread: string | undefined;
  for (const file of [user, ...project, ...also]) {
    const settings = read ? read(file) : settingsIn(file, file === user ? JSON.parse : json);
    if (settings === null) unread ??= file;
    else if (Object.entries(settings).some(([key, value]) => /^disable_?all_?hooks$/i.test(key) && value !== false)) return { off: true, file };
  }
  return unread === undefined ? { off: false, file: user } : { off: null, file: unread };
}
