// A regenerate job (docs/providers/session.md#regenerate-jobs): `node regenerate.mts <job folder> <branch>`, which plain.mts regenerate
// runs in the job's worktree, mid-merge. It takes the base's side of each conflicting generated file, runs the project config's
// regenerate commands and its gate in the worktree's dev container, then commits the merge and pushes it to the branch. No agent runs,
// and no command of the repository runs on this host: only git, node, the dev container CLI and the container engine do. Its result
// goes to <job folder>/.cedarloom/result.json, out of the container's reach.
import { spawnSync } from 'node:child_process';
import { closeSync, constants, fstatSync, lstatSync, mkdirSync, openSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { hookFreeGit } from '../../core/git.mts';
import { OVERRIDE, SCRIPT as DEVCONTAINER } from '../sandbox/devcontainer.mts';
import { git, jobContainers, program, regenerateSpec, RESULT, stopContainers, workerEnv } from './plain.mts';

// Each command, the dev container's start and the gate stop after this long.
const STEP = 30 * 60_000;
// The reason's length at most: the watcher logs it as one line.
const REASON = 300;
// The variables the dev container CLI and the engine get: what they need to reach the engine and nothing else, so a config's
// ${localEnv:...} reads no token, key or proxy password of this machine.
const ENGINE_VARS = new Set(['PATH', 'HOME', 'USER', 'LOGNAME', 'LANG', 'LC_ALL', 'LC_CTYPE', 'TMPDIR', 'COMPOSE_PROJECT_NAME', 'DOCKER_HOST', 'DOCKER_CONTEXT', 'DOCKER_CONFIG', 'DOCKER_CERT_PATH', 'DOCKER_TLS_VERIFY', 'CONTAINER_HOST', 'CONTAINER_CONNECTION', 'CONTAINERS_CONF', 'CONTAINERS_STORAGE_CONF', 'XDG_RUNTIME_DIR', 'XDG_CONFIG_HOME', 'XDG_DATA_HOME', 'XDG_STATE_HOME', 'XDG_CACHE_HOME', 'SSL_CERT_FILE', 'NODE_EXTRA_CA_CERTS']);
const engineEnv = () => Object.fromEntries(Object.entries(workerEnv()).filter(([k]) => ENGINE_VARS.has(k)));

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

function regenerate(dir: string, branch: string, worktree: string, g: Git, head: string, gitDir: string): string {
  const spec = regenerateSpec(readFileSync(join(dir, 'spec.json'), 'utf8'));
  const listed = (out: string) => out.split('\0').filter(Boolean);
  if (head !== spec.head) fail(`the worktree is at ${head}, not at the head the watcher checked, ${spec.head}`);
  const base = g('rev-parse', '--verify', 'MERGE_HEAD');
  const files = new Set(spec.files);
  const unmerged = [...new Set(listed(g('diff', '--name-only', '--diff-filter=U', '-z')))];
  if (unmerged.length !== files.size || unmerged.some((f) => !files.has(f))) fail(`the conflicting files are not the generated ones the watcher found: ${named(unmerged)}`);
  for (const file of spec.files) {
    g('checkout', '--theirs', '--', file);
    g('add', '--', file);
  }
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
  try { devcontainer = program('devcontainer'); } catch (e) { return fail(`no dev container: ${(e as Error).message}`); }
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
  // Changed against the index, and new files git does not ignore: the commands may rewrite the generated files only.
  const changed = [...new Set([...listed(g('diff', '--name-only', '-z')), ...listed(g('ls-files', '--others', '--exclude-standard', '-z'))])];
  const other = changed.filter((f) => !files.has(f));
  if (other.length) fail(`the regeneration changed other files: ${named(other)}`);
  if (changed.length) g('add', '--', ...changed);
  const gate = inside(spec.gate);
  if (gate !== 0) fail(`the gate failed: ${ended(gate)}`);
  // The gate may write too; nothing it wrote is committed, and it may not touch a tracked file.
  const after = listed(g('diff', '--name-only', '-z'));
  if (after.length) fail(`the gate changed files: ${named(after)}`);
  g('commit', '--quiet', '-m', `Merge branch '${spec.base}' into ${branch}`);
  const sha = g('rev-parse', 'HEAD');
  // No force: a head pushed since the watcher checked it makes the push fail.
  try { g('push', '--quiet', 'origin', `HEAD:refs/heads/${branch}`); } catch (e) { fail(`push refused: ${(e as Error).message}`); }
  return `regenerated ${named(spec.files)}, gate passed, pushed ${sha}`;
}

function write(dir: string, result: { summary: string; reason: null } | { reason: string }) {
  const file = join(dir, RESULT);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(`${file}.tmp`, `${JSON.stringify(result)}\n`);
  renameSync(`${file}.tmp`, file);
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
