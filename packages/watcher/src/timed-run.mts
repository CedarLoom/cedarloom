#!/usr/bin/env node
// A run of the watcher that ends at a time (docs/watcher/scheduled.md#kaizen-by-itself): runs the script of its arguments as its child and
// prints its exit status last, as the watcher reads it. The watcher starts it as the leader of its own process group. At until, in
// epoch ms or Infinity, it stops the group itself, with no watcher poll: SIGTERM, on which the script stops with the work it recorded
// kept, and SIGKILL once the script has ended or a minute later, so no process of the group spends usage past it. A SIGTERM sent to
// the group (cedarloom stop, a start that waits) stops it the same way.
// Usage: node timed-run.mts <until> <script> [argument]...
import { spawn } from 'node:child_process';

const GRACE = 60_000;
const [until = '', ...args] = process.argv.slice(2);
const end = Number(until);
const group = -process.pid;
let stopping = false;
// term: the group has not had its SIGTERM yet.
const stop = (term: boolean) => {
  if (stopping) return;
  stopping = true;
  if (term) process.kill(group, 'SIGTERM');
  setTimeout(() => process.kill(group, 'SIGKILL'), GRACE).unref();
};
process.on('SIGTERM', () => stop(false));
// The wall clock is read again at least each minute: a timer's clock stands still while the machine sleeps.
let timer: NodeJS.Timeout;
const check = () => { if (!(Date.now() < end)) stop(true); else timer = setTimeout(check, Math.min(end - Date.now(), 60_000)); };
const child = spawn(process.execPath, args, { stdio: 'inherit', windowsHide: true });
check();
child.on('close', (code) => {
  clearTimeout(timer);
  console.log(`run exit ${code ?? 1}`);
  if (stopping) process.kill(group, 'SIGKILL');
});
