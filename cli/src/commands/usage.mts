// cedarloom usage: each account's use from the watcher's last kept reading.
import { scan } from '../arguments.mts';
import { command } from '../command.mts';
import { pluginScript } from '../plugin.mts';
import { run } from '../process.mts';
import { table } from '../table.mts';
import { type UsageWindow } from '../usage-window.mts';

type UsageDoc = { agents: { agent: string; readAt: string; accounts: { account: number; fiveHour: UsageWindow; sevenDay: UsageWindow; lines: { fiveHour: number; weekly: number; from: string } }[] }[] };
// The plugin's packages/watcher/src/usage-report.mts: its JSON, or one row per account.
function usageCommand(json: boolean) {
  const out = run(process.execPath, [pluginScript('packages/watcher/src/usage-report.mts')]);
  if (out.status !== 0) throw new Error(out.stderr || 'the usage report failed');
  if (json) return process.stdout.write(out.stdout);
  const { agents } = JSON.parse(out.stdout) as UsageDoc;
  if (!agents.length) return console.log('no usage reading kept yet: the watcher keeps one per agent at its capacity check before a start');
  const time = (iso: string | null) => (iso === null ? '-' : `${iso.slice(0, 16).replace('T', ' ')}Z`);
  const rows = agents.flatMap((h) => h.accounts.map((a) => [h.agent, String(a.account), `${Math.round(a.fiveHour.pct)}%`, time(a.fiveHour.resetsAt), `${Math.round(a.sevenDay.pct)}%`, time(a.sevenDay.resetsAt), `${a.lines.fiveHour}/${a.lines.weekly}% ${a.lines.from}`, time(h.readAt)]));
  console.log(table(['AGENT', 'ACCOUNT', '5-HOUR', 'RESET', '7-DAY', 'RESET', 'LINES', 'READ'], rows, 6, [], 120));
}

export default command({
  help: { order: 310, text: `  usage [--json]                   each agent's accounts by number: 5-hour and 7-day use, their resets and the usage lines in
                                   force, from the watcher's last kept reading; reads local files only` },
  parse: (args) => ({ name: 'usage', json: scan(args, { json: {} }, 'usage [--json]').has('json') }),
  run(c) { usageCommand(c.json); },
});
