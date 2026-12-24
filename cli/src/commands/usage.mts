// cedarloom usage: each account's use of its windows now, one row per window.
import { accountsText, type AccountsDoc, noAccounts, parseSince, quotasOf, time, windowsOf } from '../accounts-doc.mts';
import { command } from '../command.mts';
import { table } from '../table.mts';
import { printable } from '../values.mts';

type Agents = AccountsDoc['agents'];
// An account as the report names it: its number, where its provider numbers them, else its place, since another id can name a person.
const numberOf = (id: string, place: number) => (/^\d+$/.test(id) ? Number(id) : place + 1);

// A reading older than this does not count, as at the watcher's start check.
const FRESH_MS = 15 * 60_000;

// The promised document (cli/README.md#json-contract): the accounts with a fresh reading of both a 5-hour and a 7-day window; accounts --json holds every account and window.
const document = ({ agents, past }: AccountsDoc) => ({ ...(past && { past }), agents: agents.flatMap(({ agent, accounts }) => {
  const both = accounts.flatMap(({ id, status, fiveHour, sevenDay, lines, readAt }, i) => (status === 'ok' && fiveHour && sevenDay && readAt && Date.now() - Date.parse(readAt) <= FRESH_MS ? [{ readAt, account: { account: numberOf(id, i), fiveHour, sevenDay, lines } }] : []));
  const readAt = both.map((a) => a.readAt).sort().at(-1);
  return readAt ? [{ agent, readAt, accounts: both.map((a) => a.account) }] : [];
}) });

function rowsOf({ agent, accounts }: Agents[number]): string[][] {
  return accounts.flatMap((a, i) => {
    const row = (models: string, window: string, use: string, line: string, reset: string) => [agent, String(numberOf(a.id, i)), models, window, use, line, reset, time(a.readAt)];
    const rows = [{ name: '', windows: a }, ...quotasOf(a)].flatMap(({ name, windows }) => windowsOf(windows, a.lines).map((w) => row(name, w.name, w.use, `${w.line}% ${a.lines.from}`, time(w.resetsAt))));
    return rows.length ? rows : [row('', a.kind === 'api-key' ? 'API key, no limit' : `no reading (${a.status})`, '-', '-', '-')];
  });
}

export default command({
  help: { order: 310, text: `  usage [--json [--since <t>]]     each agent's accounts by number, read now: their use of each usage window, 5 hours, 7 days or
                                   another length, and of each model group's, with its reset and the usage line in force;
                                   --since adds the watcher's readings since then as past (m, h, d or a date; 24 hours kept)` },
  parse: (args) => ({ name: 'usage', ...parseSince(args, 'usage') }),
  run({ json, since }) {
    const read = JSON.parse(accountsText(since)) as AccountsDoc, { agents } = read;
    if (json) return console.log(JSON.stringify(document(read), null, 2));
    const rows = agents.flatMap(rowsOf);
    if (rows.length) console.log(table(['AGENT', 'ACCOUNT', 'MODELS', 'WINDOW', 'USED', 'LINE', 'RESET', 'READ'], rows, 2, [], 120));
    for (const h of agents) if (!h.accounts.length) console.log(printable(noAccounts(h)));
  },
});
