import { execFileSync } from "node:child_process";
import { realpathSync } from "node:fs";
import { homedir } from "node:os";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { help } from "../../core/help.mjs";
import { AGENTS } from "../agent/contract.mjs";
import { accountsProvider, AGENT_ACCOUNTS_PROVIDERS, pickAccountsProvider } from "./contract.mjs";
const USAGE = "usage: node run.mjs read [--provider <agent>=<name>]... <claude | codex | antigravity>... | node run.mjs check [--provider <agent>=<name>]... <claude | codex | antigravity>";
const READ_MS = 2e4;
const SELF = fileURLToPath(import.meta.url);
const readAccount = (name, configured, now = Date.now()) => accountsProvider(pickAccountsProvider(name, configured)).read(name, now);
function checkAccounts(name, configured) {
  const p = accountsProvider(pickAccountsProvider(name, configured));
  return p.check ? p.check(name) : Promise.resolve({ provider: p.name, state: "skipped", text: `${p.name} has no login check` });
}
function readAccounts(agents, configured) {
  if (!agents.length) return [];
  const flags = configured ? Object.entries(configured).flatMap(([a, p]) => p ? ["--provider", `${a}=${p}`] : []) : [];
  try {
    const read = JSON.parse(execFileSync(process.execPath, [SELF, "read", ...flags, ...agents], { encoding: "utf8", cwd: homedir(), env: process.env, stdio: ["ignore", "pipe", "ignore"], timeout: READ_MS, killSignal: "SIGKILL", maxBuffer: 16 << 20, windowsHide: true }));
    if (Array.isArray(read) && read.length === agents.length) return read;
  } catch {
  }
  return agents.map((a) => ({ agent: a, reader: "providers/accounts/run.mjs", state: "unknown", why: "the accounts readers failed", ...configured?.[a]?.includes("/") ? { hold: true } : {} }));
}
function parseCli(argv) {
  const [command, ...rest] = argv;
  if (command !== "read" && command !== "check") return null;
  let parsed;
  try {
    parsed = parseArgs({ args: rest, allowPositionals: true, options: { provider: { type: "string", multiple: true } } });
  } catch {
    return null;
  }
  const configured = {};
  for (const value of parsed.values.provider ?? []) {
    const eq = value.indexOf("=");
    if (eq <= 0) return null;
    const a = value.slice(0, eq);
    const p = value.slice(eq + 1);
    if (!AGENTS.includes(a)) return null;
    if (!p.includes("/") && !AGENT_ACCOUNTS_PROVIDERS[a].includes(p)) return null;
    if (Object.hasOwn(configured, a)) return null;
    configured[a] = p;
  }
  if (!parsed.positionals.every((a) => AGENTS.includes(a))) return null;
  const agents = parsed.positionals;
  if (!agents.length) return null;
  if (command === "check" && agents.length !== 1) return null;
  return { command, configured, agents };
}
const isMain = () => {
  try {
    return realpathSync(process.argv[1] ?? "") === realpathSync(SELF);
  } catch {
    return false;
  }
};
if (isMain() && !help(import.meta.url, process.argv.slice(2))) {
  const parsed = parseCli(process.argv.slice(2));
  if (!parsed) {
    console.error(USAGE);
    process.exit(2);
  }
  if (parsed.command === "check") {
    console.log(JSON.stringify(await checkAccounts(parsed.agents[0], parsed.configured)));
  } else {
    console.log(JSON.stringify(await Promise.all(parsed.agents.map((a) => readAccount(a, parsed.configured)))));
  }
}
export {
  checkAccounts,
  readAccount,
  readAccounts
};
