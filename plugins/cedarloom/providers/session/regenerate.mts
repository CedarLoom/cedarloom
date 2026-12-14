// A regenerate job (docs/providers/session.md#regenerate-jobs): `node regenerate.mts <job folder> <branch>`, which plain.mts regenerate
// runs in the job's worktree, mid-merge. It takes the base's side of each conflicting generated file, runs the project config's
// regenerate commands and its gate in the worktree's dev container, then commits the merge and pushes it to the branch. No agent runs,
// and no command of the repository runs on this host: only git, node, the dev container CLI and the container engine do. Its result
// goes to <job folder>/.cedarloom/result.json, out of the container's reach.
import { spawnSync } from 'node:child_process';
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { SCRIPT as DEVCONTAINER } from '../sandbox/devcontainer.mts';
import { git, program, regenerateSpec, RESULT, workerEnv } from './plain.mts';

// Each command, the dev container's start and the gate stop after this long.
const STEP = 30 * 60_000;
// The reason's length at most: the watcher logs it as one line.
const REASON = 300;

class Failed extends Error {}
const fail = (reason: string): never => { throw new Failed(reason); };
const oneLine = (text: string) => text.replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]+/gu, ' ').trim().slice(0, REASON);
const named = (files: string[]) => (files.length > 5 ? `${files.slice(0, 5).join(', ')} and ${files.length - 5} more` : files.join(', '));

// Runs file with args in the worktree, its output going to this job's log (this process's stdout); the exit code, or why it did not end.
function step(worktree: string, file: string, args: string[]): number | string {
  const r = spawnSync(file, args, { cwd: worktree, env: workerEnv(), stdio: ['ignore', 'inherit', 'inherit'], timeout: STEP, killSignal: 'SIGKILL', windowsHide: true });
  if (r.error) return (r.error as NodeJS.ErrnoException).code === 'ETIMEDOUT' ? `no end after ${STEP / 60_000} minutes` : r.error.message;
  return r.status ?? `signal ${r.signal}`;
}
const ended = (status: number | string) => (typeof status === 'number' ? `exit ${status}` : status);

function regenerate(dir: string, branch: string, worktree: string): string {
  const spec = regenerateSpec(readFileSync(join(dir, 'spec.json'), 'utf8'));
  const g = (...args: string[]) => git(worktree, ...args);
  const listed = (out: string) => out.split('\0').filter(Boolean);
  const files = new Set(spec.files);
  const unmerged = [...new Set(listed(g('diff', '--name-only', '--diff-filter=U', '-z')))];
  if (unmerged.length !== files.size || unmerged.some((f) => !files.has(f))) fail(`the conflicting files are not the generated ones the watcher found: ${named(unmerged)}`);
  for (const file of spec.files) {
    g('checkout', '--theirs', '--', file);
    g('add', '--', file);
  }
  // The worktree's .git file names its git folder: a command that rewrites it could send the commit and push elsewhere.
  const dotGit = readFileSync(join(worktree, '.git'));
  const engine = spec.engine === null ? [] : ['--docker-path', spec.engine];
  let devcontainer: string;
  try { devcontainer = program('devcontainer'); } catch (e) { return fail(`no dev container: ${(e as Error).message}`); }
  // An initializeCommand runs on this host before the container starts, which this job never lets a repository's config do.
  const read = spawnSync(devcontainer, ['read-configuration', '--workspace-folder', worktree, ...engine], { cwd: worktree, env: workerEnv(), encoding: 'utf8', stdio: ['ignore', 'pipe', 'inherit'], timeout: STEP, maxBuffer: 64 << 20, windowsHide: true });
  if (read.error || read.status !== 0) fail(`no dev container: devcontainer read-configuration ${read.error ? read.error.message : `exit ${read.status}`}`);
  const { configuration } = JSON.parse(read.stdout) as { configuration?: Record<string, unknown> };
  if (!configuration) return fail('no dev container: devcontainer read-configuration printed no configuration');
  if (configuration['initializeCommand'] !== undefined) fail('the dev container config has an initializeCommand, which would run on this host');
  const up = step(worktree, process.execPath, [DEVCONTAINER, 'up', '--workspace-folder', worktree, ...engine]);
  if (up !== 0) fail(`the dev container did not start: ${ended(up)}`);
  const inside = (command: string) => step(worktree, devcontainer, ['exec', '--workspace-folder', worktree, ...engine, 'sh', '-c', command]);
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
  if (!readFileSync(join(worktree, '.git')).equals(dotGit)) fail('a command rewrote the worktree\'s .git file');
  g('commit', '--quiet', '-m', `Merge branch '${spec.base}' into ${branch}`);
  const sha = g('rev-parse', 'HEAD');
  try { g('push', '--quiet', 'origin', `HEAD:refs/heads/${branch}`); } catch (e) { fail(`push refused: ${(e as Error).message}`); }
  return `regenerated ${named(spec.files)}, gate passed, pushed ${sha}`;
}

function write(dir: string, result: { summary: string; reason: null } | { reason: string }) {
  const file = join(dir, RESULT);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(`${file}.tmp`, `${JSON.stringify(result)}\n`);
  renameSync(`${file}.tmp`, file);
}

const [dir = '', branch = ''] = process.argv.slice(2);
const worktree = process.cwd();
try {
  write(dir, { summary: regenerate(dir, branch, worktree), reason: null });
} catch (e) {
  const reason = oneLine(e instanceof Failed ? e.message : `the regenerate job failed: ${(e as Error).message}`);
  console.error(reason);
  // Back to the head as it was, so the cleanup finds no work to save and a worker could start from it.
  for (const args of [['merge', '--abort'], ['clean', '-fdq']]) {
    try { git(worktree, ...args); } catch (error) { console.error(oneLine((error as Error).message)); }
  }
  write(dir, { reason });
}
