import { realpathSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { accountsMap, resolveConfig } from "../core/config.mjs";
import { readAccounts } from "../providers/accounts/run.mjs";
import { AGENTS } from "../providers/agent/contract.mjs";
const VENDORS = { claude: "anthropic", codex: "openai", antigravity: "google", opencode: null };
const iso = (ms) => {
  const at = new Date(ms ?? Number.NaN);
  return Number.isFinite(at.getTime()) ? at.toISOString() : null;
};
const windowOf = (w) => w ? { pct: w.pct, resetsAt: iso(w.resetsAt) } : null;
function accountsReport(readings, { accounts, usage }, now) {
  return { agents: readings.map((r) => {
    const head = { agent: r.agent, provider: accounts[r.agent].provider, reader: r.reader, vendor: VENDORS[r.agent] };
    if (r.state === "unknown") return { ...head, state: r.state, why: r.why, accounts: [] };
    const { fiveHour, weekly, layer } = usage.lines[r.agent];
    return { ...head, state: r.state, accounts: r.accounts.map((a, i) => ({
      // Providers give opaque ids; one that holds an email address prints as #<its place in the reading>, which no provider's id is.
      id: a.id.includes("@") ? `#${i + 1}` : a.id,
      name: a.name ?? null,
      active: a.active,
      disabled: a.disabled,
      kind: a.kind ?? "subscription",
      status: a.status,
      readAt: iso(now - a.age * 1e3),
      fiveHour: windowOf(a.five),
      sevenDay: windowOf(a.seven),
      models: Object.fromEntries(Object.entries(a.models).map(([model, w]) => [model, { fiveHour: windowOf(w.five), sevenDay: windowOf(w.seven), group: w.group ?? null }])),
      lines: a.lines ? { ...a.lines, from: "account" } : { fiveHour, weekly, from: layer }
    })) };
  }) };
}
const isMain = () => {
  try {
    return realpathSync(process.argv[1] ?? "") === realpathSync(fileURLToPath(import.meta.url));
  } catch {
    return false;
  }
};
if (isMain()) {
  try {
    if (process.argv.length > 2) throw new Error("usage: node accounts-report.mjs");
    const resolved = resolveConfig({ project: null, skipProject: true });
    console.log(JSON.stringify(accountsReport(readAccounts([...AGENTS], accountsMap(resolved.accounts)), resolved, Date.now()), null, 2));
  } catch (e) {
    console.error(e.message);
    process.exitCode = 1;
  }
}
export {
  accountsReport
};
