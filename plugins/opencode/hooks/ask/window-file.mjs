import { readFileSync } from "node:fs";
import { join } from "node:path";
import { stateFolder } from "@cedarloom/shared/state";
import { SESSION } from "./window.mjs";
const windowDir = ({ process: process2 }, env) => {
  const data = process2 && env[process2.data];
  return data ? join(data, "ask") : null;
};
const processId = (host, env) => (host.process && env[host.process.id]) ?? String(process.ppid);
const windowFile = (host, env) => {
  const dir = windowDir(host, env);
  return dir && join(dir, `${processId(host, env)}.json`);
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
const machineDir = (env) => join(stateFolder(env), "away");
const machineFile = (env) => join(machineDir(env), "all.json");
const machineEnd = (now, env) => awayEnd(machineFile(env), now);
const machineText = (key, env) => {
  const value = read(machineFile(env)).window?.[key];
  return typeof value === "string" ? value : null;
};
export {
  awayEnd,
  machineDir,
  machineEnd,
  machineFile,
  machineText,
  processId,
  startsAway,
  windowDir,
  windowFile
};
