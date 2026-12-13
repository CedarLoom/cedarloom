// Usage: node review.mts run <base> <brief file> [--host claude|codex|antigravity|opencode]
// Run in the repository's checkout. Makes a new folder below the temp folder ($TMPDIR), writes the brief and then `git diff <base>...HEAD` to
// review.txt there, and runs in it, in parallel, each configured reviewer that runs by a run line (config.mts . --json): a command, and a
// candidate that pickReviewer() picks on the host (claude without --host) from another host. A reviewer it picks on the host itself, or
// none, is a review agent: the session runs it as a subagent, and this script names it. Prints the folder, then each reviewer's name, its
// exit code, and its output and errors. Exit 1 when a reviewer exits non-zero or cannot start; exit 2 on a usage error, a brief it cannot
// read, a refused config or a failed diff. Each reviewer prints as it ends; SIGINT, SIGTERM or SIGHUP stops every running reviewer
// with the processes it started, and exits 1.
import { type ChildProcess, execFileSync, spawn } from 'node:child_process';
import { closeSync, mkdtempSync, openSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { gitProgram, program } from '../../hooks/git-program.mts';
import { commandLabel, defaultModel, described, gitEnv, HOSTS, pickReviewer, Refused, resolveConfig, type Host, type Reviewer } from './config.mts';

const USAGE = 'usage: node review.mts run <base> <brief file> [--host claude|codex|antigravity|opencode]';

// One reviewer to run: its name, its program's name and arguments, and whether review.txt is its stdin (a candidate) or not (a
// command's run line, which reads the file itself).
type Run = { name: string; command: string; args: string[]; stdin: boolean };
type Ran = { name: string; code: number | string; stdout: string; stderr: string };

// Each reviewer as a run, or as the name of a review agent the session runs as a subagent.
function plan(reviewers: Reviewer[], host: Host, grades: Parameters<typeof pickReviewer>[2]): { runs: Run[]; agents: string[] } {
  const runs: Run[] = [];
  const agents: string[] = [];
  for (const r of reviewers) {
    if (!('candidates' in r)) {
      runs.push({ name: commandLabel(r), command: 'sh', args: ['-c', r.run], stdin: false });
      continue;
    }
    const c = pickReviewer(r, host, grades);
    if (c?.run && c.host !== host) runs.push({ name: described(c), command: c.run[0] as string, args: c.run.slice(1), stdin: true });
    else agents.push(c ? described(c) : `review agent ${defaultModel(host)}`);
  }
  return { runs, agents };
}

// The running reviewers, each the leader of its own process group, so a stopped call stops each with what it started.
const running = new Set<ChildProcess>();
for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP'] as const) {
  process.on(signal, () => {
    for (const child of running) { try { process.kill(-(child.pid as number), 'SIGKILL'); } catch { /* already gone */ } }
    process.exit(1);
  });
}

// Runs one reviewer in folder; a program that is missing or does not start ends with its error instead of an exit code.
function start(run: Run, folder: string): Promise<Ran> {
  const out: Buffer[] = [];
  const err: Buffer[] = [];
  const done = (code: number | string): Ran => ({ name: run.name, code, stdout: Buffer.concat(out).toString('utf8'), stderr: Buffer.concat(err).toString('utf8') });
  const file = program(run.command);
  if (!file) return Promise.resolve(done(`not started: ${run.command} not found on PATH`));
  const input = run.stdin ? openSync(join(folder, 'review.txt'), 'r') : 'ignore';
  return new Promise((resolve) => {
    const child = spawn(file, run.args, { cwd: folder, env: gitEnv(), stdio: [input, 'pipe', 'pipe'], detached: true, windowsHide: true });
    if (typeof input === 'number') closeSync(input);
    if (child.pid !== undefined) running.add(child);
    child.stdout?.on('data', (b: Buffer) => out.push(b));
    child.stderr?.on('data', (b: Buffer) => err.push(b));
    child.on('error', (e) => resolve(done(`not started: ${e.message}`)));
    child.on('close', (code, signal) => { running.delete(child); resolve(done(code ?? `signal ${signal}`)); });
  });
}

async function main(): Promise<number> {
  const { values, positionals } = parseArgs({ allowPositionals: true, options: { host: { type: 'string', default: 'claude' } } });
  const [command, base = '', brief = ''] = positionals;
  const host = values.host as Host;
  // A base that starts with - would be read as an option of git diff.
  if (command !== 'run' || positionals.length !== 3 || !base || base.startsWith('-') || !HOSTS.includes(host)) throw new Refused(USAGE);
  let text: string;
  try { text = readFileSync(brief, 'utf8'); } catch (e) { throw new Refused(`${brief}: ${(e as Error).message}`); }
  const git = gitProgram();
  if (!git) throw new Refused('git not found on PATH');
  let diff: string;
  try {
    diff = execFileSync(git, ['-c', 'core.fsmonitor=false', 'diff', '--no-ext-diff', '--no-textconv', '--no-color', `${base}...HEAD`, '--'], { env: gitEnv(), encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 256 << 20, timeout: 60_000, killSignal: 'SIGKILL', windowsHide: true });
  } catch (e) {
    throw new Refused(`git diff ${base}...HEAD failed: ${String((e as { stderr?: unknown }).stderr || (e as Error).message).trim()}`);
  }
  const config = resolveConfig({ project: '.', listHosts: true });
  const { runs, agents } = plan(config.models.review, host, config.grades);
  // A new, empty folder below the temp folder, where the watcher counts a worker's reviewer sessions; it stays for them.
  const folder = mkdtempSync(join(tmpdir(), 'cedarloom-review-'));
  writeFileSync(join(folder, 'review.txt'), `${text.trimEnd()}\n\n${diff}`, { flag: 'wx' });
  console.log(`review.txt: ${join(folder, 'review.txt')}`);
  for (const name of agents) console.log(`== ${name}: review agent, run it as a subagent`);
  // Each reviewer prints as it ends, so a call stopped later keeps the reviews already done.
  const ran = await Promise.all(runs.map((run) => start(run, folder).then((r) => {
    console.log(`== ${r.name}: exit ${r.code}`);
    if (r.stdout) console.log(r.stdout.trimEnd());
    if (r.stderr) console.log(`-- stderr\n${r.stderr.trimEnd()}`);
    return r.code;
  })));
  return ran.every((code) => code === 0) ? 0 : 1;
}

const isMain = () => { try { return realpathSync(process.argv[1] ?? '') === realpathSync(fileURLToPath(import.meta.url)); } catch { return false; } };
if (isMain()) {
  main().then((code) => { process.exitCode = code; }, (error: unknown) => {
    const code = (error as { code?: unknown }).code;
    if (!(error instanceof Refused) && code !== 'ERR_PARSE_ARGS_UNKNOWN_OPTION' && code !== 'ERR_PARSE_ARGS_INVALID_OPTION_VALUE') throw error;
    console.error((error as Error).message);
    process.exitCode = 2;
  });
}
