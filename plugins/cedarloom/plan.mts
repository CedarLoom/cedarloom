// Plan issues (docs/plugins.md#plan-issues): an automated backlog or kaizen run files at most one issue for the owner, a numbered
// checklist of its proposals; the owner accepts items, and `accept`, a script with no model, files only those as ordinary issues.
// Usage: node plan.mts accept <owner/repo> <number> [--ready <label>]
// Exit 0 ok, 1 refused or failed, 2 usage error.
import { execFileSync } from 'node:child_process';
import { realpathSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { program } from './hooks/git-program.mts';
import { agentPost, byAgent } from './pipeline/thread.mjs';
import { trusts, writers } from './pipeline/precheck.mjs';
import { ready } from './skills/workflow/text.mts';
import { PLAN } from './watcher/analyze.mts';
import { FROM_BACKLOG, FROM_IMPROVE, NEEDS_OWNER } from './watcher/watch.mts';

// The owner's label that accepts a plan; the guard refuses a session that sets it (hooks/github-guard).
export const PLAN_ACCEPTED = 'cl:plan-accepted';
const PREFIX = 'Plan: ';
const SOURCES = [FROM_BACKLOG, FROM_IMPROVE];
// GitHub takes an issue body of at most 65,536 characters; an item that would pass this waits for a later plan.
const MAX_BODY = 60_000;
const MAX_TITLE = 200;
const MAX_FIELD = 500;
const MAX_ITEM_BODY = 6_000;
// Each item's data, hidden in the body as JSON: < and > escaped, so no text closes the comment.
const DATA = /^<!-- cl-plan-item (\{.*\}) -->$/gm;
const TICK = /^- \[([ xX])\] (\d+)\. /gm;
// An owner's answer: `accept 1,3` or `accept all`, alone on a line.
const ANSWER = /^[ \t]*accept[ \t]+(all|\d+(?:[ \t]*,[ \t]*\d+)*)[ \t]*$/gim;

export type Gh = (args: string[], input?: string) => string;
// key: what marks the proposal as the same in a later run, so an item any plan of its source held is never proposed again.
export type Item = { key: string; title: string; why: string; impact: string; evidence: string; removal: boolean; body: string };
type Stored = Item & { n: number; issue?: number };
type Listed = { number: number; state: string; title: string; body: string; url: string };

const line = (s: string) => s.replace(/\s+/g, ' ').trim();
const data = (item: Stored) => `<!-- cl-plan-item ${JSON.stringify(item).replace(/</g, '\\u003c').replace(/>/g, '\\u003e')} -->`;

// The checks an item passes before it goes into a public issue: one-line fields within their sizes, and a body.
export function checkItem(item: Item, at: string): Item {
  for (const field of ['key', 'title', 'why', 'impact', 'evidence'] as const) {
    if (typeof item[field] !== 'string' || !line(item[field]) || line(item[field]).length > (field === 'title' ? MAX_TITLE : MAX_FIELD)) throw new Error(`${at}: ${field} must be one line of 1 to ${field === 'title' ? MAX_TITLE : MAX_FIELD} characters`);
  }
  if (typeof item.removal !== 'boolean') throw new Error(`${at}: removal must be true or false`);
  if (typeof item.body !== 'string' || !item.body.trim() || item.body.length > MAX_ITEM_BODY) throw new Error(`${at}: body must be the issue body, 1 to ${MAX_ITEM_BODY} characters`);
  return { key: line(item.key), title: line(item.title), why: line(item.why), impact: line(item.impact), evidence: line(item.evidence), removal: item.removal, body: item.body.trim() };
}

// The items a plan body holds, in order, each with whether it is ticked.
// A data line that does not parse, as after a hand edit, is left out.
export function items(body: string): (Stored & { ticked: boolean })[] {
  const ticked = new Set([...body.matchAll(TICK)].filter((m) => m[1] !== ' ').map((m) => Number(m[2])));
  return [...body.matchAll(DATA)].flatMap((m) => { try { return [JSON.parse(m[1]!) as Stored]; } catch { return []; } }).map((i) => ({ ...i, ticked: ticked.has(i.n) }));
}

// A plan body: what to do, then per item its checkbox line, its why, impact and evidence, the issue it would become and its data.
export function planBody(list: (Stored & { ticked?: boolean })[]): string {
  const head = [
    `Proposals of automated runs. Nothing changed yet, and nothing is filed for an item until you accept it.`,
    '',
    `To accept: tick the items you accept, or comment \`accept 1,3\` or \`accept all\`; then add the label \`${PLAN_ACCEPTED}\`. The watcher (or \`node plan.mts accept\`) then files each accepted item as its own issue and closes this plan as completed; the other items are dropped and never proposed again. To drop them all, close this issue.`,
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
    data({ key: i.key, title: i.title, why: i.why, impact: i.impact, evidence: i.evidence, removal: i.removal, body: i.body, n: i.n, ...(i.issue ? { issue: i.issue } : {}) }),
  ].join('\n'));
  return agentPost([...head, '', ...shown].join('\n'));
}

