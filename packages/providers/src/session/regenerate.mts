// A regenerate job (docs/providers/session.md#regenerate-jobs): `node regenerate.mts <job folder> <branch>`, which plain.mts regenerate
// runs in the job's worktree, mid-merge. It takes the base's side of each conflicting generated file, runs the project config's
// flow.points.followUp.conflict steps and its gate in the worktree's dev container, then commits the merge and pushes it to the branch.
// No agent runs, and no command the repository names runs on this host: only git, node, the dev container CLI and the container engine
// do. A spec with run holds the owner's own commands instead (followUp.redCiFix, followUp.conflictFix), which do run on this host, in the
// worktree and without a dev container; for red checks nothing is merged. Its result goes to <job folder>/.cedarloom/result.json, out of
// the container's reach.
import { spawnSync } from 'node:child_process';
import { closeSync, constants, fstatSync, lstatSync, mkdirSync, openSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { POINTS } from '@cedarloom/config/flow';
import type { RegenerateSpec } from '@cedarloom/contracts/session';
import { hookFreeGit, program } from '@cedarloom/shared/git';
import { engineEnv as engineVars } from '../sandbox/container.mts';
import { OVERRIDE, SCRIPT as DEVCONTAINER } from '../sandbox/devcontainer.mts';
import { regenerateSpec } from './start.mts';
import { git, workerEnv } from './worker.mts';
import { RESULT } from './worker-files.mts';
import { jobContainers, stopContainers } from './containers.mts';
import { requireProgram } from '@cedarloom/shared/lock';
import { writeFileAtomic } from '@cedarloom/shared/atomic-write';

// Each command in the dev container, its start and the gate stop after this long.
const STEP = POINTS['followUp.conflict'].timeout * 1000;
// Each of the owner's commands stops after this long, and may print this much.
const FIX_STEP = POINTS['followUp.redCiFix'].timeout * 1000;
const FIX_OUTPUT = 16 << 20;
// The reason's length at most: the watcher logs it as one line.
const REASON = 300;
const engineEnv = () => engineVars(workerEnv());

class Failed extends Error {}
const fail = (reason: string): never => { throw new Failed(reason); };
const oneLine = (text: string) => text.replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]+/gu, ' ').trim().slice(0, REASON);
const named = (files: string[]) => (files.length > 5 ? `${files.slice(0, 5).join(', ')} and ${files.length - 5} more` : files.join(', '));

// Runs file with args in the worktree with the engine's variables alone, its output going to this job's log (this process's stdout);
// the exit code, or why it did not end.
function step(worktree: string, file: string, args: string[]): number | string {
  const r = spawnSync(file, args, { cwd: worktree, env: engineEnv(), stdio: ['ignore', 'inherit', 'inherit'], timeout: STEP, killSignal: 'SIGKILL', windowsHide: true });
  if (r.error) return (r.error as NodeJS.ErrnoException).code === 'ETIMEDOUT' ? `no end after ${STEP / 60_000} minutes` : r.error.message;
  return r.status ?? `signal ${r.signal}`;
}
const ended = (status: number | string) => (typeof status === 'number' ? `exit ${status}` : status);

// The bytes of a regular file the container can write, without following a link or waiting on a FIFO; null for anything else.
function regular(path: string): Buffer | null {
  let fd: number;
  try { fd = openSync(path, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0)); } catch { return null; }
  try { return fstatSync(fd).isFile() ? readFileSync(fd) : null; } finally { closeSync(fd); }
}

// The job's git: the worktree's own git folder, read before any command ran, and the worktree, so a .git file or core.worktree a
// command wrote leads no git call elsewhere.
type Git = (...args: string[]) => string;

const listed = (out: string) => out.split('\0').filter(Boolean);
// The files changed against the index, and new files git does not ignore.
const changes = (g: Git) => [...new Set([...listed(g('diff', '--name-only', '-z')), ...listed(g('ls-files', '--others', '--exclude-standard', '-z'))])];

