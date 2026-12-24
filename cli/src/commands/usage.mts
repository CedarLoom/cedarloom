// cedarloom usage: each account's use from the watcher's last kept reading.
import { scan, Usage } from '../arguments.mts';
import { command } from '../command.mts';
import { pluginScript } from '../plugin.mts';
import { run } from '../process.mts';
import { table } from '../table.mts';
import { type UsageWindow } from '../usage-window.mts';

type UsageDoc = { agents: { agent: string; readAt: string; accounts: { account: number; fiveHour: UsageWindow; sevenDay: UsageWindow; lines: { fiveHour: number; weekly: number; from: string } }[] }[] };
// The plugin's packages/watcher/src/usage-report.mts: its JSON, or one row per account.
function usageCommand(json: boolean, since: string | undefined) {
  const out = run(process.execPath, [pluginScript('packages/watcher/src/usage-report.mts'), ...(since === undefined ? [] : ['--since', since])]);
  if (out.status !== 0) throw new Error(out.stderr || 'the usage report failed');
  if (json) return process.stdout.write(out.stdout);
  const { agents } = JSON.parse(out.stdout) as UsageDoc;
  if (!agents.length) return console.log('no usage reading kept yet: the watcher keeps one per agent about every ten minutes');
  const time = (iso: string | null) => (iso === null ? '-' : `${iso.slice(0, 16).replace('T', ' ')}Z`);
  const rows = agents.flatMap((h) => h.accounts.map((a) => [h.agent, String(a.account), `${Math.round(a.fiveHour.pct)}%`, time(a.fiveHour.resetsAt), `${Math.round(a.sevenDay.pct)}%`, time(a.sevenDay.resetsAt), `${a.lines.fiveHour}/${a.lines.weekly}% ${a.lines.from}`, time(h.readAt)]));
  console.log(table(['AGENT', 'ACCOUNT', '5-HOUR', 'RESET', '7-DAY', 'RESET', 'LINES', 'READ'], rows, 6, [], 120));
}

export default command({
  help: { order: 310, text: `  usage [--json [--since <t>]]     each agent's accounts by number: 5-hour and 7-day use, their resets and the usage lines in
                                   force, from the watcher's last kept reading; reads local files only;
                                   --since adds the readings it kept since then as past (m, h, d or a date; 24 hours kept)` },
  parse(args): { name: 'usage'; json: boolean; since?: string } {
    const usage = 'usage [--json [--since <t>]]', s = scan(args, { json: {}, since: { value: 'plain' } }, usage), since = s.one('since');
    if (since !== undefined && !s.has('json')) throw new Usage(usage);
    return { name: 'usage', json: s.has('json'), ...(since === undefined ? {} : { since }) };
  },
  run(c) { usageCommand(c.json, c.since); },
});
