#!/usr/bin/env node
import { spawn } from "node:child_process";
const GRACE = 6e4;
const [until = "", ...args] = process.argv.slice(2);
const end = Number(until);
const group = -process.pid;
let stopping = false;
const stop = (term) => {
  if (stopping) return;
  stopping = true;
  if (term) process.kill(group, "SIGTERM");
  setTimeout(() => process.kill(group, "SIGKILL"), GRACE).unref();
};
process.on("SIGTERM", () => stop(false));
let timer;
const check = () => {
  if (!(Date.now() < end)) stop(true);
  else timer = setTimeout(check, Math.min(end - Date.now(), 6e4));
};
const child = spawn(process.execPath, args, { stdio: "inherit", windowsHide: true });
check();
child.on("close", (code) => {
  clearTimeout(timer);
  console.log(`leftover run exit ${code ?? 1}`);
  if (stopping) process.kill(group, "SIGKILL");
});
