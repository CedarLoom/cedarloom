import { homedir, tmpdir } from 'node:os';
import { isAbsolute, join } from 'node:path';
import { type Host, listErrors, listProblem, PLUGIN_ID, REPOSITORY } from './host.mts';

// Claude Code's models and efforts. Rank for "never lower": the model first, then the effort. An effort below medium is refused on every agent.
export const MODELS = ['haiku', 'sonnet', 'opus', 'fable'];
export const EFFORTS = ['medium', 'high', 'xhigh', 'max'];
export const rank = (c: { model: string; effort?: string | undefined }) => MODELS.indexOf(c.model) * EFFORTS.length + EFFORTS.indexOf(c.effort ?? '');
// The model with a usage bucket of its own, named as the model, which models.fableFallback covers once it is full.
const FABLE_BUCKET = 'fable';
export const FABLE = { agent: 'claude', model: FABLE_BUCKET } as const;
// Claude Code's permission modes (https://code.claude.com/docs/en/permission-modes) without plan, which does no work headless; the
// session providers accept the same list.
export const WORKER_MODES = ['default', 'acceptEdits', 'auto', 'dontAsk', 'bypassPermissions'];

export const claude = {
  name: 'Claude Code',
  program: 'claude',
  otherProcess: null,
  bundle: 'claude-code',
  files: ['.claude-plugin/', 'claude-code/', 'hooks/claude-code.json'],
  hookFile: 'hooks/claude-code.json',
  modes: WORKER_MODES,
  modelProblem: (model) => listProblem('--model', model, MODELS, 'claude'),
  effortProblem: (effort) => listProblem('--effort', effort, EFFORTS, 'claude'),
  candidate: { model: (model) => listErrors(model, MODELS), effort: (effort) => listErrors(effort, EFFORTS) },
  grade: 'model',
  efforts: EFFORTS,
  rank,
  vendor: () => 'claude',
  quota: 'account',
  envFile: 'CLAUDE_ENV_FILE',
  // Claude's 5.6 models default to medium.
  defaultEffort: 'high',
  token: { key: 'claudeToken', env: 'CLAUDE_CODE_OAUTH_TOKEN' },
  // hooks/claude-code.json is Claude Code's own hook file.
  hooks: {
    events: { SessionStart: true, SubagentStart: true, UserPromptExpansion: true, UserPromptSubmit: true },
    tools: {
      'hooks/guard/guard.mts Bash|Monitor|PowerShell': true,
      'hooks/guard/guard.mts Write|Edit|MultiEdit|NotebookEdit': true,
      'hooks/ask/ask.mts AskUserQuestion|EnterPlanMode': true,
    },
    folder: true,
  },
  agents: { file: (agent) => `claude-code/agents/${agent}.md`, tools: null },
  install: (ref) => [`claude plugin marketplace add ${REPOSITORY}#${ref}`, `claude plugin install ${PLUGIN_ID} --scope user`],
  repair: null,
  projectFolders: true,
  benchesNewModels: true,
  marksSubagents: true,
  envVersion: (env) => /^claude-code_(\d+)-(\d+)-(\d+)(?:_|$)/.exec(env['AI_AGENT'] ?? '')?.slice(1).join('.') ?? null,
  stateFolder: (env) => env['CLAUDE_CONFIG_DIR'] || join(env['HOME'] || homedir(), '.claude'),
  noMainInterface: null,
  // https://code.claude.com/docs/en/env-vars: CLAUDE_CODE_TMPDIR.
  scratch: { root: ({ CLAUDE_CODE_TMPDIR: set }) => join(set && isAbsolute(set) ? set : process.platform === 'darwin' ? '/tmp' : tmpdir(), `claude-${process.getuid?.()}`), folder: null },
  stateVar: 'CLAUDE_CONFIG_DIR',
  workerSettings: true,
  ownSandbox: false,
  minimum: 'claudeCode',
  container: { plugin: null, config: null, env: (home) => ({ CLAUDE_CONFIG_DIR: join(home, '.claude'), DISABLE_AUTOUPDATER: '1' }), args: [] },
  process: { id: 'CLAUDE_PID', entrypoint: 'CLAUDE_CODE_ENTRYPOINT', data: 'CLAUDE_PLUGIN_DATA' },
  // https://code.claude.com/docs/en/output-styles: the value's letter case counts.
  shortAnswers: {
    key: 'outputStyle',
    value: 'Concise',
    file: 'settings.json',
    project: { local: '.claude/settings.local.json', shared: '.claude/settings.json' },
    own: (text) => (JSON.parse(text) as { outputStyle?: string } | null)?.outputStyle,
    gone: 'cedarloom:CedarLoom',
  },
} satisfies Host;
