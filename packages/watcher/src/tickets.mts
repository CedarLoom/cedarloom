// The open tickets of repositories, each with where it stands and why (docs/watcher/start-order.md#where-each-ticket-stands): `cedarloom tickets`
// names the watched ones. It reads the issue provider, the open flow runs, the last triage and the plans asked for, calls no model and writes nothing.
// Usage: node tickets.mts [<owner/repo>...] [--state <state>]... [--json]
import { parseArgs } from 'node:util';
import { REPO_NAME } from '@cedarloom/contracts/names';
import type { ListedIssue } from '@cedarloom/contracts/tracker';
import { escaped, printableJson } from '@cedarloom/shared/child';
import { budget } from '@cedarloom/providers/registry';
import { report } from '@cedarloom/shared/failure';
import { help } from '@cedarloom/shared/help';
import { ready } from '@cedarloom/shared/issue-text';
import { sameRepo } from '@cedarloom/shared/repository';
import { fromOutside } from '@cedarloom/shared/thread';
import { TICKET_STATES, type TicketState } from '@cedarloom/shared/ticket-states';
import { labelRisk } from '@cedarloom/config/flow';
import { buildConfig, waitingPlan, wasAsked } from './approve-plans.mts';
import { type Config, key, labelsOf, logAt, message, namesOf, repositoryOf, sameLabel, trackerOf, trackersOf } from './common.mts';
import { OUTSIDE } from './issue-trust.mts';
import { awaitsYes, blockedBy, buildsOutside, priority, tier } from './ready.mts';
import { chainLinks } from './select/chains.mts';
import { holdingBlockers, LABEL_RUNS, takenIn } from './select/issue-reads.mts';
import { lastTriage, thinStill } from './triage-open.mts';

// risk: its risk label's class, null without one; held: it has the deferred label, whatever its state.
// repo: where the ticket is, the repository or an outside tracker whose issues build there; priority: its cl:p<number> label, null without one.
export type Ticket = { repo: string; number: number; title: string; url: string; priority: string | null; risk: ReturnType<typeof labelRisk>; held: boolean; state: TicketState; reasons: string[] };

// The state of issue i of home and why, the first that fits: what holds a ready issue goes first, in the order the watcher's pick asks (ready.mts pick).
// taken: an open flow run holds it; pulls: the open pull requests that build it; missing: what its last triage found open; waits: its text waits for
// the owner's yes, and no hold is on it, so a session label is that of the chain whose next run waits.
function placed(home: string, i: ListedIssue, { taken, pulls, missing, waits }: { taken: boolean; pulls: number[]; missing: string[]; waits: boolean }): Pick<Ticket, 'state' | 'reasons'> {
  const names = labelsOf(home), has = (name: string) => i.labels.some((l) => sameLabel(l.name, name));
  const working = [...(has(names.session) && !waits ? [`a worker holds it (${names.session})`] : taken ? ['a flow run holds it'] : []), ...pulls.map((n) => `pull request #${n} is open`)];
  if (working.length) return { state: 'working', reasons: working };
  const owner = [...(has(names.plan) ? [`it is a plan (${names.plan})`] : []), ...(has(names.decision) ? [`it is a question (${names.decision})`] : []), ...(has(names.needsHuman) ? [`it waits for the owner (${names.needsHuman})`] : []), ...(fromOutside(i.body) ? [OUTSIDE] : []), ...(waits ? [awaitsYes(names.planAccepted)] : [])];
  if (owner.length) return { state: 'owner', reasons: owner };
  if (has(names.deferred)) return { state: 'deferred', reasons: [`it is on hold (${names.deferred})`] };
  if (has(names.ready)) return { state: 'ready', reasons: holdingBlockers(home, i.number).map((b) => blockedBy([b])) };
  const refine = [...LABEL_RUNS.filter((role) => has(names[role])).map((role) => `it is marked ${names[role]}`), ...missing.map((m) => `too thin at its last triage: ${m}`), ...ready(i.body).map((p) => `ready check: ${p}`)];
  return refine.length ? { state: 'refine', reasons: refine } : { state: 'unmarked', reasons: [`only the ready label is missing (${names.ready})`] };
}

