import { execFileSync, spawnSync } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import { appendFileSync, closeSync, constants, fstatSync, lstatSync, mkdirSync, mkdtempSync, openSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { devNull, tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { gitEnv, Refused } from "./config.mjs";
import { program } from "./git.mjs";
import { checkNotAt } from "../extensions/run.mjs";
import { POINT_NAMES, POINTS } from "./flow.mjs";
const MAX_OUTPUT = 64 * 1024;
const END_MARK = "cedarloom-end ";
const GROUP_RUN = `const { spawn } = require('node:child_process');
const nonce = require('node:fs').readFileSync(0, 'utf8').trim();
const [ms, out, file, ...args] = process.argv.slice(1);
const io = out === 'pass' ? 'inherit' : 'ignore';
const c = spawn(file, args, { stdio: ['ignore', io, io], detached: true, windowsHide: true });
const end = (code, how) => { try { process.kill(-c.pid, 'SIGKILL'); } catch {} process.stderr.write('\\n${END_MARK}' + nonce + ' ' + how + '\\n', () => process.exit(code)); };
const t = setTimeout(() => end(1, 'timeout'), Number(ms));
for (const s of ['SIGTERM', 'SIGINT', 'SIGHUP']) process.on(s, () => end(1, 'stopped'));
c.on('error', () => { clearTimeout(t); end(1, 'nostart'); });
c.on('exit', (code, signal) => { clearTimeout(t); end(code ?? 1, signal ?? 'exit ' + code); });`;
const groupNonce = () => randomBytes(16).toString("hex");
function groupEnd(stderr, nonce) {
  const mark = `
${END_MARK}${nonce} `;
  const at = stderr.lastIndexOf(mark);
  if (at < 0) return { status: null, why: "", said: stderr };
  const how = (stderr.slice(at + mark.length).split("\n")[0] ?? "").trim();
  const exit = /^exit (\d+)$/.exec(how);
  return { status: exit ? Number(exit[1]) : null, why: exit ? "" : how, said: stderr.slice(0, at) };
}
const STEP_ENV = ["PATH", "HOME", "USER", "LOGNAME", "LANG", "LC_ALL", "LC_CTYPE", "TMPDIR", "TZ"];
const EXT = fileURLToPath(new URL("../extensions/ext.mjs", import.meta.url));
const EXT_MARGIN_MS = 15e3;
const MAX_FILES_BYTES = 115904;
const POINT_FILES = ".cedarloom/points";
const GATE_LOG = ".cedarloom/gate.log";
const GATE_RUN = ".cedarloom/gate.run";
const stepsHash = (steps) => createHash("sha256").update(JSON.stringify(steps)).digest("hex");
const stepName = (s) => ("ext" in s ? `ext ${s.ext}` : `run ${s.run.join(" ")}`) + ` (${s.layer})`;
function extensionChecks(points, env = process.env) {
  return POINT_NAMES.flatMap((point) => {
    const [step = "", at = ""] = point.split(".");
    const steps = points[step]?.[at];
    return (Array.isArray(steps) ? steps : []).flatMap((s) => {
      if (!("ext" in s)) return [];
      const [extension = "", check = ""] = s.ext.split("/");
      const why = checkNotAt(s.ext, point, env);
      return [{ point, extension, check, layer: s.layer, attached: why === null, why }];
    });
  });
}
function stepEnv(env, gh) {
  const kept = Object.fromEntries(STEP_ENV.flatMap((k) => env[k] === void 0 ? [] : [[k, env[k]]]));
  return { ...kept, GIT_CONFIG_NOSYSTEM: "1", GIT_CONFIG_GLOBAL: devNull, GIT_TERMINAL_PROMPT: "0", GH_CONFIG_DIR: gh };
}
function verdictOf(out) {
  let v;
  try {
    v = JSON.parse(out);
  } catch {
    return "its output is no JSON";
  }
  if (v === null || typeof v !== "object" || Array.isArray(v)) return "its output is no JSON object";
  const { pass, text } = v;
  if (typeof pass !== "boolean") return "its output has no pass: true or false";
  if (text !== void 0 && typeof text !== "string") return "its text is no string";
  return { pass, text: text ?? "", data: v };
}
function runStep(point, step, input, cwd, env = process.env) {
  const name = stepName(step);
  const started = Date.now();
  const end = (verdict, text, data = {}) => ({ step: name, verdict, text, ms: Date.now() - started, data });
  const gh = mkdtempSync(join(tmpdir(), "cedarloom-step-"));
  try {
    const json = JSON.stringify(input);
    const own = stepEnv(env, gh);
    let file, args, childEnv;
    if ("ext" in step) {
      const [id = "", check = ""] = step.ext.split("/");
      file = process.execPath;
      args = [EXT, "run", id, check, "--point", point];
      childEnv = { ...own, TMPDIR: gh, ...env["XDG_STATE_HOME"] ? { XDG_STATE_HOME: env["XDG_STATE_HOME"] } : {} };
    } else {
      file = program(step.run[0] ?? "", env["PATH"]) ?? void 0;
      args = step.run.slice(1);
      childEnv = own;
      if (!file) return end("void", `${step.run[0]} not found on PATH`);
    }
    const r = spawnSync(file, args, { cwd, env: childEnv, input: json, encoding: "utf8", maxBuffer: MAX_OUTPUT, timeout: POINTS[point].timeout * 1e3 + ("ext" in step ? EXT_MARGIN_MS : 0), killSignal: "SIGKILL", windowsHide: true });
    const err = (r.stderr ?? "").trim().split("\n").at(-1) ?? "";
    if (r.error) return end("void", r.error.code === "ETIMEDOUT" ? `ran past ${POINTS[point].timeout} seconds` : r.error.code === "ENOBUFS" ? `printed more than ${MAX_OUTPUT} bytes` : r.error.message);
    if (r.status !== 0) return end("void", `${r.signal ? `ended by ${r.signal}` : `exit ${r.status}`}${err ? `: ${err}` : ""}`);
    const v = verdictOf(r.stdout);
    return typeof v === "string" ? end("void", v) : end(v.pass ? "pass" : "fail", v.text, v.data);
  } finally {
    try {
      rmSync(gh, { recursive: true, force: true });
    } catch {
    }
  }
}
function fileList(names) {
  let bytes = 2, listed = 0;
  while (listed < names.length && (bytes += Buffer.byteLength(JSON.stringify(names[listed])) + 1) <= MAX_FILES_BYTES) listed++;
  return { files: names.slice(0, listed), ...listed < names.length ? { filesLeftOut: names.length - listed } : {} };
}
function gitOut(git, args) {
  try {
    return execFileSync(git, ["-c", "core.fsmonitor=false", ...args], { env: gitEnv(), encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], timeout: 6e4, killSignal: "SIGKILL", windowsHide: true }).trim();
  } catch (e) {
    throw new Refused(`git ${args.join(" ")} failed: ${String(e.stderr || e.message).trim()}`);
  }
}
function appendTo(file, text) {
  const fd = openSync(file, constants.O_WRONLY | constants.O_APPEND | constants.O_CREAT | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0), 384);
  try {
    appendFileSync(fd, text);
  } finally {
    closeSync(fd);
  }
}
const writePoint = (git, top, name, record) => writeKept(git, top, `${POINT_FILES}/${name}`, `${JSON.stringify(record)}
`, POINT_FILES);
function writeKept(git, top, file, text, rule = file) {
  keptOut(git, top, file, rule);
  const fd = openSync(join(top, file), constants.O_WRONLY | constants.O_CREAT | constants.O_TRUNC | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0), 384);
  try {
    writeFileSync(fd, text);
  } finally {
    closeSync(fd);
  }
}
function keptOut(git, top, file, rule) {
  const folder = join(top, dirname(file));
  for (const f of [dirname(folder), folder]) {
    mkdirSync(f, { recursive: true });
    if (!lstatSync(f).isDirectory()) throw new Refused(`${f} is no folder`);
  }
  const ignored = () => {
    try {
      gitOut(git, ["-C", top, "check-ignore", "-q", "--", file]);
      return true;
    } catch {
      return false;
    }
  };
  if (!ignored()) exclude(git, rule);
  if (!ignored()) throw new Refused(`${file} would enter commits: a .gitignore rule keeps it in; fix that first`);
}
function exclude(git, path) {
  const exclude2 = resolve(gitOut(git, ["rev-parse", "--git-path", "info/exclude"]));
  let listed = "";
  let fd;
  try {
    fd = openSync(exclude2, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0));
  } catch (e) {
    if (e.code !== "ENOENT") throw new Refused(`${exclude2}: ${e.message}`);
  }
  if (fd !== void 0) {
    try {
      if (!fstatSync(fd).isFile()) throw new Refused(`${exclude2} is no regular file`);
      listed = readFileSync(fd, "utf8");
    } finally {
      closeSync(fd);
    }
  }
  const rule = `/${path}`;
  if (listed.split(/\r?\n/).includes(rule)) return;
  try {
    mkdirSync(dirname(exclude2), { recursive: true });
    appendTo(exclude2, `${listed && !listed.endsWith("\n") ? "\n" : ""}${rule}
`);
  } catch (e) {
    throw new Refused(`${exclude2}: ${e.message}`);
  }
}
export {
  GATE_LOG,
  GATE_RUN,
  GROUP_RUN,
  MAX_OUTPUT,
  POINT_FILES,
  appendTo,
  extensionChecks,
  fileList,
  gitOut,
  groupEnd,
  groupNonce,
  keptOut,
  runStep,
  stepEnv,
  stepName,
  stepsHash,
  verdictOf,
  writeKept,
  writePoint
};
