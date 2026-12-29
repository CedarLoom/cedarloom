// The host's answers for what the pages and the listing commands show of a repository beside its open pull requests, kept in pulls.json
// (HostAnswer in contracts/tracker). No decision of the watcher reads them. An answer carries the time it was last known to hold: that of its read, or of a
// later poll that saw nothing it depends on change.
import { createHash } from 'node:crypto';
import { REPOSITORY } from '@cedarloom/hosts/host';
import { answerKey, type HostAnswers, type PageAsk, type PageRead } from '@cedarloom/contracts/tracker';
import { openQuestion } from '@cedarloom/shared/question';
import { checkedPull } from '../branch-check.mts';
import { loginAt } from '../branch-rules.mts';
import { HOUR, labelsOf, log, message, namesOf, note, notes, ownRepository, type Poll, readJson, READY, repositoryOf, sameLabel, trackerOf } from '../common.mts';
import { isOwnAuthor, type Pr } from './pull-request.mts';
import { readPulls } from './pulls.mts';

// How long what no poll sees change is kept: a release, what blocks a pull request.
const KEPT = 9 * 60_000;
// The most repositories of one read, which fails as a whole.
const PART = 20;

// The issues and pull requests of repo the overview names: its jobs', those a note holds and its ready issues.
function shownItems(repo: string, poll: Poll, ready: Record<string, { issues?: { number: number }[] }>): number[] {
  const at = `${repo.toLowerCase()}#`;
  const held = [...notes.values()].filter((n) => n.hold !== null && n.key.toLowerCase().startsWith(at)).map((n) => Number(n.key.slice(at.length)));
  const jobs = poll.jobs.flatMap((j) => (!j.handled && !j.closed && j.repo.toLowerCase() === repo.toLowerCase() ? [j.issue, j.pr] : []));
  const listed = (ready[repo.toLowerCase()]?.issues ?? []).map((i) => i.number);
  return [...new Set([...held, ...jobs, ...listed])].filter((n): n is number => Number.isInteger(n) && (n as number) > 0);
}

// at: when its read for the pages began; seen: when this poll read what a kept answer depends on, before its starts.
type Reading = { repo: string; at: string; seen: string; before: HostAnswers; pulls: Pr[]; merges: string | undefined; answers: HostAnswers; ask: PageAsk; labels: string[]; login: string; authors: string[] };
// Keeps the last answer to a call as one that holds now; false where there is none, what it depends on (of) changed since it was read, or
// it is older than KEPT and aged.
function keep({ before, answers, at, seen }: Reading, key: string, of: string, aged = false): boolean {
  const found = before[key];
  if (found?.of !== of || (aged && Date.parse(at) - Date.parse(found.at) > KEPT)) return false;
  answers[key] = aged ? found : { ...found, at: seen };
  return true;
}
const FILE_KEY = (repo: string) => answerKey('repository', 'defaultBranch', [repo, ['cedarloom.json']]);
// The text of repo's cedarloom.json on its default branch as a poll last read it, null where it has none; undefined where no poll kept it or it is no text.
export function keptProjectConfig(repo: string): string | null | undefined {
  const branch = readPulls().answersOf(repo)[FILE_KEY(repo)]?.value as { files?: (string | null | false)[] } | undefined;
  const file = branch?.files?.[0];
  return file === false ? undefined : file;
}
const HEAD_KEY = (repo: string) => answerKey('repository', 'defaultBranch', [repo, []]);
const FACTS_KEY = (repo: string) => answerKey('repository', 'projectFacts', [[repo]]);

