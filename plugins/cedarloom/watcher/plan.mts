// Plan issues (docs/plugins/questions.md#plan-issues): an automated backlog, maintain or kaizen run files at most one issue for the owner, a numbered
// checklist of its proposals; the owner accepts items, and `accept`, a script with no model, files only those as ordinary issues.
// Usage: node watcher/plan.mts accept <owner/repo> <number> [--ready <label>]
// Exit 0 ok, 1 refused or failed, 2 usage error.
import { execFileSync } from 'node:child_process';
import { realpathSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { program } from '../core/git.mts';
import { agentPost, byAgent } from './thread.mjs';
import { trusts, writers } from './precheck.mjs';
import type { RepositoryProvider } from '../providers/repository/contract.mts';
import { github, standalone } from '../providers/repository/github.mts';
import { resolveConfig } from '../core/config.mts';
import { ready } from '../skills/workflow/text.mts';
import { FROM_BACKLOG, FROM_IMPROVE, FROM_MAINTAIN, NEEDS_OWNER, PLAN, PLAN_TITLE } from './watch.mts';

// The owner's label that accepts a plan; the guard refuses a session that sets it (hooks/github-guard).
export const PLAN_ACCEPTED = 'cl:plan-accepted';
const PREFIX = PLAN_TITLE;
const SOURCES = [FROM_BACKLOG, FROM_MAINTAIN, FROM_IMPROVE];
// GitHub takes an issue body of at most 65,536 characters; an item that would pass this waits for a later plan.
const MAX_BODY = 60_000;
const MAX_TITLE = 200;
const MAX_FIELD = 500;
const MAX_ITEM_BODY = 6_000;
// A PLAN_ACCEPTED label added within this many milliseconds of the plan's creation came with it.
const FILED_WITH = 60_000;
// Each item's data, hidden in the body as JSON: < and > escaped, so no text closes the comment, and U+2028 and U+2029, so it stays one line.
const DATA = /^<!-- cl-plan-item (\{.*\}) -->$/;
const TICK = /^- \[([ xX])\] (\d+)\. /;
// An owner's answer: `accept 1,3` or `accept all`, alone on a line.
const ANSWER = /^[ \t]*accept[ \t]+(all|\d+(?:[ \t]*,[ \t]*\d+)*)[ \t]*$/gim;

// A path on this machine: a home folder by name, ~/ or $HOME, a temporary, mounted or volume folder, or a Windows drive or user path.
const LOCAL_PATH = /(?:^|[^\w.-])(?:~\/|\$\{?HOME\b|\/(?:Users|home|root|private|var|tmp|mnt|opt|media|Volumes)\/|[A-Za-z]:\\|\\Users\\)/;
// A mention of a login outside code, which would notify that account.
const MENTION = /(?:^|[^\w`@./-])@[A-Za-z0-9][A-Za-z0-9-]*/;
// Text without its fenced blocks and code spans.
const prose = (text: string) => text.replace(/^(`{3,}|~{3,})[^]*?^\1/gm, ' ').replace(/`[^`\n]*`/g, ' ');

// Whether text names slug as a whole slug, not as part of a longer one.
export const names = (text: string, slug: string) => new RegExp(`(?<![\\w-])${slug.replace(/[^\w-]/g, '\\$&')}(?![\\w-])`, 'i').test(text);

// Why text may not go into a public issue, or null: it names a local path, mentions a login outside code
// or names one of hidden, the names of the owner's other repositories and owners.
export function publicProblem(text: string, hidden: string[]): string | null {
  if (LOCAL_PATH.test(text)) return 'names a local path';
  if (MENTION.test(prose(text))) return 'mentions a login';
  const named = hidden.find((h) => names(text, h));
  return named ? `names ${named}` : null;
}

export type Gh = (args: string[], input?: string) => string;
// key: what marks the proposal as the same in a later run (filePlan).
export type Item = { key: string; title: string; why: string; impact: string; evidence: string; removal: boolean; body: string };
// n: its number in the plan; at: when a run added it; issue: the issue it became.
type Stored = Item & { n: number; at: string; issue?: number };
type Listed = { number: number; state: string; title: string; body: string; url: string; labels: { name: string }[] };

const line = (s: string) => s.replace(/\s+/g, ' ').trim();
const data = (item: Stored) => `<!-- cl-plan-item ${JSON.stringify(item).replace(/[<>\u2028\u2029]/g, (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, '0')}`)} -->`;
// Every line terminator a regular expression's ^ knows, as \n.
const lf = (text: string) => text.replace(/\r\n?|\u2028|\u2029/g, '\n');

// The checks an item passes before it goes into a public issue: one-line fields within their sizes, and a body.
export function checkItem(item: Item, at: string): Item {
  for (const field of ['key', 'title', 'why', 'impact', 'evidence'] as const) {
    if (typeof item[field] !== 'string' || !line(item[field]) || line(item[field]).length > (field === 'title' ? MAX_TITLE : MAX_FIELD)) throw new Error(`${at}: ${field} must be one line of 1 to ${field === 'title' ? MAX_TITLE : MAX_FIELD} characters`);
  }
  if (typeof item.removal !== 'boolean') throw new Error(`${at}: removal must be true or false`);
  if (typeof item.body !== 'string' || !item.body.trim() || item.body.length > MAX_ITEM_BODY) throw new Error(`${at}: body must be the issue body, 1 to ${MAX_ITEM_BODY} characters`);
  return { key: line(item.key), title: line(item.title), why: line(item.why), impact: line(item.impact), evidence: line(item.evidence), removal: item.removal, body: lf(item.body).trim() };
}

// The items a plan body holds, in order, each with whether it is ticked, and why the body does not hold them all: a data line that
// does not parse, or numbers of checkbox lines and data lines that differ, as after a hand edit.
function parse(body: string) {
  const lines = lf(body).split('\n');
  const ticks = lines.flatMap((l) => { const m = TICK.exec(l); return m ? [{ n: Number(m[2]), ticked: m[1] !== ' ' }] : []; });
  const list: Stored[] = [];
  let broken = 0;
  for (const l of lines) {
    const m = DATA.exec(l);
    if (m) try { list.push(JSON.parse(m[1]!) as Stored); } catch { broken++; }
  }
  const numbers = (ns: number[]) => [...ns].sort((a, b) => a - b).join(',');
  const problem = broken ? `${broken} item data lines do not parse` : numbers(ticks.map((t) => t.n)) !== numbers(list.map((i) => i.n)) ? `its checkbox items ${numbers(ticks.map((t) => t.n))} differ from its data items ${numbers(list.map((i) => i.n))}` : null;
  return { list: list.map((i) => ({ ...i, ticked: ticks.some((t) => t.n === i.n && t.ticked) })), problem };
}
// The items of a plan body that parse.
export const items = (body: string) => parse(body).list;
// All items of plan n of repo, or an error naming why the body does not hold them all.
function whole(repo: string, n: number, body: string) {
  const { list, problem } = parse(body);
  if (problem) throw new Error(`${repo}#${n}: ${problem}; restore the plan's body from its history on GitHub`);
  return list;
}

// A plan body: what to do, then per item its checkbox line, its why, impact and evidence, the issue it would become and its data.
export function planBody(list: (Stored & { ticked?: boolean })[]): string {
  const head = [
    `Proposals of automated runs. Nothing changed yet, and nothing is filed for an item until you accept it.`,
    '',
    `To accept: tick the items you accept, or comment \`accept 1,3\` or \`accept all\`; then add the label \`${PLAN_ACCEPTED}\`. The watcher (or \`node watcher/plan.mts accept\`) then files each accepted item as its own issue and closes this plan as completed; the other items are dropped and not proposed again. To drop them all, close this issue.`,
    '',
    `An item marked removal closes issues or drops Done when items: its issue still needs your \`cl:removal-ok\` on each issue it removes.`,
  ];
  const shown = list.map((i) => [
    `- [${i.ticked ? 'x' : ' '}] ${i.n}. **${i.title}**${i.removal ? ' (removal)' : ''}${i.issue ? ` (filed as #${i.issue})` : ''}`,
    `  - Why: ${i.why}`,
    `  - Impact: ${i.impact}`,
    `  - Evidence: ${i.evidence}`,
    '',
    '  <details><summary>The issue it becomes</summary>',
    '',
    ...i.body.split('\n').map((l) => (l ? `  ${l}` : '')),
    '',
    '  </details>',
    '',
    data({ key: i.key, title: i.title, why: i.why, impact: i.impact, evidence: i.evidence, removal: i.removal, body: i.body, n: i.n, at: i.at, ...(i.issue ? { issue: i.issue } : {}) }),
  ].join('\n'));
  return agentPost([...head, '', ...shown].join('\n'));
}

// The plans of source in repo, open or closed, newest first. Only a person with triage access labels an issue.
export const plans = (repo: string, source: string, gh: Gh) => (JSON.parse(gh(['issue', 'list', '-R', repo, '--label', source, '--state', 'all', '--limit', '1000', '--json', 'number,state,title,body,url,labels'])) as Listed[]).filter((p) => p.title.startsWith(PREFIX));
const isOpen = (p: Listed) => p.state.toLowerCase() === 'open';
const hasAccepted = (p: Pick<Listed, 'labels'>) => p.labels.some((l) => l.name.toLowerCase() === PLAN_ACCEPTED);

// Files the run's items as one plan issue of source in repo, labelled source and NEEDS_OWNER, titled `Plan: <kind> <date>`; or, while a
// plan of source is open and not yet accepted, adds them to it, says so in a comment and labels it NEEDS_OWNER again. An item is
// skipped while an open plan of source holds its key, once a closed plan dropped it, so a dropped item stays dropped, and while the
// issue an accepted one became is open. No new item files nothing. With apply false, a dry run of gh reads.
export function filePlan({ repo, kind, source, list, gh, now, apply }: { repo: string; kind: string; source: string; list: Item[]; gh: Gh; now: Date; apply: boolean }) {
  const found = plans(repo, source, gh);
  // Whether issue n of repo is open; a deleted one is not.
  const issueOpen = (n: number) => {
    try { return (JSON.parse(gh(['issue', 'view', String(n), '-R', repo, '--json', 'state'])) as { state: string }).state.toLowerCase() === 'open'; } catch (e) {
      if (/Could not resolve to an issue/i.test(String((e as { stderr?: string }).stderr ?? (e as Error).message))) return false;
      throw e;
    }
  };
  const known = new Set<string>();
  // The newest issue each key of a closed plan became.
  const filed = new Map<string, number>();
  for (const p of found) for (const i of items(p.body)) {
    if (isOpen(p) || !i.issue) known.add(i.key);
    else if (!filed.has(i.key)) filed.set(i.key, i.issue);
  }
  const skipped: { title: string; why: string }[] = [];
  const fresh = list.filter((i) => {
    const issue = filed.get(i.key);
    const why = known.has(i.key) ? 'an open plan holds it, or a closed one dropped it'
      : issue && issueOpen(issue) ? `it was accepted as #${issue}, which is open`
      : null;
    if (why) { skipped.push({ title: i.title, why }); return false; }
    known.add(i.key);
    return true;
  });
  const open = found.find((p) => isOpen(p) && !hasAccepted(p));
  const kept = open ? whole(repo, open.number, open.body) : [];
  // shortcut: an item's time is this machine's clock, which an accept answer's GitHub time is compared with; NTP keeps them seconds
  // apart. Take the time of the run's comment on GitHub once a skewed clock drops or takes an item.
  const at = now.toISOString(), date = at.slice(0, 10);
  let next = Math.max(0, ...kept.map((i) => i.n)) + 1;
  const added: Stored[] = [];
  for (const i of fresh) {
    if (planBody([...kept, ...added, { ...i, n: next, at }]).length > MAX_BODY) { skipped.push({ title: i.title, why: 'the plan is full: it waits for the next plan' }); continue; }
    added.push({ ...i, n: next++, at });
  }
  if (!added.length) return { plan: open?.url ?? null, added: [], skipped };
  const body = planBody([...kept, ...added]);
  const numbers = added.map((i) => i.n).join(', ');
  if (!apply) return { dryRun: true, plan: open?.url ?? `a new issue titled ${PREFIX}${kind} ${date}`, added: added.map((i) => ({ n: i.n, title: i.title })), skipped, body };
  if (open) {
    gh(['issue', 'edit', String(open.number), '-R', repo, '--body-file', '-'], body);
    gh(['issue', 'edit', String(open.number), '-R', repo, '--add-label', NEEDS_OWNER]);
    gh(['issue', 'comment', String(open.number), '-R', repo, '--body-file', '-'], agentPost(`The ${kind} run of ${date} added items ${numbers}.`));
    return { plan: open.url, added: added.map((i) => ({ n: i.n, title: i.title })), skipped };
  }
  const url = gh(['issue', 'create', '-R', repo, '--title', `${PREFIX}${kind} ${date}`, '--label', source, '--label', NEEDS_OWNER, '--body-file', '-'], body).trim();
  return { plan: url, added: added.map((i) => ({ n: i.n, title: i.title })), skipped };
}

// The issue an accepted item becomes: its body, the plan it came from and, for a removal, the consent it still needs. No agent line:
// the owner accepted it, so it counts as the owner's text, and the ready check refuses an HTML comment.
const issueBody = (repo: string, plan: number, i: Stored) => [
  i.body,
  '',
  ...(i.removal ? [`Removal: each issue this closes, or whose Done when items it drops, needs the owner's \`cl:removal-ok\` first.`, ''] : []),
  `From item ${i.n} of the plan ${repo}#${plan}, which the owner accepted.`,
].join('\n');

// Runs an accepted plan: plan n of repo must be open and carry a source label and PLAN_ACCEPTED. The label counts when added last by a
// login with write access or of trustedAuthors, after the plan was filed, and the body holds all its items; else the plan gets one
// comment saying why and loses the label, so the owner fixes it and adds the label again. Its accepted items are the ticked ones and those an `accept` answer of a
// trusted author (watcher/precheck.mjs), no agent's text, names among the items it was posted after. Each becomes an ordinary issue,
// labelled readyLabel when given and its body passes the ready check, else cl:plan; the plan records its number at once, so a rerun
// files none twice. Then the plan closes as completed, with a comment naming what was filed and what was dropped.
export function acceptPlan({ repo, n, gh, repository = github(gh), readyLabel, trustedAuthors = [] }: { repo: string; n: number; gh: Gh; repository?: RepositoryProvider; readyLabel: string | null; trustedAuthors?: string[] }) {
  const plan = JSON.parse(gh(['issue', 'view', String(n), '-R', repo, '--json', 'state,title,body,labels,createdAt'])) as { state: string; title: string; body: string; labels: { name: string }[]; createdAt: string };
  const labels = plan.labels.map((l) => l.name.toLowerCase());
  if (plan.state.toLowerCase() !== 'open' || !plan.title.startsWith(PREFIX) || !SOURCES.some((s) => labels.includes(s))) throw new Error(`${repo}#${n} is no open plan: its title starts with ${JSON.stringify(PREFIX)} and it carries ${SOURCES.join(' or ')}`);
  if (!labels.includes(PLAN_ACCEPTED)) throw new Error(`${repo}#${n} has no ${PLAN_ACCEPTED} label: the owner accepts a plan by adding it`);
  const writes = writers((login) => repository.permission(repo, login));
  const json = <T,>(args: string[]) => gh(args).split('\n').filter(Boolean).map((l) => JSON.parse(l) as T);
  // A person with triage access can label an issue, but only write access marks work ready (watcher ready issues). A label added as
  // the plan was filed (the guard does not read a new issue's labels from gh api --input) is no owner's acceptance.
  const event = json<{ label: string; login: string; at: string }>(['api', `repos/${repo}/issues/${n}/events`, '--paginate', '--jq', '.[] | select(.event == "labeled") | {label: .label.name, login: .actor.login, at: .created_at}']).findLast((e) => e.label.toLowerCase() === PLAN_ACCEPTED);
  const refused = !event || !(trustedAuthors.includes(event.login) || writes(event.login)) ? `${PLAN_ACCEPTED} was added by ${event?.login ?? 'nobody known'}, who has no write access`
    : Date.parse(event.at) - Date.parse(plan.createdAt) < FILED_WITH ? `${PLAN_ACCEPTED} was added as the plan was filed`
    : parse(plan.body).problem;
  if (refused) {
    // The label first: if its removal fails, the next poll posts no second comment.
    gh(['issue', 'edit', String(n), '-R', repo, '--remove-label', PLAN_ACCEPTED]);
    gh(['issue', 'comment', String(n), '-R', repo, '--body-file', '-'], agentPost(`Not run: ${refused}. Fix it, restoring the body from its history if it was edited, and add \`${PLAN_ACCEPTED}\` again.`));
    return { plan: n, refused };
  }
  const { list } = parse(plan.body);
  const trusted = trusts({ trustedAuthors }, writes);
  const comments = json<{ user: { login: string }; author_association: string; body: string; created_at: string }>(['api', `repos/${repo}/issues/${n}/comments`, '--paginate', '--jq', '.[] | {user: {login: .user.login}, author_association, body, created_at}']).filter((c) => !byAgent(c.body) && trusted(c));
  // An answer names only the items that existed when it was posted, so `accept all` takes none a later run added.
  const named = new Set(comments.flatMap((c) => [...lf(c.body).matchAll(ANSWER)].flatMap((m) => {
    const known = list.filter((i) => Date.parse(i.at) <= Date.parse(c.created_at)).map((i) => i.n);
    return m[1]!.toLowerCase() === 'all' ? known : m[1]!.split(',').map((s) => Number(s.trim())).filter((k) => known.includes(k));
  })));
  const accepted = list.filter((i) => i.ticked || named.has(i.n));
  for (const i of accepted) {
    if (i.issue) continue;
    const body = issueBody(repo, n, i);
    const label = readyLabel && !ready(body).length ? readyLabel : PLAN;
    const url = gh(['issue', 'create', '-R', repo, '--title', i.title, '--label', label, '--body-file', '-'], body).trim();
    i.issue = Number(url.split('/').at(-1));
    gh(['issue', 'edit', String(n), '-R', repo, '--body-file', '-'], planBody(list));
  }
  const dropped = list.filter((i) => !accepted.includes(i));
  const said = [
    accepted.length ? `Filed: ${accepted.map((i) => `item ${i.n} as #${i.issue}`).join(', ')}.` : 'No item was accepted: nothing was filed.',
    ...(dropped.length ? [`Dropped: items ${dropped.map((i) => i.n).join(', ')}.`] : []),
  ].join(' ');
  gh(['issue', 'close', String(n), '-R', repo, '--reason', 'completed', '--comment', agentPost(said)]);
  return { plan: n, filed: accepted.map((i) => ({ n: i.n, issue: i.issue! })), dropped: dropped.map((i) => i.n) };
}

// The open plans of repo that carry PLAN_ACCEPTED.
export const acceptedPlans = (repo: string, gh: Gh) => (JSON.parse(gh(['issue', 'list', '-R', repo, '--label', PLAN_ACCEPTED, '--state', 'open', '--limit', '100', '--json', 'number,title,labels'])) as { number: number; title: string; labels: { name: string }[] }[]).filter((p) => p.title.startsWith(PREFIX) && p.labels.some((l) => SOURCES.includes(l.name.toLowerCase()))).map((p) => p.number);

// gh as an absolute program of PATH, with text on stdin.
export function ghCli(): Gh {
  const path = program('gh');
  if (!path) throw new Error('gh is in no absolute folder of PATH');
  return (args, input) => execFileSync(path, args, { input: input ?? '', encoding: 'utf8', maxBuffer: 64 << 20, timeout: 120_000, killSignal: 'SIGKILL', windowsHide: true });
}

const isMain = () => { try { return realpathSync(process.argv[1] ?? '') === realpathSync(fileURLToPath(import.meta.url)); } catch { return false; } };
if (isMain()) {
  const usage = 'usage: node watcher/plan.mts accept <owner/repo> <number> [--ready <label>]';
  try {
    const { values, positionals: [command, repo, number] } = parseArgs({ allowPositionals: true, options: { ready: { type: 'string' } } });
    if (command !== 'accept' || !repo || !/^[\w-]+\/[\w.-]+$/.test(repo) || !/^[1-9]\d*$/.test(number ?? '')) { console.error(usage); process.exit(2); }
    // The trustedAuthors of the user and local config: the watcher adds the project config's from the default branch.
    const result = acceptPlan({ repo, n: Number(number), gh: ghCli(), repository: github(standalone()), readyLabel: values.ready ?? null, trustedAuthors: resolveConfig({ project: null, repo }).trustedAuthors });
    console.log(JSON.stringify(result, null, 2));
    if ('refused' in result) process.exitCode = 1;
  } catch (e) {
    console.error(`plan: ${(e as Error).message.split('\n')[0]}`);
    process.exitCode = 1;
  }
}
