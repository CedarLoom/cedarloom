// Plan issues (docs/plugins/questions.md#plan-issues): an automated backlog, maintain or kaizen run files at most one issue for the owner, a numbered
// checklist of its proposals; the owner accepts items, and `accept`, a script with no model, files only those as ordinary issues.
// Usage: node plan.mts accept <owner/repo> <number> [--ready]
// Exit 0 ok, 1 refused or failed, 2 usage error.
import { parseArgs } from 'node:util';
import { agentPost, byAgent, fromOutside } from '@cedarloom/shared/thread';
import { ownImages } from '@cedarloom/shared/images';
import { escaped } from '@cedarloom/shared/child';
import { writers } from '@cedarloom/shared/precheck';
import type { Run } from '@cedarloom/contracts/tracker';
import { resolveConfig, type Labels, type LabelRole } from '@cedarloom/config/config';
import { REPO_NAME } from '@cedarloom/contracts/names';
import { posting, standalone } from '@cedarloom/providers/registry';
import { ready } from '@cedarloom/shared/issue-text';
import { RISKS, type Risk } from '@cedarloom/shared/ranks';
import { message } from './common.mts';
import { tellNotClosed } from './not-closed.mts';
import { appBotOf, type IssueTrust, issueTrust, NO_LABELER, OUTSIDE } from './issue-trust.mts';
import { PLAN_TITLE } from './watch.mts';

const PREFIX = PLAN_TITLE;
// The label roles of a plan's source: a builtin/backlog flow run's, a builtin/maintain
// flow run's or another flow run's that ends with proposals only, each filed by the watcher (schedules.mts fileRunPlan), and the kaizen skill's improvement step's. A plan also carries needsHuman.
export type Source = Extract<LabelRole, 'fromBacklog' | 'fromMaintain' | 'fromImprove'>;
const SOURCES: Source[] = ['fromBacklog', 'fromMaintain', 'fromImprove'];
// GitHub takes an issue body of at most 65,536 characters; an item that would pass this waits for a later plan.
const MAX_BODY = 60_000;
const MAX_TITLE = 200;
const MAX_FIELD = 500;
const MAX_ITEM_BODY = 6_000;
// A planAccepted label added within this many milliseconds of the plan's creation came with it.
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

// key: what marks the proposal as the same in a later run (filePlan). risk: the class its issue is labelled with, so an accepted one needs
// no triage and builds in one batch with the plan's others.
export type Item = { key: string; title: string; why: string; impact: string; evidence: string; removal: boolean; risk?: Risk; body: string };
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
  if (item.risk !== undefined && !RISKS.includes(item.risk)) throw new Error(`${at}: risk must be ${RISKS.join(', ')} or left out`);
  if (typeof item.body !== 'string' || !item.body.trim() || item.body.length > MAX_ITEM_BODY) throw new Error(`${at}: body must be the issue body, 1 to ${MAX_ITEM_BODY} characters`);
  return { key: line(item.key), title: line(item.title), why: line(item.why), impact: line(item.impact), evidence: line(item.evidence), removal: item.removal, ...(item.risk === undefined ? {} : { risk: item.risk }), body: lf(item.body).trim() };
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
// Whether two readings of a plan body hold the same items, each with the same number, key, tick and issue.
const sameItems = (a: (Stored & { ticked?: boolean })[], b: (Stored & { ticked?: boolean })[]) =>
  a.length === b.length && a.every((x, k) => x.n === b[k]!.n && x.key === b[k]!.key && Boolean(x.ticked) === Boolean(b[k]!.ticked) && (x.issue ?? null) === (b[k]!.issue ?? null));
// All items of plan n of repo, or an error naming why the body does not hold them all.
function whole(repo: string, n: number, body: string) {
  const { list, problem } = parse(body);
  if (problem) throw new Error(`${repo}#${n}: ${problem}; restore the plan's body from its history on GitHub`);
  return list;
}