// The plans of source in repo, open or closed, newest first. Only a person with triage access labels an issue.
export const plans = (repo: string, source: string, gh: Gh) => (JSON.parse(gh(['issue', 'list', '-R', repo, '--label', source, '--state', 'all', '--limit', '1000', '--json', 'number,state,title,body,url'])) as Listed[]).filter((p) => p.title.startsWith(PREFIX));

// Files the run's items as one plan issue of source in repo, labelled source and NEEDS_OWNER, titled `Plan: <kind> <date>`; or, while a
// plan of source is open, adds them to it, says so in a comment and labels it NEEDS_OWNER again. An item whose key a plan of source
// holds, open or closed, is skipped, so a dropped item stays dropped; no new item files nothing. With apply false, a dry run of gh reads.
export function filePlan({ repo, kind, source, list, gh, date, apply }: { repo: string; kind: string; source: string; list: Item[]; gh: Gh; date: string; apply: boolean }) {
  const found = plans(repo, source, gh);
  const known = new Set(found.flatMap((p) => items(p.body).map((i) => i.key)));
  const skipped: { title: string; why: string }[] = [];
  const fresh = list.filter((i) => {
    if (known.has(i.key)) { skipped.push({ title: i.title, why: 'an earlier plan holds it' }); return false; }
    known.add(i.key);
    return true;
  });
  const open = found.find((p) => p.state.toLowerCase() === 'open');
  const kept = open ? items(open.body) : [];
  let next = Math.max(0, ...kept.map((i) => i.n)) + 1;
  const added: Stored[] = [];
  for (const i of fresh) {
    if (planBody([...kept, ...added, { ...i, n: next }]).length > MAX_BODY) { skipped.push({ title: i.title, why: 'the plan is full: it waits for the next plan' }); continue; }
    added.push({ ...i, n: next++ });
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

// Runs an accepted plan: plan n of repo must be open, carry a source label and PLAN_ACCEPTED. Its accepted items are the ticked
// ones and those an `accept` answer of a trusted author names (pipeline/precheck.mjs), an agent's text left out. Each becomes an ordinary issue, labelled ready
// when ready is given and its body passes the ready check, else cl:plan; the plan records its number at once, so a rerun files none
// twice. Then the plan closes as completed, with a comment naming what was filed and what was dropped.
export function acceptPlan({ repo, n, gh, readyLabel, trustedAuthors = [] }: { repo: string; n: number; gh: Gh; readyLabel: string | null; trustedAuthors?: string[] }) {
  const plan = JSON.parse(gh(['issue', 'view', String(n), '-R', repo, '--json', 'state,title,body,labels'])) as { state: string; title: string; body: string; labels: { name: string }[] };
  const labels = plan.labels.map((l) => l.name.toLowerCase());
  if (plan.state.toLowerCase() !== 'open' || !plan.title.startsWith(PREFIX) || !SOURCES.some((s) => labels.includes(s))) throw new Error(`${repo}#${n} is no open plan: its title starts with ${JSON.stringify(PREFIX)} and it carries ${SOURCES.join(' or ')}`);
  if (!labels.includes(PLAN_ACCEPTED)) throw new Error(`${repo}#${n} has no ${PLAN_ACCEPTED} label: the owner accepts a plan by adding it`);
  const trusted = trusts({ trustedAuthors }, writers(repo, (_cmd, args) => gh(args)));
  const comments = (gh(['api', `repos/${repo}/issues/${n}/comments`, '--paginate', '--jq', '.[] | {user: {login: .user.login}, author_association, body}']).split('\n').filter(Boolean).map((l) => JSON.parse(l)) as { user: { login: string }; author_association: string; body: string }[]).filter((c) => !byAgent(c.body) && trusted(c));
  const answers = comments.flatMap((c) => [...c.body.matchAll(ANSWER)].map((m) => m[1]!.toLowerCase()));
  const list = items(plan.body);
  const named = new Set(answers.flatMap((a) => (a === 'all' ? list.map((i) => i.n) : a.split(',').map((s) => Number(s.trim())))));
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

const isMain = () => { try { return realpathSync(process.argv[1] ?? '') === realpathSync(fileURLToPath(import.meta.url)); } catch { return false; } };
if (isMain()) {
  const usage = 'usage: node plan.mts accept <owner/repo> <number> [--ready <label>]';
  try {
    const { values, positionals: [command, repo, number] } = parseArgs({ allowPositionals: true, options: { ready: { type: 'string' } } });
    if (command !== 'accept' || !repo || !/^[\w-]+\/[\w.-]+$/.test(repo) || !/^[1-9]\d*$/.test(number ?? '')) { console.error(usage); process.exit(2); }
    const path = program('gh');
    if (!path) throw new Error('gh is in no absolute folder of PATH');
    const gh: Gh = (args, input) => execFileSync(path, args, { input: input ?? '', encoding: 'utf8', maxBuffer: 64 << 20, timeout: 120_000 });
    console.log(JSON.stringify(acceptPlan({ repo, n: Number(number), gh, readyLabel: values.ready ?? null }), null, 2));
  } catch (e) {
    console.error(`plan: ${(e as Error).message.split('\n')[0]}`);
    process.exitCode = 1;
  }
}
