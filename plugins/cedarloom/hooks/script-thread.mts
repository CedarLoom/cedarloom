// Runs a hook script of the plugin for a host's adapter (antigravity.mts, copilot.mts) on a thread of the adapter's process, which a script
// that never ends does not block, so the adapter answers in time, and which costs no second start of Node.js.
import { once } from 'node:events';
import { text } from 'node:stream/consumers';
import { Worker } from 'node:worker_threads';

type Output = { systemMessage?: string; hookSpecificOutput?: { additionalContext?: string; permissionDecision?: string; permissionDecisionReason?: string } };

// Whether the last run did not end in time: its thread may still run.
export let hung = false;
// The run of script, a path from the plugin folder, with input in folder: its stdout parsed, its stderr passed on; a failure throws. env: its
// variables besides this process's.
export async function runScript(script: string, args: string[], input: object, folder: string, env: Record<string, string> = {}): Promise<Output> {
  process.chdir(folder);
  // The config loader reads no input, and input a thread leaves unread keeps it running.
  const worker = new Worker(new URL(`../${script}`, import.meta.url), { argv: args, env: { ...process.env, ...env }, stdin: script !== 'hooks/config.mts', stdout: true, stderr: true });
  worker.stderr.pipe(process.stderr, { end: false });
  worker.stdin?.end(JSON.stringify(input));
  const limit = AbortSignal.timeout(25_000);
  try {
    const [out, [status]] = await Promise.all([text(worker.stdout), once(worker, 'exit', { signal: limit })]);
    if (status !== 0) throw new Error(`it exited with ${status}`);
    return out.trim() ? JSON.parse(out) as Output : {};
  } catch (error) {
    hung = limit.aborted;
    throw hung ? new Error('it did not end within 25 seconds') : error;
  }
}
// Ends this process at once, its answer written. An exit waits for a thread that waits for a child process, so another program takes its place.
export function endNow(): never {
  if (process.platform !== 'win32') process.execve!('/bin/sh', ['sh', '-c', `exit ${process.exitCode ?? 0}`]);
  process.exit();
}
