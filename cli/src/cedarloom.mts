#!/usr/bin/env node
// The cedarloom command (cli/README.md): runs the watcher and the config loader of the installed CedarLoom plugins as child
// processes from their install folders, and edits the machine config. It imports no plugin code and keeps no state of its own.
import { spawnSync, type SpawnSyncOptions } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { dirname, isAbsolute, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const VERSION = (JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')) as { version: string }).version;
const MARKETPLACE = 'cedarloom';
// As the loader checks them (cl-workflow's config.mts): a repository as owner/repo, a GitHub login.
const REPO = /^[A-Za-z0-9][A-Za-z0-9-]*\/(?!\.\.?$)[A-Za-z0-9._-]+$/;
const LOGIN = /^[A-Za-z0-9][A-Za-z0-9-]{0,38}$/;

export const USAGE = `usage: cedarloom <command>

  start | stop | status            start, stop or check the watcher (stop also stops its workers)
  logs [-f] [-n <lines>]           the last lines of the watcher's log (50), -f to follow it
  list                             the watcher's workers, coordinators and weekly runs
  poll                             wake the watcher for a poll now
  watch add <owner>                watch every repository of a GitHub user or organization
  watch add <owner/repo> [<path>]  watch a repository: its clone's path, or none when its owner is watched
  watch remove <owner | owner/repo>
  pause | resume <owner/repo>      start and merge nothing in a watched repository, or again
  merge on | off <owner/repo>      let the watcher merge there, or not
  update                           update the plugins and restart a running watcher; refused while its work is in progress
  config show                      the config here, with the layer of each model role
  config set <key> <value>         set a machine config key: a dotted path, a JSON value or text; null removes it
  doctor                           check the plugins, gh, the machine config, rulesets and the watcher
  --help | --version`;

export type Command =
  | { name: 'start' | 'stop' | 'status' | 'list' | 'poll' | 'update' | 'doctor' | 'config show' | 'help' | 'version' }
  | { name: 'watch add' | 'watch remove'; target: string; path?: string }
  | { name: 'logs'; follow: boolean; lines: number }
  | { name: 'pause' | 'resume'; repo: string }
  | { name: 'merge'; on: boolean; repo: string }
  | { name: 'config set'; key: string[]; value: unknown };

class Usage extends Error {}

const repoArg = (value: string | undefined) => {
  if (!value || !REPO.test(value) || /\.git$/i.test(value)) throw new Usage(`not a repository as owner/repo: ${value ?? '(none)'}`);
  return value;
};

// The command line, checked; throws Usage.
export function parse(argv: string[]): Command {
  const [first = '', second, third, fourth, ...extra] = argv;
  const count = (n: number) => { if (argv.length !== n) throw new Usage(`${first}: wrong number of arguments`); };
  if (extra.length) throw new Usage('too many arguments');
  switch (first) {
    case 'start': case 'stop': case 'status': case 'list': case 'poll': case 'update': case 'doctor':
      count(1);
      return { name: first };
    case '--help': case '-h': case 'help': return { name: 'help' };
    case '--version': case '-v': return { name: 'version' };
    case 'logs': {
      const c: Command = { name: 'logs', follow: false, lines: 50 };
      for (let i = 1; i < argv.length; i++) {
        if (argv[i] === '-f') c.follow = true;
        else if (argv[i] === '-n' && /^\d+$/.test(argv[i + 1] ?? '')) c.lines = Number(argv[++i]);
        else throw new Usage('logs [-f] [-n <lines>]');
      }
      return c;
    }
    case 'pause': case 'resume':
      count(2);
      return { name: first, repo: repoArg(second) };
    case 'merge':
      if (second !== 'on' && second !== 'off') throw new Usage('merge on | off <owner/repo>');
      count(3);
      return { name: 'merge', on: second === 'on', repo: repoArg(third) };
    case 'watch': {
      if (second !== 'add' && second !== 'remove') throw new Usage('watch add | remove <owner or owner/repo>');
      const name = `watch ${second}` as const;
      if (third !== undefined && LOGIN.test(third)) {
        count(3);
        return { name, target: third };
      }
      const target = repoArg(third);
      if (name === 'watch remove' || fourth === undefined) {
        count(3);
        return { name, target };
      }
      if (!fourth) throw new Usage('watch add: the clone path is empty');
      return { name, target, path: resolve(fourth) };
    }
    case 'config':
      if (second === 'show') {
        count(2);
        return { name: 'config show' };
      }
      if (second !== 'set') throw new Usage('config show | set <key> <value>');
      count(4);
      if (!third || third.split('.').some((k) => !k || k === '__proto__')) throw new Usage(`not a key: ${third ?? '(none)'}`);
      return { name: 'config set', key: keyPath(third), value: valueOf(fourth ?? '') };
    default:
      throw new Usage(first ? `unknown command: ${first}` : 'no command');
  }
}

// The keys of a repository's section, as the loader names them (cl-workflow's config.mts).
const REPO_KEYS = ['models', 'merge', 'sensitivePaths', 'trustedAuthors', 'alerts', 'resumeOnReply', 'daysKept', 'level', 'readyLabel', 'schedules'];

// The path of a dotted key. Under repos or watch.repos, a segment holding a / starts an owner/repo name that keeps its dots: up
// to the next key of a repository's section under repos (repos.o/site.github.io.level is repos, o/site.github.io, level), to
// the end under watch.repos, whose entries are clone paths.
function keyPath(text: string): string[] {
  const parts = text.split('.');
  const at = parts[0] === 'repos' ? 1 : parts[0] === 'watch' && parts[1] === 'repos' ? 2 : -1;
  if (at < 0 || !parts[at]?.includes('/')) return parts;
  let end = at + 1;
  while (end < parts.length && (at === 2 || !REPO_KEYS.includes(parts[end] ?? ''))) end++;
  return [...parts.slice(0, at), parts.slice(at, end).join('.'), ...parts.slice(end)];
}

// A JSON value as written (true, 3, "auto", ["a"], null), else the text itself.
function valueOf(text: string): unknown {
  try { return JSON.parse(text); } catch { return text; }
}

type Doc = Record<string, unknown>;
const isObject = (v: unknown): v is Doc => v !== null && typeof v === 'object' && !Array.isArray(v);
const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();

// The object at key in doc, made when missing.
function section(doc: Doc, key: string): Doc {
  const found = doc[key] ?? (doc[key] = {});
  if (!isObject(found)) throw new Error(`${key} in the machine config is no object`);
  return found;
}
// The list at key in doc, made when missing.
function listOf(doc: Doc, key: string): string[] {
  const found = doc[key] ?? (doc[key] = []);
  if (!(Array.isArray(found) && found.every((v) => typeof v === 'string'))) throw new Error(`${key} in the machine config is no list of names`);
  return found;
}
const add = (list: string[], name: string) => { if (!list.some((n) => same(n, name))) list.push(name); };
const drop = (list: string[], name: string) => { for (let i = list.length - 1; i >= 0; i--) if (same(list[i] ?? '', name)) list.splice(i, 1); };
// The key of repo in a section keyed by owner/repo, as it is written there, or repo.
const keyOf = (doc: Doc, repo: string) => Object.keys(doc).find((k) => same(k, repo)) ?? repo;

// The machine config after the command: a change to the parsed file, without checking it (write does).
export function edit(doc: Doc, c: Command): Doc {
  if (c.name === 'config set') {
    let at = doc;
    for (const key of c.key.slice(0, -1)) at = section(at, key);
    const last = c.key.at(-1) ?? '';
    if (c.value === null) delete at[last];
    else at[last] = c.value;
    return doc;
  }
  if (c.name === 'merge') {
    const repos = section(doc, 'repos');
    section(repos, keyOf(repos, c.repo))['merge'] = c.on;
    return doc;
  }
  const watch = section(doc, 'watch');
  if (c.name === 'pause') add(listOf(watch, 'paused'), c.repo);
  else if (c.name === 'resume') drop(listOf(watch, 'paused'), c.repo);
  else if (c.name === 'watch add' || c.name === 'watch remove') {
    const [owner = '', name] = c.target.split('/');
    const owners = listOf(watch, 'owners');
    if (name === undefined && c.name === 'watch add') add(owners, owner);
    else if (name === undefined) drop(owners, owner);
    else if (c.name === 'watch add') {
      drop(listOf(watch, 'exclude'), c.target);
      if (c.path !== undefined) section(watch, 'repos')[keyOf(section(watch, 'repos'), c.target)] = c.path;
      else if (!owners.some((o) => same(o, owner))) throw new Error(`${c.target}: give the path of its clone, or watch its owner: cedarloom watch add ${owner}`);
    } else {
      const repos = section(watch, 'repos');
      delete repos[keyOf(repos, c.target)];
      if (owners.some((o) => same(o, owner))) add(listOf(watch, 'exclude'), c.target);
    }
  }
  return doc;
}

// Claude Code's list of installed plugins, as cl-orchestration's adapter/runtime.mts reads it.
const installedList = () => join(process.env['CLAUDE_CODE_PLUGIN_CACHE_DIR'] || join(process.env['CLAUDE_CONFIG_DIR'] || join(homedir(), '.claude'), 'plugins'), 'installed_plugins.json');

type Install = { folder: string; version: string };
// The user-scope installs of the marketplace's plugins, by plugin name, read at each call: an update moves them.
function installed(): Map<string, Install> {
  let list: { plugins?: Record<string, { scope?: string; installPath?: string; version?: string }[]> };
  try { list = JSON.parse(readFileSync(installedList(), 'utf8')); } catch { return new Map(); }
  const found = new Map<string, Install>();
  for (const [id, installs] of Object.entries(list.plugins ?? {})) {
    const user = installs.find((i) => i.scope === 'user');
    if (id.endsWith(`@${MARKETPLACE}`) && user?.installPath) found.set(id.slice(0, -MARKETPLACE.length - 1), { folder: user.installPath, version: user.version ?? 'unknown' });
  }
  return found;
}

const warned = new Set<string>();
// The install folder of plugin, with a warning when its version differs from this command's. Throws when it is not installed.
function folderOf(plugin: string): string {
  const install = installed().get(plugin);
  if (!install) throw new Error(`the plugin ${plugin}@${MARKETPLACE} is not installed for the user: claude plugin install ${plugin}@${MARKETPLACE} --scope user`);
  if (install.version !== VERSION && !warned.has(plugin)) {
    warned.add(plugin);
    console.error(`warning: cedarloom ${VERSION} runs ${plugin} ${install.version}; update both to one version: cedarloom update, npm install -g @cedarloom/cli`);
  }
  return install.folder;
}

// A program that cannot start (not on PATH, say) fails as one that exits 127.
const run = (file: string, args: string[], options: SpawnSyncOptions = {}) => {
  const out = spawnSync(file, args, { encoding: 'utf8', ...options });
  if (out.error) return { status: 127, stdout: '', stderr: `${file} did not run: ${out.error.message}` };
  return { status: out.status ?? 1, stdout: String(out.stdout ?? ''), stderr: String(out.stderr ?? '').trim() };
};
const loaderPath = () => join(folderOf('cl-workflow'), 'skills', 'workflow', 'config.mts');

// The watcher script's JSON answer to command. stop exits 1 with its JSON when a worker was not stopped.
function watcher<T = Record<string, unknown>>(...args: string[]): T {
  const out = run(process.execPath, [join(folderOf('cl-orchestration'), 'watcher', 'cedarloom.mts'), ...args]);
  if (out.status !== 0 && !(out.status === 1 && out.stdout)) throw new Error(out.stderr || `the watcher's ${args[0]} failed`);
  if (out.status !== 0) process.exitCode = 1;
  return JSON.parse(out.stdout);
}

// The machine config, as the loader finds it: $XDG_CONFIG_HOME when absolute, else ~/.config.
const machineFile = () => {
  const xdg = process.env['XDG_CONFIG_HOME'];
  return join(xdg && isAbsolute(xdg) ? xdg : join(homedir(), '.config'), 'cedarloom', 'cedarloom.json');
};

// Changes the machine config by c, after the watcher's own loader accepted the result, through a temporary file and a rename, and
// wakes a running watcher so it reads it.
function write(c: Command) {
  const file = machineFile();
  let text = '{}';
  try { text = readFileSync(file, 'utf8'); } catch (e) { if ((e as NodeJS.ErrnoException).code !== 'ENOENT') throw e; }
  let doc: unknown;
  try { doc = JSON.parse(text); } catch (e) { throw new Error(`${file}: not valid JSON, fix it first: ${(e as Error).message}`); }
  if (!isObject(doc)) throw new Error(`${file}: not a JSON object, fix it first`);
  const next = `${JSON.stringify(edit(doc, c), null, 2)}\n`;
  const check = mkdtempSync(join(tmpdir(), 'cedarloom-'));
  try {
    const candidate = join(check, 'cedarloom', 'cedarloom.json');
    mkdirSync(dirname(candidate));
    writeFileSync(candidate, next);
    const out = run(process.execPath, [loaderPath(), '--json'], { cwd: check, env: { ...process.env, XDG_CONFIG_HOME: check } });
    if (out.status !== 0) throw new Error(`not written: the loader refuses the result:\n${out.stderr.replaceAll(candidate, file)}`);
  } finally {
    rmSync(check, { recursive: true, force: true });
  }
  // Onto a link's target, so a linked machine config (dotfiles, say) stays a link.
  let target = file;
  try { target = realpathSync(file); } catch { mkdirSync(dirname(file), { recursive: true }); }
  writeFileSync(`${target}.tmp`, next);
  renameSync(`${target}.tmp`, target);
  console.log(`written: ${file}`);
  if (!installed().has('cl-orchestration')) return;
  // The file is written: a failed wake only delays the change to the watcher's next poll.
  try { console.log(`watcher: ${watcher('poll')['watcher']}`); } catch (e) { console.error(`warning: the watcher was not woken, it reads the change on its next poll: ${(e as Error).message}`); }
}

const shown = (value: unknown) => (value === null || value === undefined ? 'never' : String(value));

function status() {
  const s = watcher('status');
  console.log(s['running'] ? `watcher: running, process ${s['pid']}` : 'watcher: not running');
  console.log(`last poll ended: ${shown(s['polled'])}`);
  console.log(`log: ${s['log']}`);
  console.log(`cedarloom ${VERSION}; ${[...installed()].map(([name, i]) => `${name} ${i.version}`).join(', ') || 'no plugins installed'}`);
}

// The watcher's log, at the path its status names, through tail.
// shortcut: a signal to this process alone (not Ctrl-C, which reaches the group) leaves tail -f running; follow in Node if that bites.
function logs(follow: boolean, lines: number) {
  const file = String(watcher('status')['log']);
  if (!existsSync(file)) return console.log(`no watcher log yet: ${file}`);
  const out = run('tail', ['-n', String(lines), ...(follow ? ['-f'] : []), file], { stdio: 'inherit' });
  if (out.status !== 0) throw new Error(out.stderr || `tail ${file} failed`);
}

// A job of the watcher's `list`.
export type Job = { repo: string; pr?: number; alerts?: string[]; issues?: number[]; schedule?: string; runtime: string; status: string; job: string };
const row = (j: Job) => {
  const what = j.pr !== undefined ? `${j.repo}#${j.pr}` : j.issues ? `${j.repo} issues ${j.issues.map((n) => `#${n}`).join(', ')}` : j.schedule ? `${j.repo} weekly ${j.schedule}` : `${j.repo} alerts ${(j.alerts ?? []).join(', ')}`;
  return [what, j.runtime, j.status, j.job].join('\t');
};

function list() {
  const jobs = watcher<Job[]>('list');
  if (!jobs.length) return console.log('no workers');
  for (const j of jobs) console.log(row(j));
}

// The jobs an update would cut short: a worker, coordinator or weekly run that runs or waits for an answer.
export const inProgress = (jobs: Job[]) => jobs.filter((j) => j.status === 'running' || j.status === 'needs-you');

function stop() {
  const s = watcher<{ watcher: string; workers: { stopped?: boolean }[]; notStopped: { job: string; repo: string; pr?: number; message: string }[] }>('stop');
  console.log(`watcher: ${s.watcher}; workers stopped: ${s.workers.filter((w) => w.stopped).length}`);
  for (const n of s.notStopped) console.log(`not stopped: ${n.repo}${n.pr === undefined ? '' : `#${n.pr}`} worker ${n.job}: ${n.message}`);
}

function start() {
  const s = watcher('start', '--loader', loaderPath());
  console.log(`watcher started, process ${s['pid']}, log ${s['log']}`);
}

// Stops a running watcher, updates the marketplace and each installed plugin of it, and starts the watcher again from the new folders.
// Refuses while work is in progress, which the stop would end.
function update() {
  const watched = installed().has('cl-orchestration');
  const busy = watched ? inProgress(watcher<Job[]>('list')) : [];
  if (busy.length) throw new Error(`not updated: the watcher's work is in progress:\n${busy.map(row).join('\n')}\nRun cedarloom update again once it has ended, or cedarloom stop first to stop it.`);
  const running = watched && watcher('status')['running'] === true;
  if (running) stop();
  const claude = (...args: string[]) => { if (run('claude', args, { stdio: 'inherit' }).status !== 0) throw new Error(`claude ${args.join(' ')} failed`); };
  try {
    claude('plugin', 'marketplace', 'update', MARKETPLACE);
    for (const name of installed().keys()) claude('plugin', 'update', `${name}@${MARKETPLACE}`, '--scope', 'user');
  } finally {
    // Also after a failed update: the watcher runs again with what is installed.
    if (running) start();
  }
}

function doctor() {
  let failed = false;
  const line = (ok: boolean, text: string) => { failed ||= !ok; console.log(`${ok ? 'ok  ' : 'FAIL'} ${text}`); };
  const plugins = installed();
  for (const name of ['cl-workflow', 'cl-orchestration']) if (!plugins.has(name)) line(false, `${name}@${MARKETPLACE} is not installed for the user`);
  for (const [name, i] of plugins) line(i.version === VERSION, `${name} ${i.version}${i.version === VERSION ? '' : `, cedarloom is ${VERSION}`}`);
  const login = run('gh', ['api', 'user', '--jq', '.login']);
  line(login.status === 0, login.status === 0 ? `gh logged in as ${login.stdout.trim()}` : `gh: ${login.stderr.split('\n')[0] || 'not logged in'}${login.status === 127 ? '' : ': gh auth login'}`);
  if (!plugins.has('cl-workflow')) return failed;
  const cfg = run(process.execPath, [loaderPath(), '--json']);
  line(cfg.status === 0, cfg.status === 0 ? `machine config ${machineFile()}` : `machine config: ${cfg.stderr}`);
  if (cfg.status === 0) {
    // The repositories the machine config names; those of watch.owners need discovery, which the watcher does.
    let doc: { watch?: { repos?: Doc }; repos?: Doc } = {};
    try { doc = JSON.parse(readFileSync(machineFile(), 'utf8')); } catch { /* none: the loader accepted that */ }
    for (const repo of new Set([...Object.keys(doc.watch?.repos ?? {}), ...Object.keys(doc.repos ?? {})].filter((r) => !r.startsWith('//')))) {
      const rules = run('gh', ['api', `repos/${repo}/rulesets`, '--jq', 'length']);
      line(rules.status === 0 && Number(rules.stdout) > 0, `${repo}: ${rules.status !== 0 ? `rulesets not read: ${rules.stderr.split('\n')[0]}` : Number(rules.stdout) > 0 ? `rulesets: ${rules.stdout.trim()}` : 'no ruleset: protect the default branch with one that requires the checks'}`);
    }
  }
  if (plugins.has('cl-orchestration')) {
    const running = watcher('status')['running'] === true;
    line(running, `watcher ${running ? 'running' : 'not running: cedarloom start'}`);
  }
  return failed;
}

function main(c: Command) {
  switch (c.name) {
    case 'help': return console.log(USAGE);
    case 'version': return console.log(VERSION);
    case 'start': return start();
    case 'stop': return stop();
    case 'status': return status();
    case 'list': return list();
    case 'logs': return logs(c.follow, c.lines);
    case 'poll': return console.log(`watcher: ${watcher('poll')['watcher']}`);
    case 'update': return update();
    case 'doctor': if (doctor()) process.exitCode = 1; return;
    case 'config show': {
      const out = run(process.execPath, [loaderPath(), process.cwd()], { stdio: 'inherit' });
      process.exitCode = out.status;
      return;
    }
    default: return write(c);
  }
}

// Compared as real paths: npm links the command to this file.
const isMain = () => { try { return realpathSync(process.argv[1] ?? '') === realpathSync(fileURLToPath(import.meta.url)); } catch { return false; } };
if (isMain()) {
  try {
    main(parse(process.argv.slice(2)));
  } catch (e) {
    console.error(e instanceof Usage ? `${e.message}\n\n${USAGE}` : (e as Error).message);
    process.exitCode = e instanceof Usage ? 2 : 1;
  }
}
