import { homedir } from 'node:os';
import { join } from 'node:path';
import { type Host, listProblem, PLUGIN_ID, REPOSITORY } from './host.mts';

// Claude Code's models and efforts. Rank for "never lower": the model first, then the effort. An effort below medium is refused on every agent.
export const MODELS = ['haiku', 'sonnet', 'opus', 'fable'];
export const EFFORTS = ['medium', 'high', 'xhigh', 'max'];
export const rank = (c: { model: string; effort?: string | undefined }) => MODELS.indexOf(c.model) * EFFORTS.length + EFFORTS.indexOf(c.effort ?? '');
// Claude Code's permission modes (https://code.claude.com/docs/en/permission-modes) without plan, which does no work headless; the
// session providers accept the same list.
export const WORKER_MODES = ['default', 'acceptEdits', 'auto', 'dontAsk', 'bypassPermissions'];

export const claude = {
  name: 'Claude Code',
  program: 'claude',
  bundle: 'claude-code',
  files: ['.claude-plugin/', 'claude-code/', 'hooks/claude-code.json'],
  hookFile: 'hooks/claude-code.json',
  modes: WORKER_MODES,
  modelProblem: (model) => listProblem('--model', model, MODELS, 'claude'),
  effortProblem: (effort) => listProblem('--effort', effort, EFFORTS, 'claude'),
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
  },
  agents: { file: (agent) => `claude-code/agents/${agent}.md`, tools: null },
  install: (ref) => [`claude plugin marketplace add ${REPOSITORY}#${ref}`, `claude plugin install ${PLUGIN_ID} --scope user`],
  stateFolder: (env) => env['CLAUDE_CONFIG_DIR'] || join(env['HOME'] || homedir(), '.claude'),
} satisfies Host;
