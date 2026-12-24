// The accounts report of `cedarloom accounts` and `cedarloom usage`: each worker agent's accounts as its accounts provider of the user config reads them
// now (packages/providers/src/accounts/run.mts), with each account's opaque id, state, windows, model windows and the usage lines in force, as one
// JSON document. Each agent's reader runs, as the watcher's capacity check runs it, so the report takes up to that read's limit.
// Usage: node accounts-report.mts
import { realpathSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { accountsMap, resolveConfig } from '@cedarloom/config/config';
import { readAccounts } from '@cedarloom/config/provider-reads';
import { AGENTS } from '@cedarloom/hosts/registry';
import { type AgentUsage, type Window, type Windows } from '@cedarloom/hosts/agent/contract';

type ReportWindow = { pct: number; resetsAt: string | null } | null;
type Resolved = ReturnType<typeof resolveConfig>;

// The company each agent's accounts sign in with, which a slot's `when.vendor` matches; OpenCode signs in with none of its own.
const VENDORS: Record<(typeof AGENTS)[number], string | null> = { claude: 'anthropic', codex: 'openai', antigravity: 'google', opencode: null, copilot: 'github' };

// A time past what a Date holds, as a reader may give, prints as none rather than ending the report.
const iso = (ms: number | null) => {
  const at = new Date(ms ?? Number.NaN);
  return Number.isFinite(at.getTime()) ? at.toISOString() : null;
};
const windowOf = (w: Window | null): ReportWindow => (w ? { pct: w.pct, resetsAt: iso(w.resetsAt) } : null);
const windowsOf = ({ five, seven, others = [] }: Windows) => ({ fiveHour: windowOf(five), sevenDay: windowOf(seven), others: others.map(({ minutes, pct, resetsAt }) => ({ minutes, pct, resetsAt: iso(resetsAt) })) });

// Per agent, its accounts provider, the command its reader runs, its vendor, whether the user config's agents list it and either its accounts or why the reading is unknown. An
// account's name is its provider's, null where it gives none; a model's group the quota it shares, null where it has its
// own. An account's readAt is null where its reader gives no age; its lines are its own where the provider gives them, else the
// agent's of the user config. Times are ISO 8601 in UTC; now in milliseconds.
export function accountsReport(readings: AgentUsage[], { accounts, agents, usage }: Pick<Resolved, 'accounts' | 'agents' | 'usage'>, now: number) {
  return { agents: readings.map((r) => {
    const head = { agent: r.agent, provider: accounts[r.agent].provider, reader: r.reader, vendor: VENDORS[r.agent], listed: agents.includes(r.agent) };
    if (r.state === 'unknown') return { ...head, state: r.state, why: r.why, accounts: [] };
    const { fiveHour, weekly, layer } = usage.lines[r.agent];
    return { ...head, state: r.state, accounts: r.accounts.map((a, i) => ({
      // Providers give opaque ids; one that holds an email address prints as #<its place in the reading>, which no provider's id is.
      id: a.id.includes('@') ? `#${i + 1}` : a.id,
      name: a.name ?? null,
      active: a.active,
      disabled: a.disabled,
      kind: a.kind ?? 'subscription',
      status: a.status,
      readAt: iso(now - a.age * 1000),
      ...windowsOf(a),
      models: Object.fromEntries(Object.entries(a.models).map(([model, w]) => [model, { ...windowsOf(w), group: w.group ?? null }])),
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