// A plan body: what to do, then per item its checkbox line, its why, impact and evidence, the issue it would become and its data.
export function planBody(list: (Stored & { ticked?: boolean })[], labels: Labels): string {
  const head = [
    `Proposals of automated runs. Nothing changed yet, and nothing is filed for an item until you accept it.`,
    '',
    `To accept: tick the items you accept, or comment \`accept 1,3\` or \`accept all\`; then add the label \`${labels.planAccepted}\`. The watcher then files each accepted item as its own issue and closes this plan as completed; the other items are dropped and not proposed again. To drop them all, close this issue.`,
    '',
    `An item marked removal deletes a feature, closes issues or drops Done when items: its issue still needs your \`${labels.removalOk}\` on each issue it removes.`,
  ];
  const shown = list.map((i) => [
    `- [${i.ticked ? 'x' : ' '}] ${i.n}. **${i.title}**${i.removal ? ' (removal)' : ''}${i.issue ? ` (filed as #${i.issue})` : ''}`,
    `  - Why: ${i.why}`,
    `  - Impact: ${i.impact}`,
    `  - Evidence: ${i.evidence}`,
    ...(i.risk === undefined ? [] : [`  - Risk: ${i.risk}`]),
    '',
    '  <details><summary>The issue it becomes</summary>',
    '',
    ...i.body.split('\n').map((l) => (l ? `  ${l}` : '')),
    '',
    '  </details>',
    '',
    data({ key: i.key, title: i.title, why: i.why, impact: i.impact, evidence: i.evidence, removal: i.removal, ...(i.risk === undefined ? {} : { risk: i.risk }), body: i.body, n: i.n, at: i.at, ...(i.issue ? { issue: i.issue } : {}) }),
  ].join('\n'));
  return agentPost([...head, '', ...shown].join('\n'));
}

// The repository and issue providers of repo by its config, from the registry, over gh, and its label names: the user and local
// config, the only layers that set either.
const configOf = (repo: string) => resolveConfig({ project: null, repo });
const hostsOf = (repo: string, gh: Run) => posting(configOf(repo).providers, gh);
// Whose text of repo's plans counts: trustedAuthors, the App's bot (appBot) and accounts with write access (writes).
const trustOf = (repo: string, trustedAuthors: string[], appBot: string | null | undefined, writes: (login: string | undefined) => boolean) => issueTrust({ repo, home: repo, cfg: { trustedAuthors, providers: configOf(repo).providers }, appBot, writes });

// The plans of source in repo, open or closed, newest first. Only a person with triage access labels an issue.
export const plans = (repo: string, source: Source, gh: Run, state: 'open' | 'all' = 'all') => hostsOf(repo, gh).issues.list(repo, { state, label: configOf(repo).labels[source], limit: 1000 }).filter((p) => p.title.startsWith(PREFIX));
const isOpen = (p: Listed) => p.state.toLowerCase() === 'open';
const hasAccepted = (p: Pick<Listed, 'labels'>, labels: Labels) => p.labels.some((l) => l.name.toLowerCase() === labels.planAccepted.toLowerCase());

// Files the run's items as one plan issue of source in repo, labelled source and needsHuman, titled `Plan: <kind> <date>`; or, while a
// plan of source and kind is open and not yet accepted, adds them to it, says so in a comment and labels it needsHuman again. An item is
// skipped while an open plan of source holds its key, once a closed plan dropped it, so a dropped item stays dropped, and while the
// issue an accepted one became is open. No new item files nothing. With apply false, a dry run of gh reads.
export function filePlan({ repo, kind, source, list, gh, now, apply }: { repo: string; kind: string; source: Source; list: Item[]; gh: Run; now: Date; apply: boolean }) {
  const tracker = hostsOf(repo, gh).issues;
  const { labels } = configOf(repo);
  const found = plans(repo, source, gh);
  // Whether issue n of repo is open; a deleted one is not.
  const issueOpen = (n: number) => {
    try { return tracker.view(repo, n).state.toLowerCase() === 'open'; } catch (e) {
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
  const open = found.find((p) => isOpen(p) && !hasAccepted(p, labels) && p.title.startsWith(`${PREFIX}${kind} `));
  const kept = open ? whole(repo, open.number, open.body) : [];
  // shortcut: an item's time is this machine's clock, which an accept answer's GitHub time is compared with; NTP keeps them seconds
  // apart. Take the time of the run's comment on GitHub once a skewed clock drops or takes an item.
  const at = now.toISOString(), date = at.slice(0, 10);
  let next = Math.max(0, ...kept.map((i) => i.n)) + 1;
  const added: Stored[] = [];
  for (const i of fresh) {
    if (planBody([...kept, ...added, { ...i, n: next, at }], labels).length > MAX_BODY) { skipped.push({ title: i.title, why: 'the plan is full: it waits for the next plan' }); continue; }
    added.push({ ...i, n: next++, at });
  }
  if (!added.length) return { plan: open?.url ?? null, added: [], skipped };
  const body = planBody([...kept, ...added], labels);
  const numbers = added.map((i) => i.n).join(', ');
  if (!apply) return { dryRun: true, plan: open?.url ?? `a new issue titled ${PREFIX}${kind} ${date}`, added: added.map((i) => ({ n: i.n, title: i.title })), skipped, body };
  if (open) {
    // The plan as this run read it: a concurrent acceptance of it (acceptOwn) may have recorded issues in it since, which this body would erase.
    const now = tracker.view(repo, open.number);
    const latest = parse(now.body);
    if (now.state.toLowerCase() !== 'open' || hasAccepted(now, labels) || latest.problem || !sameItems(latest.list, parse(open.body).list)) throw new Error(`${repo}#${open.number} changed while the run filed its items: nothing was added, the next run adds them`);
    tracker.edit(repo, open.number, { body });
    tracker.edit(repo, open.number, { addLabels: [labels.needsHuman] });
    tracker.comment(repo, open.number, agentPost(`The ${kind} run of ${date} added items ${numbers}.`));
    return { plan: open.url, added: added.map((i) => ({ n: i.n, title: i.title })), skipped };
  }
  const url = tracker.create(repo, `${PREFIX}${kind} ${date}`, [labels[source], labels.needsHuman], body);
  return { plan: url, added: added.map((i) => ({ n: i.n, title: i.title })), skipped };
}

// The issue an accepted item becomes: its body, the plan it came from and, for a removal, the consent it still needs. The owner's
// acceptance makes it the owner's text, without an agent line; the watcher's (autonomy.actions.plans) makes it agent text, as no one read it.
const issueBody = (repo: string, plan: number, i: Stored, removalOk: string, own: boolean) => {
  const text = [
    i.body,
    '',
    ...(i.removal ? [`Removal: each issue this closes, or whose Done when items it drops, needs the owner's \`${removalOk}\` first.`, ''] : []),
    `From item ${i.n} of the plan ${repo}#${plan}, which ${own ? 'CedarLoom accepted under autonomy.actions.plans' : 'the owner accepted'}.`,
  ].join('\n');
  return own ? agentPost(text) : text;
};

// Runs an accepted plan: plan n of repo must be open and carry a source label and planAccepted. The label counts when added last by a
// login with write access or of trustedAuthors, after the plan was filed, and the body holds all its items; else the plan gets one
// comment saying why and loses the label, so the owner fixes it and adds the label again. Its accepted items are the ticked ones and those an `accept` answer of a
// trusted author (packages/shared/src/precheck.mts), no agent's text, names among the items it was posted after. Each becomes an ordinary issue,
// labelled ready where ready holds (the default trigger implement on) and its body hides no comment, else plan; the plan records its number at once, so a rerun
// files none twice. Then the plan closes as completed, with a comment naming what was filed and what was dropped.
export function acceptPlan({ repo, n, gh, ready: readyOn, trustedAuthors = [], appBot }: { repo: string; n: number; gh: Run; ready: boolean; trustedAuthors?: string[]; appBot?: string | null | undefined }) {
  const hosts = hostsOf(repo, gh);
  const { repository, issues: tracker } = hosts;
  const { labels: names } = configOf(repo);
  const accepts = names.planAccepted;
  const plan = tracker.view(repo, n);
  const labels = plan.labels.map((l) => l.name.toLowerCase());
  const sources = SOURCES.map((s) => names[s]);
  if (plan.state.toLowerCase() !== 'open' || !plan.title.startsWith(PREFIX) || !sources.some((s) => labels.includes(s.toLowerCase()))) throw new Error(`${repo}#${n} is no open plan: its title starts with ${JSON.stringify(PREFIX)} and it carries ${sources.join(' or ')}`);
  if (!labels.includes(accepts.toLowerCase())) throw new Error(`${repo}#${n} has no ${accepts} label: the owner accepts a plan by adding it`);
  const writes = writers((login) => repository.permission(repo, login));
  // A person with triage access can label an issue, but only write access marks work ready (watcher ready issues). A label added as
  // the plan was filed (the guard does not read a new issue's labels from gh api --input) is no owner's acceptance.
  const event = tracker.events(repo, n, false).findLast((e) => e.event === 'labeled' && e.label?.toLowerCase() === accepts.toLowerCase());
  // Read after the text, so a later edit counts too. The owner's label accepts whoever filed the plan, not who edited it since.
  const trust = trustOf(repo, trustedAuthors, appBot, writes);
  // The App's bot accepts nothing: not by a label or an answer, nor by an edit of one.
  const people = trustOf(repo, trustedAuthors, null, writes);
  const again = (why: string) => `${why}. Fix it, restoring the body from its history if it was edited, and add \`${accepts}\` again`;
  let refused = !event?.actor || !people.account(event.actor) ? `${accepts} was added by ${event?.actor ?? 'nobody known'}, ${NO_LABELER}`
    : Date.parse(event.at) - Date.parse(plan.createdAt) < FILED_WITH ? `${accepts} was added as the plan was filed`
    : parse(plan.body).problem;
  if (refused) refused = again(refused);
  else {
    const now = tracker.read(repo, n, true);
    if (!trust.edits(now)) {
      if (trust.waits(now)) throw new Error('a bot edited it, and the GitHub App bot login was not read');
      refused = fromOutside(now.body) ? `${OUTSIDE}. Then add \`${accepts}\` again` : 'its title or body was edited by an account whose text does not count. File the items you want as issues of your own, and close the plan';
    }
  }
  const answers = refused ? [] : tracker.comments(repo, n, false).filter((c) => !byAgent(c.body) && people.author(c) && lf(c.body).match(ANSWER));
  const edited = answers.filter((c) => !people.edits(c));
  if (edited.length) refused = `${edited.map((c) => c.url).join(', ')} was edited by an account whose text does not count. Write the answer as a new comment, delete the edited one, and add \`${accepts}\` again`;
  if (refused) {
    // The label first: if its removal fails, the next poll posts no second comment.
    tracker.edit(repo, n, { removeLabels: [accepts] });
    tracker.comment(repo, n, agentPost(`Not run: ${refused}.`));
    return { plan: n, refused };
  }
  const { list } = parse(plan.body);
  // An answer names only the items that existed when it was posted, so `accept all` takes none a later run added.
  const named = new Set(answers.flatMap((c) => [...lf(c.body).matchAll(ANSWER)].flatMap((m) => {
    const known = list.filter((i) => Date.parse(i.at) <= Date.parse(c.at)).map((i) => i.n);
    return m[1]!.toLowerCase() === 'all' ? known : m[1]!.split(',').map((s) => Number(s.trim())).filter((k) => known.includes(k));
  })));
  const accepted = list.filter((i) => i.ticked || named.has(i.n));
  return fileItems({ repo, n, hosts, names, list, accepted, readyOn, trust });
}

// The marker line an item's issue body holds, by which a rerun finds the issue a run filed and did not record.
const filedLine = (repo: string, n: number, i: Stored) => `From item ${i.n} of the plan ${repo}#${n},`;
// Files each of the accepted items of plan n as an ordinary issue, labelled ready where readyOn holds and the item's body hides no
// comment, else plan: its start judges the text, as any ready issue's (select/ready-issues.mts). It then closes the plan as completed with a comment naming what was filed and what was dropped, after lead, and takes needsHuman off it. An
// issue an earlier run filed and did not record (it stopped between the two) is found by its marker line among the newest issues, of a
// trusted account, and recorded instead of filed again. batch: the ready issues of items with a risk class whose body passes the ready check, which build together. Where own, the plan is read again before each record: items another run added
// since are kept, and the plan stays open for them (the run stops, and the next poll files them).
function fileItems({ repo, n, hosts, names, list, accepted, readyOn, trust, own = false, lead = '' }: { repo: string; n: number; hosts: ReturnType<typeof hostsOf>; names: Labels; list: (Stored & { ticked?: boolean })[]; accepted: Stored[]; readyOn: boolean; trust: IssueTrust; own?: boolean; lead?: string }) {
  const { repository, issues: tracker } = hosts;
  const mine = new Set(list);
  let recent: { number: number; body: string; title: string }[] | undefined;
  const posts = new Map<number, boolean>();
  const trustedPost = (number: number) => {
    if (!posts.has(number)) {
      const found = tracker.read(repo, number, true);
      // It may be the item's own issue, so nothing is filed beside it until that is known.
      if (trust.waits(found)) throw new Error(`a bot wrote or edited ${repo}#${number}, which names an item of it, and the GitHub App bot login was not read`);
      posts.set(number, trust.counts(found));
    }
    return posts.get(number)!;
  };
  const earlier = (i: Stored) => {
    recent ??= tracker.list(repo, { state: 'all', limit: 100 });
    const line = filedLine(repo, n, i);
    return recent.find((found) => found.title === i.title && lf(found.body).split('\n').some((l) => l.startsWith(line)) && trustedPost(found.number))?.number;
  };
  const record = () => {
    if (own) {
      const now = tracker.read(repo, n, true);
      const latest = parse(now.body);
      if (now.state.toLowerCase() !== 'open' || hasAccepted(now, names) || latest.problem || !trust.counts(now)) throw new Error(`${repo}#${n} changed while it was accepted: ${latest.problem ?? 'it is no longer open, was accepted by its owner or was edited by an account that is not trusted'}`);
      for (const x of latest.list) if (!list.some((i) => i.key === x.key)) list.push(x);
    }
    tracker.edit(repo, n, { body: planBody(list, names) });
  };
  // A comment in agent text is hidden from the owner who accepts it, so the item is never ready.
  const isReady = (body: string) => readyOn && !body.includes('<!--');
  for (const i of accepted) {
    if (i.issue) continue;
    const found = earlier(i);
    if (found !== undefined) i.issue = found;
    else {
      const body = issueBody(repo, n, i, names.removalOk, own);
      const url = tracker.create(repo, i.title, [isReady(body) ? names.ready : names.plan], ownImages(body).text);
      const created = repository.parseWebUrl(url);
      if (created?.kind !== 'issue') throw new Error(`gh issue create printed no issue: ${escaped(url)}`);
      i.issue = created.number;
    }
    // After the create, which refuses a label the repository lacks; without it the issue is triaged first.
    if (i.risk) tracker.addLabel(repo, i.issue, `${names.risk}:${i.risk}`);
    record();
  }
  // Items a concurrent run added to the plan since it was read are no one's to drop: the plan stays open, and the next poll takes them.
  if (own) {
    record();
    const late = list.filter((i) => !mine.has(i));
    if (late.length) return { plan: n, filed: accepted.map((i) => ({ n: i.n, issue: i.issue! })), dropped: [], pending: late.map((i) => i.n) };
  }
  const dropped = list.filter((i) => !accepted.includes(i));
  const said = [
    ...(lead ? [lead] : []),
    accepted.length ? `Filed: ${accepted.map((i) => `item ${i.n} as #${i.issue}`).join(', ')}.` : 'No item was accepted: nothing was filed.',
    ...(dropped.length ? [`Dropped: items ${dropped.map((i) => i.n).join(', ')}.`] : []),
  ].join(' ');
  try { tracker.close(repo, n, { reason: 'completed', comment: agentPost(said) }); } catch (e) {
    // The plan keeps needsHuman, and each poll tries again until the owner closes it.
    tellNotClosed(tracker, repo, n, e, said);
    throw e;
  }
  tracker.edit(repo, n, { removeLabels: [names.needsHuman] });
  // The batch's flow, picked by its highest class, may lack a triage step, so only bodies in the ready form join.
  const inBatch = (body: string) => isReady(body) && !ready(body).length;
  const batch = accepted.filter((i) => i.risk && inBatch(issueBody(repo, n, i, names.removalOk, own))).map((i) => i.issue!);
  return { plan: n, filed: accepted.map((i) => ({ n: i.n, issue: i.issue! })), dropped: dropped.map((i) => i.n), ...(batch.length > 1 ? { batch } : {}) };
}

// The kind each plan source names in the block list of autonomy.actions.plans; the kaizen plan (fromImprove) is always the owner's.
const KINDS: Partial<Record<Source, string>> = { fromBacklog: 'backlog', fromMaintain: 'maintain' };
// The kind of a plan by its labels: its one source label's, else null (the kaizen plan, no source or several).
const kindOf = (labels: { name: string }[], names: Labels) => {
  const sources = SOURCES.filter((s) => labels.some((l) => l.name.toLowerCase() === names[s].toLowerCase()));
  return sources.length === 1 ? KINDS[sources[0]!] ?? null : null;
};
// The open plans of repo with no planAccepted label that a row may accept, with their kinds, of the kinds in scope (the row's block list).
export const ownPlans = (repo: string, gh: Run, inScope: (kind: string) => boolean) => {
  const { labels } = configOf(repo);
  return Object.keys(KINDS).flatMap((source) => plans(repo, source as Source, gh, 'open').filter((p) => !hasAccepted(p, labels)).flatMap((p) => {
    const kind = kindOf(p.labels, labels);
    return kind && inScope(kind) ? [{ n: p.number, kind }] : [];
  }));
};
// Accepts plan n of repo for the owner (autonomy.actions.plans notify or allow): every item of an open plan the owner has not accepted is filed
// as an issue of agent text that is never ready, and the plan closes as completed. Null for a plan it leaves the owner's: closed meanwhile,
// already accepted, of the kaizen source or none, filed or edited by an account that is neither trusted nor a writer, with a body it
// cannot read whole, or with no item. An item that fails checkItem throws before anything is filed.
export function acceptOwn({ repo, n, gh, trustedAuthors = [], appBot }: { repo: string; n: number; gh: Run; trustedAuthors?: string[]; appBot?: string | null | undefined }) {
  const hosts = hostsOf(repo, gh);
  const { labels: names } = configOf(repo);
  const plan = hosts.issues.read(repo, n, true);
  const writes = writers((login) => hosts.repository.permission(repo, login));
  if (plan.state.toLowerCase() !== 'open' || !plan.title.startsWith(PREFIX) || hasAccepted(plan, names) || !kindOf(plan.labels, names)) return null;
  const trust = trustOf(repo, trustedAuthors, appBot, writes);
  if (!trust.counts(plan)) return null;
  const { list, problem } = parse(plan.body);
  if (problem || !list.length) return null;
  list.forEach((i) => checkItem(i, `${repo}#${n} item ${i.n}`));
  return fileItems({ repo, n, hosts, names, list, accepted: [...list], readyOn: false, trust, own: true, lead: 'CedarLoom accepted this plan itself (autonomy.actions.plans).' });
}

// The open plans of repo that carry planAccepted.
export const acceptedPlans = (repo: string, gh: Run) => {
  const { labels } = configOf(repo);
  const sources = SOURCES.map((s) => labels[s].toLowerCase());
  return hostsOf(repo, gh).issues.list(repo, { state: 'open', label: labels.planAccepted, limit: 100 }).filter((p) => p.title.startsWith(PREFIX) && p.labels.some((l) => sources.includes(l.name.toLowerCase()))).map((p) => p.number);
};


// One poll's work on the plans of repo. The plans an owner's planAccepted label runs, then, where own (autonomy.actions.plans does not ask at
// high), the plans of the kinds inScope that no owner is needed for, each accepted by acceptOwn and named to chose once: a plan the
// owner's label just ran or refused is not taken again in the same poll, and a plan that fails is logged and leaves the rest. ready: the
// implement trigger is on; group: builds issues as one batch (batch-command.mts), and throws where it cannot; appBot: the App bot's login, null without one, undefined while unread.
export function pollPlans({ repo, gh, ready: readyOn, trustedAuthors, appBot, own, inScope, log, chose, group }: { repo: string; gh: Run; ready: boolean; trustedAuthors: string[]; appBot: string | null | undefined; own: boolean; inScope: (kind: string) => boolean; log: (line: string, level?: 'warn' | 'error') => void; chose: (n: number, kind: string) => void; group: (issues: number[]) => void }) {
  const handled = new Set<number>();
  for (const n of acceptedPlans(repo, gh)) {
    handled.add(n);
    try {
      const r = acceptPlan({ repo, n, gh, ready: readyOn, trustedAuthors, appBot });
      if ('refused' in r) { log(`${repo}#${n}: plan not run, told on the plan: ${r.refused}`, 'warn'); continue; }
      log(`${repo}#${n}: plan accepted: ${r.filed.length ? `filed ${r.filed.map((f) => `item ${f.n} as #${f.issue}`).join(', ')}` : 'no item accepted'}${r.dropped.length ? `; dropped ${r.dropped.join(', ')}` : ''}`);
      if ('batch' in r && r.batch) try { group(r.batch); } catch (e) { log(`${repo}#${n}: its issues build one by one, not as one batch: ${message(e)}`, 'warn'); }
    } catch (e) { log(`${repo}#${n}: plan not run: ${message(e)}`, 'error'); }
  }
  if (!own) return;
  for (const { n, kind } of ownPlans(repo, gh, inScope)) {
    if (handled.has(n)) continue;
    try {
      const r = acceptOwn({ repo, n, gh, trustedAuthors, appBot });
      if (!r) continue;
      log(`${repo}#${n}: plan accepted by autonomy.actions.plans: filed ${r.filed.map((f) => `item ${f.n} as #${f.issue}`).join(', ')}${'pending' in r ? `; items ${r.pending.join(', ')} were added meanwhile and wait for the next poll` : ''}`);
      // Named by a run that leaves the plan open too, so a plan the owner takes over before the next poll still lists what was filed.
      chose(n, kind);
    } catch (e) { log(`${repo}#${n}: plan not accepted: ${message(e)}`, 'error'); }
  }
}

if (import.meta.main) {
  const usage = 'usage: node plan.mts accept <owner/repo> <number> [--ready]';
  try {
    const { values, positionals: [command, repo, number] } = parseArgs({ allowPositionals: true, options: { ready: { type: 'boolean' } } });
    if (command !== 'accept' || !repo || !REPO_NAME.test(repo) || !/^[1-9]\d*$/.test(number ?? '')) { console.error(usage); process.exit(2); }
    // The trustedAuthors of the user and local config: the watcher adds the project config's from the default branch.
    const { trustedAuthors, providers } = configOf(repo);
    const result = acceptPlan({ repo, n: Number(number), gh: standalone(), ready: values.ready === true, trustedAuthors, appBot: appBotOf({ providers }) });
    console.log(JSON.stringify(result, null, 2));
    if ('refused' in result) process.exitCode = 1;
  } catch (e) {
    console.error(`plan: ${(e as Error).message.split('\n')[0]}`);
    process.exitCode = 1;
  }
}