// The repositories of a repo's tickets: its own and the outside trackers whose issues build there.
const homesOf = (repo: string) => [repo, ...trackersOf(repo).map(([tracker]) => tracker)];
// The open tickets of repo and of its outside trackers, the oldest first in each, each placed as it is called: that can read its blockers.
// shortcut: the newest 1000 tickets and pull requests of each; page on once a repository keeps more open.
function openTickets(repo: string): (() => Ticket)[] {
  const triaged = lastTriage(repo)?.tickets ?? [];
  const pulls = repositoryOf(repo).pullRequests(repo, { state: 'open', limit: 1000, closes: true });
  // Read for a ticket whose owner was asked alone.
  let cfg: Config | undefined, links: ReturnType<typeof chainLinks> | undefined;
  const waits = (home: string, i: ListedIssue) => wasAsked(home, i.number) && typeof waitingPlan(home, i, cfg ??= buildConfig(repo), (links ??= chainLinks(repo)).get(key(home, i.number))) !== 'string';
  const closing = pulls.map((p) => ({ n: p.number, issues: p.closes ?? repositoryOf(repo).closingIssues(repo, p.number) }));
  return homesOf(repo).flatMap((home) => {
    const taken = takenIn(home);
    const building = (n: number) => (sameRepo(home, repo) ? closing.filter((c) => c.issues.some((i) => i.number === n && sameRepo(i.repo, repo))).map((c) => c.n)
      : pulls.filter((p) => !p.isCrossRepository && buildsOutside(home, n, p.headRefName)).map((p) => p.number));
    return trackerOf(home).list(home, { state: 'open', limit: 1000 }).sort((a, b) => a.number - b.number).map((i) => () => ({
      repo: home, number: i.number, title: i.title, url: i.url, priority: priority(i.labels),
      risk: labelRisk(i.labels.map((l) => l.name), [labelsOf(home).risk]) ?? null, held: i.labels.some((l) => sameLabel(l.name, labelsOf(home).deferred)),
      ...placed(home, i, { taken: taken.has(i.number), pulls: building(i.number), missing: thinStill(triaged, home, i), waits: waits(home, i) }),
    }));
  });
}

// Makes the reads of repos that are on GitHub for four of them at once, before each repository's turn, which meets a failed read again.
// shortcut: GitHub alone; the others read in their turns until their providers' calls go through one gate too.
function readAhead(repos: string[]) {
  const onGithub = (repo: string) => { try { return homesOf(repo).every((home) => Object.values(namesOf(home)).every((name) => name === 'github')); } catch { return false; } };
  const asks = repos.filter(onGithub).map((repo) => ({ repo, reads: () => { for (const placing of openTickets(repo)) try { placing(); } catch { /* read next, or met again */ } } }));
  // One repository alone has nothing to read beside.
  if (asks.length > 1) try { budget.ahead.read(asks); } catch { budget.ahead.clear(); }
}
// The repositories read ahead before their turns come: few, so an answer is still fresh in its turn.
const GROUP = 8;

// Its place by priority, as in the start order (ready.mts tier).
const tierOf = ({ priority: p }: Ticket) => tier({ labels: p === null ? [] : [{ name: p }] });
const linesOf = (t: Ticket) => [`${t.repo}#${t.number} ${t.priority ?? '-'} ${t.state}: ${t.title}`, ...t.reasons.map((r) => `  ${r}`)];

class BadInput extends Error {}
const USAGE = 'usage: tickets.mts [<owner/repo>...] [--state <state>]... [--json]';
function main(argv: string[]) {
  const { values, positionals: repos } = parseArgs({ args: argv, allowPositionals: true, options: { state: { type: 'string', multiple: true }, json: { type: 'boolean' } } });
  const states = values.state ?? [...TICKET_STATES];
  if (!repos.every((r) => REPO_NAME.test(r)) || !states.every((s) => (TICKET_STATES as readonly string[]).includes(s))) throw new BadInput(USAGE);
  // stdout holds the answer alone.
  logAt('info', (line) => console.error(line));
  const unread: string[] = [];
  const all = repos.flatMap((repo, i) => { if (i % GROUP === 0) readAhead(repos.slice(i, i + GROUP)); try { return openTickets(repo).map((placing) => placing()); } catch (e) { unread.push(`${repo}: tickets not read: ${message(e)}`); return []; } });
  if (unread.length && unread.length === repos.length) throw new Error(unread.join('; '));
  for (const line of unread) console.error(escaped(`warning: ${line}`));
  if (unread.length) process.exitCode = 1;
  const tickets = all.filter((t) => states.includes(t.state)).sort((a, b) => tierOf(a) - tierOf(b));
  if (values.json) console.log(printableJson({ tickets }, 2));
  else for (const line of tickets.length ? tickets.flatMap(linesOf) : [`No open ticket${values.state ? ` is ${states.join(' or ')}` : ''}.`]) console.log(escaped(line));
}

if (import.meta.main && !help(import.meta.url, process.argv.slice(2))) {
  try { main(process.argv.slice(2)); } catch (e) {
    const wrongArguments = e instanceof BadInput || (e as { code?: string }).code?.startsWith('ERR_PARSE_ARGS') === true;
    report(e, wrongArguments);
    console.error(message(e));
    process.exitCode = wrongArguments ? 2 : 1;
  }
}
