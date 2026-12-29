import { homedir, tmpdir } from 'node:os';
import { isAbsolute, join } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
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

const claudeFolder = (env: NodeJS.ProcessEnv) => env['CLAUDE_CONFIG_DIR'] || join(env['HOME'] || homedir(), '.claude');
const pluginsFolder = (env: NodeJS.ProcessEnv) => env['CLAUDE_CODE_PLUGIN_CACHE_DIR'] || join(claudeFolder(env), 'plugins');

// env: the dynamic loader reads these before the hook's own command clears the environment.
const lockSettings = ([command, ...args]: string[]) => ({ env: { LD_PRELOAD: '', LD_AUDIT: '', LD_LIBRARY_PATH: '' }, hooks: { PreToolUse: ['Bash|Monitor|PowerShell', 'Write|Edit|MultiEdit|NotebookEdit', 'mcp__.*'].map((matcher) => ({ matcher, hooks: [{ type: 'command', command, args, onFailure: 'block' }] })) } });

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
      // https://code.claude.com/docs/en/hooks#match-mcp-tools
      'hooks/guard/guard.mts mcp__.*': true,
      'hooks/ask/ask.mts AskUserQuestion|EnterPlanMode': true,
    },
    folder: true,
    asks: true,
  },
  agents: { file: (agent) => `claude-code/agents/${agent}.md`, tools: null },
  install: (ref) => [`claude plugin marketplace add ${REPOSITORY}#${ref}`, `claude plugin install ${PLUGIN_ID} --scope user`],
  repair: null,
  signIn: {
    args: ['auth', 'login'], also: [['setup-token']],
    state: { args: ['auth', 'status', '--json'], signedIn: /"loggedIn":\s*true/, signedOut: /"loggedIn":\s*false/ },
    app: { pages: ['claude.com', 'claude.ai', 'platform.claude.com'], code: true },
  },
  projectFolders: true,
  marksSubagents: true,
  envVersion: (env) => /^claude-code_(\d+)-(\d+)-(\d+)(?:_|$)/.exec(env['AI_AGENT'] ?? '')?.slice(1).join('.') ?? null,
  stateFolder: claudeFolder,
  noMainInterface: null,
  // https://code.claude.com/docs/en/env-vars: CLAUDE_CODE_TMPDIR.
  scratch: { root: ({ CLAUDE_CODE_TMPDIR: set }) => join(set && isAbsolute(set) ? set : process.platform === 'darwin' ? '/tmp' : tmpdir(), `claude-${process.getuid?.()}`), folder: null },
  stateVar: 'CLAUDE_CONFIG_DIR',
  workerSettings: true,
  ownSandbox: false,
  minimum: { key: 'claudeCode', update: 'run claude update' },
  container: { plugin: null, config: null, env: (home) => ({ CLAUDE_CONFIG_DIR: join(home, '.claude'), DISABLE_AUTOUPDATER: '1' }), args: [] },
  process: { id: 'CLAUDE_PID', entrypoint: 'CLAUDE_CODE_ENTRYPOINT', data: 'CLAUDE_PLUGIN_DATA' },
  switches: {
    settings: (env) => [join(claudeFolder(env), 'settings.json')],
    unmade: false,
    // A project's, or a session job's own, which its worker's --settings names.
    project: ['\\.claude\\/settings(?:\\.local)?\\.json', 'cedarloom\\/session\\/[^/]+\\/[^/]+\\/settings\\.json'],
    folders: ['/.claude'],
    plugins: (env) => [join(pluginsFolder(env), 'cache', 'cedarloom', 'cedarloom'), join(pluginsFolder(env), 'marketplaces', 'cedarloom')],
    lists: (env) => [join(pluginsFolder(env), 'installed_plugins.json')],
    vars: ['CLAUDE_CONFIG_DIR', 'CLAUDE_CODE_PLUGIN_CACHE_DIR'],
    // https://code.claude.com/docs/en/env-vars: as --bare and --safe-mode.
    bare: ['CLAUDE_CODE_SIMPLE', 'CLAUDE_CODE_SAFE_MODE'],
    packages: ['claude-code'],
  },
  // https://code.claude.com/docs/en/managed-settings
  lock: {
    file: (platform) => join(platform === 'darwin' ? '/Library/Application Support/ClaudeCode' : '/etc/claude-code', 'managed-settings.d', '50-cedarloom.json'),
    shared: false,
    text: (run) => `${JSON.stringify(lockSettings(run), null, 2)}\n`,
    holds: (text, run) => { try { return isDeepStrictEqual(JSON.parse(text), lockSettings(run)); } catch { return false; } },
    shell: false,
    broken: 'one that is no JSON stops every session at its start; one the user may not read does not lock, nor does one beside a policy from the server or device management, which Claude Code reads instead',
  },
  // https://code.claude.com/docs/en/output-styles: the value's letter case counts.
  shortAnswers: {
    key: 'outputStyle',
    value: 'Concise',
    file: 'settings.json',
    project: { local: '.claude/settings.local.json', shared: '.claude/settings.json' },
    own: (text) => (JSON.parse(text) as { outputStyle?: string } | null)?.outputStyle,
    gone: 'cedarloom:CedarLoom',
  },
  // https://code.claude.com/docs/en/code-review-local#let-claude-start-the-review and https://code.claude.com/docs/en/commands
  reviewCommands: {
    review: { how: ({ base }) => `\`/code-review high --include-nits --include-pre-existing ${base}...HEAD\`, started with your Skill tool` },
    securityReview: { how: () => '`/security-review`, started with your Skill tool', against: 'origin/HEAD' },
    replacedIn: ['.claude/skills', '.claude/commands'],
  },
} satisfies Host;
