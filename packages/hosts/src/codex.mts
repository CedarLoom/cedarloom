import { homedir } from 'node:os';
import { join } from 'node:path';
import { type Host, listErrors, listProblem, PLUGIN_ID, REPOSITORY, UNATTENDED, vendorModelErrors, vendorModelProblem } from './host.mts';

export const CODEX_EFFORTS = ['medium', 'high', 'xhigh'];

export const codex = {
  name: 'Codex',
  program: 'codex',
  otherProcess: null,
  bundle: 'codex',
  files: ['.codex-plugin/', 'codex/', 'hooks/codex.json'],
  hookFile: 'hooks/codex.json',
  modes: UNATTENDED,
  modelProblem: (model) => vendorModelProblem(model, 'codex'),
  effortProblem: (effort) => listProblem('--effort', effort, CODEX_EFFORTS, 'codex'),
  candidate: { model: vendorModelErrors, effort: (effort) => listErrors(effort, CODEX_EFFORTS) },
  grade: 'model',
  efforts: CODEX_EFFORTS,
  rank: null,
  vendor: () => 'codex',
  quota: 'account',
  envFile: null,
  defaultEffort: null,
  token: { key: 'codexToken', env: 'CODEX_API_KEY' },
  // https://learn.chatgpt.com/docs/hooks
  hooks: {
    events: {
      SessionStart: true,
      SubagentStart: true,
      UserPromptExpansion: { lacks: 'Codex has no prompt-expansion event; its UserPromptSubmit hook reads a typed $cedarloom:away' },
      UserPromptSubmit: true,
    },
    tools: {
      'hooks/guard/guard.mts Bash|Monitor|PowerShell': 'Bash',
      // Codex writes files through apply_patch alone.
      'hooks/guard/guard.mts Write|Edit|MultiEdit|NotebookEdit': 'apply_patch',
      'hooks/ask/ask.mts AskUserQuestion|EnterPlanMode': { lacks: 'Codex has no question tool or plan mode to refuse' },
    },
    folder: false,
  },
  agents: { file: (agent) => `codex/agents/cedarloom-${agent}.toml`, tools: null },
  install: (ref) => [`codex plugin marketplace add ${REPOSITORY}@${ref}`, `codex plugin add ${PLUGIN_ID}`],
  repair: null,
  projectFolders: false,
  benchesNewModels: false,
  marksSubagents: true,
  envVersion: () => null,
  stateFolder: (env) => env['CODEX_HOME'] || join(env['HOME'] || homedir(), '.codex'),
  noMainInterface: null,
  scratch: null,
  stateVar: 'CODEX_HOME',
  workerSettings: false,
  ownSandbox: true,
  minimum: null,
  container: {
    // The cache folder Codex loads the plugin from, `local` before any version. The config turns it on, and Codex runs its hooks without
    // stored trust (agent/codex.mts flags).
    plugin: '.codex/plugins/cache/cedarloom/cedarloom/local',
    config: { path: '.codex/config.toml', text: `[plugins."${PLUGIN_ID}"]\nenabled = true\n` },
    env: (home) => ({ CODEX_HOME: join(home, '.codex') }),
    args: [],
  },
  process: null,
  // https://developers.openai.com/codex/config-reference; unset, the model's default. A value in any table, as a profile's, is the user's own.
  shortAnswers: { key: 'model_verbosity', value: 'low', file: 'config.toml', own: (text) => /^[ \t]*["']?model_verbosity["']?[ \t]*=[ \t]*["']?(\w+)/m.exec(text)?.[1] },
} satisfies Host;