function reading(repo: string, poll: Poll, stored: ReturnType<typeof readPulls>, ready: Parameters<typeof shownItems>[2]): Reading {
  const names = labelsOf(repo), login = loginAt(repo, poll);
  // Whose pull requests overview lists: the login's and the GitHub App's, an app's written as the list filters by it.
  const authors = [login, ...(poll.appBot ? [poll.appBot.replace(/^(.+)\[bot\]$/, 'app/$1')] : [])];
  const at = new Date().toISOString();
  const pulls = poll.pulls.get(repo.toLowerCase())!.prs;
  const head = poll.heads?.get(repo.toLowerCase());
  const r: Reading = {
    repo, at, seen: head?.at ?? new Date(poll.begun).toISOString(), login, authors, pulls, labels: [names.needsHuman, names.decision], answers: {}, before: stored.answersOf(repo),
    // The merged pull requests change with the default branch's head, or as an open one leaves the list.
    // shortcut: one opened and merged into another branch between two polls shows once either changes; read the list each poll once that matters.
    merges: head && [head.oid, ...pulls.map((pr) => pr.number)].join(' '),
    ask: { repo, labels: [], items: shownItems(repo, poll, ready), pulls: pulls.map((pr) => pr.number), comments: [], facts: true },
  };
  // Few more than the last poll found, as the read costs what it may answer with; a list with more is read alone (details).
  r.ask.labels = r.labels.map((name) => ({ name, first: Math.min(100, ((r.before[issuesKey(r, name)]?.value as unknown[] | undefined)?.length ?? 0) + 10) }));
  if (head) r.answers[HEAD_KEY(repo)] = { at: head.at, value: { head: { oid: head.oid, state: head.state } } };
  if (head && keep(r, FILE_KEY(repo), head.oid) && keep(r, FACTS_KEY(repo), head.oid, true)) {
    r.ask.facts = false;
    // Each poll reads the state of the head's checks.
    const facts = r.answers[FACTS_KEY(repo)]!;
    r.answers[FACTS_KEY(repo)] = { ...facts, value: (facts.value as object[]).map((f) => ({ ...f, checks: head.state })) };
  }
  if (r.merges) for (const author of authors) keep(r, mergedKey(r, author), r.merges);
  // Every comment moves the time of its pull request's last update.
  r.ask.comments = pulls.filter((pr) => isOwnAuthor(pr.author?.login, login, poll.appBot) && !keep(r, commentsKey(r, pr.number), pr.updatedAt)).map((pr) => pr.number);
  return r;
}
const mergedKey = ({ repo }: Reading, author: string) => answerKey('repository', 'pullRequests', [repo, { state: 'merged', author, limit: 100 }]);
const commentsKey = ({ repo }: Reading, n: number) => answerKey('issues', 'comments', [repo, n, false]);
const issuesKey = ({ repo }: Reading, label: string) => answerKey('issues', 'list', [repo, { state: 'open', label, limit: 100 }]);

// Only the login's own comments count as follow-ups.
const ownComments = (comments: { author: string | null; body: string }[], login: string) => comments.filter((c) => c.author === login).map((c) => ({ author: c.author, body: c.body.slice(0, 200) }));

// Files read under the calls it stands for; blocking goes to the repository of each issue where this poll reads that one too.
function fill(r: Reading, read: PageRead, all: Map<string, Reading>, head: string | undefined) {
  const { repo, at, answers, labels, login } = r;
  const put = (key: string, value: unknown, of?: string) => { answers[key] = { at, value, ...(of === undefined ? {} : { of }) }; };
  labels.forEach((label, k) => { if (read.issues[k]) put(issuesKey(r, label), read.issues[k]); });
  for (const i of read.items) put(answerKey('issues', 'read', [repo, i.number]), i);
  for (const p of read.closing) put(answerKey('repository', 'closingIssues', [repo, p.number]), p.issues);
  for (const p of read.comments) put(commentsKey(r, p.number), ownComments(p.comments, login), r.pulls.find((pr) => pr.number === p.number)?.updatedAt);
  for (const b of read.blocking) {
    const home = all.get(b.repo.toLowerCase());
    if (home) home.answers[answerKey('issues', 'blocking', [b.repo, b.number])] = { at, value: b.blocks };
  }
  if (read.facts) put(FACTS_KEY(repo), [read.facts], head);
  if (read.file !== undefined) put(FILE_KEY(repo), { files: [read.file] }, head);
}