function regenerate(dir: string, branch: string, worktree: string, g: Git, head: string, gitDir: string): string {
  const spec = regenerateSpec(readFileSync(join(dir, 'spec.json'), 'utf8'));
  if (head !== spec.head) fail(`the worktree is at ${head}, not at the head the watcher checked, ${spec.head}`);
  const files = new Set(spec.files);
  const unmerged = [...new Set(listed(g('diff', '--name-only', '--diff-filter=U', '-z')))];
  if (unmerged.length !== files.size || unmerged.some((f) => !files.has(f))) fail(`the conflicting files are not the generated ones the watcher found: ${named(unmerged)}`);
  for (const file of spec.files) {
    g('checkout', '--theirs', '--', file);
    g('add', '--', file);
  }
  let did: string;
  if ('run' in spec) {
    did = fix(spec, worktree, g);
    g('commit', '--quiet', ...(spec.signed ? ['-S'] : []), '-m', spec.message);
  } else {
    inContainer(spec, worktree, g, gitDir);
    did = `regenerated ${named(spec.files)}, gate passed`;
    g('commit', '--quiet', '-m', `Merge branch '${spec.base}' into ${branch}`);
  }
  const sha = g('rev-parse', 'HEAD');
  // No force: a head pushed since the watcher checked it makes the push fail.
  try { g('push', '--quiet', 'origin', `HEAD:refs/heads/${branch}`); } catch (e) { fail(`push refused: ${(e as Error).message}`); }
  return `${did}, pushed ${sha}`;
}

// Runs the owner's commands in the worktree, each with the spec's input on stdin and the engine's variables alone, so no token of the
// watcher's environment reaches one; then stages what they changed: in a merge the conflicting files alone, else at least one file.
// Returns what they did.
function fix(spec: Extract<RegenerateSpec, { run: unknown }>, worktree: string, g: Git): string {
  const ran = spec.run.map((command) => command.join(' ')).join(', then ');
  const state = () => [g('rev-parse', 'HEAD'), g('write-tree')].join(' ');
  const before = state();
  for (const [name = '', ...args] of spec.run) {
    const line = [name, ...args].join(' ');
    const file = program(name) ?? fail(`${name} is in no absolute folder of PATH`);
    const r = spawnSync(file, args, { cwd: worktree, env: engineEnv(), input: JSON.stringify(spec.input), encoding: 'utf8', timeout: FIX_STEP, maxBuffer: FIX_OUTPUT, killSignal: 'SIGKILL', windowsHide: true });
    process.stdout.write(`${r.stdout ?? ''}${r.stderr ?? ''}`);
    // EPIPE: it ended without reading its input, so its own exit status says how.
    const error = (r.error as NodeJS.ErrnoException | undefined)?.code === 'EPIPE' ? undefined : r.error as NodeJS.ErrnoException | undefined;
    const code = error?.code;
    if (r.status === 0 && !error) continue;
    const why = code === 'ETIMEDOUT' ? `no end after ${FIX_STEP / 60_000} minutes` : code === 'ENOBUFS' ? `printed more than ${FIX_OUTPUT >> 20} MB` : error ? error.message : ended(r.status ?? `signal ${r.signal}`);
    const said = `${r.stdout ?? ''}\n${r.stderr ?? ''}`.trim().split('\n').at(-1) ?? '';
    fail(`${line}: ${why}${said ? `: ${said}` : ''}`);
  }
  // A command that commits or stages would get past the check of what it changed.
  if (state() !== before) fail(`${ran} committed or staged files itself`);
  const changed = changes(g);
  const other = spec.files.length ? changed.filter((f) => !spec.files.includes(f)) : [];
  if (other.length) fail(`${ran} changed other files: ${named(other)}`);
  if (!changed.length && !spec.files.length) fail(`${ran} changed no file`);
  if (changed.length) g('add', '--', ...changed);
  return `${ran} ${spec.files.length ? `regenerated ${named(spec.files)}` : `changed ${named(changed)}`}`;
}

