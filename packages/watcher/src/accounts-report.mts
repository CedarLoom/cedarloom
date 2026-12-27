// The accounts report of `cedarloom accounts` and `cedarloom usage`: each worker agent's accounts as its accounts provider of the user config reads them
// now (packages/providers/src/accounts/run.mts), with each account's opaque id, state, windows, model windows and the usage lines in force, as one
// JSON document, with --since also the readings the watcher kept since then (usage.jsonl, 24 hours) as past. Each agent's reader runs, as the watcher's capacity check runs it, so the report takes up to that read's limit.
// Usage: node accounts-report.mts [--since <n>m|h|d | <date>]
import { realpathSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import type { PastUsage } from '@cedarloom/config/account-usage';
import { accountsMap, resolveConfig } from '@cedarloom/config/config';
import { readAccounts } from '@cedarloom/config/provider-reads';
import { type Agent, AGENTS } from '@cedarloom/hosts/registry';
import { type AgentUsage, type Window, type Windows } from '@cedarloom/hosts/agent/contract';
import type { SignIn } from '@cedarloom/contracts/accounts';
import { accountsProvider } from '@cedarloom/providers/accounts/registry';
import { stateFolder } from '@cedarloom/shared/state';
import { pastReadings } from './day-readings.mts';
import { since as sinceOf } from './tasks.mts';

type ReportWindow = { pct: number; resetsAt: string | null } | null;
type Resolved = ReturnType<typeof resolveConfig>;

// The company each agent's accounts sign in with, which a slot's `when.vendor` matches; OpenCode signs in with none of its own.
const VENDORS: Record<Agent, string | null> = { claude: 'anthropic', codex: 'openai', antigravity: 'google', opencode: null, copilot: 'github' };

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
// agent's of the user config. signIns: the sign-in of each agent on the signed-in provider; an agent on an extension's has none here. Times are ISO 8601 in UTC; now in milliseconds.
export function accountsReport(readings: AgentUsage[], { accounts, agents, usage }: Pick<Resolved, 'accounts' | 'agents' | 'usage'>, now: number, signIns: Partial<Record<Agent, SignIn>>) {
  return { agents: readings.map((r) => {
    const head = { agent: r.agent, provider: accounts[r.agent].provider, reader: r.reader, vendor: VENDORS[r.agent], listed: agents.includes(r.agent), signIn: signIns[r.agent] ?? null };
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
    const { since } = parseArgs({ options: { since: { type: 'string' } } }).values;
    // The accounts providers and usage lines are the user config's alone, so no project or local layer is read.
    const resolved = resolveConfig({ project: null, skipProject: true });
    const past = since === undefined ? {} : { past: pastReadings<PastUsage>(join(stateFolder(), 'watcher', 'usage.jsonl'), sinceOf(since)) };
    const readings = readAccounts([...AGENTS], accountsMap(resolved.accounts)), now = Date.now();
    const signIns = Object.fromEntries(await Promise.all(readings.map(async (r) => [r.agent, await accountsProvider(resolved.accounts[r.agent].provider).signIn?.(r)])));
    console.log(JSON.stringify({ ...accountsReport(readings, resolved, now, signIns), ...past }, null, 2));
  } catch (e) {
    console.error((e as Error).message);
    process.exitCode = 1;
  }
}
