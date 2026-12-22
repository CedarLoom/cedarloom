// cedarloom accounts: each agent's accounts as their provider reads them now.
import { scan } from '../arguments.mts';
import { command } from '../command.mts';
import { pluginScript } from '../plugin.mts';
import { run } from '../process.mts';
import { table } from '../table.mts';
import { type UsageWindow } from '../usage-window.mts';
import { printable } from '../values.mts';

type AccountsDoc = { agents: { agent: string; provider: string; state: 'read' | 'unknown'; why?: string; accounts: { id: string; active: boolean; disabled: boolean; status: string; readAt: string | null; fiveHour: UsageWindow | null; sevenDay: UsageWindow | null; models: Record<string, { fiveHour: UsageWindow | null; sevenDay: UsageWindow | null }>; lines: { fiveHour: number; weekly: number; from: string } }[] }[] };
// The plugin's packages/watcher/src/accounts-report.mts: its JSON, or one row per account with its model windows below it, then each agent that
// shows no account and why.
function accountsCommand(json: boolean) {
  const out = run(process.execPath, [pluginScript('packages/watcher/src/accounts-report.mts')]);
  if (out.status !== 0) throw new Error(out.stderr || 'the accounts report failed');
  if (json) {
    process.stdout.write(out.stdout);
    return;
  }
  const { agents } = JSON.parse(out.stdout) as AccountsDoc;
  const time = (iso: string | null | undefined) => (iso ? `${iso.slice(0, 16).replace('T', ' ')}Z` : '-');
  const use = (w: UsageWindow | null) => (w ? `${Math.round(w.pct)}%` : '-');
  const accounts = agents.flatMap((h) => h.accounts.map((a) => ({ h, a })));
  const rows = accounts.map(({ h, a }) => [h.agent, h.provider, a.id, a.active ? 'yes' : '', a.disabled ? 'off' : a.status, use(a.fiveHour), time(a.fiveHour?.resetsAt), use(a.sevenDay), time(a.sevenDay?.resetsAt), `${a.lines.fiveHour}/${a.lines.weekly}% ${a.lines.from}`, time(a.readAt)]);
  const models = accounts.map(({ a }) => Object.entries(a.models).map(([m, w]) => `${m} ${use(w.fiveHour)}/${use(w.sevenDay)}`).join(', '));
  if (rows.length) console.log(table(['AGENT', 'PROVIDER', 'ID', 'ACTIVE', 'STATUS', '5-HOUR', 'RESET', '7-DAY', 'RESET', 'LINES', 'READ'], rows, 2, models, 120));
  for (const h of agents) if (!h.accounts.length) console.log(printable(`${h.agent} (${h.provider}): ${h.state === 'unknown' ? `not read: ${h.why}` : 'no accounts'}`));
}

export default command({
  help: { order: 300, text: `  accounts [--json]                each agent's accounts as its accounts provider reads them now: id, active, disabled, status,
                                   5-hour, 7-day and model windows with their resets, and the usage lines in force` },
  parse: (args) => ({ name: 'accounts', json: scan(args, { json: {} }, 'accounts [--json]').has('json') }),
  run(c) { accountsCommand(c.json); },
});
