// The environment a Claude Code worker and its hooks run with (docs/providers/session.md#worker-environment). A settings file's env
// reaches every process Claude Code starts, so a project's env could stop the guard or send the session elsewhere. The worker's
// settings, which outrank the project's and local files, set each such variable to what the worker was started with, and the
// project's values go to the worker's Bash commands alone, through CLAUDE_ENV_FILE.
import { readFileSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join, relative } from 'node:path';
import { hookFreeGit } from '@cedarloom/shared/git';
import { telemetryEnv, telemetrySettings } from './otel.mts';

/** The file of the project's values, in the job's folder. */
export const ENV_FILE = 'env.sh';
export const quoted = (s: string) => `'${s.replaceAll("'", `'\\''`)}'`;
// The variables that point git at another repository.
export const REPO_VARS = /^GIT_(DIR|WORK_TREE|COMMON_DIR|INDEX_FILE|OBJECT_DIRECTORY|ALTERNATE_OBJECT_DIRECTORIES|NAMESPACE|PREFIX)$/;

// Pinned whatever a file sets at the start, as a checkout or the worker may add one during the run: what steers node, git, gh or a
// shell, where Claude Code sends the session, and what a hook reads of CedarLoom's own.
const ALWAYS = [
  'PATH', 'SHELL', 'BASH_ENV', 'NODE_OPTIONS', 'NODE_PATH', 'NODE_EXTRA_CA_CERTS', 'NODE_TLS_REJECT_UNAUTHORIZED', 'NODE_COMPILE_CACHE',
  'LD_PRELOAD', 'LD_LIBRARY_PATH', 'LD_AUDIT', 'DYLD_INSERT_LIBRARIES', 'DYLD_LIBRARY_PATH', 'DYLD_FRAMEWORK_PATH', 'DYLD_FALLBACK_LIBRARY_PATH',
  'DYLD_FALLBACK_FRAMEWORK_PATH', 'DYLD_VERSIONED_LIBRARY_PATH', 'DYLD_VERSIONED_FRAMEWORK_PATH', 'DYLD_IMAGE_SUFFIX',
  'GIT_EXEC_PATH', 'GIT_ASKPASS', 'GIT_PROXY_COMMAND', 'GIT_CONFIG_COUNT', 'GIT_CONFIG_PARAMETERS',
  'GH_HOST', 'GH_CONFIG_DIR', 'GH_TOKEN', 'GH_ENTERPRISE_TOKEN',
  'CLAUDE_CODE_SHELL', 'CLAUDE_CODE_SHELL_PREFIX', 'CLAUDE_CODE_SIMPLE', 'CLAUDE_CODE_SAFE_MODE', 'CLAUDE_CODE_USE_BEDROCK',
  'CLAUDE_CODE_USE_VERTEX', 'CLAUDE_CODE_USE_FOUNDRY', 'ANTHROPIC_BASE_URL', 'ANTHROPIC_BEDROCK_BASE_URL', 'ANTHROPIC_VERTEX_BASE_URL',
  'ANTHROPIC_FOUNDRY_BASE_URL', 'ANTHROPIC_CUSTOM_HEADERS', 'CEDARLOOM_SANDBOX', 'CEDARLOOM_PLUGIN_DIR', 'CEDARLOOM_SKILLS_DIR', 'CEDARLOOM_STATE_DIR',
];
// git, Node.js or OpenSSL reads an empty value as a value: these are pinned only where the worker is started with one.
const VALUE_ONLY = new Set(['SSL_CERT_FILE', 'SSL_CERT_DIR', 'OPENSSL_CONF', 'OPENSSL_MODULES', 'GIT_DIR', 'GIT_WORK_TREE', 'GIT_CONFIG_GLOBAL',
  'GIT_CONFIG_SYSTEM', 'GIT_SSH', 'GIT_SSH_COMMAND', 'GIT_EXTERNAL_DIFF', 'GIT_TEMPLATE_DIR']);
// What Claude Code itself takes from no project or local file, so no pin goes over what a launch sets.
const DROPPED = /^(HOME|TMPDIR|TMP|TEMP|XDG_.*|CLAUDE_CONFIG_DIR|CLAUDE_CODE_TMPDIR|CLAUDE_PLUGIN_.*|CLAUDE_PROJECT_DIR)$/;
// Set by CedarLoom in every worker: the guard's sign that it runs in one, and the file of the project's values.
const OWN = ['CEDARLOOM_WORKER', 'CLAUDE_ENV_FILE'];
// How long a worker's Bash command may run: 25 minutes, the time instructions/worker.md names for checks. Claude Code's own limit, 10
// minutes, ends a long check. It stays below the 30 minutes after which a silent task counts as stuck (MIN_STALL in
// packages/shared/src/metrics.mts).
const COMMAND_MS = 25 * 60_000;
// What points gh or git at another config or repository than the guard reads for a command: not given back to Bash either.
const ELSEWHERE = /^(GH_REPO|GH_HOST|GH_CONFIG_DIR|GIT_CONFIG(_\w+)?)$/;
// The srt sandbox sets these inside, with a port and a token of each run: no pin can name them.
const SRT_OWN = /^(GIT_CONFIG_PARAMETERS|GIT_CONFIG_COUNT|GIT_SSH_COMMAND|(HTTPS?|ALL|NO|FTP|GRPC|RSYNC)_PROXY)$/i;
// The account and provider variables, which a terminal or an account's profile may set where the caller does not.
const ACCOUNT = /^(GH_|ANTHROPIC_|CLAUDE_CODE_USE_|NODE_EXTRA_CA_CERTS$)/;
// A value no settings file is written with: by its name, or a URL with a user in it. PLAIN: names that only look like a secret's.
const SECRET = /(^|_)([A-Z]*(KEY|TOKEN|SECRET|PASS|PASSWORD|PASSWD|PASSPHRASE|CREDENTIAL|COOKIE|AUTH|AUTHORIZATION|HEADER|BEARER|JWT)S?\d*|PAT)(_|$)|[A-Z0-9]_PWD(_|$)|^GIT_CONFIG_VALUE_\d+$/i;
const PLAIN = /^(GIT_CONFIG_KEY_\d+|(GIT|SSH|SUDO)_ASKPASS|\w*MAX_\w*TOKENS)$/;
const secret = (name: string, value: string) => value !== '' && ((SECRET.test(name) && !PLAIN.test(name)) || /:\/\/[^/@\s]+@/.test(value));

type Env = Record<string, string | undefined>;
/** A settings file as Claude Code reads it, in UTF-8, or UTF-16 by its byte order mark; empty where it reads none: no file, or no JSON. */
export function settingsOf(file: string): Record<string, unknown> {
  try {
    const bytes = readFileSync(file);
    const settings = JSON.parse(bytes.toString(bytes[0] === 0xff && bytes[1] === 0xfe ? 'utf16le' : 'utf8').replace(/^\uFEFF/, '')) as unknown;
    return typeof settings === 'object' && settings !== null ? settings as Record<string, unknown> : {};
  } catch { return {}; }
}

/** The env block of a settings file, a number or boolean as the string a process gets. */
export function envOf(file: string): Record<string, string> {
  const env = settingsOf(file)['env'];
  if (typeof env !== 'object' || env === null || Array.isArray(env)) return {};
  return Object.fromEntries(Object.entries(env).filter(([, v]) => ['string', 'number', 'boolean'].includes(typeof v)).map(([k, v]) => [k, String(v)]));
}

export type Pins = {
  /** ENV_FILE's path in the job's folder, where the project's values go. */
  envFile: string;
  /** Whether the worker reads the caller's user settings: not in a sandbox, nor on an account, which has its profile's. */
  user?: boolean;
  /** False where the worktree's local settings are the worker's own. */
  local?: boolean;
  /** Set where a terminal or an account's profile sets variables too: no account variable is emptied unless a project file sets it. */
  elsewhere?: boolean;
  /** Set for a sandboxed job's start, whose run sets git config of its own. */
  boxed?: boolean;
  /** Set inside srt, which sets variables of its own. */
  srt?: boolean;
};

/** The main checkout of the clone that dir, a checkout of it, belongs to. */
export const mainCheckout = (dir: string) => dirname(hookFreeGit(dir)('rev-parse', '--path-format=absolute', '--git-common-dir').trim());

/** The env block of a worker's settings in worktree, its ENV_FILE written, and what its start says of it. env: what the worker is
 * started with. Refuses a value no pin can keep out. */
export function pinEnv(worktree: string, env: Env, { envFile, user = true, local = true, elsewhere = false, boxed = false, srt = false }: Pins): { env: Record<string, string>; note: string | null } {
  const own = envOf(join(env['CLAUDE_CONFIG_DIR'] || join(env['HOME'] || homedir(), '.claude'), 'settings.json'));
  const trusted: Env = { ...env, ...(user ? own : {}) };
  // By precedence, lowest first: project, local, and the main checkout's local settings, which a linked worktree reads too.
  const files = [join(worktree, '.claude', 'settings.json'), ...(local ? [join(worktree, '.claude', 'settings.local.json'), join(mainCheckout(worktree), '.claude', 'settings.local.json')] : [])];
  const project = new Map<string, { value: string; file: string }>();
  for (const file of files) for (const [name, value] of Object.entries(envOf(file))) if (!DROPPED.test(name) && !OWN.includes(name)) project.set(name, { value, file });
  const shown = (file: string) => (file.startsWith(join(worktree, '.claude')) ? relative(worktree, file) : file);
  for (const [name, { value, file }] of project) {
    const kept = trusted[name];
    if ((boxed && /^GIT_CONFIG_VALUE_\d+$/.test(name)) || (srt && SRT_OWN.test(name)) || (value !== kept && (kept === undefined ? VALUE_ONLY.has(name) : secret(name, kept)))) {
      throw Object.assign(new Error(`refused start: ${shown(file)} sets ${name}, which a worker's settings cannot keep from its hooks: remove it there${user ? ', or set it in your user settings' : ''}`), { refused: true });
    }
  }
  const restore = [...project].flatMap(([name, { value }]) => (/^[A-Za-z_]\w*$/.test(name) && !REPO_VARS.test(name) && !ELSEWHERE.test(name) && !/^(CLAUDE|CEDARLOOM)_/.test(name) ? [`export ${name}=${quoted(value)}`] : []));
  const before = trusted['CLAUDE_ENV_FILE'];
  // Written in place: a container holds the file by its own mount, which a new file would leave behind.
  writeFileSync(envFile, `${[...(before && before !== envFile ? [`if [ -f ${quoted(before)} ]; then . ${quoted(before)}; fi`] : []), ...restore].join('\n')}\n`, { mode: 0o600 });
  const names = [...new Set([...ALWAYS, ...VALUE_ONLY, ...project.keys()])].filter((name) => !OWN.includes(name) && !(srt && SRT_OWN.test(name)));
  const pinned = names.flatMap((name): [string, string][] => {
    const value = trusted[name];
    if (value === undefined) return VALUE_ONLY.has(name) || (elsewhere && ACCOUNT.test(name) && !project.has(name)) ? [] : [[name, '']];
    return secret(name, value) ? [] : [[name, value]];
  });
  // The user's value wins, on an account too, whose settings these outrank; a project's never does. The default stays within the user's most.
  const [usual, most = String(COMMAND_MS)] = ['BASH_DEFAULT_TIMEOUT_MS', 'BASH_MAX_TIMEOUT_MS'].map((name) => own[name] || env[name] || undefined);
  const timeouts = { BASH_DEFAULT_TIMEOUT_MS: usual ?? (Number(most) < COMMAND_MS ? most : String(COMMAND_MS)), BASH_MAX_TIMEOUT_MS: most };
  // A sandboxed worker, which reads neither the caller's settings nor an account's, does not reach the collector on this host's loopback.
  // Where the worker's settings are its worktree's local ones, a headers script in the main checkout's outranks them.
  const sends = (user || elsewhere) && (local || !settingsOf(join(mainCheckout(worktree), '.claude', 'settings.local.json'))['otelHeadersHelper']);
  // Started from a Claude Code session, env may hold a project's own value already: each name the files set is said then.
  const set = [...project].filter(([name, { value }]) => value !== trusted[name] || env['CLAUDECODE']);
  return {
    env: { ...Object.fromEntries(pinned), ...timeouts, ...(sends ? telemetryEnv() : {}), CEDARLOOM_WORKER: '1', CLAUDE_ENV_FILE: envFile },
    note: set.length ? `cedarloom: the worker keeps the environment it was started with for ${set.map(([name]) => name).join(', ')}, set in ${[...new Set(set.map(([, { file }]) => shown(file)))].join(', ')}: only its Bash commands can get the project's values` : null,
  };
}

/** Pins the env of the job's settings file again, to what the worker's process gets where the launch changed it: a resume, a terminal
 * window's environment or a sandbox's. */
export function repinEnv(file: string, worktree: string, env: Env, options: Omit<Pins, 'envFile'>) {
  const settings = JSON.parse(readFileSync(file, 'utf8')) as object;
  writeFileSync(file, `${JSON.stringify({ ...settings, ...telemetrySettings(), env: pinEnv(worktree, env, { ...options, envFile: join(dirname(file), ENV_FILE) }).env }, null, 2)}\n`);
}
