import { readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { SESSION } from "./window.mjs";
const claudeData = (env) => env["CLAUDE_PLUGIN_DATA"] || join(env["CLAUDE_CONFIG_DIR"] || join(env["HOME"] || env["USERPROFILE"] || homedir(), ".claude"), "plugins", "data", "cedarloom-cedarloom");
const windowDir = (env = process.env) => env["CLAUDE_PLUGIN_DATA"] ? join(env["CLAUDE_PLUGIN_DATA"], "ask") : null;
const processId = (env = process.env) => env["CLAUDE_PID"] ?? String(process.ppid);
const windowFile = (env = process.env) => {
  const dir = windowDir(env);
  return dir && join(dir, `${processId(env)}.json`);
};
const startsAway = (value) => value === "away";
const read = (path) => {
  try {
    return { window: JSON.parse(readFileSync(path ?? "", "utf8")) };
  } catch (error) {
    return { error };
  }
};
function awayEnd(path, now, start = "here") {
  const { window, error } = read(path);
  if (error) return error.code === "ENOENT" && !startsAway(start) ? null : Infinity;
  if (window?.here === true && Object.keys(window).length === 1) return null;
  const until = window?.awayUntil;
  if (until === SESSION) return Infinity;
  const end = typeof until === "string" ? Date.parse(until) : NaN;
  if (Number.isNaN(end) || new Date(end).toISOString() !== until) return Infinity;
  return end > now ? end : null;
}
const machineFile = (env = process.env) => {
  const dir = windowDir(env);
  return dir && join(dir, "all.json");
};
const machineEnd = (now, env = process.env) => awayEnd(machineFile(env), now);
const machineText = (key, env = process.env) => {
  const value = read(machineFile(env)).window?.[key];
  return typeof value === "string" ? value : null;
};
export {
  awayEnd,
  claudeData,
  machineEnd,
  machineFile,
  machineText,
  processId,
  startsAway,
  windowDir,
  windowFile
};
