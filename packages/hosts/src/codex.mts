import { homedir } from 'node:os';
import { join } from 'node:path';
import { type Host, listErrors, LOCK_FOLDER, listProblem, PLUGIN_ID, REPOSITORY, UNATTENDED, vendorModelErrors, vendorModelProblem } from './host.mts';

export const CODEX_EFFORTS = ['medium', 'high', 'xhigh'];

const codexFolder = (env: NodeJS.ProcessEnv) => env['CODEX_HOME'] || join(env['HOME'] || homedir(), '.codex');

const lockLines = (run: string[]) => ['[features]', 'hooks = true', '', '[hooks]', `managed_dir = "${LOCK_FOLDER}"`, ...['^Bash$', '^apply_patch$', '^mcp__.*$'].flatMap((matcher) => ['', '[[hooks.PreToolUse]]', `matcher = "${matcher}"`, '', '[[hooks.PreToolUse.hooks]]', 'type = "command"', `command = "${run.join(' ')}"`, 'onFailure = "block"']), ''];

// The tables of a TOML text by their header lines, each with its other lines, without the comments behind them.
type Table = { name: string; lines: string[] };
const tables = (text: string) => text.replace(/"""[^]*?"""|'''[^]*?'''/g, '').split('\n').map((line) => line.replace(/("(?:\\.|[^"\\])*"|'[^']*')|#.*/g, '$1').trim()).reduce((all: Table[], line) => {
  if (line.startsWith('[')) all.push({ name: line, lines: [] });
  else if (line) all.at(-1)?.lines.push(line);
  return all;
}, []);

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
      'hooks/guard/guard.mts mcp__.*': 'mcp__.*',
      'hooks/ask/ask.mts AskUserQuestion|EnterPlanMode': { lacks: 'Codex has no question tool or plan mode to refuse' },
    },
    folder: false,
    asks: false,
  },
  agents: { file: (agent) => `codex/agents/cedarloom-${agent}.toml`, tools: null },
  install: (ref) => [`codex plugin marketplace add ${REPOSITORY}@${ref}`, `codex plugin add ${PLUGIN_ID}`],
  repair: null,
  // The page hands the sign-in back to a port of this machine, so it needs no code.
  signIn: {
    args: ['login'], also: [],
    state: { args: ['login', 'status'], signedIn: /^Logged in/m, signedOut: /^Not logged in/m },
    app: { pages: ['auth.openai.com'], code: false },
  },
  projectFolders: false,
  marksSubagents: true,
  envVersion: () => null,
  stateFolder: codexFolder,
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
  switches: {
    settings: (env) => [join(codexFolder(env), 'config.toml')],
    unmade: false,
    project: ['\\.codex\\/config\\.toml'],
    folders: ['/.codex'],
    plugins: (env) => [join(codexFolder(env), 'plugins', 'cache', 'cedarloom', 'cedarloom')],
    lists: () => [],
    vars: ['CODEX_HOME'],
    bare: [],
    packages: [],
  },
  // https://learn.chatgpt.com/docs/hooks: hooks = true holds also where the user's config turns hooks off.
  lock: {
    file: () => '/etc/codex/requirements.toml',
    shared: true,
    text: (run) => lockLines(run).join('\n'),
    // As lockLines writes it, beside other tables and keys: [features] and [hooks] once, and each hook's two tables one after the other.
    // The administrator's own folder of hooks may stand in managed_dir, as Codex takes one.
    holds: (text, run) => {
      const found = tables(text), wanted = tables(lockLines(run).join('\n'));
      const has = (at: number, { name, lines }: Table) => found[at]?.name === name && lines.every((line) => found[at]!.lines.some((l) => l === line || (line.startsWith('managed_dir') && l.startsWith('managed_dir = "/'))));
      return wanted.every((table, i) => {
        if (!table.name.startsWith('[[')) return found.filter(({ name }) => name === table.name).length === 1 && has(found.findIndex(({ name }) => name === table.name), table);
        return table.name !== '[[hooks.PreToolUse]]' || found.some((_, at) => has(at, table) && has(at + 1, wanted[i + 1]!));
      });
    },
    shell: true,
    broken: 'one that is no TOML, or that the user may not read, stops every session at its start',
  },
  // https://developers.openai.com/codex/config-reference; unset, the model's default. A value in any table, as a profile's, is the user's own.
  shortAnswers: { key: 'model_verbosity', value: 'low', file: 'config.toml', own: (text) => /^[ \t]*["']?model_verbosity["']?[ \t]*=[ \t]*["']?(\w+)/m.exec(text)?.[1] },
  // https://developers.openai.com/codex/cli/reference; /review is typed by a person. The nested run takes the flag where its worker has it
  // (agent/codex.mts flags): there, without it, a changed plugin's hooks refuse its git calls, and it answers without having read the change.
  reviewCommands: {
    review: { how: ({ base, model, effort, answer, bypassHookTrust }) => `\`codex exec review${bypassHookTrust ? ' --dangerously-bypass-hook-trust' : ''} -c sandbox_mode=read-only --base ${base} -m ${model}${effort === undefined ? '' : ` -c model_reasoning_effort=${effort}`} -o ${answer}\`, which writes that file itself; run it with escalated permissions, as your sandbox lets no Codex start in it` },
    securityReview: null,
    replacedIn: [],
  },
} satisfies Host;
