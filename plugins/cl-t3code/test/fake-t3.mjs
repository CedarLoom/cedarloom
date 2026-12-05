// A stand-in for the `t3` CLI of T3 Code: `thread start` and `thread show --json`, with the output shapes and git steps of T3 Code's source (see the README's sources).
// Each thread is a file <FAKE_T3_DIR>/<thread id>.json holding the thread detail `show` prints; a test edits it to move the thread on.
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseArgs } from 'node:util';

const dir = process.env.FAKE_T3_DIR;
const [group, command, ...rest] = process.argv.slice(2);
const file = (threadId) => join(dir, `${threadId}.json`);
// The checkpoint ref key of each thread's root scope, worked out by hand from T3 Code's CheckpointService.ts and IdAllocator.ts.
const CHECKPOINT_KEYS = { 'thread-1': 'ZGYwZDZjMTU2YmI2ZjVlODE1OTA3MjY0NjNjMjAxNDQ', 'thread-2': 'OGFkNjM2ZTg4OGE0NTJiYjUyNDM4MzExNWM4ZTE4ZWI', 'thread-3': 'Yjg4Y2RiOTJlMzU1NWQxNDg4YTc0MTM0YjEzMzYxOTM' };

if (group === 'thread' && command === 'start') {
  const { values, positionals } = parseArgs({ args: rest, allowPositionals: true, options: { worktree: { type: 'string' }, branch: { type: 'string' }, json: { type: 'boolean' } } });
  const [project, message] = positionals;
  if (message !== '-' || !values.json) throw new Error('fake t3: the adapter passes the brief on stdin and asks for JSON');
  readFileSync(0, 'utf8');
  let n = 1;
  while (existsSync(file(`thread-${n}`))) n++;
  const threadId = `thread-${n}`;
  // T3 Code: a new branch, t3/<8 hex> without --branch, from the base, then the worktree on it; it refuses a --branch that exists locally.
  const branch = values.branch ?? `t3/0000000${n}`;
  const worktreePath = join(dir, 'worktrees', `wt-${n}`);
  execFileSync('git', ['-C', project, 'branch', '--no-track', '--', branch, values.worktree]);
  execFileSync('git', ['-C', project, 'worktree', 'add', '--quiet', '--', worktreePath, branch]);
  execFileSync('git', ['-C', project, 'update-ref', `refs/t3/orchestration-v2/checkpoints/${CHECKPOINT_KEYS[threadId]}/ordinal/0`, 'HEAD']);
  // The thread detail as t3_thread_read returns it (OrchestratorMcpThreadDetail); the worktree path shows once the checkout is done, after the first read.
  const thread = { threadId, projectId: 'project-1', title: 'brief', status: 'preparing', latestRunId: 'run-1', activeRunId: 'run-1', providerInstanceId: 'claudeAgent', model: 'claude-opus-4-5', branch, worktreePath: null, pendingRequestCount: 0, runCount: 1, itemCount: 1, archived: false, settled: false, readyPath: worktreePath };
  writeFileSync(file(threadId), JSON.stringify(thread));
  console.log(JSON.stringify({ threadId, projectId: 'project-1', runId: 'run-1' }));
} else if (group === 'thread' && command === 'show') {
  const { readyPath, ...thread } = JSON.parse(readFileSync(file(rest[0]), 'utf8'));
  if (readyPath !== undefined) writeFileSync(file(rest[0]), JSON.stringify({ ...thread, status: 'running', worktreePath: readyPath }));
  console.log(JSON.stringify({ thread, messages: [], error: thread.status === 'failed' ? 'The provider exited.' : null }));
} else {
  console.error(`fake t3: unknown command ${process.argv.slice(2).join(' ')}`);
  process.exit(2);
}
