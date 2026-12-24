// The host's answers for what the pages and the listing commands show of a repository beside its open pull requests, kept in pulls.json
// (stored.mts). No decision of the watcher reads them. An answer carries the time it was last known to hold: that of its read, or of a
// later poll that saw nothing it depends on change.
import { REPOSITORY } from '@cedarloom/hosts/host';
import type { PageAsk, PageRead } from '@cedarloom/contracts/tracker';
import { openQuestion } from '@cedarloom/shared/question';
import { checkedPull } from '../branch-check.mts';
import { HOUR, labelsOf, log, message, namesOf, note, notes, ownRepository, type Poll, readJson, READY, repositoryOf, sameLabel, trackerOf } from '../common.mts';
import { type HostAnswers, answerKey } from '../stored.mts';
import type { Pr } from './pull-request.mts';
import { readPulls } from './pulls.mts';

// How long what no poll sees change is kept: a release, the count of open issues, what blocks a pull request.
const KEPT = 9 * 60_000;
// The most repositories of one read.
const PART = 20;

// The issues and pull requests of repo the overview names: its jobs', those a note holds and its ready issues.
function shownItems(repo: string, poll: Poll, ready: Record<string, { issues?: { number: number }[] }>): number[] {
  const at = `${repo.toLowerCase()}#`;
  const held = [...notes.values()].filter((n) => n.hold !== null && n.key.toLowerCase().startsWith(at)).map((n) => Number(n.key.slice(at.length)));
  const jobs = poll.jobs.filter((j) => !j.handled && j.repo.toLowerCase() === repo.toLowerCase()).flatMap((j) => [j.issue, j.pr]);
  const listed = (ready[repo.toLowerCase()]?.issues ?? []).map((i) => i.number);
  return [...new Set([...held, ...jobs, ...listed])].filter((n): n is number => Number.isInteger(n) && (n as number) > 0);
}

// at: when its read for the pages began; seen: when this poll read what a kept answer depends on, before its starts.
type Reading = { repo: string; at: string; seen: string; before: HostAnswers; pulls: Pr[]; last: Map<number, Pr>; answers: HostAnswers; ask: PageAsk; labels: string[]; login: string };
// Keeps the last answer to a call as one that holds now; false where there is none or it is older than KEPT and aged.
function keep({ before, answers, at, seen }: Reading, key: string, aged = false): boolean {
  const found = before[key];
  if (!found || (aged && Date.parse(at) - Date.parse(found.at) > KEPT)) return false;
  answers[key] = aged ? found : { at: seen, value: found.value };
  return true;
}
const FILE_KEY = (repo: string) => answerKey('repository', 'defaultBranch', [repo, ['cedarloom.json']]);
const HEAD_KEY = (repo: string) => answerKey('repository', 'defaultBranch', [repo, []]);
const FACTS_KEY = (repo: string) => answerKey('repository', 'projectFacts', [[repo]]);

function reading(repo: string, poll: Poll, stored: ReturnType<typeof readPulls>, ready: Parameters<typeof shownItems>[2]): Reading {
  const names = labelsOf(repo), login = poll.self ?? '';
  const at = new Date().toISOString();
  const pulls = poll.pulls.get(repo.toLowerCase())!.prs;
  const head = poll.heads?.get(repo.toLowerCase());
  const r: Reading = {
    repo, at, seen: head?.at ?? new Date(poll.begun).toISOString(), login, pulls, labels: [names.needsHuman, names.decision], answers: {}, before: stored.answersOf(repo), last: stored.pullsOf(repo),
    ask: { repo, labels: [names.needsHuman, names.decision], items: shownItems(repo, poll, ready), pulls: pulls.map((pr) => pr.number), comments: [], facts: false },
  };
  const lastHead = (r.before[HEAD_KEY(repo)]?.value as { head: { oid: string } | null } | undefined)?.head?.oid;
  const moved = !head || head.oid !== lastHead;
  if (head) r.answers[HEAD_KEY(repo)] = { at: head.at, value: { head: { oid: head.oid, state: head.state } } };
  r.ask.facts = moved || !r.before[FILE_KEY(repo)] || !keep(r, FACTS_KEY(repo), true);
  if (!r.ask.facts) {
    keep(r, FILE_KEY(repo));
    // Each poll reads the state of the head's checks.
    const facts = r.answers[FACTS_KEY(repo)]!;
    r.answers[FACTS_KEY(repo)] = { ...facts, value: (facts.value as object[]).map((f) => ({ ...f, checks: head!.state })) };
  }
  // The merged pull requests change with the default branch's head, or as an open one leaves the list.
  const open = new Set(pulls.map((pr) => pr.number));
  if (!moved && [...r.last.keys()].every((n) => open.has(n))) keep(r, mergedKey(r));
  // Every comment moves the time of its pull request's last update.
  r.ask.comments = pulls.filter((pr) => pr.author?.login === login && !(same(r, pr) && keep(r, commentsKey(r, pr.number)))).map((pr) => pr.number);
  return r;
}
const same = ({ last }: Reading, pr: Pr) => last.get(pr.number)?.updatedAt === pr.updatedAt;
const mergedKey = ({ repo, login }: Reading) => answerKey('repository', 'pullRequests', [repo, { state: 'merged', author: login, limit: 100 }]);
const commentsKey = ({ repo }: Reading, n: number) => answerKey('issues', 'comments', [repo, n, false]);
const issuesKey = ({ repo }: Reading, label: string) => answerKey('issues', 'list', [repo, { state: 'open', label, limit: 100 }]);