// Runs the project config's steps and gate in the worktree's dev container, and stages the generated files they changed.
function inContainer(spec: Exclude<RegenerateSpec, { run: unknown }>, worktree: string, g: Git, gitDir: string) {
  const base = g('rev-parse', '--verify', 'MERGE_HEAD');
  // The dev container config up reads must be the base's, at its own path with no link on the way: a config the pull request changed
  // could mount this host. exec reads the config up wrote to the git folder, which no command reaches.
  const config = join(worktree, spec.config);
  const own = pinnedGit('cat-file', 'blob', `${base}:${spec.config}`);
  const pinned = () => {
    if (spec.config.includes('/') && !lstatSync(dirname(config), { throwIfNoEntry: false })?.isDirectory()) return false;
    return regular(config)?.toString('utf8') === own;
  };
  if (!pinned()) fail(`${spec.config} is not the default branch's`);
  const engine = spec.engine === null ? [] : ['--docker-path', spec.engine];
  const shared = ['--workspace-folder', worktree, '--config', config, ...engine];
  let devcontainer: string;
  try { devcontainer = requireProgram('devcontainer'); } catch (e) { return fail(`no dev container: ${(e as Error).message}`); }
  const read = spawnSync(devcontainer, ['read-configuration', ...shared], { cwd: worktree, env: engineEnv(), encoding: 'utf8', stdio: ['ignore', 'pipe', 'inherit'], timeout: STEP, maxBuffer: 64 << 20, windowsHide: true });
  if (read.error || read.status !== 0) fail(`no dev container: devcontainer read-configuration ${read.error ? read.error.message : `exit ${read.status}`}`);
  const { configuration } = JSON.parse(read.stdout) as { configuration?: Record<string, unknown> };
  if (!configuration) return fail('no dev container: devcontainer read-configuration printed no configuration');
  // An initializeCommand runs on this host; a Compose config reads files outside it that the pull request may change.
  if (configuration['initializeCommand'] !== undefined) fail('the dev container config has an initializeCommand, which would run on this host');
  if (configuration['dockerComposeFile'] !== undefined) fail('the dev container config uses Compose, which a regenerate job does not run');
  const up = step(worktree, process.execPath, [DEVCONTAINER, 'up', ...shared]);
  if (up !== 0) fail(`the dev container did not start: ${ended(up)}`);
  const inside = (command: string) => step(worktree, devcontainer, ['exec', ...shared, '--override-config', join(gitDir, OVERRIDE), 'sh', '-c', command]);
  for (const command of spec.commands) {
    const status = inside(command);
    if (status !== 0) fail(`regeneration failed: ${command} ${ended(status)}`);
  }
  const changed = changes(g);
  const other = changed.filter((f) => !spec.files.includes(f));
  if (other.length) fail(`the regeneration changed other files: ${named(other)}`);
  if (changed.length) g('add', '--', ...changed);
  const gate = inside(spec.gate);
  if (gate !== 0) fail(`the gate failed: ${ended(gate)}`);
  // The gate may write too; nothing it wrote is committed, and it may not touch a tracked file.
  const after = listed(g('diff', '--name-only', '-z'));
  if (after.length) fail(`the gate changed files: ${named(after)}`);
}

function write(dir: string, result: { summary: string; reason: null } | { reason: string }) {
  const file = join(dir, RESULT);
  mkdirSync(dirname(file), { recursive: true });
  writeFileAtomic(file, `${JSON.stringify(result)}\n`);
}

// A stop's SIGTERM ends the running step; the script then resets the worktree and writes its result before the stop's SIGKILL.
process.on('SIGTERM', () => {});
const [dir = '', branch = ''] = process.argv.slice(2);
const worktree = process.cwd();
const dotGit = regular(join(worktree, '.git'));
const gitDir = git(worktree, 'rev-parse', '--absolute-git-dir');
const head = git(worktree, 'rev-parse', 'HEAD');
const pinnedGit = hookFreeGit(worktree, undefined, undefined, { GIT_DIR: gitDir, GIT_WORK_TREE: worktree });
const g: Git = (...args) => pinnedGit(...args).trim();
// The .git file git wrote comes back, so the reset and the cleanup's git read this worktree's git folder.
const restore = () => {
  if (dotGit && !regular(join(worktree, '.git'))?.equals(dotGit)) {
    rmSync(join(worktree, '.git'), { recursive: true, force: true });
    writeFileSync(join(worktree, '.git'), dotGit, { flag: 'wx' });
  }
};
const logged = (run: () => void) => { try { run(); } catch (error) { console.error(oneLine((error as Error).message)); } };
let result: { summary: string; reason: null } | { reason: string };
try {
  result = { summary: regenerate(dir, branch, worktree, g, head, gitDir), reason: null };
} catch (e) {
  result = { reason: oneLine(e instanceof Failed ? e.message : `the regenerate job failed: ${(e as Error).message}`) };
  console.error(result.reason);
}
// Restore, reset and result come before the containers stop: a hung engine can make the stop's SIGKILL land first. A container still
// running may write the .git file again, so it is restored once more after they stop.
logged(restore);
// Back to the head as it was, so the cleanup finds no work to save; again after the stop, as a step the stop ended on the host may
// have written on in its container.
const reset = () => {
  if (result.reason !== null) for (const args of [['reset', '--hard', '--quiet', head], ['clean', '-fdq']]) logged(() => void g(...args));
};
reset();
write(dir, result);
logged(() => {
  const lines = stopContainers(jobContainers([worktree])).kept;
  if (lines.length) console.error(oneLine(lines.join('; ')));
});
logged(restore);
reset();
