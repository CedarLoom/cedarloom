import { execFile, execFileSync } from "node:child_process";
import { homedir } from "node:os";
import { fileURLToPath } from "node:url";
import { AGENTS } from "../agent/contract.mjs";
const BRIDGE = fileURLToPath(new URL("../../extensions/accounts.mjs", import.meta.url));
const OPTIONS = { encoding: "utf8", cwd: homedir(), killSignal: "SIGKILL", maxBuffer: 16 << 20, windowsHide: true };
const timeout = (sub) => sub === "read" || sub === "check" ? 18e3 : 15e3;
const why = (e) => {
  const line = String(e.stderr ?? "").trim().split("\n").at(-1)?.trim() ?? "";
  if (line) return line.replace(/[\p{Cc}\p{Cf}]/gu, " ").slice(0, 500);
  const { code, signal, status } = e;
  if (code === "ETIMEDOUT" || signal) return `it ran past its time or ended with ${String(signal ?? "SIGKILL")}`;
  if (typeof code === "string") return `it did not run (${code})`;
  const exit = typeof status === "number" ? status : code;
  return typeof exit === "number" ? `it exited with ${exit}` : "it printed no JSON";
};
const args = (sub, name, input) => [BRIDGE, sub, name, JSON.stringify(input)];
const run = (sub, name, input) => new Promise((done, fail) => {
  execFile(process.execPath, args(sub, name, input), { ...OPTIONS, timeout: timeout(sub), env: process.env }, (e, stdout, stderr) => {
    if (e) fail(Object.assign(e, { stderr }));
    else {
      try {
        done(JSON.parse(stdout));
      } catch (p) {
        fail(p);
      }
    }
  });
});
const runSync = (sub, name, input) => {
  try {
    return JSON.parse(execFileSync(process.execPath, args(sub, name, input), { ...OPTIONS, timeout: timeout(sub), env: process.env, stdio: ["ignore", "pipe", "pipe"] }));
  } catch (e) {
    throw new Error(why(e));
  }
};
const picked = (name, input) => {
  try {
    return runSync("pick", name, input)["account"];
  } catch (e) {
    throw new Error(`accounts provider ${name} pick failed: ${e.message}`);
  }
};
const extensionAccounts = (name) => ({
  name,
  agents: AGENTS,
  read: (agent, now) => run("read", name, { agent, now }).then(
    (out) => out,
    // A provider the owner chose that cannot answer holds the agent's starts, rather than run them on another account.
    (e) => ({ agent, reader: name, state: "unknown", why: `accounts provider ${name} read failed: ${why(e)}`, hold: true })
  ),
  check: (agent) => run("check", name, { agent }).then(
    (out) => out,
    (e) => ({ provider: name, state: "failed", text: `accounts provider ${name} check failed: ${why(e)}` })
  ),
  pick: (usage, options) => usage.state === "read" && usage.reader === name ? picked(name, { usage, options: options ?? {} }) : null,
  wrap: (account, argv) => runSync("wrap", name, { account, args: argv })
});
export {
  extensionAccounts
};
