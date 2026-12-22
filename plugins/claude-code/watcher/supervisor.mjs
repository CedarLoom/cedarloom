import { spawn } from "node:child_process";
import { parsed } from "../shared/log.mjs";
const MINUTE = 6e4;
const LIMIT = 5, WINDOW = 60 * MINUTE;
const took = (ms) => {
  const s = Math.round(ms / 1e3);
  return s < 120 ? `${s} s` : s < 7200 ? `${Math.round(s / 60)} min` : `${(s / 3600).toFixed(1)} h`;
};
const AFTER = /^(.*) after \d+(?:\.\d)? (?:s|min|h)(?:, .*)?$/;
const PLANNED = /^planned \(([^)]+)\)$/;
const PLANNED_REASONS = ["stop", "update", "restart", "handover", "shutdown"];
function runsOf(text, now, running) {
  const runs = [];
  const last = [];
  for (const line of text.split("\n")) {
    const p = parsed(line);
    if (p?.text === "started") runs.push({ start: p.at, end: null, cause: null, planned: null });
    const run = runs.at(-1);
    if (!p || !run) continue;
    last[runs.length - 1] = p.at;
    if (run.end === null && (p.key === "ended" || p.key === "watcher ended")) {
      const raw = AFTER.exec(p.said)?.[1] ?? p.said;
      const reason = p.key === "ended" ? PLANNED.exec(raw)?.[1] : void 0;
      Object.assign(run, { end: p.at, cause: reason ?? raw, planned: reason !== void 0 });
    }
  }
  for (let i = 0; i < runs.length; i++) {
    const run = runs[i];
    if (run && run.end === null && !(running && i === runs.length - 1)) run.planned = false;
  }
  const until = (i) => runs[i]?.end ?? (running && i === runs.length - 1 ? null : last[i]) ?? new Date(now).toISOString();
  return runs.filter((_, i) => Date.parse(until(i)) >= now - 7 * 24 * 60 * MINUTE);
}
function supervise(file, args, log, first = 1e4, alive = () => "") {
  const restarts = [];
  let stopping = false;
  let child = null;
  let timer;
  let finish = () => {
  };
  const done = new Promise((resolve) => {
    finish = resolve;
  });
  const launch = () => {
    const at = Date.now();
    const c = spawn(file, args, { stdio: "inherit", windowsHide: true });
    child = c;
    let over = false;
    const ended = (how) => {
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
    c.on("exit", (code, signal) => ended(signal ? `signal ${signal}` : `exit code ${code}`));
    c.on("error", (e) => {
      if (c.pid === void 0) ended(`not started: ${e.message}`);
    });
  };
  launch();
  const stop = () => {
    if (stopping) return;
    stopping = true;
    clearTimeout(timer);
    if (child) child.kill("SIGTERM");
    else finish(null);
  };
  return { stop, done };
}
export {
  PLANNED_REASONS,
  runsOf,
  supervise,
  took
};
