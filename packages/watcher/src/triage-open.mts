// The triage of a repository's open tickets (docs/watcher/scheduled.md#triage-run): each one without a risk or a priority label gets it, in the flow
// builtin/triage and by `cedarloom triage`. A script lists the tickets, so no model runs where none lacks a label. It suggests only: it asks
// nothing, changes no text, starts no work and replaces no label. A ticket too thin to build from gets no label and is listed.
// Usage: node triage-open.mts [<owner/repo>] [--dry-run | --last] [--json]
import { mkdirSync, realpathSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { originRepo } from '@cedarloom/config/config';
import { labelRisk } from '@cedarloom/config/flow';
import { REPO_NAME } from '@cedarloom/contracts/names';
import type { ListedIssue } from '@cedarloom/contracts/tracker';
import { escaped, printableJson } from '@cedarloom/shared/child';
import { report } from '@cedarloom/shared/failure';
import { help } from '@cedarloom/shared/help';
import { belowHigh } from '@cedarloom/shared/ranks';
import { sameRepo } from '@cedarloom/shared/repository';
import { type Config, DIR, edited, labelsOf, message, readJson, repoConfig, sameLabel, trackerOf, trackersOf, writeJson } from './common.mts';
import { appBotOf } from './issue-trust.mts';
import { priority } from './ready.mts';
import { MAX_CALL_TICKETS } from './triage.mts';
import { askTriage, missingLabels, setMissing, ticketOf } from './triage-tickets.mts';

// A ticket as the triage left it: labels, those it set; reason and value, why its class and its priority; missing, what its text leaves open,
// where it is too thin; problem, why it got no triage. updatedAt: as listed before the triage.
export type Triaged = { repo: string; number: number; title: string; url: string; updatedAt: string; labels: string[]; reason: string | null; value: string | null; missing: string[]; problem: string | null };
// A repository's last triage: run, its flow run, null by hand; the tickets it labelled or could not, and those too thin, also from earlier ones.
export type LastTriage = { repo: string; at: string; run: string | null; tickets: Triaged[] };

const LAST = join(DIR, 'triage.json');
const read = () => readJson<Record<string, LastTriage>>(LAST, {});
export const lastTriage = (repo: string): LastTriage | null => read()[repo.toLowerCase()] ?? null;
const same = (t: Triaged, home: string, n: number) => t.number === n && sameRepo(t.repo, home);
// What a ticket too thin at its last triage leaves open still, empty for any other: nothing changed on it since.
export const thinStill = (last: Triaged[], home: string, i: ListedIssue): string[] => last.find((t) => same(t, home, i.number) && t.updatedAt === i.updatedAt)?.missing ?? [];

// The open tickets of home that lack a risk or a priority label: no plan and no question to the owner, which nothing builds.
function lacking(home: string): ListedIssue[] {
  const names = labelsOf(home);
  return trackerOf(home).list(home, { state: 'open', limit: 1000 }).filter((i) =>
    (labelRisk(i.labels.map((l) => l.name), [names.risk]) === null || priority(i.labels) === null)
    && !i.labels.some((l) => sameLabel(l.name, names.plan) || sameLabel(l.name, names.decision)));
}

// One round for repo and the outside trackers whose issues build there: the triage of up to MAX_CALL_TICKETS tickets of one tracker, in one call, or
// two where the text of some does not count: those are judged apart, so their text cannot sway the triage of a trusted
// ticket, and get at least high and at most cl:p2. Gives the tickets, none where nothing is left. A round of a run is in LAST
// before the next begins; one by hand gives the tickets of its earlier rounds (done). dryRun: sets and records nothing. appBot: the App bot's login; while it is
// unread, a run waits with a ticket a bot wrote or edited, and one by hand counts it as untrusted.
export async function triageOpen(repo: string, cfg: Pick<Config, 'trustedAuthors' | 'providers'>, { run = null, done = [], dryRun = false, appBot }: { run?: string | null; done?: Triaged[]; dryRun?: boolean; appBot?: string | null | undefined }): Promise<Triaged[]> {
  const last = lastTriage(repo), before = last?.tickets ?? [];
  const now = run !== null && last?.run === run ? before : done;
  const out: Triaged[] = [];
  const carried: Triaged[] = [];
  for (const home of [repo, ...trackersOf(repo).map(([tracker]) => tracker)]) {
    const open = lacking(home);
    carried.push(...before.filter((t) => open.some((i) => same(t, home, i.number) && thinStill(before, home, i).length)));
    if (out.length) continue;
    const next = open.filter((i) => !now.some((t) => same(t, home, i.number)) && !thinStill(before, home, i).length).slice(0, MAX_CALL_TICKETS);
    const tickets = next.map((i) => ({ i, ...ticketOf(repo, home, i.number, cfg, appBot) }));
    if (run !== null && tickets.some((t) => t.waits)) throw new Error('a bot wrote or edited a ticket, and the GitHub App bot login was not read');
    for (const trusted of [true, false]) {
      const group = tickets.filter((t) => t.trusted === trusted);
      if (!group.length) continue;
      const found = await askTriage(repo, home, group.map(({ i, text }) => ({ id: i.number, text })));
      for (const { i, item } of group) {
        const one = found.get(i.number)!, base = { repo: home, number: i.number, title: i.title, url: i.url, updatedAt: i.updatedAt, labels: [], reason: null, value: null, missing: [], problem: null };
        if ('problem' in one) { out.push({ ...base, problem: one.problem }); continue; }
        const said = { ...base, reason: one.reason, value: one.value, missing: one.missing };
        if (!one.enough) { out.push(said); continue; }
        const capped = trusted ? one : { risk: belowHigh(one.risk) ? 'high' as const : one.risk, priority: Math.max(one.priority, 2) };
        out.push({ ...said, labels: dryRun ? missingLabels(home, item.labels, capped) : setMissing(home, i.number, capped) });
      }
    }
  }
  if (!dryRun && (out.length || last?.run !== run || run === null)) {
    mkdirSync(DIR, { recursive: true, mode: 0o700 });
    const tickets = [...now, ...out, ...carried.filter((t) => ![...now, ...out].some((o) => same(o, t.repo, t.number)))];
    edited(LAST, () => writeJson(LAST, { ...read(), [repo.toLowerCase()]: { repo, at: new Date().toISOString(), run, tickets } satisfies LastTriage }));
  }
  return out;
}

const lineOf = (t: Triaged) => `${t.repo}#${t.number} ${t.problem !== null ? `no triage: ${t.problem}` : t.missing.length ? `too thin: ${t.missing.join(' ')}` : `${t.labels.join(', ') || 'no label missing any more'}: ${[t.reason, t.value].filter(Boolean).join(' ')}`}`;

class BadInput extends Error {}
const USAGE = 'usage: triage-open.mts [<owner/repo>] [--dry-run | --last] [--json]';
async function main(argv: string[]) {
  const { values, positionals } = parseArgs({ args: argv, allowPositionals: true, options: { 'dry-run': { type: 'boolean' }, last: { type: 'boolean' }, json: { type: 'boolean' } } });
  const repo = positionals[0] ?? originRepo('.');
  if (positionals.length > 1 || (values['dry-run'] && values.last) || (positionals[0] !== undefined && !REPO_NAME.test(positionals[0]))) throw new BadInput(USAGE);
  if (!repo) throw new BadInput('no repository found here; name one as <owner/repo>');
  const print = (tickets: Triaged[], whole: unknown) => { if (values.json) console.log(printableJson(whole, 2)); else for (const line of tickets.length ? tickets.map(lineOf) : ['No open ticket lacks a risk or priority label.']) console.log(escaped(line)); };
  if (values.last) {
    const last = lastTriage(repo);
    if (!values.json && last === null) console.log(`${repo}: no triage ran yet.`);
    else print(last?.tickets ?? [], last);
    return;
  }
  const cfg = repoConfig(repo)?.cfg;
  if (!cfg) throw new Error(`${repo}: its default branch was not read`);
  const dryRun = values['dry-run'] === true, tickets: Triaged[] = [], appBot = appBotOf(cfg);
  for (let round; (round = await triageOpen(repo, cfg, { done: tickets, dryRun, appBot })).length;) tickets.push(...round);
  print(tickets, { repo, dryRun, tickets });
}

const isMain = () => { try { return realpathSync(process.argv[1] ?? '') === realpathSync(fileURLToPath(import.meta.url)); } catch { return false; } };
if (isMain() && !help(import.meta.url, process.argv.slice(2))) {
  try { await main(process.argv.slice(2)); } catch (e) {
    const wrongArguments = e instanceof BadInput || (e as { code?: string }).code?.startsWith('ERR_PARSE_ARGS') === true;
    report(e, wrongArguments);
    console.error(escaped(message(e)));
    process.exitCode = wrongArguments ? 2 : 1;
  }
}
