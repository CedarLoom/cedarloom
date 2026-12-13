// The watcher's supervisor (docs/watcher.md#start-and-stop): runs the watcher as its child and starts it again after an end no stop
// asked for, with one log line per such end. Only calls that Windows has too: no ps, no process groups and no SIGUSR1.
import { spawn, type ChildProcess } from 'node:child_process';

const MINUTE = 60_000;
// The restarts within WINDOW after which the supervisor gives up.
const LIMIT = 5, WINDOW = 60 * MINUTE;

// A time span as the end lines name it.
export const took = (ms: number) => { const s = Math.round(ms / 1000); return s < 120 ? `${s} s` : s < 7200 ? `${Math.round(s / 60)} min` : `${(s / 3600).toFixed(1)} h`; };

// Runs file with args and returns stop, which ends the child with SIGTERM and restarts nothing after it, and done, which resolves once
// the supervisor ends: null on stop, its give-up line after LIMIT restarts within WINDOW. The wait before a restart starts at first
// and doubles with each restart within WINDOW. Each end line ends with what alive gives at the end, as the workers still alive.
export function supervise(file: string, args: string[], log: (line: string) => void, first = 10_000, alive = () => '') {
  const restarts: number[] = [];
  let stopping = false;
  let child: ChildProcess | null = null;
  let timer: NodeJS.Timeout | undefined;
  let finish: (line: string | null) => void = () => {};
  const done = new Promise<string | null>((resolve) => { finish = resolve; });
  const launch = () => {
    const at = Date.now();
    const c = spawn(file, args, { stdio: 'inherit', windowsHide: true });
    child = c;
    let over = false;
    const ended = (how: string) => {
      if (over) return;
      over = true;
      child = null;
      if (stopping) return finish(null);
      const now = Date.now();
      while (restarts.length && now - (restarts[0] ?? 0) >= WINDOW) restarts.shift();
      const line = `watcher ended: ${how} after ${took(now - at)}${alive()}`;
      if (restarts.length >= LIMIT) {
        log(line);
        const gaveUp = `watcher not restarted: it ended ${LIMIT + 1} times within an hour; find the cause in the end lines above, then run cedarloom start`;
        log(gaveUp);
        return finish(gaveUp);
      }
      const wait = first * 2 ** restarts.length;
      restarts.push(now);
      log(`${line}, restart in ${took(wait)}`);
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
    if (child) child.kill('SIGTERM'); else finish(null);
  };
  return { stop, done };
}
