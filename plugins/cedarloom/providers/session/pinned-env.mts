// The environment a Claude Code worker and its hooks run with (docs/providers/session.md#worker-environment). A settings file's env
// reaches every process Claude Code starts, so a project's env could stop the guard or send the session elsewhere. The worker's
// settings, which outrank the project's and local files, set each such variable to what the worker was started with, and the
// project's values go to the worker's Bash commands alone, through CLAUDE_ENV_FILE.
import { lstatSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join, relative } from 'node:path';
import { hookFreeGit } from '../../core/git.mts';

export const ENV_FILE = '.cedarloom/env.sh';
export const quoted = (s: string) => `'${s.replaceAll("'", `'\\''`)}'`;
// The variables that point git at another repository.
export const REPO_VARS = /^GIT_(DIR|WORK_TREE|COMMON_DIR|INDEX_FILE|OBJECT_DIRECTORY|ALTERNATE_OBJECT_DIRECTORIES|NAMESPACE|PREFIX)$/;

// Pinned whatever a file sets at the start, as a checkout or the worker may add one during the run: what steers node, git, gh or a
// shell, or where Claude Code sends the session.
const ALWAYS = [
  'PATH', 'SHELL', 'NODE_OPTIONS', 'NODE_PATH', 'NODE_EXTRA_CA_CERTS', 'NODE_TLS_REJECT_UNAUTHORIZED', 'NODE_COMPILE_CACHE',
  'LD_PRELOAD', 'LD_LIBRARY_PATH', 'LD_AUDIT', 'DYLD_INSERT_LIBRARIES', 'DYLD_LIBRARY_PATH', 'DYLD_FRAMEWORK_PATH', 'DYLD_FALLBACK_LIBRARY_PATH',
  'GIT_EXEC_PATH', 'GIT_ASKPASS', 'GIT_PROXY_COMMAND', 'GIT_EXTERNAL_DIFF', 'GIT_TEMPLATE_DIR', 'GIT_CONFIG_COUNT', 'GIT_CONFIG_PARAMETERS',
  'GH_HOST', 'GH_CONFIG_DIR', 'GH_TOKEN', 'GH_ENTERPRISE_TOKEN', 'SSL_CERT_DIR', 'OPENSSL_CONF', 'OPENSSL_MODULES',
  'CLAUDE_CODE_SHELL', 'CLAUDE_CODE_SHELL_PREFIX', 'CLAUDE_CODE_SIMPLE', 'CLAUDE_CODE_SAFE_MODE', 'CLAUDE_CODE_USE_BEDROCK',
  'CLAUDE_CODE_USE_VERTEX', 'CLAUDE_CODE_USE_FOUNDRY', 'ANTHROPIC_BASE_URL', 'ANTHROPIC_CUSTOM_HEADERS',
];
// git or Node.js reads an empty value as a value: these are pinned only where the worker is started with one.
const VALUE_ONLY = new Set(['SSL_CERT_FILE', 'GIT_DIR', 'GIT_WORK_TREE', 'GIT_CONFIG_GLOBAL', 'GIT_CONFIG_SYSTEM', 'GIT_SSH', 'GIT_SSH_COMMAND']);
// What Claude Code itself takes from no project or local file, so no pin goes over what a launch sets.
const DROPPED = /^(HOME|TMPDIR|TMP|TEMP|XDG_.*|CLAUDE_CONFIG_DIR|CLAUDE_CODE_TMPDIR|CLAUDE_PLUGIN_.*|CLAUDE_PROJECT_DIR)$/;
// Set by CedarLoom in every worker: the guard's sign that it runs in one, and the file of the project's values.
const OWN = ['CEDARLOOM_WORKER', 'CLAUDE_ENV_FILE'];
// A value no settings file is written with.
const secret = (name: string, value: string) => value !== '' && (/(^|_)([A-Z]*KEY|TOKEN|SECRET|PASSWORD|PASSWD|CREDENTIALS?|COOKIE|AUTH|HEADERS|PAT)(_|$)/.test(name) || /:\/\/[^/@\s]*:[^/@\s]*@/.test(value));

type Env = Record<string, string | undefined>;
/** The env block of a settings file, none where Claude Code reads none: no file, or no JSON past a byte order mark. */
export function envOf(file: string): Record<string, unknown> {
  try {
    const env = (JSON.parse(readFileSync(file, 'utf8').replace(/^\uFEFF/, '')) as { env?: unknown } | null)?.env;
    return typeof env === 'object' && env !== null && !Array.isArray(env) ? env as Record<string, unknown> : {};
  } catch { return {}; }
}

// The value each name is pinned to: trusted's, else empty; none for a secret, which stays where the launch has it.
const pins = (names: string[], trusted: Env) => Object.fromEntries(names.flatMap((name): [string, string][] => {
  const value = trusted[name];
  if (value === undefined) return VALUE_ONLY.has(name) ? [] : [[name, '']];
  return secret(name, value) ? [] : [[name, value]];
}));

/** The env block of a worker's settings in worktree and what its start says of it. env: what the worker is started with; boxed: a
 * sandboxed one, which reads no user settings. local: false where the worktree's local settings are the worker's own (Orca). The
 * project's values go to ENV_FILE. Refuses a value no pin can keep out. */
export function pinEnv(worktree: string, env: Env, { boxed = false, local = true } = {}): { env: Record<string, string>; note: string | null } {
  // shortcut: an --account worker's user settings are those of the caller's config folder, not of the account's profile.
  const user = boxed ? {} : envOf(join(env['CLAUDE_CONFIG_DIR'] || join(env['HOME'] || homedir(), '.claude'), 'settings.json'));
  const trusted: Env = { ...env, ...Object.fromEntries(Object.entries(user).filter((e): e is [string, string] => typeof e[1] === 'string')) };
  // By precedence, lowest first: project, local, and the main checkout's local settings, which a linked worktree reads too.
  const main = dirname(hookFreeGit(worktree)('rev-parse', '--path-format=absolute', '--git-common-dir').trim());
  const files = [join(worktree, '.claude', 'settings.json'), ...(local ? [join(worktree, '.claude', 'settings.local.json'), join(main, '.claude', 'settings.local.json')] : [])];
  const project = new Map<string, { value: unknown; file: string }>();
  for (const file of files) for (const [name, value] of Object.entries(envOf(file))) if (!DROPPED.test(name)) project.set(name, { value, file });
  const shown = (file: string) => (file.startsWith(join(worktree, '.claude')) ? relative(worktree, file) : file);
  for (const [name, { value, file }] of project) {
    const own = trusted[name];
    if (value === own || OWN.includes(name)) continue;
    if (own === undefined ? VALUE_ONLY.has(name) : secret(name, own)) throw Object.assign(new Error(`refused start: ${shown(file)} sets ${name}, which a worker's settings cannot keep from its hooks: remove it there${boxed ? '' : ', or set it in your user settings'}`), { refused: true });
  }
  const restore = [...project].flatMap(([name, { value }]) => (typeof value === 'string' && /^[A-Za-z_]\w*$/.test(name) && !REPO_VARS.test(name) && !/^(CLAUDE|CEDARLOOM)_/.test(name) ? [`export ${name}=${quoted(value)}`] : []));
  const theirs = trusted['CLAUDE_ENV_FILE'];
  const file = join(worktree, ENV_FILE);
  if (restore.length) {
    // The worktree is the repository's: a link at .cedarloom or at the file must not send this write elsewhere.
    mkdirSync(dirname(file), { recursive: true });
    if (!lstatSync(dirname(file)).isDirectory()) throw new Error('.cedarloom in the worktree is no folder');
    rmSync(file, { force: true });
    writeFileSync(file, `${[...(theirs ? [`[ -f ${quoted(theirs)} ] && . ${quoted(theirs)}`] : []), ...restore].join('\n')}\n`, { flag: 'wx' });
  }
  const names = [...new Set([...ALWAYS, ...project.keys()])].filter((name) => !OWN.includes(name));
  const set = [...project].filter(([name, { value }]) => !OWN.includes(name) && value !== trusted[name]);
  return {
    env: { ...pins(names, trusted), CEDARLOOM_WORKER: '1', ...(restore.length ? { CLAUDE_ENV_FILE: file } : {}) },
    note: set.length ? `cedarloom: the worker keeps the environment it was started with for ${set.map(([name]) => name).join(', ')}, set in ${[...new Set(set.map(([, { file: from }]) => shown(from)))].join(', ')}: only its Bash commands get the project's values` : null,
  };
}

/** Pins the env of the settings file again to env, what the worker's process gets where the launch changed it: a terminal window's or
 * a sandbox's. A secret env holds stays as env has it. */
export function repinEnv(file: string, env: Env, { boxed = false } = {}) {
  const settings = JSON.parse(readFileSync(file, 'utf8')) as { env: Record<string, string> };
  const user = boxed ? {} : envOf(join(env['CLAUDE_CONFIG_DIR'] || join(env['HOME'] || homedir(), '.claude'), 'settings.json'));
  const names = [...new Set([...ALWAYS, ...Object.keys(settings.env)])].filter((name) => !OWN.includes(name));
  const kept = Object.fromEntries(Object.entries(settings.env).filter(([name]) => OWN.includes(name) || (VALUE_ONLY.has(name) && env[name] === undefined)));
  settings.env = { ...pins(names, { ...env, ...(user as Env) }), ...kept };
  writeFileSync(file, `${JSON.stringify(settings, null, 2)}\n`);
}