// The answers one call each gives, made only where something they depend on changed: a call that fails is left to the command.
function details(r: Reading, poll: Poll) {
  const { repo, at, answers, labels: [needsHuman = '', decision = ''], login, authors } = r;
  const read = (key: string, value: () => unknown, of?: string) => {
    try { answers[key] = { at, value: value(), ...(of === undefined ? {} : { of }) }; } catch (e) { log(`${repo} pages: ${key} not read: ${message(e)}`, 'debug'); }
  };
  const has = (labels: { name: string }[], name: string) => labels.some((l) => sameLabel(l.name, name));
  for (const author of authors) if (!answers[mergedKey(r, author)]) read(mergedKey(r, author), () => repositoryOf(repo).pullRequests(repo, { state: 'merged', author, limit: 100 }), r.merges);
  for (const label of r.labels) if (!answers[issuesKey(r, label)]) read(issuesKey(r, label), () => trackerOf(repo).list(repo, { state: 'open', label, limit: 100 }));
  for (const pr of r.pulls) if (r.ask.comments.includes(pr.number) && !answers[commentsKey(r, pr.number)]) read(commentsKey(r, pr.number), () => ownComments(trackerOf(repo).comments(repo, pr.number, false), login), pr.updatedAt);
  const asked = (n: number, label: string, updated: string) => {
    const key = answerKey('page', 'asked', [repo, n, label]);
    if (keep(r, key, updated)) return;
    read(key, () => { const q = trackerOf(repo).questionRead(repo, n, label); return { labelled: q.needsHuman.labelled, open: label === decision ? null : openQuestion(q) }; }, updated);
  };
  const waiting = r.pulls.filter((pr) => has(pr.labels, needsHuman));
  for (const pr of waiting) {
    asked(pr.number, needsHuman, pr.updatedAt);
    const key = answerKey('page', 'blocked', [repo, pr.number]);
    const as = createHash('sha256').update(JSON.stringify(pr)).digest('hex');
    if (pr.mergeStateStatus !== 'BLOCKED' || keep(r, key, as, true)) continue;
    read(key, () => { const { violations, unchecked } = checkedPull(repo, pr.number); return { violations, unchecked }; }, as);
  }
  type Listed = { number: number; updatedAt: string; labels: { name: string }[] };
  for (const label of [needsHuman, decision]) {
    for (const i of (answers[issuesKey(r, label)]?.value ?? []) as Listed[]) {
      if (label === needsHuman || !has(i.labels, needsHuman)) asked(i.number, label, i.updatedAt);
    }
  }
  poll.seen.delete(`${repo} pages`);
}

// The answers of each repository this poll read, by its name in lower case; one GitHub did not answer keeps its last ones, which age out.
// Only GitHub gives them in one read: for any other provider the commands ask it themselves.
export function pageAnswers(repos: string[], poll: Poll): Map<string, HostAnswers> {
  const stored = readPulls();
  let ready: Parameters<typeof shownItems>[2] = {};
  try { ready = readJson(READY, {}); } catch { /* names no item: the watcher writes it again */ }
  const found = new Map<string, HostAnswers>();
  const all = repos.filter((repo) => {
    if (!poll.pulls.has(repo.toLowerCase())) return false;
    try {
      const names = namesOf(repo), github = names.repository === 'github' && names.issues === 'github';
      if (!github) found.set(repo.toLowerCase(), {});
      return github;
    } catch { return false; }
  }).map((repo) => reading(repo, poll, stored, ready));
  const byName = new Map(all.map((r) => [r.repo.toLowerCase(), r]));
  for (let i = 0; i < all.length; i += PART) {
    const part = all.slice(i, i + PART);
    try {
      const read = repositoryOf(part[0]!.repo).pageReads(part.map((r) => r.ask));
      part.forEach((r, j) => { if (read[j]) { fill(r, read[j], byName, poll.heads?.get(r.repo.toLowerCase())?.oid); found.set(r.repo.toLowerCase(), r.answers); } });
    } catch (e) { note(poll, 'pages', `their data not read, the commands read GitHub until a poll does: ${message(e)}`, 'warn'); }
  }
  for (const r of all) if (found.has(r.repo.toLowerCase())) details(r, poll);
  for (const r of all) if (!found.has(r.repo.toLowerCase())) found.set(r.repo.toLowerCase(), r.before);
  return found;
}
// The watcher's login at the user config's provider, known to hold as the host last gave the default branch of a repository, the bot login of its GitHub App (appBot), and CedarLoom's
// latest release, read once an hour: no repository's entry holds them.
export function ownAnswers({ heads, logins, appBot }: Pick<Poll, 'heads' | 'logins' | 'appBot'>): HostAnswers {
  const now = new Date().toISOString(), before = readPulls().own, own = ownRepository().origin();
  const signedIn = answerKey('repository', 'login', []);
  const [repo, head] = [...(heads ?? [])].find(([repo]) => { try { return repositoryOf(repo).origin() === own; } catch { return false; } }) ?? [];
  const at = head?.at, login = repo && logins?.get(namesOf(repo).repository);
  const signed: HostAnswers = login && at ? { [signedIn]: { at, value: login } } : before[signedIn] ? { [signedIn]: before[signedIn] } : {};
  const answers = appBot ? { ...signed, [answerKey('page', 'appBot', [])]: { at: now, value: appBot } } : signed;
  const key = answerKey('page', 'release', []), last = before[key];
  if (last && Date.parse(now) - Date.parse(last.at) < HOUR) return { ...answers, [key]: last };
  // CedarLoom is released on github.com, whatever host the user's repositories are on.
  if (own !== 'https://github.com') return answers;
  try { return { ...answers, [key]: { at: now, value: ownRepository().latestRelease(REPOSITORY) } }; } catch (e) { log(`the latest release of ${REPOSITORY} not read: ${message(e)}`, 'debug'); return answers; }
}
