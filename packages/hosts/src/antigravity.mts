import { homedir } from 'node:os';
import { join } from 'node:path';
import { type Host, LOW, REPOSITORY, UNATTENDED, vendorModelErrors, vendorModelProblem } from './host.mts';

const antigravityFolder = (env: NodeJS.ProcessEnv) => join(env['HOME'] || homedir(), '.gemini');

export const antigravity = {
  name: 'Antigravity',
  program: 'agy',
  // The Homebrew cask runs it as antigravity under its cask folder. The desktop app is no session: Antigravity on macOS, and antigravity
  // on Linux, whose ps prints no folder.
  otherProcess: { name: 'antigravity', folder: '/antigravity-cli/' },
  bundle: 'antigravity',
  // Antigravity reads agents/ and hooks.json from the plugin root alone.
  files: ['.antigravity-plugin/', 'agents/', 'hooks.json', 'hooks/antigravity.mts'],
  hookFile: 'hooks.json',
  modes: UNATTENDED,
  modelProblem: (model) => vendorModelProblem(model, 'antigravity') ?? (LOW.test(model) ? '--model names an effort below medium' : null),
  effortProblem: () => '--effort is for claude, codex and opencode: an Antigravity model name holds its effort',
  candidate: { model: (model) => [...vendorModelErrors(model), ...(typeof model === 'string' && LOW.test(model) ? ['names an effort below medium'] : [])], effort: null },
  grade: 'models',
  efforts: null,
  rank: null,
  // Antigravity serves Claude models too.
  vendor: (model) => (/^claude-/i.test(model) ? 'claude' : 'antigravity'),
  quota: 'model',
  envFile: null,
  defaultEffort: null,
  token: { key: 'antigravityToken', env: 'GEMINI_API_KEY', experimental: true },
  // https://antigravity.google/docs/hooks
  hooks: {
    events: {
      SessionStart: true,
      SubagentStart: { lacks: 'Antigravity has no subagent start event; a subagent works from its brief' },
      UserPromptExpansion: { lacks: 'Antigravity has no prompt-expansion event; /away runs the away script' },
      UserPromptSubmit: { lacks: 'Antigravity\'s hooks have no prompt-submit event (PreInvocation may fire at each model step); the question switch reads the away state at each ask_question call' },
    },
    tools: {
      // With the tool that acts on a running command and the one that runs a script, which Claude Code's hooks have no group for.
      'hooks/guard/guard.mts Bash|Monitor|PowerShell': ['run_command', 'manage_task', 'run_workflow'],
      'hooks/guard/guard.mts Write|Edit|MultiEdit|NotebookEdit': ['write_file', 'edit_file'],
      // One tool for every server, or with eager loading one per MCP tool (https://antigravity.google/docs/hooks).
      'hooks/guard/guard.mts mcp__.*': ['call_mcp_tool', 'mcp_.*'],
      'hooks/ask/ask.mts AskUserQuestion|EnterPlanMode': 'ask_question',
    },
    folder: false,
    asks: false,
  },
  agents: {
    file: (agent) => `agents/${agent}.md`,
    tools: { Read: 'read_file', Grep: 'read_file', Glob: 'read_file', Edit: 'edit_file', Write: 'write_file', Bash: 'run_command', WebFetch: 'search_web', WebSearch: 'search_web', Agent: 'invoke_subagent' },
  },
  install: (ref) => [`agy plugin install https://github.com/${REPOSITORY}/tree/${ref}/plugins/antigravity`],
  repair: null,
  // agy lists no sign-in command: it asks as it starts.
  signIn: { args: [], also: [], state: null, app: null },
  projectFolders: false,
  marksSubagents: false,
  envVersion: () => null,
  stateFolder: antigravityFolder,
  noMainInterface: null,
  // The CLI's alone: the desktop app keeps its conversations in .gemini/antigravity.
  scratch: { root: (env) => join(env['HOME'] || homedir(), '.gemini', 'antigravity-cli', 'brain'), folder: 'scratch' },
  stateVar: null,
  workerSettings: false,
  ownSandbox: true,
  minimum: null,
  container: {
    // Where agy loads a global plugin from.
    plugin: '.gemini/config/plugins/cedarloom',
    config: null,
    env: () => ({ AGY_CLI_DISABLE_AUTO_UPDATE: 'true' }),
    // The session setting that signs it in with GEMINI_API_KEY, never saved.
    args: ['--settings', JSON.stringify({ modelProvider: 'gemini' })],
  },
  process: null,
  switches: {
    settings: () => [],
    unmade: false,
    project: [],
    folders: [],
    plugins: (env) => [join(antigravityFolder(env), 'antigravity', 'plugins', 'cedarloom'), join(antigravityFolder(env), 'config', 'plugins', 'cedarloom')],
    lists: () => [],
    vars: [],
    bare: [],
    packages: [],
  },
  lock: null,
  // Its verbosity sets how much of the work the conversation shows, not how the agent writes (https://antigravity.google/docs/cli-settings).
  shortAnswers: null,
  // https://antigravity.google/docs/cli/reference/ names none.
  reviewCommands: { review: null, securityReview: null, replacedIn: [] },
} satisfies Host;
