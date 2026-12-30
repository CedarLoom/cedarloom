// Runs a pull request on this computer for the user and cleans up after it (docs/cli/try.md). Where the host lists a preview of its head
// commit, it shows that link and runs nothing. Else it shows its author, its commit and the commands
// that the repository's entry of the user config names (try), asks, checks the commit out in a folder of its own, runs the commands with the
// reduced environment of extensions, opens the page once the port answers, and at the stop ends every process and deletes the folder. The
// pull request's code runs as the user, outside any sandbox. With --json it speaks the lines of a long-running extension action
// (docs/cli/ext.md), what the commands print goes to stderr, and the end of its standard input stops it.
// Usage: node try.mts <owner/repo#n> [--json]
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { type AddressInfo, connect, createServer } from 'node:net';
import { basename, join, resolve } from 'node:path';
import { createInterface } from 'node:readline';
import { setTimeout as after } from 'node:timers/promises';
import { parseArgs } from 'node:util';
import { readJson, userFile } from '@cedarloom/config/files';
import { buildScrubbedEnv } from '@cedarloom/extensions/run';
import { escaped, printableJson } from '@cedarloom/shared/child';
import { report } from '@cedarloom/shared/failure';
import { executable, hookFreeGit } from '@cedarloom/shared/git';
import { help } from '@cedarloom/shared/help';
import { endMarked } from '@cedarloom/shared/leftovers';
import { entriesIn, entryOf } from '@cedarloom/shared/order';
import { runGroup, signalGroup } from '@cedarloom/shared/process-group';
import { stateFolder } from '@cedarloom/shared/state';
import { loader, message, repositoryOf } from './common.mts';
import { ENTRY } from './queue.mts';

const USAGE = 'usage: node try.mts <owner/repo#n> [--json]';
// Marks each process a run starts, by the name of the run's folder, so the stop finds one that left its process group too. Not by the path: a
// process listing spells its letters beyond ASCII in another way.
const MARK = 'CEDARLOOM_TRY';
const PORT = '{port}';
const FETCH_MS = 600_000, GRACE_MS = 5000, POLL_MS = 250;
// The longest a timer takes, 24 days: a server runs until it is stopped.
const NO_LIMIT = 2 ** 31 - 1;
const STOPPED = Symbol('stopped');

type Shown = { target: string; title: string; author: string; commit: string; commands: string[][] };
type Line = { progress: string; url?: string } | ({ ask: string } & Shown) | { output: { done: string } };
type Talk = { say: (line: Line) => void; confirm: (shown: Shown) => Promise<boolean>; stdout: number; stop: AbortSignal };

// The commands of repo's entry; loader refuses a user config that does not fit. The pull request's own cedarloom.json is never read.
function commandsOf(repo: string): string[][] {
  loader(repo);
  const commands = entryOf(entriesIn((readJson(userFile(process.env)) ?? {}) as Record<string, unknown>), repo)?.try;
  if (!commands) throw new Error(`the user config names no commands to try ${repo} with: cedarloom config set repos.${repo}.try '[["pnpm", "install"], ["pnpm", "dev", "--port", "${PORT}"]]'`);
  return commands;
}

// Checks commit out in folder, a repository of its own, from the pull request's branch on the host; refuses a branch that moved on.
function checkOut(folder: string, url: string, branch: string, commit: string) {
  const git = hookFreeGit(folder, undefined, FETCH_MS), ref = `refs/remotes/origin/${branch}`;
  git('init', '--quiet');
  git('remote', 'add', 'origin', url);
  git('fetch', '--quiet', '--no-tags', '--depth=1', 'origin', `+refs/heads/${branch}:${ref}`);
  const head = git('rev-parse', ref).trim();
  if (head !== commit) throw new Error(`the pull request is at ${head} now, not at ${commit} as shown: nothing ran`);
  git('checkout', '--quiet', '--detach', commit);
}

async function freePort(): Promise<number> {
  const server = createServer().listen(0, '127.0.0.1');
  await once(server, 'listening');
  const { port } = server.address() as AddressInfo;
  server.close();
  await once(server, 'close');
  return port;
}
const answers = (port: number) => new Promise<boolean>((done) => {
  const socket = connect({ port, host: 'localhost' }, () => { socket.destroy(); done(true); });
  socket.on('error', () => done(false));
});
// Opens the page in the user's browser once the port answers, unless the run ends first.
async function openPage(port: number, say: Talk['say'], ended: AbortSignal) {
  while (!await answers(port)) {
    await after(POLL_MS);
    if (ended.aborted) return;
  }
  const url = `http://localhost:${port}`, file = executable(process.platform === 'darwin' ? 'open' : 'xdg-open');
  say({ progress: `it answers at ${url}`, url });
  // The line above names the page where no browser opens.
  if (file) spawn(file, [url], { detached: true, stdio: 'ignore' }).on('error', () => {}).unref();
}

