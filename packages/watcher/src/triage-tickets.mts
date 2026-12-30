// What the triage step of a run's ticket (runs/triage.mts) and the triage of a repository's open tickets (triage-open.mts) share: the text the
// model reads, the call, and the labels a script sets from its answer.
import { fileURLToPath } from 'node:url';
import { labelRisk } from '@cedarloom/config/flow';
import type { Item } from '@cedarloom/contracts/tracker';
import { writers } from '@cedarloom/shared/precheck';
import { addLabel, type Config, labelsOf, log, message, repositoryOf, trackerOf } from './common.mts';
import { issueTrust, type IssueText } from './issue-trust.mts';
import { PRIORITIES, priority, threadText } from './ready.mts';
import { run } from './runs/facts.mts';
import { createLabels } from './select/issue-reads.mts';
import { callMs, type NoTriage, type Ticket, type Triage } from './triage.mts';

const CHILD = fileURLToPath(new URL('./triage.mts', import.meta.url));

// Ticket n of home, repo itself or an outside tracker whose issues build in repo, as the build's worker reads it: its title, its text and the
// comments of trusted authors; trusted: whether its own text counts too (issue-trust.mts), so it may start work; waits: whether that is open until
// the App bot login (appBot) is read. started: the text that counted as the ticket's run started, none without a run.
export function ticketOf(repo: string, home: string, n: number, cfg: Pick<Config, 'trustedAuthors' | 'providers'>, appBot: string | null | undefined, started?: IssueText | null): { item: Item; text: string; trusted: boolean; waits: boolean } {
  const trust = issueTrust({ repo, home, cfg, appBot, writes: writers((login) => repositoryOf(repo).permission(repo, login)), started });
  const item = trackerOf(home).read(home, n, true);
  return { item, text: `${item.title}\n\n${threadText(item, trackerOf(home).comments(home, n, false), (post) => post === item || trust.counts(post))}`, trusted: trust.counts(item), waits: trust.waits(item) };
}

// The model's triage of each of tickets of home, or why there is none; the child's own words stay in the watcher's log, as they can name this machine's paths.
export async function askTriage(repo: string, home: string, tickets: Ticket[]): Promise<Map<number, Triage | NoTriage>> {
  const none = (id: number, why: string) => { log(`${home}#${id}: no triage: ${why}`, 'warn'); return { problem: 'no usable answer of a model' }; };
  let found = new Map<number, Triage | NoTriage>(), why = 'its call gave no answer for it';
  try {
    const child = run(process.execPath, [CHILD, repo], { encoding: 'utf8', timeout: 2 * callMs(tickets.length) + 60_000, killSignal: 'SIGKILL', maxBuffer: 1 << 20, windowsHide: true });
    child.child.stdin?.end(JSON.stringify(tickets));
    found = new Map(JSON.parse((await child).stdout) as [number, Triage | NoTriage][]);
  } catch (e) { why = String((e as { stderr?: unknown }).stderr ?? '').trim().split('\n').at(-1) || message(e); }
  return new Map(tickets.map(({ id }) => { const one = found.get(id) ?? { problem: why }; return [id, 'problem' in one ? none(id, one.problem) : one]; }));
}

// The labels found gives a ticket that has labels: a risk label where it has none, a priority label where it has none.
export const missingLabels = (home: string, labels: { name: string }[], found: Pick<Triage, 'risk' | 'priority'>): string[] => {
  const prefix = labelsOf(home).risk;
  return [...(labelRisk(labels.map((l) => l.name), [prefix]) === null ? [`${prefix}:${found.risk}`] : []), ...(priority(labels) === null ? [`cl:p${found.priority}`] : [])];
};
// The repositories whose labels this process read, and the labels it knows there.
const made = { labelled: new Set<string>(), readyLabelled: new Set<string>() };
// Sets those labels on issue n of home as it is now, so a label someone set meanwhile stands; gives the ones it set.
export function setMissing(home: string, n: number, found: Pick<Triage, 'risk' | 'priority'>): string[] {
  const names = missingLabels(home, trackerOf(home).read(home, n, false).labels, found);
  if (names.some((name) => name.startsWith('cl:p'))) createLabels(home, PRIORITIES, made);
  for (const name of names) addLabel(home, n, 'issue', name);
  return names;
}
