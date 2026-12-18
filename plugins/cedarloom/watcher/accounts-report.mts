// The accounts report of `cedarloom accounts`: each worker agent's accounts as its accounts provider of the user config reads them
// now (providers/accounts/run.mts), with each account's opaque id, state, windows, model windows and the usage lines in force, as one
// JSON document. Each agent's reader runs, as the watcher's capacity check runs it, so the report takes up to that read's limit.
// Usage: node accounts-report.mts
import { realpathSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { accountsMap, resolveConfig } from '../core/config.mts';
import { readAccounts } from '../providers/accounts/run.mts';
import { AGENTS, type AgentUsage, type Window } from '../providers/agent/contract.mts';

type ReportWindow = { pct: number; resetsAt: string | null } | null;
type Resolved = ReturnType<typeof resolveConfig>;

const iso = (ms: number | null) => (ms === null ? null : new Date(ms).toISOString());
const windowOf = (w: Window | null): ReportWindow => (w ? { pct: w.pct, resetsAt: iso(w.resetsAt) } : null);

// Per agent, its accounts provider and either its accounts or why the reading is unknown. An account's readAt is null where its
// reader gives no age; its lines are its own where the provider gives them (cswap), else the agent's of the user config. Times are
// ISO 8601 in UTC; now in milliseconds.
export function accountsReport(readings: AgentUsage[], { accounts, usage }: Pick<Resolved, 'accounts' | 'usage'>, now: number) {
  return { agents: readings.map((r) => {
    const head = { agent: r.agent, provider: accounts[r.agent].provider };
    if (r.state === 'unknown') return { ...head, state: r.state, why: r.why, accounts: [] };
    const { fiveHour, weekly, layer } = usage.lines[r.agent];
    return { ...head, state: r.state, accounts: r.accounts.map((a, i) => ({
      // Providers give opaque ids; one that holds an email address prints as its place in the reading instead.
      id: a.id.includes('@') ? String(i + 1) : a.id,
      active: a.active,
      disabled: a.disabled,
      status: a.status,
      readAt: Number.isFinite(a.age) ? iso(now - a.age * 1000) : null,
      fiveHour: windowOf(a.five),
      sevenDay: windowOf(a.seven),
      models: Object.fromEntries(Object.entries(a.models).map(([model, w]) => [model, { fiveHour: windowOf(w.five), sevenDay: windowOf(w.seven) }])),
      lines: a.lines ? { ...a.lines, from: 'account' as const } : { fiveHour, weekly, from: layer },
    })) };
  }) };
}

const isMain = () => { try { return realpathSync(process.argv[1] ?? '') === realpathSync(fileURLToPath(import.meta.url)); } catch { return false; } };
if (isMain()) {
  try {
    if (process.argv.length > 2) throw new Error('usage: node accounts-report.mts');
    // The accounts providers and usage lines are the user config's alone, so no project or local layer is read.
    const resolved = resolveConfig({ project: null, skipProject: true });
    console.log(JSON.stringify(accountsReport(readAccounts([...AGENTS], accountsMap(resolved.accounts)), resolved, Date.now()), null, 2));
  } catch (e) {
    console.error((e as Error).message);
    process.exitCode = 1;
  }
}
