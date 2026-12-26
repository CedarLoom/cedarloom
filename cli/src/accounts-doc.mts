// The accounts report as `cedarloom accounts` and `cedarloom usage` print it: the plugin's packages/watcher/src/accounts-report.mts.
import { lengthOf } from '@cedarloom/config/account-usage';
import { scan, Usage } from './arguments.mts';
import { pluginScript } from './plugin.mts';
import { run } from './process.mts';

type UsageWindow = { pct: number; resetsAt: string | null };
type Windows = { fiveHour: UsageWindow | null; sevenDay: UsageWindow | null; others: (UsageWindow & { minutes: number })[] };
export type Account = Windows & { id: string; active: boolean; disabled: boolean; kind: 'subscription' | 'api-key'; status: string; readAt: string | null; models: Record<string, Windows & { group: string | null }>; lines: { fiveHour: number; weekly: number; from: string } };
export type AccountsDoc = { agents: { agent: string; provider: string; state: 'read' | 'unknown'; why?: string; accounts: Account[] }[]; past?: { agent: string; at: string; fiveHour: { account: number; pct: number }[] }[] };

// The arguments of a command that prints the report: --json, with --since only beside it.
export function parseSince(args: string[], name: string): { json: boolean; since?: string } {
  const usage = `${name} [--json [--since <t>]]`, s = scan(args, { json: {}, since: { value: 'plain' } }, usage), since = s.one('since');
  if (since !== undefined && !s.has('json')) throw new Usage(usage);
  return { json: s.has('json'), ...(since === undefined ? {} : { since }) };
}

// The report's JSON text, each agent's accounts read now, with the watcher's readings since then where asked.
export function accountsText(since?: string): string {
  const out = run(process.execPath, [pluginScript('packages/watcher/src/accounts-report.mts'), ...(since === undefined ? [] : ['--since', since])]);
  if (out.status !== 0) throw new Error(out.stderr || 'the accounts report failed');
  return out.stdout;
}

export const time = (iso: string | null | undefined) => (iso ? `${iso.slice(0, 16).replace('T', ' ')}Z` : '-');
// Each window with its length's name and the line that holds it: the 5-hour line one shorter than a day, else the weekly line.
export const windowsOf = (w: Windows, lines: Account['lines']) => [...(w.fiveHour ? [{ ...w.fiveHour, minutes: 300 }] : []), ...(w.sevenDay ? [{ ...w.sevenDay, minutes: 10_080 }] : []), ...w.others]
  .map(({ minutes, pct, resetsAt }) => ({ name: lengthOf(minutes), use: `${Math.round(pct)}%${minutes === 300 && pct === 0 && resetsAt === null ? ' (not started)' : ''}`, resetsAt, line: minutes < 1440 ? lines.fiveHour : lines.weekly }));
// The quotas the account's models have beside its own: each group's once, and each model's that names no group.
export const quotasOf = ({ models }: Account) => [...new Map(Object.entries(models).map(([model, w]) => [w.group ?? model, w])).entries()].map(([name, windows]) => ({ name, windows }));
// Why an agent shows no account.
export const noAccounts = (h: AccountsDoc['agents'][number]) => `${h.agent} (${h.provider}): ${h.state === 'unknown' ? `not read: ${h.why}` : 'no accounts'}`;
