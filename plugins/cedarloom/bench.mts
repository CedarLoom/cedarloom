#!/usr/bin/env node
// The bench (docs/plugins.md#bench): runs each task of a suite in each of its configurations k times, each run a headless worker in a
// new clone of the repository at the task's commit, grades a run by the task's checks, appends one line per run to bench.jsonl in the
// CedarLoom state folder and prints a matrix of tasks by configurations. It runs only with features.bench on: it spends usage.
// Usage: node bench.mts run [<suite file>] [--k <n>]
import { spawn, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { appendFileSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { isAbsolute, join, resolve } from 'node:path';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { args, flags, PROGRAMS, refuseBranchHooks, workerOf, type Worker } from './adapter/hosts.mts';
import { composeProject, git, program, workerEnv, workerSettings } from './adapter/plain.mts';
import { resolveConfig } from './skills/workflow/config.mts';

type Env = Record<string, string | undefined>;
type Doc = Record<string, unknown>;

// The hosts a bench run streams its tokens from, to stop it at its cap.
const BENCH_HOSTS = ['claude', 'codex'] as const;
// A harness variant switches off one layer of the full harness: ponytail (a worker plugin), the always-loaded working rules or the
// workflow's review and fix steps.
export const VARIANTS = ['full', 'no-ponytail', 'no-rules', 'no-review'] as const;
type Variant = (typeof VARIANTS)[number];
export type Configuration = { host: (typeof BENCH_HOSTS)[number]; model: string; effort?: string; variant: Variant };
// A task and a suite by the names of the Open Factory Spec: successCriteria holds the task's checks, startingRepoRefs its commit.
export type Task = { title: string; prompt: string; successCriteria: string[]; startingRepoRefs: string[]; tags: string[] };
export type Suite = { name: string; configurations: Configuration[]; tasks: Task[]; tokenCap: number };
type Tokens = { input_tokens: number; output_tokens: number; cache_creation_input_tokens: number; cache_read_input_tokens: number };
// One line of bench.jsonl. checks: each check's exit status in order, null for one stopped at its time limit; none for a run that was
// capped or timed out. account: the hash of the signed-in Claude account, as the usage scan names it; null on Codex or when unread.
export type Run = { at: string; suite: string; task: string; configuration: Configuration; run: number; solved: boolean; capped: boolean; timedOut: boolean; checks: (number | null)[]; account: string | null; tokens: Tokens; wallMs: number };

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

const isObject = (v: unknown): v is Doc => typeof v === 'object' && v !== null && !Array.isArray(v);
const text = (v: unknown) => typeof v === 'string' && v.trim() !== '';
const state = (env: Env) => join(env['XDG_STATE_HOME'] && isAbsolute(env['XDG_STATE_HOME']) ? env['XDG_STATE_HOME'] : join(env['HOME'] || homedir(), '.local', 'state'), 'cedarloom');
const configHome = (env: Env) => (env['XDG_CONFIG_HOME'] && isAbsolute(env['XDG_CONFIG_HOME']) ? env['XDG_CONFIG_HOME'] : join(env['HOME'] || homedir(), '.config'));
export const labelOf = (c: Configuration) => [c.host, c.model, ...(c.effort === undefined ? [] : [c.effort]), c.variant].join('/');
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
    if (!isObject(c) || !BENCH_HOSTS.includes(c['host'] as Configuration['host']) || !text(c['model'])) { found.push(`${at}: must hold host (${BENCH_HOSTS.join(' or ')}) and model`); continue; }
    const variant = c['variant'] ?? 'full';
    if (!VARIANTS.includes(variant as Variant)) { found.push(`${at}.variant: must be one of ${VARIANTS.join(', ')}`); continue; }
    if (variant === 'no-ponytail' && c['host'] !== 'claude') { found.push(`${at}.variant: no-ponytail is for claude, whose worker plugins hold ponytail`); continue; }
    try { workerOf({ host: c['host'] as string, model: c['model'] as string, effort: c['effort'] as string | undefined }); } catch (e) { found.push(`${at}: ${(e as Error).message.replace(/^usage: /, '')}`); continue; }
    const configuration = { host: c['host'], model: c['model'], ...(c['effort'] === undefined ? {} : { effort: c['effort'] }), variant } as Configuration;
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

// The harness of a run in variant, from the full one: the user config the run's hooks read, the worker plugins (the user config's
// workers.plugins) and the prompt. Each variant switches off one layer and keeps the rest as full has it.
export function harness(variant: Variant, user: Doc, plugins: string[], prompt: string): { user: Doc; plugins: string[]; prompt: string } {
  const full = { user, plugins, prompt: `${PREAMBLE}\n\n${prompt}` };
  if (variant === 'no-ponytail') return { ...full, plugins: plugins.filter((id) => !id.startsWith('ponytail@')) };
  if (variant === 'no-rules') return { ...full, user: { ...user, features: { ...(isObject(user['features']) ? user['features'] : {}), rules: false } } };
  if (variant === 'no-review') return { ...full, prompt: `${full.prompt}\n\n${NO_REVIEW}` };
  return full;
}

// The cell of runs: pass@k (any run solved), pass^k (every run solved), the tokens per solved task by host and account (each
// account's tokens over the cell's solved runs, null with none solved) and the mean wall time of a run.
export function cellOf(runs: Run[]) {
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
// the mean wall time of a run.
export function matrix(suite: Suite, runs: Run[]): string {
  const cell = (task: Task, c: Configuration) => {
    const m = cellOf(runs.filter((r) => r.task === task.title && sameConfiguration(r.configuration, c)));
    if (!m.k) return '-';
    const tokens = m.tokensPerSolved === null ? '-' : `${m.tokensPerSolved.reduce((n, s) => n + s.tokens, 0)}t`;
    return `${m.solved}/${m.k} ${tokens} ${Math.round(m.wallMs / 1000)}s`;
  };
  const rows = [['TASK', ...suite.configurations.map(labelOf)], ...suite.tasks.map((t) => [t.title, ...suite.configurations.map((c) => cell(t, c))])];
  const widths = rows[0]!.map((_, i) => Math.max(...rows.map((r) => r[i]!.length)));
  return rows.map((r) => r.map((v, i) => v.padEnd(widths[i]!)).join('  ').trimEnd()).join('\n');
}

// A clone at ref of repo whose origin is a local bare repository holding only that commit's history: no GitHub remote, no later commit.
function cloneAt(repo: string, ref: string, dir: string): string {
  const sha = git(repo, 'rev-parse', '--verify', '--end-of-options', `${ref}^{commit}`);
  git(dir, 'init', '-q', '--bare', '-b', 'main', 'origin.git');
  git(join(dir, 'origin.git'), 'fetch', '-q', repo, `${sha}:refs/heads/main`);
  git(dir, 'clone', '-q', 'origin.git', 'repo');
  const clone = join(dir, 'repo');
  git(clone, 'config', 'user.name', 'bench');
  git(clone, 'config', 'user.email', 'bench@localhost');
  return clone;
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
      if (typeof uuid === 'string') return createHash('sha256').update(uuid).digest('hex').slice(0, 12);
    }
  }
  return null;
}

const usageOf = (u: Doc): Tokens => ({ input_tokens: Number(u['input_tokens']) || 0, output_tokens: Number(u['output_tokens']) || 0, cache_creation_input_tokens: Number(u['cache_creation_input_tokens']) || 0, cache_read_input_tokens: Number(u['cache_read_input_tokens']) || 0 });

// Runs the worker's CLI in clone and counts its tokens as its output streams them: Claude Code's assistant messages, each once by
// its id, subagents' too, or Codex's completed turns. Past cap, or after timeoutMs, its process group is killed.
async function work(w: Worker, argv: string[], clone: string, env: Env, cap: number, timeoutMs: number) {
  const child = spawn(program(PROGRAMS[w.host]), argv, { cwd: clone, env, detached: true, stdio: ['ignore', 'pipe', 'ignore'], windowsHide: true });
  const messages = new Map<string, Tokens>();
  const turns: Tokens[] = [];
  let session: string | null = null, capped = false, timedOut = false;
  const tokens = (): Tokens => [...messages.values(), ...turns].reduce((s, t) => ({ input_tokens: s.input_tokens + t.input_tokens, output_tokens: s.output_tokens + t.output_tokens, cache_creation_input_tokens: s.cache_creation_input_tokens + t.cache_creation_input_tokens, cache_read_input_tokens: s.cache_read_input_tokens + t.cache_read_input_tokens }), usageOf({}));
  const kill = () => { try { process.kill(-child.pid!, 'SIGKILL'); } catch { /* it ended */ } };
  const timer = setTimeout(() => { timedOut = true; kill(); }, timeoutMs);
  const closed = new Promise<void>((done) => { child.on('close', () => done()); child.on('error', () => done()); });
  for await (const line of createInterface({ input: child.stdout })) {
    let event: Doc;
    try { event = JSON.parse(line) as Doc; } catch { continue; }
    const message = isObject(event['message']) ? event['message'] : {};
    if (w.host === 'claude' && event['type'] === 'system' && typeof event['session_id'] === 'string') session ??= event['session_id'];
    if (w.host === 'claude' && event['type'] === 'assistant' && typeof message['id'] === 'string' && isObject(message['usage'])) messages.set(message['id'], usageOf(message['usage']));
    if (w.host === 'codex' && event['type'] === 'turn.completed' && isObject(event['usage'])) {
      const u = usageOf(event['usage']), cached = Number(event['usage']['cached_input_tokens']) || 0;
      turns.push({ ...u, input_tokens: Math.max(0, u.input_tokens - cached), cache_read_input_tokens: cached });
    }
    if (!capped && spent(tokens()) > cap) { capped = true; kill(); }
  }
  await closed;
  clearTimeout(timer);
  return { tokens: tokens(), account: w.host === 'claude' ? accountOf(env, session) : null, capped, timedOut };
}

type Options = { repo: string; k: number; now?: () => Date; log?: (line: string) => void; timeoutMs?: number };

// Runs each task in each configuration k times and appends each run to bench.jsonl as it ends; returns the runs. A run that passes its
// token cap or its time limit is unsolved and runs no check; any other is solved when each check exits 0.
export async function runSuite(suite: Suite, { repo, k, now = () => new Date(), log = console.error, timeoutMs = RUN_MS }: Options): Promise<Run[]> {
  const env = workerEnv();
  const config = resolveConfig({ project: repo, env });
  const user = config.files.user === undefined ? {} : JSON.parse(readFileSync(config.files.user, 'utf8')) as Doc;
  const file = join(state(env), 'bench.jsonl');
  const runs: Run[] = [];
  for (const task of suite.tasks) for (const c of suite.configurations) {
    const w = workerOf({ host: c.host, 'permission-mode': config.workerPermissionMode, model: c.model, effort: c.effort });
    const h = harness(c.variant, user, config.workers.plugins, task.prompt);
    if (c.variant === 'no-ponytail' && h.plugins.length === config.workers.plugins.length) throw new Error(`${labelOf(c)}: workers.plugins of the user config names no ponytail plugin to switch off`);
    for (let i = 1; i <= k; i++) {
      const dir = mkdtempSync(join(tmpdir(), 'cedarloom-bench-'));
      try {
        const clone = cloneAt(repo, task.startingRepoRefs[0]!, dir);
        const temp = join(dir, 'tmp');
        mkdirSync(temp);
        const runEnv: Env = { ...env, XDG_CONFIG_HOME: configFolder(dir, env, h.user), TMPDIR: temp, COMPOSE_PROJECT_NAME: composeProject(clone, createHash('sha256').update(dir).digest('hex')) };
        if (c.variant === 'no-rules' && resolveConfig({ project: clone, env: runEnv }).features.rules) throw new Error(`${labelOf(c)}: the project config of ${task.startingRepoRefs[0]} turns features.rules on, which no-rules cannot switch off`);
        refuseBranchHooks(w, clone, clone);
        let argv: string[];
        if (w.host === 'claude') {
          writeFileSync(join(dir, 'settings.json'), `${JSON.stringify(workerSettings(clone, h.plugins), null, 2)}\n`);
          argv = ['-p', '--output-format', 'stream-json', '--verbose', ...flags(w), '--settings', join(dir, 'settings.json'), h.prompt];
        } else argv = args(w, 'print', h.prompt);
        const started = Date.now();
        const ran = await work(w, argv, clone, runEnv, suite.tokenCap, timeoutMs);
        const wallMs = Date.now() - started;
        const checkEnv = Object.fromEntries(CHECK_VARS.filter((v) => runEnv[v] !== undefined).map((v) => [v, runEnv[v]]));
        const checks = ran.capped || ran.timedOut ? [] : task.successCriteria.map((command) => spawnSync('/bin/sh', ['-c', command], { cwd: clone, env: checkEnv, stdio: 'ignore', timeout: CHECK_MS, killSignal: 'SIGKILL' }).status);
        const run: Run = { at: now().toISOString(), suite: suite.name, task: task.title, configuration: c, run: i, solved: checks.length > 0 && checks.every((s) => s === 0), capped: ran.capped, timedOut: ran.timedOut, checks, account: ran.account, tokens: ran.tokens, wallMs };
        mkdirSync(state(env), { recursive: true });
        // Each line after a line break, as tasks.jsonl: a write a crash cut off stays a line of its own.
        appendFileSync(file, `\n${JSON.stringify(run)}`);
        runs.push(run);
        log(`${task.title} ${labelOf(c)} run ${i}/${k}: ${run.capped ? 'capped' : run.timedOut ? 'timed out' : run.solved ? 'solved' : 'unsolved'}, ${spent(run.tokens)} tokens, ${Math.round(wallMs / 1000)}s`);
      } finally {
        rmSync(dir, { recursive: true, force: true });
      }
    }
  }
  return runs;
}

const USAGE = 'usage: node bench.mts run [<suite file>] [--k <n>]';

async function main() {
  const { values, positionals } = parseArgs({ allowPositionals: true, options: { k: { type: 'string', default: '3' } } });
  const [command, given, ...extra] = positionals;
  if (command !== 'run' || extra.length || !/^[1-9]\d?$/.test(values.k)) throw new Error(USAGE);
  const repo = git(process.cwd(), 'rev-parse', '--show-toplevel');
  if (!resolveConfig({ project: repo }).features.bench) throw new Error('features.bench is off: the bench spends this machine\'s usage. Turn it on in the user or local config: cedarloom config set features.bench true');
  const file = resolve(repo, given ?? join('bench', 'suite.json'));
  const suite = suiteOf(JSON.parse(readFileSync(file, 'utf8')), file);
  const k = Number(values.k);
  console.error(`${suite.name}: ${suite.tasks.length} tasks in ${suite.configurations.length} configurations, ${k} runs each: ${suite.tasks.length * suite.configurations.length * k} runs, each capped at ${suite.tokenCap} tokens`);
  console.log(matrix(suite, await runSuite(suite, { repo, k })));
}

if (process.argv[1] && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url))) {
  try {
    await main();
  } catch (e) {
    console.error((e as Error).message);
    process.exitCode = 1;
  }
}
