// Usage: node gate.mts --risk routine|elevated|critical [--changed <base>] [--red-tests] -- <gate command>
// Run at the repository's checkout root. First the risk floor: a file changed since the merge base with <base>, committed, staged or
// in the working tree, deleted and untracked ones too, at or under a path of the config's sensitivePaths makes the floor critical, and a --risk below it exits 1,
// naming those files, before any command runs. Then prints `Screenshots: required` with the changed UI files (UI), else
// `Screenshots: not required`. Then runs each flow.points.gate.before step of the user, local and project config, in that order, on the files changed
// since the merge base with <base> (HEAD without --changed), uncommitted and untracked ones too, deleted ones not, that its files
// pathspecs match, appended as arguments, and names the files it rewrote, to be committed; a step no changed file matches is
// skipped. A failed step prints its output and ends the call with its exit code, before the gate. Then runs the gate
// command, a program on PATH or a path from the checkout, with its output to gate.log in a new folder below the temp folder, whose
// path it prints first, prints the gate's failing lines (those naming an error or a failure, else its last 40 lines) and exits with
// the gate's exit code. With --red-tests, a gate that passed runs once more in a detached worktree of the merge base with <base> that holds
// the branch's added and changed test files (core/test-files.mts) and nothing else of it, without the gate.before steps; when that run
// passes too, it exits 1 naming those files, as they catch nothing. When it fails, the gate runs once more on the bare merge base, and
// exits 3 when that fails too: the worktree cannot run the gate (it lacks ignored files such as installed dependencies), so it cannot
// judge the tests. A branch without such a file runs the gate once. git runs hook-free in the worktree, which goes after the run.
// Exit 2 on a usage error, a refused config, a failed git call or a program not on PATH.
import { execFileSync, spawnSync, type SpawnSyncReturns } from 'node:child_process';
import { closeSync, copyFileSync, fstatSync, mkdirSync, mkdtempSync, openSync, readSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { parseArgs } from 'node:util';
import { branchDiffs, gitProgram, hookFreeGit, program } from '../../../core/git.mts';
import { gitEnv, plainFile, Refused, resolveConfig } from '../../../core/config.mts';
import { POINTS, RISKS, type Risk } from '../../../core/flow.mts';
import { TEST_FILE } from '../../../core/test-files.mts';
import { help } from '../../../core/help.mts';

const USAGE = 'usage: node gate.mts --risk routine|elevated|critical [--changed <base>] [--red-tests] -- <gate command>';
// A line naming an error or a failure, a node:test cross among them; a passed test's line is none, whatever its name.
const FAILING = /\b(?:errors?|fail(?:s|ed|ing|ures?)?|not ok)\b|\u2716/i;
const PASSED = /^\s*(?:\u2714|ok \d|PASS\b)/;
const SHOWN_LINES = 100;
// The files whose change a user sees in a view, which call for screenshots (screenshots.md).
const UI = /\.(?:tsx|jsx|vue|svelte|css|scss|html)$/;
const GATE_BEFORE_MS = POINTS['gate.before'].timeout * 60_000;
const GATE_MS = 60 * 60_000;

// The whole file behind fd from its start: the gate moved the shared file position to its end.
function written(fd: number): string {
  const bytes = Buffer.alloc(fstatSync(fd).size);
  for (let at = 0, n = 1; at < bytes.length && n > 0; at += n) n = readSync(fd, bytes, at, bytes.length - at, at);
  return bytes.toString('utf8');
}

// A program on PATH, else a refusal; spawned by its file, never by its bare name.
function found(name: string): string {
  const file = program(name);
  if (!file) throw new Refused(`${name} not found on PATH`);
  return file;
}

// The files changed since the merge base with base that pathspecs match, deleted ones and both paths of a rename too where deleted
// says so, as arguments: a name that starts with - gets ./ so no
// command reads it as an option.
function changedFiles(git: string, base: string, pathspecs: string[], deleted = false): string[] {
  const names = (args: string[]) => {
    try {
      return execFileSync(git, ['--no-replace-objects', '-c', 'core.fsmonitor=false', ...args, '--', ...pathspecs], { env: gitEnv(), encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 64 << 20, timeout: 60_000, killSignal: 'SIGKILL', windowsHide: true }).split('\0').filter(Boolean);
    } catch (e) {
      throw new Refused(`git ${args.join(' ')} failed: ${shown(String((e as { stderr?: unknown }).stderr || (e as Error).message).trim())}`);
    }
  };
  // With deleted, every change of the branch (branchDiffs), so a working tree that restores a committed or staged change cannot hide
  // it, nor an ignore setting a submodule; without, the files of the working tree, those the commands act on.
  const diffs = deleted ? branchDiffs(base).map((range) => ['--no-renames', '--ignore-submodules=none', ...range]) : [['--diff-filter=d', base]];
  const files = [...diffs.flatMap((range) => names(['diff', '--name-only', '-z', '--merge-base', ...range])), ...names(['ls-files', '-z', '--others', '--exclude-standard'])];
  return [...new Set(files)].map((f) => (f.startsWith('-') ? `./${f}` : f));
}

// The output of a git call in the checkout, else a refusal.
function gitOut(git: string, args: string[]): string {
  try {
    return execFileSync(git, ['-c', 'core.fsmonitor=false', ...args], { env: gitEnv(), encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 64 << 20, timeout: 60_000, killSignal: 'SIGKILL', windowsHide: true });
  } catch (e) {
    throw new Refused(`git ${args.join(' ')} failed: ${shown(String((e as { stderr?: unknown }).stderr || (e as Error).message).trim())}`);
  }
}

// Runs the gate command in cwd with its output to the new file log, printed first. A failed gate prints its failing lines (those naming
// an error or a failure, else its last 40) when show says so. Returns how it ended and its exit code.
function runGate(command: string, args: string[], cwd: string, log: string, show: boolean): { code: number; how: string } {
  // Read back through this descriptor, never by the path, which could name another file by then.
  const fd = openSync(log, 'wx+');
  // Printed first, so a call stopped before the gate ends still names its log.
  console.log(`gate: log ${log}`);
  // A gate named by a path, such as ./gradlew, runs from cwd; a bare name is looked up on PATH.
  const r = spawnSync(command.includes('/') ? command : found(command), args, { cwd, env: gitEnv(), stdio: ['ignore', fd, fd], timeout: GATE_MS, killSignal: 'SIGKILL', windowsHide: true });
  const code = r.status ?? 1;
  if (code !== 0 && show) {
    const output = lines(written(fd));
    const failing = output.filter((line) => FAILING.test(line) && !PASSED.test(line));
    for (const line of (failing.length ? failing : output.slice(-40)).slice(0, SHOWN_LINES)) console.log(line);
    if (failing.length > SHOWN_LINES) console.log(`... ${failing.length - SHOWN_LINES} more failing lines in the log`);
  }
  closeSync(fd);
  return { code, how: ended(r) };
}

// How a child ended: its exit code, the signal that ended it, or the error that kept it from running.
const ended = (r: SpawnSyncReturns<unknown>) => (r.status !== null ? `exit ${r.status}` : r.signal ? `ended by ${r.signal}` : `not run: ${r.error?.message}`);
// Text from a program or a file on its way to the terminal: a control or format character but a tab becomes a ?.
const shown = (text: string) => text.replace(/(?!\t)[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu, '?');
// A changed file's text, null for one that is gone, a link or no plain file.
const text = (file: string) => { try { return plainFile(file); } catch { return null; } };
const lines = (text: string) => text.trimEnd().split('\n').map(shown);

function main(): number {
  const { values, positionals } = parseArgs({ allowPositionals: true, options: { changed: { type: 'string', default: 'HEAD' }, risk: { type: 'string' }, 'red-tests': { type: 'boolean', default: false } } });
  const base = values.changed;
  const risk = values.risk as Risk;
  // A base that starts with - would be read as an option of git diff.
  if (!positionals.length || base.startsWith('-') || !process.argv.includes('--') || !RISKS.includes(risk)) throw new Refused(USAGE);
  const git = gitProgram();
  if (!git) throw new Refused('git not found on PATH');
  const touched = changedFiles(git, base, [], true).map((f) => f.replace(/^\.\//, ''));
  const cfg = resolveConfig({ project: '.' });
  if (risk !== 'critical') {
    const sensitive = cfg.sensitivePaths.map((p) => p.replace(/\/$/, ''));
    const floor = touched.filter((f) => sensitive.some((p) => f === p || f.startsWith(`${p}/`)));
    if (floor.length) {
      console.log(`gate: risk ${risk} is below the floor critical: the branch changes sensitivePaths ${floor.map(shown).join(', ')}; run the critical flow`);
      return 1;
    }
  }
  const ui = touched.filter((f) => UI.test(f));
  console.log(ui.length ? `Screenshots: required: ${ui.map(shown).join(', ')}` : 'Screenshots: not required');
  // shortcut: all of a command's files go in one call; split them once a change passes the system's argument length limit.
  for (const { run, files, layer } of cfg.flow.points.gate.before) {
    const [name = '', ...args] = run;
    const changed = changedFiles(git, base, files ?? []);
    const label = `gate.before (${layer}): ${run.map(shown).join(' ')}`;
    if (!changed.length) { console.log(`${label}: no changed file, skipped`); continue; }
    const before = changed.map(text);
    const r = spawnSync(found(name), [...args, ...changed], { env: gitEnv(), encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 64 << 20, timeout: GATE_BEFORE_MS, killSignal: 'SIGKILL', windowsHide: true });
    const code = r.status ?? 1;
    console.log(`${label}: ${changed.length} files, ${ended(r)}`);
    // A formatter's writes are not committed yet: the gate checks them, the push would leave them out.
    const rewritten = changed.filter((f, i) => text(f) !== before[i]);
    if (rewritten.length) console.log(`${label}: rewrote ${rewritten.map(shown).join(' ')}; commit them`);
    if (code === 0) continue;
    for (const line of lines(`${r.stdout ?? ''}${r.stderr ?? ''}`)) console.log(line);
    return code;
  }
  const [command = '', ...args] = positionals;
  const folder = mkdtempSync(join(tmpdir(), 'cedarloom-gate-'));
  const gate = runGate(command, args, '.', join(folder, 'gate.log'), true);
  console.log(`gate: ${gate.how}`);
  if (gate.code !== 0 || !values['red-tests']) return gate.code;
  const tests = changedFiles(git, base, []).map((f) => f.replace(/^\.\//, '')).filter((f) => TEST_FILE.test(f));
  if (!tests.length) { console.log('red tests: no added or changed test file'); return 0; }
  const at = gitOut(git, ['merge-base', base, 'HEAD']).trim();
  const tree = join(folder, 'base');
  // Hook-free, so no post-checkout hook runs or fails the add (docs/agents/git-and-processes.md).
  const free = (project: string, ...a: string[]) => {
    try {
      return hookFreeGit(project, git)(...a);
    } catch (e) {
      throw new Refused(`git ${a.join(' ')} failed: ${shown((e as Error).message)}`);
    }
  };
  const named = tests.map(shown).join(', ');
  try {
    free('.', 'worktree', 'add', '--quiet', '--detach', tree, at);
    for (const f of tests) {
      mkdirSync(dirname(join(tree, f)), { recursive: true });
      copyFileSync(f, join(tree, f));
    }
    const red = runGate(command, args, tree, join(folder, 'red-tests.log'), false);
    if (red.code === 0) {
      console.log(`red tests: the gate passes on the merge base ${at.slice(0, 7)} with the branch's test files ${named}: they catch nothing`);
      return 1;
    }
    for (const f of tests) rmSync(join(tree, f), { force: true });
    free(tree, 'checkout', at, '--', '.');
    const bare = runGate(command, args, tree, join(folder, 'merge-base.log'), false);
    if (bare.code !== 0) {
      console.log(`red tests: the gate fails on the bare merge base ${at.slice(0, 7)} too (${bare.how}), so it cannot judge the branch's test files ${named}`);
      return 3;
    }
    console.log(`red tests: the gate fails on the merge base ${at.slice(0, 7)} with the branch's test files ${named} (${red.how}) and passes without them: they catch the change`);
    return 0;
  } finally {
    try {
      free('.', 'worktree', 'remove', '--force', tree);
    } catch (e) {
      console.log(`red tests: ${(e as Error).message}; remove the worktree ${tree} by hand`);
    }
  }
}

if (!help(import.meta.url, process.argv.slice(2))) {
  try {
    process.exitCode = main();
  } catch (error) {
    const code = (error as { code?: unknown }).code;
    if (!(error instanceof Refused) && code !== 'ERR_PARSE_ARGS_UNKNOWN_OPTION' && code !== 'ERR_PARSE_ARGS_INVALID_OPTION_VALUE') throw error;
    console.error((error as Error).message);
    process.exitCode = 2;
  }
}
