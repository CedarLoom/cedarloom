// The watcher's supervisor (docs/watcher/index.md#start-and-stop): runs the watcher, and the intake beside it, as its child and starts it again after an end no stop
// asked for, with one log line per such end. Only calls that Windows has too: no ps, no process groups and no SIGUSR1.
import { spawn, type ChildProcess } from 'node:child_process';
import { parsed } from '@cedarloom/shared/log';

const MINUTE = 60_000;
// The restarts within WINDOW after which the supervisor tells the owner, and the longest wait before a restart.
const LIMIT = 5, WINDOW = 60 * MINUTE, LONGEST = 10 * MINUTE;

// A time span as the end lines name it.
export const took = (ms: number) => { const s = Math.round(ms / 1000); return s < 120 ? `${s} s` : s < 7200 ? `${Math.round(s / 60)} min` : `${(s / 3600).toFixed(1)} h`; };

// What follows an end's cause in its line: how long the run took, then the workers alive and the restart.
const AFTER = /^(.*) after \d+(?:\.\d)? (?:s|min|h)(?:, .*)?$/;
// A planned end's cause: planned (<reason>), written by the watcher before a planned exit.
const PLANNED = /^planned \(([^)]+)\)$/;

// Planned stop reasons recorded in watcher.log before exit.
export const PLANNED_REASONS = ['stop', 'update', 'restart', 'handover', 'shutdown'] as const;
export type PlannedReason = (typeof PLANNED_REASONS)[number];

// The path to start this Node.js by: Homebrew deletes a version's folder (Cellar/<formula>/<version>) when it installs the next one,
// and its opt/<formula> always leads to the installed one.
export const lasting = (node: string) => node.replace(/\/Cellar\/([^/]+)\/[^/]+\//, '/opt/$1/');

type WatcherRun = { start: string; end: string | null; cause: string | null; planned: boolean | null };

// The watcher's runs of the 7 days before now in the log text, and the last one whatever its age, oldest first: each from its started line to its first end line, its
// own ended line or the supervisor's watcher ended line, with that end's cause and whether it was planned. End, cause and planned are
// null while it runs (running: the last run); a run whose end no line holds (a SIGKILL of both, a power loss) has end and cause null,
// planned false, and the window takes it as ended at its last line.
export function runsOf(text: string, now: number, running: boolean): WatcherRun[] {
  const runs: WatcherRun[] = [];
  const last: string[] = [];
  for (const line of text.split('\n')) {
    const p = parsed(line);
    if (p?.text === 'started') runs.push({ start: p.at, end: null, cause: null, planned: null });
    const run = runs.at(-1);
    if (!p || !run) continue;
    last[runs.length - 1] = p.at;
    if (run.end === null && (p.key === 'ended' || p.key === 'watcher ended')) {
      const raw = AFTER.exec(p.said)?.[1] ?? p.said;
      const reason = p.key === 'ended' ? PLANNED.exec(raw)?.[1] : undefined;
      Object.assign(run, { end: p.at, cause: reason ?? raw, planned: reason !== undefined });
    }
  }
  for (let i = 0; i < runs.length; i++) {
    const run = runs[i];
    if (run && run.end === null && !(running && i === runs.length - 1)) run.planned = false;
  }
  const until = (i: number) => (runs[i]?.end ?? (running && i === runs.length - 1 ? null : last[i])) ?? new Date(now).toISOString();
  return runs.filter((_, i) => i === runs.length - 1 || Date.parse(until(i)) >= now - 7 * 24 * 60 * MINUTE);
}

// Runs file with args and returns stop, which ends the child with SIGTERM and restarts nothing after it, and done, which resolves once
// the supervisor ends after stop. The wait before a restart starts at first and doubles with each restart within WINDOW, up to
// LONGEST. Each end line ends with what alive gives at the end, as the workers still alive. often gets one line at the first end after
// LIMIT restarts within WINDOW, and again only once a WINDOW passed without an end. what: the child's name in these lines.
export function supervise(file: string, args: string[], log: (line: string) => void, first = 10_000, alive = () => '', often: (line: string) => void = () => {}, what = 'watcher') {
  const restarts: number[] = [];
  let told = false;
  let stopping = false;
  let child: ChildProcess | null = null;
  let timer: NodeJS.Timeout | undefined;
  let finish: () => void = () => {};
  const done = new Promise<void>((resolve) => { finish = resolve; });
  const launch = () => {
    const at = Date.now();
    const c = spawn(file, args, { stdio: 'inherit', windowsHide: true });
    child = c;
    let over = false;
    const ended = (how: string) => {
      if (over) return;
      over = true;
      child = null;
      if (stopping) return finish();
      const now = Date.now();
      while (restarts.length && now - (restarts[0] ?? 0) >= WINDOW) restarts.shift();
      if (!restarts.length) told = false;
      const wait = Math.min(first * 2 ** restarts.length, LONGEST);
      log(`${what} ended: ${how} after ${took(now - at)}${alive()}, restart in ${took(wait)}`);
      if (restarts.length >= LIMIT && !told) {
        told = true;
        often(`the ${what} ended ${restarts.length + 1} times within an hour, the last time with ${how}; it is started again until it stays up. Its log says why: cedarloom logs --level error`);
      }
      restarts.push(now);
      timer = setTimeout(launch, wait);
    };
    c.on('exit', (code, signal) => ended(signal ? `signal ${signal}` : `exit code ${code}`));
    // An error of a running child (a failed kill) is no end: its exit event follows when it ends.
    c.on('error', (e) => { if (c.pid === undefined) ended(`not started: ${e.message}`); });
  };
  launch();
  const stop = () => {
    if (stopping) return;
    stopping = true;
    clearTimeout(timer);
    if (child) child.kill('SIGTERM'); else finish();
  };
  return { stop, done };
}
