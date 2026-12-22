import { execFile, spawn } from "node:child_process";
import { homedir } from "node:os";
import { createInterface } from "node:readline";
import { promisify } from "node:util";
const CALL_MS = 1e4;
const LIST_MS = 12e3;
const isObject = (v) => typeof v === "object" && v !== null && !Array.isArray(v);
const percent = (n) => typeof n === "number" && Number.isFinite(n) && n >= 0 && n <= 100;
const line = (n) => percent(n) && n >= 1;
const json = (text2, what) => {
  try {
    return JSON.parse(text2);
  } catch {
    throw new Error(`${what} printed no JSON`);
  }
};
const seconds = (v, what) => {
  if (v === void 0 || v === null) return null;
  if (typeof v !== "number" || !Number.isFinite(v)) throw new Error(`${what} printed an unreadable reset time`);
  return v > 0 ? v * 1e3 : null;
};
const iso = (v, what) => {
  if (v === void 0 || v === null) return null;
  const at = Date.parse(String(v));
  if (Number.isNaN(at)) throw new Error(`${what} printed an unreadable reset time`);
  return at > 0 ? at : null;
};
const blank = () => ({ five: null, seven: null });
const env = () => ({ LC_ALL: "C", HOME: homedir(), PATH: process.env["PATH"] ?? "", ...process.env["CODEX_HOME"] ? { CODEX_HOME: process.env["CODEX_HOME"] } : {} });
const call = async (file, args) => (await promisify(execFile)(file, args, { encoding: "utf8", env: env(), timeout: CALL_MS, killSignal: "SIGKILL", maxBuffer: 16 << 20, windowsHide: true })).stdout;
function converse(file, args, childEnv, name, first, reply) {
  const child = spawn(file, args, { cwd: homedir(), env: childEnv, stdio: ["pipe", "pipe", "ignore"], windowsHide: true });
  const send = (message) => child.stdin.write(`${JSON.stringify(message)}
`);
  const lines = createInterface({ input: child.stdout });
  let timer;
  return new Promise((done, fail) => {
    child.on("error", fail);
    child.stdin.on("error", fail);
    timer = setTimeout(() => fail(new Error(`${name} ran past 10 s`)), CALL_MS);
    child.on("exit", () => fail(new Error(`${name} ended before it answered`)));
    lines.on("line", (line2) => {
      let message;
      try {
        message = JSON.parse(line2);
      } catch {
        return;
      }
      if (!isObject(message)) return;
      try {
        const answer = reply(message, send);
        if (answer !== void 0) done(answer);
      } catch (e) {
        fail(e);
      }
    });
    send(first);
  }).finally(() => {
    clearTimeout(timer);
    lines.close();
    child.stdin.destroy();
    child.stdout.destroy();
    child.kill("SIGKILL");
  });
}
const failed = (e, name) => e.code === "ETIMEDOUT" || e.killed ? `${name} ran past 10 s` : e.message.startsWith(name) ? e.message : `${name} failed`;
const unknown = (agent, reader, why) => ({ agent, reader, state: "unknown", why });
async function reading(agent, reader, read) {
  try {
    return { agent, reader, state: "read", accounts: await read() };
  } catch (e) {
    return unknown(agent, reader, failed(e, reader.split(" ")[0]));
  }
}
function lastJson(output, keep) {
  const object = (text2) => {
    let v;
    try {
      v = JSON.parse(text2);
    } catch {
      return null;
    }
    return typeof v === "object" && v !== null && !Array.isArray(v) && keep(v) ? v : null;
  };
  return output.split("\n").map(object).filter((o) => o !== null).at(-1) ?? object(output) ?? void 0;
}
const text = (v) => typeof v === "string" ? v : "";
const TEXT_PREFIX = "(?:^|\\n)[ \\t\\u2502\\u2503|\\u2022\\u25cf\\u23fa\\u25a0\\u25aa\\u25b8\\u25b9\\u276f\\u203a>!\\u2717\\u2715\\u2716\\u26a0\\u2500-]{0,8}(?:Error:\\s*)?";
const MAX_RESET_MS = 14 * 864e5;
const boundedReset = (resetsAt, at) => resetsAt !== null && Number.isFinite(resetsAt) && resetsAt > at && resetsAt <= at + MAX_RESET_MS ? resetsAt : null;
const DAYS = ["sun", "mon", "tue", "wed", "thu", "fri", "sat"];
function nextClock(at, hour, minute, half, day) {
  if (hour < 1 || hour > 12 || minute > 59) return null;
  const t = new Date(at);
  t.setHours(hour % 12 + (half.toLowerCase() === "pm" ? 12 : 0), minute, 0, 0);
  const weekday = day === void 0 ? -1 : DAYS.indexOf(day.toLowerCase());
  while (t.getTime() <= at || weekday >= 0 && t.getDay() !== weekday) t.setDate(t.getDate() + 1);
  return t.getTime();
}
export {
  LIST_MS,
  MAX_RESET_MS,
  TEXT_PREFIX,
  blank,
  boundedReset,
  call,
  converse,
  env,
  failed,
  isObject,
  iso,
  json,
  lastJson,
  line,
  nextClock,
  percent,
  reading,
  seconds,
  text,
  unknown
};