// Files read under the calls it stands for; blocking goes to the repository of each issue where this poll reads that one too.
function fill(r: Reading, read: PageRead, of: Map<string, Reading>) {
  const { repo, at, answers, labels, login } = r;
  const put = (key: string, value: unknown) => { answers[key] = { at, value }; };
  labels.forEach((label, k) => put(issuesKey(r, label), read.issues[k]));
  for (const i of read.items) put(answerKey('issues', 'read', [repo, i.number]), i);
  for (const p of read.closing) put(answerKey('repository', 'closingIssues', [repo, p.number]), p.issues);
  // Only the login's own comments count as follow-ups.
  for (const p of read.comments) put(commentsKey(r, p.number), p.comments.filter((c) => c.author === login).map((c) => ({ author: c.author, body: c.body.slice(0, 200) })));
  for (const b of read.blocking) {
    const home = of.get(b.repo.toLowerCase());
    if (home) home.answers[answerKey('issues', 'blocking', [b.repo, b.number])] = { at, value: b.blocks };
  }
  if (read.facts) put(FACTS_KEY(repo), [read.facts]);
  if (read.file !== undefined) put(FILE_KEY(repo), { files: [read.file] });
}

// The answers one call each gives, made only where something they depend on changed: a call that fails is left to the command.
function details(r: Reading, poll: Poll) {
  const { repo, at, answers, labels: [needsHuman = '', decision = ''], login } = r;
  const read = (key: string, value: () => unknown) => {
    try { answers[key] = { at, value: value() }; } catch (e) { log(`${repo} pages: ${key} not read: ${message(e)}`, 'debug'); }
  };
  const has = (labels: { name: string }[], name: string) => labels.some((l) => sameLabel(l.name, name));
  if (!answers[mergedKey(r)]) read(mergedKey(r), () => repositoryOf(repo).pullRequests(repo, { state: 'merged', author: login, limit: 100 }));
  const asked = (n: number, label: string, unchanged: boolean) => {
    const key = answerKey('page', 'asked', [repo, n, label]);
    if (unchanged && keep(r, key)) return;
    read(key, () => { const q = trackerOf(repo).questionRead(repo, n, label); return { labelled: q.needsHuman.labelled, open: label === decision ? null : openQuestion(q) }; });
  };
  const waiting = r.pulls.filter((pr) => has(pr.labels, needsHuman));
  for (const pr of waiting) {
    asked(pr.number, needsHuman, same(r, pr));
    const key = answerKey('page', 'blocked', [repo, pr.number]);
    const last = r.last.get(pr.number);
    if (pr.mergeStateStatus !== 'BLOCKED' || (last && JSON.stringify(last) === JSON.stringify(pr) && keep(r, key, true))) continue;
    read(key, () => { const { violations, unchecked } = checkedPull(repo, pr.number); return { violations, unchecked }; });
  }
  type Listed = { number: number; updatedAt: string; labels: { name: string }[] };
  const lastOf = (label: string) => new Map(((r.before[issuesKey(r, label)]?.value ?? []) as Listed[]).map((i) => [i.number, i.updatedAt]));
  for (const label of [needsHuman, decision]) {
    const last = lastOf(label);
    for (const i of (answers[issuesKey(r, label)]?.value ?? []) as Listed[]) {
      if (label === needsHuman || !has(i.labels, needsHuman)) asked(i.number, label, last.get(i.number) === i.updatedAt);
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
  const all = repos.filter((repo) => {
    if (!poll.pulls.has(repo.toLowerCase())) return false;
    try { const names = namesOf(repo); return names.repository === 'github' && names.issues === 'github'; } catch { return false; }
  }).map((repo) => reading(repo, poll, stored, ready));
  const of = new Map(all.map((r) => [r.repo.toLowerCase(), r]));
  const found = new Map<string, HostAnswers>();
  for (let i = 0; i < all.length; i += PART) {
    const part = all.slice(i, i + PART);
    try {
      const read = repositoryOf(part[0]!.repo).pageReads(part.map((r) => r.ask));
      part.forEach((r, j) => { if (read[j]) { fill(r, read[j], of); found.set(r.repo.toLowerCase(), r.answers); } });
    } catch (e) { note(poll, 'pages', `their data not read, the commands read GitHub until a poll does: ${message(e)}`, 'warn'); }
  }
  for (const r of all) if (found.has(r.repo.toLowerCase())) details(r, poll);
  for (const r of all) if (!found.has(r.repo.toLowerCase())) found.set(r.repo.toLowerCase(), r.before);
  return found;
}
// The watcher's login and CedarLoom's latest release, which no repository's entry holds. The release is read once an hour.
export function ownAnswers(login: string): HostAnswers {
  const at = new Date().toISOString(), before = readPulls().own;
  const answers: HostAnswers = login ? { [answerKey('repository', 'login', [])]: { at, value: login } } : {};
  const key = answerKey('page', 'release', []), last = before[key];
  if (last && Date.parse(at) - Date.parse(last.at) < HOUR) return { ...answers, [key]: last };
  // CedarLoom is released on github.com, whatever host the user's repositories are on.
  if (ownRepository().origin() !== 'https://github.com') return answers;
  try { return { ...answers, [key]: { at, value: ownRepository().latestRelease(REPOSITORY) } }; } catch (e) { log(`the latest release of ${REPOSITORY} not read: ${message(e)}`, 'debug'); return answers; }
}