// Runs the commands in folder in their order, each to its end, until one fails or the stop; every process they started has ended after it.
async function runAll(folder: string, commands: string[][], { say, stdout, stop }: Talk): Promise<void> {
  const stopped = stop.aborted ? Promise.resolve(STOPPED) : once(stop, 'abort').then(() => STOPPED);
  const port = commands.flat().some((word) => word.includes(PORT)) ? await freePort() : null;
  const over = new AbortController();
  let running: ReturnType<typeof runGroup> | undefined;
  if (port !== null) void openPage(port, say, over.signal);
  try {
    for (const command of commands) {
      if (stop.aborted) return;
      const [name = '', ...args] = command.map((word) => word.replaceAll(PORT, String(port)));
      const file = name.includes('/') ? resolve(folder, name) : executable(name);
      if (!file) throw new Error(`${name} is not on PATH`);
      running = runGroup(file, args, { timeoutMs: NO_LIMIT, cwd: folder, env: buildScrubbedEnv(process.env, { [MARK]: basename(folder) }), stdio: ['ignore', stdout, 'inherit'] });
      const end = await Promise.race([running.ended, stopped]);
      if (typeof end === 'symbol') return;
      // Its group ended with it, and its id may be another's by now.
      running = undefined;
      if (end.code !== 0) throw new Error(`${printableJson(command)} ended with ${end.error ? end.error.message : end.signal ?? `exit status ${end.code}`}`);
    }
  } finally {
    over.abort();
    if (running?.child.pid) {
      // First a signal it can answer, as docker compose does by stopping its containers.
      try { signalGroup(running.child.pid, 'SIGTERM'); } catch { /* endMarked names what goes on */ }
      await Promise.race([running.ended, after(GRACE_MS)]);
      running.kill();
    }
    endMarked(`${MARK}=${basename(folder)}`);
  }
}

async function tryPull(repo: string, n: number, talk: Talk): Promise<void> {
  const target = `${repo}#${n}`, provider = repositoryOf(repo), pull = provider.pullRequest(repo, n);
  let preview: string | null = null;
  // A login may lack the right to read deployments; the commands still run without a preview.
  try { preview = provider.previewUrl(repo, pull.headRefOid); } catch (e) { console.error(`the preview of ${target} was not read: ${message(e)}`); }
  if (preview !== null) {
    talk.say({ progress: `its preview is at ${preview}`, url: preview });
    talk.say({ output: { done: `${target} has a preview: nothing ran` } });
    return;
  }
  const commands = commandsOf(repo);
  if (pull.isCrossRepository) throw new Error(`${target} comes from a fork, whose code cedarloom try never runs`);
  if (!await talk.confirm({ target, title: pull.title, author: pull.author?.login ?? 'unknown', commit: pull.headRefOid, commands })) throw new Error('not confirmed: nothing ran');
  const parent = join(stateFolder(), 'try');
  mkdirSync(parent, { recursive: true, mode: 0o700 });
  const folder = mkdtempSync(join(parent, `${n}-`));
  try {
    checkOut(folder, provider.cloneUrl(repo), pull.headRefName, pull.headRefOid);
    await runAll(folder, commands, talk);
  } finally { rmSync(folder, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }); }
  talk.say({ output: { done: `${target} ended: its processes are stopped and its folder is deleted` } });
}

const WARNING = 'They run as you, outside any sandbox, with your files, your sign-ins and your network.';
// Asks in the terminal; anything but y or yes, and Ctrl-C, is a no.
async function askHere({ target, title, author, commit, commands }: Shown): Promise<boolean> {
  console.log([`${target}: ${escaped(title)}`, `author: ${escaped(author)}`, `commit: ${escaped(commit)}`, 'commands:', ...commands.map((c) => `  ${printableJson(c)}`), WARNING].join('\n'));
  const terminal = createInterface({ input: process.stdin, output: process.stdout });
  try {
    return /^y(?:es)?$/i.test(await new Promise<string>((done) => { terminal.once('close', () => done('')); terminal.question('run it? y/N ', done); }));
  } finally { terminal.close(); }
}

if (import.meta.main && !help(import.meta.url, process.argv.slice(2))) {
  let entry: RegExpExecArray | null = null, json = false;
  try {
    const { values, positionals } = parseArgs({ allowPositionals: true, options: { json: { type: 'boolean' } } });
    if (positionals.length === 1) entry = ENTRY.exec(positionals[0]!);
    json = values.json === true;
  } catch { /* refused below */ }
  if (!entry) {
    report(new Error(USAGE), true);
    console.error(USAGE);
    process.exit(2);
  }
  const stop = new AbortController();
  // Ctrl-C reaches this process twice, from the terminal and from the cedarloom command, whose own end is the disconnect.
  for (const signal of ['SIGHUP', 'SIGINT', 'SIGQUIT', 'SIGTERM'] as const) process.on(signal, () => stop.abort());
  process.on('disconnect', () => stop.abort());
  const say = (line: Line) => console.log(json ? printableJson(line) : 'output' in line ? line.output.done : 'progress' in line ? line.progress : line.ask);
  // The reply names the commit, so it confirms the one shown and no other.
  const askByLine = async (shown: Shown) => {
    const replies = createInterface({ input: process.stdin, crlfDelay: Infinity })[Symbol.asyncIterator]();
    say({ ask: `Run these commands on ${shown.target}? ${WARNING} Reply with its full commit.`, ...shown });
    const reply = await replies.next();
    void (async () => { while (!(await replies.next()).done); stop.abort(); })();
    try { return !reply.done && JSON.parse(reply.value) === shown.commit; } catch { return false; }
  };
  const confirm = async (shown: Shown) => await Promise.race([(json ? askByLine : askHere)(shown), once(stop.signal, 'abort').then(() => false)]) && !stop.signal.aborted;
  let status = 0;
  try {
    if (process.platform === 'win32') throw new Error('cedarloom try does not run on native Windows, where it could not end every process it starts: run it in WSL');
    if (!json && !(process.stdin.isTTY && process.stdout.isTTY)) throw new Error('cedarloom try asks before it runs anything: run it in a terminal, or with --json');
    await tryPull(entry[1]!, Number(entry[2]), { say, confirm, stdout: json ? 2 : 1, stop: stop.signal });
  } catch (e) {
    console.error(message(e));
    status = 1;
  }
  process.exit(status);
}
