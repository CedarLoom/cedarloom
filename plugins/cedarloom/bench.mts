#!/usr/bin/env node
// The bench (docs/plugins.md#bench): runs each task of a suite in each of its configurations k times, each run a headless worker in a
// new clone of the repository at the task's commit, grades a run by the task's checks, appends one line per run to bench.jsonl in the
// CedarLoom state folder and prints a matrix of tasks by configurations. A configuration may pin the CedarLoom version its workers run;
// --compare adds each configuration pinned to one. It runs only with features.bench on: it spends usage.
// Usage: node bench.mts run [<suite file>] [--k <n>] [--compare <version>]
import { execFileSync, spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { appendFileSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { isAbsolute, join, resolve } from 'node:path';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { accountHash } from './account.mts';
import { flags, workerOf } from './adapter/hosts.mts';
import { composeProject, git, program, workerEnv, workerSettings } from './adapter/plain.mts';
import { escaped } from './watcher/policy.mjs';
import { resolveConfig } from './skills/workflow/config.mts';

type Env = Record<string, string | undefined>;
type Doc = Record<string, unknown>;

// The host a bench run runs on: Claude Code streams each message's tokens, so a run stops at its cap. shortcut: Codex reports its tokens
// only when its turn ends, too late for the cap; add it with a live count.
const BENCH_HOST = 'claude';
// A harness variant switches off one layer of the full harness: ponytail (a worker plugin), the always-loaded working rules or the
// workflow's review and fix steps.
export const VARIANTS = ['full', 'no-ponytail', 'no-rules', 'no-review'] as const;
type Variant = (typeof VARIANTS)[number];
// version: the CedarLoom ref the workers run (a tag, a branch, a commit id or pull/<n>); none runs the installed plugin.
export type Configuration = { host: typeof BENCH_HOST; model: string; effort?: string; variant: Variant; version?: string };
// A task and a suite by the names of the Open Factory Spec: successCriteria holds the task's checks, startingRepoRefs its commit.
export type Task = { title: string; prompt: string; successCriteria: string[]; startingRepoRefs: string[]; tags: string[] };
export type Suite = { name: string; configurations: Configuration[]; tasks: Task[]; tokenCap: number };
type Tokens = { input_tokens: number; output_tokens: number; cache_creation_input_tokens: number; cache_read_input_tokens: number };
// One line of bench.jsonl. checks: each check's exit status in order, null for one stopped at its time limit; none for a run that was
// capped, timed out or failed. error: why the worker failed (its error result, or no result), which stops the suite. account: the
// hash of the signed-in Claude account, as the usage scan names it; null when unread.
export type Run = { at: string; suite: string; task: string; configuration: Configuration; run: number; solved: boolean; capped: boolean; timedOut: boolean; error: string | null; checks: (number | null)[]; account: string | null; tokens: Tokens; wallMs: number };

// A run's tokens past this cap (input, output and cache writes, as the watcher's usage cap counts them) stop it unsolved.
const TOKEN_CAP = 2_000_000;
const RUN_MS = 60 * 60_000;
const CHECK_MS = 10 * 60_000;
// The variables a check gets, as the ready check's red-first run gives them.
const CHECK_VARS = ['PATH', 'HOME', 'USER', 'LOGNAME', 'LANG', 'LC_ALL', 'LC_CTYPE', 'TMPDIR', 'TZ'];
const PREAMBLE = `# Task

Build the change the task below asks for, in this repository.

- Finish at a local commit on the current branch. Leave nothing uncommitted.
- There is no GitHub remote: \`origin\` is a local bare repository. Open no pull request, and call no GitHub command or API.
- Nobody answers questions. Decide each open point by the safest option and go on.

The task:`;
const NO_REVIEW = 'Skip the review and fix steps of the workflow: no reviewer reviews this change.';
// The only repository a pinned version's plugin code comes from.
const SOURCE = 'https://github.com/CedarLoom/cedarloom.git';
// A version: pull/<n>, or a tag, a branch or a commit id. It starts with a letter or digit, so git never reads it as an option.
const VERSION = /^(?:pull\/[1-9]\d{0,9}|[A-Za-z0-9][\w./-]{0,199})$/;
const VERSION_RULE = 'must be a tag, a branch, a commit id or pull/<n> of CedarLoom/cedarloom';

const isObject = (v: unknown): v is Doc => typeof v === 'object' && v !== null && !Array.isArray(v);
const text = (v: unknown) => typeof v === 'string' && v.trim() !== '';
const state = (env: Env) => join(env['XDG_STATE_HOME'] && isAbsolute(env['XDG_STATE_HOME']) ? env['XDG_STATE_HOME'] : join(env['HOME'] || homedir(), '.local', 'state'), 'cedarloom');
const configHome = (env: Env) => (env['XDG_CONFIG_HOME'] && isAbsolute(env['XDG_CONFIG_HOME']) ? env['XDG_CONFIG_HOME'] : join(env['HOME'] || homedir(), '.config'));
export const labelOf = (c: Configuration) => `${[c.host, c.model, ...(c.effort === undefined ? [] : [c.effort]), c.variant].join('/')}${c.version === undefined ? '' : `@${c.version}`}`;
const sameConfiguration = (a: Configuration, b: Configuration) => labelOf(a) === labelOf(b);
// The tokens a cap and a cell count: input, output and cache writes.
const spent = (t: Tokens) => t.input_tokens + t.output_tokens + t.cache_creation_input_tokens;

// The suite of doc, checked; throws naming each wrong field.
export function suiteOf(doc: unknown, file: string): Suite {
  const found: string[] = [];
  if (!isObject(doc)) throw new Error(`${file}: a suite is a JSON object with name, configurations and tasks`);
  if (!text(doc['name'])) found.push('name: must be a non-empty text');
  const configurations: Configuration[] = [];
  if (!Array.isArray(doc['configurations']) || !doc['configurations'].length) found.push('configurations: must be a non-empty list');
  else for (const [i, c] of doc['configurations'].entries()) {
    const at = `configurations[${i}]`;
    if (!isObject(c) || c['host'] !== BENCH_HOST || !text(c['model'])) { found.push(`${at}: must hold host (${BENCH_HOST}) and model`); continue; }
    const variant = c['variant'] ?? 'full';
    if (!VARIANTS.includes(variant as Variant)) { found.push(`${at}.variant: must be one of ${VARIANTS.join(', ')}`); continue; }
    if (c['version'] !== undefined && !(typeof c['version'] === 'string' && VERSION.test(c['version']))) { found.push(`${at}.version: ${VERSION_RULE}`); continue; }
    try { workerOf({ host: BENCH_HOST, model: c['model'] as string, effort: c['effort'] as string | undefined }); } catch (e) { found.push(`${at}: ${(e as Error).message.replace(/^usage: /, '')}`); continue; }
    const configuration = { host: c['host'], model: c['model'], ...(c['effort'] === undefined ? {} : { effort: c['effort'] }), variant, ...(c['version'] === undefined ? {} : { version: c['version'] }) } as Configuration;
    if (configurations.some((o) => sameConfiguration(o, configuration))) found.push(`${at}: ${labelOf(configuration)} is named twice`);
    else configurations.push(configuration);
  }
  const tasks: Task[] = [];
  if (!Array.isArray(doc['tasks']) || !doc['tasks'].length) found.push('tasks: must be a non-empty list');
  else for (const [i, t] of doc['tasks'].entries()) {
    const at = `tasks[${i}]`;
    const texts = (v: unknown) => Array.isArray(v) && v.length > 0 && v.every(text);
    if (!isObject(t) || !text(t['title']) || !text(t['prompt'])) { found.push(`${at}: must hold title and prompt`); continue; }
    if (!texts(t['successCriteria'])) found.push(`${at}.successCriteria: must be a non-empty list of check commands`);
    else if (!texts(t['startingRepoRefs']) || (t['startingRepoRefs'] as string[]).length !== 1) found.push(`${at}.startingRepoRefs: must be a list of one commit of this repository`);
    else if (t['tags'] !== undefined && !(Array.isArray(t['tags']) && t['tags'].every(text))) found.push(`${at}.tags: must be a list of texts`);
    else if (tasks.some((o) => o.title === t['title'])) found.push(`${at}: the title ${String(t['title'])} is named twice`);
    else tasks.push({ title: t['title'] as string, prompt: t['prompt'] as string, successCriteria: t['successCriteria'] as string[], startingRepoRefs: t['startingRepoRefs'] as string[], tags: (t['tags'] ?? []) as string[] });
  }
  const cap = doc['tokenCap'] ?? TOKEN_CAP;
  if (!Number.isSafeInteger(cap) || (cap as number) < 1) found.push('tokenCap: must be a whole number of tokens above 0');
  if (found.length) throw new Error(`${file}: ${found.join('; ')}`);
  return { name: doc['name'] as string, configurations, tasks, tokenCap: cap as number };
}

// The suite of bench run --compare version: after each configuration, the same one pinned to version.
export function compared(suite: Suite, version: string): Suite {
  if (!VERSION.test(version)) throw new Error(`--compare: the version ${VERSION_RULE}`);
  const configurations = suite.configurations.flatMap((c) => [c, { ...c, version }]);
  const twice = configurations.find((c, i) => configurations.findIndex((o) => sameConfiguration(o, c)) !== i);
  if (twice !== undefined) throw new Error(`--compare ${version}: ${labelOf(twice)} is named twice`);
  return { ...suite, configurations };
}

// The harness of a run in variant, from the full one: the user config the run's hooks read, the worker plugins (the user config's
// workers.plugins) and the prompt. Each variant switches off one layer and keeps the rest as full has it.
export function harness(variant: Variant, user: Doc, plugins: string[], prompt: string): { user: Doc; plugins: string[]; prompt: string } {
  const full = { user, plugins, prompt: `${PREAMBLE}\n\n${prompt}` };
  if (variant === 'no-ponytail') return { ...full, plugins: plugins.filter((id) => !id.startsWith('ponytail@')) };
  if (variant === 'no-rules') return { ...full, user: { ...user, features: { ...(isObject(user['features']) ? user['features'] : {}), rules: false } } };
  if (variant === 'no-review') return { ...full, prompt: `${full.prompt}\n\n${NO_REVIEW}` };
  return full;
}

// The cell of runs, a failed run left out: pass@k (any run solved), pass^k (every run solved), the tokens per solved task by host and
// account (each account's tokens over the cell's solved runs, null with none solved) and the mean wall time of a run.
export function cellOf(all: Run[]) {
  const runs = all.filter((r) => r.error === null);
  const solved = runs.filter((r) => r.solved).length;
  const byAccount = new Map<string, { host: string; account: string | null; tokens: number }>();
  for (const r of runs) {
    const key = `${r.configuration.host}\0${r.account}`;
    const sum = byAccount.get(key) ?? { host: r.configuration.host, account: r.account, tokens: 0 };
    sum.tokens += spent(r.tokens);
    byAccount.set(key, sum);
  }
  return {
    k: runs.length, solved, passAtK: solved > 0 ? 1 : 0, passHatK: runs.length > 0 && solved === runs.length ? 1 : 0,
    tokensPerSolved: solved ? [...byAccount.values()].map((s) => ({ ...s, tokens: Math.round(s.tokens / solved) })) : null,
    wallMs: runs.length ? Math.round(runs.reduce((n, r) => n + r.wallMs, 0) / runs.length) : 0,
  };
}

// The matrix of the suite's tasks by its configurations; a cell reads solved/k, the tokens per solved task (- with none solved) and
// the mean wall time of a run, or refused for a configuration in refused (its label and why).
export function matrix(suite: Suite, runs: Run[], refused: Map<string, string> = new Map()): string {
  const cell = (task: Task, c: Configuration) => {
    if (refused.has(labelOf(c))) return 'refused';
    const m = cellOf(runs.filter((r) => r.task === task.title && sameConfiguration(r.configuration, c)));
    if (!m.k) return '-';
    const tokens = m.tokensPerSolved === null ? '-' : `${m.tokensPerSolved.reduce((n, s) => n + s.tokens, 0)}t`;
    return `${m.solved}/${m.k} ${tokens} ${Math.round(m.wallMs / 1000)}s`;
  };
  const rows = [['TASK', ...suite.configurations.map(labelOf)], ...suite.tasks.map((t) => [t.title, ...suite.configurations.map((c) => cell(t, c))])];
  const widths = rows[0]!.map((_, i) => Math.max(...rows.map((r) => r[i]!.length)));
  return rows.map((r) => r.map((v, i) => v.padEnd(widths[i]!)).join('  ').trimEnd()).join('\n');
}

// Each refused configuration, one line with why; then each cell with runs, one line: pass@k, pass^k, the tokens per solved task by
// host and account, and the mean wall time.
function details(suite: Suite, runs: Run[], refused: Map<string, string>): string[] {
  return [...[...refused].map(([label, why]) => `${label}: refused, ${why}`), ...suite.tasks.flatMap((t) => suite.configurations.flatMap((c) => {
    const m = cellOf(runs.filter((r) => r.task === t.title && sameConfiguration(r.configuration, c)));
    const tokens = m.tokensPerSolved === null ? 'none solved' : m.tokensPerSolved.map((s) => `${s.host} ${s.account ?? 'unread account'} ${s.tokens}`).join(', ');
    return m.k ? [`${t.title} ${labelOf(c)}: pass@${m.k} ${m.passAtK}, pass^${m.k} ${m.passHatK}, tokens per solved task ${tokens}, ${Math.round(m.wallMs / 1000)}s a run`] : [];
  }))];
}

// A clone at sha of repo whose origin is a local bare repository holding only that commit's history: no GitHub remote, no later commit.
function cloneAt(repo: string, sha: string, dir: string): string {
  git(dir, 'init', '-q', '--bare', '-b', 'main', 'origin.git');
  git(join(dir, 'origin.git'), 'fetch', '-q', repo, `${sha}:refs/heads/main`);
  git(dir, 'clone', '-q', 'origin.git', 'repo');
  const clone = join(dir, 'repo');
  git(clone, 'config', 'user.name', 'bench');
  git(clone, 'config', 'user.email', 'bench@localhost');
  return clone;
}

// The CedarLoom plugin folder of version, checked out of source into a new folder under dir: a tag, a branch or a commit id as it is,
// pull/<n> as the head of that pull request. Throws why when the version does not resolve or holds no plugin.
function pluginAt(source: string, version: string, dir: string): string {
  const checkout = mkdtempSync(join(dir, 'version-'));
  git(checkout, 'init', '-q');
  const ref = version.startsWith('pull/') ? `refs/${version}/head` : version;
  try {
    git(checkout, 'fetch', '-q', '--depth', '1', '--no-tags', '--end-of-options', source, ref);
  } catch (e) {
    throw new Error(`${version} does not resolve at ${source}: ${said(e)}`);
  }
  git(checkout, 'checkout', '-q', '--detach', 'FETCH_HEAD');
  const plugin = join(checkout, 'plugins', 'cedarloom');
  try { readFileSync(join(plugin, '.claude-plugin', 'plugin.json')); } catch { throw new Error(`${version} holds no CedarLoom plugin at plugins/cedarloom`); }
  return plugin;
}

// What a failed child process wrote to stderr, escaped for the terminal: the message line of an uncaught Node.js error, else its last
// line, else the error's own message.
const said = (e: unknown) => {
  const lines = String((e as { stderr?: unknown }).stderr ?? '').split('\n').map((l) => l.trim()).filter(Boolean);
  return escaped(lines.find((l) => /^\w*Error: /.test(l)) ?? lines.at(-1) ?? (e as Error).message);
};

// Why a pinned plugin's own config loader would not run its workers on the variant's user config, undefined when it would: it refuses
// that config (an older version refuses a key it does not know, and its hooks then leave the whole user config out), or no-rules does
// not turn its rules off; a version without one is refused too. The loader runs in a new empty project folder under dir.
function loaderRefusal(plugin: string, variant: Variant, user: Doc, env: Env, dir: string): string | undefined {
  const loader = join(plugin, 'skills', 'workflow', 'config.mts');
  try { readFileSync(loader); } catch { return 'it holds no config loader at plugins/cedarloom/skills/workflow/config.mts'; }
  const at = mkdtempSync(join(dir, 'loader-'));
  mkdirSync(join(at, 'project'));
  let features: unknown;
  try {
    const out = execFileSync(process.execPath, [loader, join(at, 'project'), '--json'], { env: { ...env, XDG_CONFIG_HOME: configFolder(at, env, harness(variant, user, [], '').user) }, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 64 << 20, timeout: 60_000, killSignal: 'SIGKILL', windowsHide: true });
    features = (JSON.parse(out) as Doc)['features'];
  } catch (e) {
    return `its config loader refuses the run's user config: ${said(e)}`;
  }
  if (variant === 'no-rules' && !(isObject(features) && features['rules'] === false)) return 'its config loader does not turn features.rules off for no-rules';
  return undefined;
}

// The run's config folder: a link to each entry of the user's config folder (git and gh among them), and cedarloom/cedarloom.json
// with the harness's user config.
function configFolder(dir: string, env: Env, user: Doc): string {
  const folder = join(dir, 'config');
  mkdirSync(join(folder, 'cedarloom'), { recursive: true });
  let names: string[] = [];
  try { names = readdirSync(configHome(env)); } catch (e) { if ((e as NodeJS.ErrnoException).code !== 'ENOENT') throw e; }
  for (const name of names.filter((n) => n !== 'cedarloom')) symlinkSync(join(configHome(env), name), join(folder, name));
  writeFileSync(join(folder, 'cedarloom', 'cedarloom.json'), `${JSON.stringify(user, null, 2)}\n`);
  return folder;
}

// The hash of the account a Claude Code session's transcript names, as the usage scan hashes it; null when unread.
function accountOf(env: Env, session: string | null): string | null {
  if (session === null || !/^[\w-]{1,100}$/.test(session)) return null;
  const projects = join(env['CLAUDE_CONFIG_DIR'] || join(env['HOME'] || homedir(), '.claude'), 'projects');
  let folders: string[] = [];
  try { folders = readdirSync(projects); } catch { return null; }
  for (const folder of folders) {
    let lines: string[];
    try { lines = readFileSync(join(projects, folder, `${session}.jsonl`), 'utf8').split('\n'); } catch { continue; }
    for (const line of lines) {
      let uuid: unknown;
      try { uuid = (JSON.parse(line) as Doc)['accountUuid']; } catch { continue; }
      if (typeof uuid === 'string') return accountHash(uuid);
    }
  }
  return null;
}

const usageOf = (u: Doc): Tokens => ({ input_tokens: Number(u['input_tokens']) || 0, output_tokens: Number(u['output_tokens']) || 0, cache_creation_input_tokens: Number(u['cache_creation_input_tokens']) || 0, cache_read_input_tokens: Number(u['cache_read_input_tokens']) || 0 });

// Runs claude in clone and counts its tokens as its output streams them: its assistant messages, each once by its id, subagents' too.
// Past cap, after timeoutMs, or when stop is called, its process group is killed. error: the text of an error result, or why there
// was no result.
async function work(argv: string[], clone: string, env: Env, cap: number, timeoutMs: number, onStop: (stop: () => void) => void) {
  const child = spawn(program('claude'), argv, { cwd: clone, env, detached: true, stdio: ['ignore', 'pipe', 'ignore'], windowsHide: true });
  const messages = new Map<string, Tokens>();
  let session: string | null = null, result: Doc | null = null, capped = false, timedOut = false, stopped = false;
  const tokens = (): Tokens => [...messages.values()].reduce((s, t) => ({ input_tokens: s.input_tokens + t.input_tokens, output_tokens: s.output_tokens + t.output_tokens, cache_creation_input_tokens: s.cache_creation_input_tokens + t.cache_creation_input_tokens, cache_read_input_tokens: s.cache_read_input_tokens + t.cache_read_input_tokens }), usageOf({}));
  const kill = () => { try { process.kill(-child.pid!, 'SIGKILL'); } catch { /* it ended */ } };
  onStop(() => { stopped = true; kill(); });
  const timer = setTimeout(() => { timedOut = true; kill(); }, timeoutMs);
  const closed = new Promise<string>((done) => { child.on('close', (code, signal) => done(signal ?? `exit ${code}`)); child.on('error', (e) => done(e.message)); });
  for await (const line of createInterface({ input: child.stdout })) {
    let event: Doc;
    try { event = JSON.parse(line) as Doc; } catch { continue; }
    const message = isObject(event['message']) ? event['message'] : {};
    if (event['type'] === 'system' && typeof event['session_id'] === 'string') session ??= event['session_id'];
    if (event['type'] === 'assistant' && typeof message['id'] === 'string' && isObject(message['usage'])) messages.set(message['id'], usageOf(message['usage']));
    if (event['type'] === 'result') result = event;
    if (!capped && spent(tokens()) > cap) { capped = true; kill(); }
  }
  const end = await closed;
  clearTimeout(timer);
  const error = capped || timedOut ? null : stopped ? 'interrupted' : result === null ? `claude printed no result (${end})` : result['is_error'] === true ? `claude ended with an error: ${escaped(String(result['result'] ?? '').split('\n')[0] ?? '')}` : null;
  return { tokens: tokens(), account: accountOf(env, session), capped, timedOut, error };
}

// A check run with /bin/sh in clone under its own process group, killed after CHECK_MS or when stop is called: its exit status, null when
// killed.
function check(command: string, clone: string, env: Env, onStop: (stop: () => void) => void): Promise<number | null> {
  return new Promise((done) => {
    const child = spawn('/bin/sh', ['-c', command], { cwd: clone, env, detached: true, stdio: 'ignore', windowsHide: true });
    const kill = () => { try { process.kill(-child.pid!, 'SIGKILL'); } catch { /* it ended */ } };
    onStop(kill);
    const timer = setTimeout(kill, CHECK_MS);
    child.on('close', (code) => { clearTimeout(timer); done(code); });
    child.on('error', () => { clearTimeout(timer); done(null); });
  });
}

// source: where pinned versions come from, CedarLoom/cedarloom on GitHub; tests name a local repository.
type Options = { repo: string; k: number; now?: () => Date; log?: (line: string) => void; timeoutMs?: number; source?: string };

// The commit of each task's ref, after the checks a run would fail on, so a suite that cannot run spends nothing: each configuration
// as a worker of the user config's workerPermissionMode, no-ponytail with a ponytail plugin in workers.plugins, and no-rules by the
// loader on the commit's project config under the no-rules user config: refused, or turning features.rules on.
function preflight(suite: Suite, repo: string, config: ReturnType<typeof resolveConfig>, env: Env, user: Doc): string[] {
  for (const c of suite.configurations) {
    workerOf({ host: c.host, 'permission-mode': config.workerPermissionMode, model: c.model, effort: c.effort });
    if (c.variant === 'no-ponytail' && !config.workers.plugins.some((id) => id.startsWith('ponytail@'))) throw new Error(`${labelOf(c)}: workers.plugins of the user config names no ponytail plugin to switch off`);
  }
  return suite.tasks.map((t) => {
    const ref = t.startingRepoRefs[0]!;
    let sha: string;
    try { sha = git(repo, 'rev-parse', '--verify', '--end-of-options', `${ref}^{commit}`); } catch { throw new Error(`${t.title}: startingRepoRefs names ${ref}, no commit of ${repo}`); }
    if (suite.configurations.some((c) => c.variant === 'no-rules')) {
      const dir = mkdtempSync(join(tmpdir(), 'cedarloom-bench-'));
      try {
        let project: string | null = null;
        try { project = git(repo, 'show', `${sha}:cedarloom.json`); } catch { /* the commit has none */ }
        if (project !== null) writeFileSync(join(dir, 'cedarloom.json'), project);
        let rules: boolean;
        try { rules = resolveConfig({ project: dir, env: { ...env, XDG_CONFIG_HOME: configFolder(dir, env, harness('no-rules', user, [], '').user) } }).features.rules; } catch (e) { throw new Error(`${t.title}: no-rules at ${ref}: ${(e as Error).message}`); }
        if (rules) throw new Error(`${t.title}: the project config at ${ref} turns features.rules on, which no-rules cannot switch off`);
      } finally {
        rmSync(dir, { recursive: true, force: true });
      }
    }
    return sha;
  });
}

// Runs each task in each configuration k times and appends each run to bench.jsonl as it ends. A pinned configuration's workers load
// its version's plugin folder with --plugin-dir; one whose version does not resolve, or whose config loader would not run it on the
// variant's user config, is refused, with why, and runs nothing. A run that passes its token cap or its time limit is unsolved and
// runs no check; any other is solved when each check exits 0. A failed run or an error stops the suite, and so do SIGINT and SIGTERM,
// which kill the running worker or check and record nothing of that run; stopped names why.
export async function runSuite(suite: Suite, { repo, k, now = () => new Date(), log = console.error, timeoutMs = RUN_MS, source = SOURCE }: Options): Promise<{ runs: Run[]; stopped: string | null; refused: Map<string, string> }> {
  const env = workerEnv();
  const config = resolveConfig({ project: repo, env });
  const user = config.files.user === undefined ? {} : JSON.parse(readFileSync(config.files.user, 'utf8')) as Doc;
  const shas = preflight(suite, repo, config, env, user);
  const file = join(state(env), 'bench.jsonl');
  const runs: Run[] = [];
  const refused = new Map<string, string>();
  let stop: (() => void) | null = null, interrupted = false;
  const signal = () => { interrupted = true; stop?.(); };
  const versions = mkdtempSync(join(tmpdir(), 'cedarloom-bench-versions-'));
  process.on('SIGINT', signal);
  process.on('SIGTERM', signal);
  try {
    // Each pinned version is checked out once, before the first run.
    const plugins = new Map<string, string>(), unresolved = new Map<string, string>();
    for (const version of new Set(suite.configurations.flatMap((c) => (c.version === undefined ? [] : [c.version])))) {
      try { plugins.set(version, pluginAt(source, version, versions)); } catch (e) { unresolved.set(version, (e as Error).message); }
    }
    for (const c of suite.configurations) {
      if (c.version === undefined) continue;
      const plugin = plugins.get(c.version);
      const why = plugin === undefined ? unresolved.get(c.version) : loaderRefusal(plugin, c.variant, user, env, versions);
      if (why !== undefined) { refused.set(labelOf(c), why); log(`${labelOf(c)}: refused, ${why}`); }
    }
    for (const [t, task] of suite.tasks.entries()) for (const c of suite.configurations) {
      if (refused.has(labelOf(c))) continue;
      const plugin = c.version === undefined ? undefined : plugins.get(c.version);
      const w = workerOf({ host: c.host, 'permission-mode': config.workerPermissionMode, model: c.model, effort: c.effort });
      const h = harness(c.variant, user, config.workers.plugins, task.prompt);
      for (let i = 1; i <= k; i++) {
        if (interrupted) return { runs, stopped: 'interrupted', refused };
        const dir = mkdtempSync(join(tmpdir(), 'cedarloom-bench-'));
        try {
          const clone = cloneAt(repo, shas[t]!, dir);
          const temp = join(dir, 'tmp');
          mkdirSync(temp);
          const runEnv: Env = { ...env, XDG_CONFIG_HOME: configFolder(dir, env, h.user), TMPDIR: temp, COMPOSE_PROJECT_NAME: composeProject(clone, createHash('sha256').update(dir).digest('hex')) };
          writeFileSync(join(dir, 'settings.json'), `${JSON.stringify(workerSettings(clone, h.plugins), null, 2)}\n`);
          const argv = ['-p', '--output-format', 'stream-json', '--verbose', ...flags(w), ...(plugin === undefined ? [] : ['--plugin-dir', plugin]), '--settings', join(dir, 'settings.json'), h.prompt];
          const started = Date.now();
          const ran = await work(argv, clone, runEnv, suite.tokenCap, timeoutMs, (s) => { stop = s; });
          stop = null;
          if (interrupted) return { runs, stopped: 'interrupted', refused };
          const wallMs = Date.now() - started;
          const checkEnv = Object.fromEntries(CHECK_VARS.filter((v) => runEnv[v] !== undefined).map((v) => [v, runEnv[v]]));
          const checks: (number | null)[] = [];
          if (!ran.capped && !ran.timedOut && ran.error === null) for (const command of task.successCriteria) checks.push(await check(command, clone, checkEnv, (s) => { stop = s; }));
          stop = null;
          if (interrupted) return { runs, stopped: 'interrupted', refused };
          const run: Run = { at: now().toISOString(), suite: suite.name, task: task.title, configuration: c, run: i, solved: checks.length > 0 && checks.every((s) => s === 0), capped: ran.capped, timedOut: ran.timedOut, error: ran.error, checks, account: ran.account, tokens: ran.tokens, wallMs };
          mkdirSync(state(env), { recursive: true });
          // Each line after a line break, as tasks.jsonl: a write a crash cut off stays a line of its own.
          appendFileSync(file, `\n${JSON.stringify(run)}`);
          runs.push(run);
          log(`${task.title} ${labelOf(c)} run ${i}/${k}: ${run.error ?? (run.capped ? 'capped' : run.timedOut ? 'timed out' : run.solved ? 'solved' : 'unsolved')}, ${spent(run.tokens)} tokens, ${Math.round(wallMs / 1000)}s`);
          if (run.error !== null) return { runs, stopped: `${task.title} ${labelOf(c)} run ${i}: ${run.error}`, refused };
        } catch (e) {
          return { runs, stopped: interrupted ? 'interrupted' : `${task.title} ${labelOf(c)} run ${i}: ${escaped((e as Error).message)}`, refused };
        } finally {
          rmSync(dir, { recursive: true, force: true });
        }
      }
    }
    return { runs, stopped: null, refused };
  } finally {
    rmSync(versions, { recursive: true, force: true });
    process.off('SIGINT', signal);
    process.off('SIGTERM', signal);
  }
}

const USAGE = 'usage: node bench.mts run [<suite file>] [--k <n>] [--compare <version>]';

async function main() {
  const { values, positionals } = parseArgs({ allowPositionals: true, options: { k: { type: 'string', default: '3' }, compare: { type: 'string' } } });
  const [command, given, ...extra] = positionals;
  if (command !== 'run' || extra.length || !/^[1-9]\d?$/.test(values.k)) throw new Error(USAGE);
  const repo = git(process.cwd(), 'rev-parse', '--show-toplevel');
  if (!resolveConfig({ project: repo }).features.bench) throw new Error('features.bench is off: the bench spends this machine\'s usage. Turn it on in the user or local config: cedarloom config set features.bench true');
  const file = given === undefined ? join(repo, 'bench', 'suite.json') : resolve(given);
  const read = suiteOf(JSON.parse(readFileSync(file, 'utf8')), file);
  const suite = values.compare === undefined ? read : compared(read, values.compare);
  const k = Number(values.k);
  console.error(`${suite.name}: ${suite.tasks.length} tasks in ${suite.configurations.length} configurations, ${k} runs each: ${suite.tasks.length * suite.configurations.length * k} runs, each capped at ${suite.tokenCap} tokens`);
  const { runs, stopped, refused } = await runSuite(suite, { repo, k });
  console.log([matrix(suite, runs, refused), '', ...details(suite, runs, refused)].join('\n'));
  if (stopped !== null) throw new Error(`the bench stopped: ${stopped}`);
}

if (process.argv[1] && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url))) {
  try {
    await main();
  } catch (e) {
    console.error((e as Error).message);
    process.exitCode = 1;
  }
}
