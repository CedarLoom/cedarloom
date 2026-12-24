// cedarloom accounts: each agent's accounts as their provider reads them now.
import { type Account, accountsText, type AccountsDoc, noAccounts, parseSince, quotasOf, time, windowsOf } from '../accounts-doc.mts';
import { command } from '../command.mts';
import { table } from '../table.mts';
import { printable } from '../values.mts';

// One row per account with its model windows below it, then each agent that shows no account and why; the resets are in `usage`.
function accountsCommand(json: boolean, since: string | undefined) {
  const text = accountsText(since);
  if (json) {
    process.stdout.write(text);
    return;
  }
  const { agents } = JSON.parse(text) as AccountsDoc;
  const uses = (windows: Parameters<typeof windowsOf>[0], a: Account) => windowsOf(windows, a.lines).map((w) => `${w.name} ${w.use}`).join(', ');
  const accounts = agents.flatMap((h) => h.accounts.map((a) => ({ h, a })));
  const rows = accounts.map(({ h, a }) => [h.agent, h.provider, a.id, a.active ? 'yes' : '', a.disabled ? 'off' : a.status, uses(a, a) || '-', `${a.lines.fiveHour}/${a.lines.weekly}% ${a.lines.from}`, time(a.readAt)]);
  const models = accounts.map(({ a }) => quotasOf(a).map(({ name, windows }) => `${name}: ${uses(windows, a) || '-'}`).join('; '));
  if (rows.length) console.log(table(['AGENT', 'PROVIDER', 'ID', 'ACTIVE', 'STATUS', 'WINDOWS', 'LINES', 'READ'], rows, 2, models, 120));
  for (const h of agents) if (!h.accounts.length) console.log(printable(noAccounts(h)));
}

export default command({
  help: { order: 300, text: `  accounts [--json [--since <t>]]  each agent's accounts as its accounts provider reads them now: id, active, disabled, status,
                                   the use of each usage window and model group, and the usage lines in force; --since adds the
                                   watcher's readings since then as past (m, h, d or a date; 24 hours kept)` },
  parse: (args) => ({ name: 'accounts', ...parseSince(args, 'accounts') }),
  run(c) { accountsCommand(c.json, c.since); },
});
