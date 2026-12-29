// Time that counts only while the event loop is free. A synchronous call holds the loop, and after it Node runs the timers that came due
// before it reads what came meanwhile: a plain timer would then blame whoever answered long ago.
import { execFile, type ExecFileException, type ExecFileOptions } from 'node:child_process';

// The time (ms) the loop gets to take in what came while it was held.
const TAKE_IN = 100;
// Gives how long (ms) the loop has been free since this call.
export function freeTime(): () => number {
  const since = performance.eventLoopUtilization();
  return () => performance.eventLoopUtilization(since).idle;
}
// Calls out once the loop was free for ms, and had time to take in what came where it was held until then; gives what calls it off.
export function freeLimit(ms: number, out: () => void): () => void {
  const free = freeTime();
  let timer: NodeJS.Timeout;
  const wait = (left: number) => {
    const due = performance.now() + left;
    timer = setTimeout(() => {
      const more = Math.max(ms - free(), performance.now() - due > TAKE_IN ? TAKE_IN : 0);
      if (more >= 1) wait(more);
      else out();
    }, left);
  };
  wait(ms);
  return () => clearTimeout(timer);
}
// execFile without stdin, whose timeout counts only while the loop is free; past it the program ends as execFile ends one.
export function execFree(file: string, args: readonly string[], { timeout, killSignal, ...options }: ExecFileOptions, done: (e: ExecFileException | null, stdout: string, stderr: string) => void) {
  const child = execFile(file, args, { ...options, encoding: 'utf8' }, (e, stdout, stderr) => { off(); done(e, stdout, stderr); });
  // The streams too, which a child of its own may hold open.
  const off = timeout ? freeLimit(timeout, () => { child.stdout?.destroy(); child.stderr?.destroy(); child.kill(killSignal); }) : () => {};
  child.stdin?.end();
}
// Lets the loop take in what came, and start what waits for it, between two steps that hold it.
export const giveWay = () => new Promise<void>((go) => { setTimeout(go, 10); });
