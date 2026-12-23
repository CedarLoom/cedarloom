// Who created each task and what its tracker says of it (docs/monitor.md#task-origins): origins.json beside tasks.jsonl, by issue or pull request
// (tasks.mts originKey). A poll reads those its tasks lack, the newest first, so a new task gets its own at once and old records fill up.
import { statSync } from 'node:fs';
import { issueRisk } from '@cedarloom/config/flow';
import { ISSUE_PROVIDERS, type Origin } from '@cedarloom/contracts/tracker';
import { budget } from '@cedarloom/providers/registry';
import { authorLogin, trusts, writers } from '@cedarloom/shared/precheck';
import { rankOf, RISKS } from '@cedarloom/shared/ranks';
import { sameRepo } from '@cedarloom/shared/repository';
import type { AuthorGroup, Task, TaskOrigin } from '@cedarloom/shared/task-record';
import { committedConfig, HOUR, labelsOf, message, namesOf, note, type Poll, repositoryOf, TASKS, trackerOf, writeJson } from '../common.mts';
import { labelRisk, priority } from '../ready.mts';
import { fold, originKey, originsFile, read, readOrigins } from '../tasks.mts';

// The most tracker reads of one poll, the issues of one read, and the most logins whose access one poll asks for: 1,000 old records of a
// GitHub repository take 20 reads over 4 polls, and one more request per member who wrote one.
const READS = 5;
const BATCH = 50;
const LOOKUPS = 20;
const NAMED_RISK = /\bRisk\W{0,6}(?:routine|elevated|critical)\b/i;

// This poll asked for the access of LOOKUPS logins: the record waits for the next one.
class Enough extends Error {}

type Missing = { key: string; repo: string; home: string; number: number; issue: boolean };
// When a record whose read failed, or that its tracker does not hold, is read again; and whose write access is known, per repository, until
// it is asked again, as access granted or taken since must count for the next record.
const later = new Map<string, number>();
const access = new Map<string, ReturnType<typeof writers>>();
let accessUntil = 0;
// tasks.jsonl as the last fill found it, and when a record it left is due: until then an unchanged file has nothing to read.
let settled = { file: '', due: 0 };
let lookups = 0;

// The bot users GitLab makes for access tokens and the Actions users of Gitea and Forgejo, whose pull requests carry no bot mark.
const BOT_LOGINS: Record<string, RegExp> = { gitlab: /^(project|group)_\d+_bot/, gitea: /^gitea-actions$/i, forgejo: /^(gitea|forgejo)-actions$/i };
const botLogin = (repo: string, login: string | undefined) => BOT_LOGINS[namesOf(repo).repository]?.test(login ?? '') === true;

function groupOf(poll: Poll, { repo, home, issue }: Missing, o: Origin): AuthorGroup {
  if (o.bot || authorLogin(o.author).endsWith('[bot]')) return 'bot';
  // An outside tracker's accounts are no logins of the repository, and its owner owns no repository here (ready.mts outsideTrust). The
  // repository's own forge is asked for the author's access where it does not name their tie.
  const names = namesOf(repo);
  const asks = sameRepo(home, repo) && (!issue || names.issues === names.repository);
  if (!access.has(repo.toLowerCase())) access.set(repo.toLowerCase(), writers((login) => {
    if (lookups >= LOOKUPS) throw new Enough();
    lookups++;
    return repositoryOf(repo).permission(repo, login);
  }));
  const trusted = trusts({ trustedAuthors: committedConfig(poll, repo).trustedAuthors }, asks ? access.get(repo.toLowerCase())! : () => false);
  return trusted({ author: o.author, association: asks ? o.association ?? 'COLLABORATOR' : 'NONE' }) ? 'team' : 'outside';
}

function originOf(poll: Poll, m: Missing, o: Origin): TaskOrigin {
  // A pull request's body is no spec: its Risk section rates the merge.
  const named = m.issue && NAMED_RISK.test(o.body) ? issueRisk(o.body) : null;
  const prefix = `${labelsOf(m.home).risk}:`.toLowerCase();
  const labelled = o.labels.some((l) => l.toLowerCase().startsWith(prefix) && rankOf(l.toLowerCase().slice(prefix.length), RISKS) >= 0);
  const authorGroup = groupOf(poll, m, o);
  // Text anyone can write, which the terminal prints.
  const plain = (text: string) => text.replace(/\p{C}/gu, ' ').slice(0, 300);
  return {
    title: plain(o.title),
    author: plain((authorGroup === 'bot' ? authorLogin(o.author) : o.author) ?? '') || null,
    authorGroup,
    risk: named === null && !labelled ? null : labelRisk(named ?? 'routine', o.labels, labelsOf(m.home).risk, () => false),
    priority: priority(o.labels.map((name) => ({ name })))?.slice('cl:'.length) ?? null,
  };
}

const missingOf = (t: Task, key: string): Missing => ({ key, repo: t.repo, home: t.issue === null ? t.repo : t.tracker ?? t.repo, number: (t.issue ?? t.pr)!, issue: t.issue !== null });

// The reads that give the origins of missing: each its records, and the call. A forge whose pull requests share the issues' numbers reads
// both in one batch; elsewhere a pull request is read alone, as an issue is where its provider has no batch read.
function readsOf(missing: Missing[]): { of: Missing[]; read: () => Map<number, Origin> }[] {
  const shared = (repo: string) => { const n = namesOf(repo); return n.issues === n.repository && ['github', 'gitea', 'forgejo'].includes(n.issues); };
  return [...Map.groupBy(missing, (m) => `${m.home.toLowerCase()} ${m.issue || shared(m.repo)}`).values()].flatMap((group) => {
    const { home, repo, issue } = group[0]!;
    const batch = issue || shared(repo);
    const size = batch && ISSUE_PROVIDERS[namesOf(home).issues]?.support.origins?.level !== 'emulated' ? BATCH : 1;
    return Array.from({ length: Math.ceil(group.length / size) }, (_, i) => group.slice(i * size, (i + 1) * size)).map((of) => ({
      of,
      read: () => {
        if (batch) return trackerOf(home).origins(home, [...new Set(of.map((m) => m.number))]);
        const pr = repositoryOf(repo).pullRequest(repo, of[0]!.number);
        return new Map([[pr.number, { title: pr.title, author: pr.author?.login || null, association: null, bot: botLogin(repo, pr.author?.login), labels: pr.labels.map((l) => l.name), body: pr.body }]]);
      },
    }));
  });
}

// Fills origins.json for the tasks of tasks.jsonl it lacks whose repository is one of repos, those this poll watched, and drops those no
// task has any more. A pull request this poll listed needs no read. A failed read leaves its records as they are, noted, to be read again after an hour.
export function fillOrigins(repos: string[], poll: Poll, now = Date.now()) {
  const watched = new Set(repos.map((repo) => repo.toLowerCase()));
  const stat = statSync(TASKS, { throwIfNoEntry: false });
  const file = `${stat?.mtimeMs} ${stat?.size} ${[...watched].sort().join(' ')}`;
  if (!stat || (file === settled.file && now < settled.due)) return;
  if (now >= accessUntil) { access.clear(); accessUntil = now + HOUR; }
  const tasks = new Map(fold(read(TASKS)).toSorted((a, b) => b.start.localeCompare(a.start)).flatMap((t) => { const key = originKey(t); return key === null ? [] : [[key, t] as const]; }));
  const before = readOrigins();
  const origins = Object.fromEntries(Object.entries(before).filter(([key]) => tasks.has(key)));
  let changed = Object.keys(origins).length < Object.keys(before).length;
  const missing = [...tasks].filter(([key, t]) => !Object.hasOwn(origins, key) && watched.has(t.repo.toLowerCase())).map(([key, t]) => missingOf(t, key));
  lookups = 0;
  const unread = (ms: Missing[], e: unknown) => {
    if (e instanceof Enough) return;
    for (const m of ms) later.set(m.key, now + HOUR);
    note(poll, `${ms[0]!.home} task origins`, `not read, tried again in an hour: ${message(e)}`, 'warn');
  };
  const keep = (m: Missing, o: Origin | undefined) => {
    if (o === undefined) later.set(m.key, now + HOUR);
    else try { origins[m.key] = originOf(poll, m, o); changed = true; } catch (e) { unread([m], e); }
  };
  const unlisted = missing.filter((m) => (later.get(m.key) ?? 0) <= now).filter((m) => {
    // A repository whose config cannot be read names no provider.
    try { namesOf(m.repo); namesOf(m.home); } catch (e) { unread([m], e); return false; }
    const pr = m.issue ? undefined : poll.pulls.get(m.repo.toLowerCase())?.prs.find((p) => p.number === m.number);
    if (pr) keep(m, { title: pr.title, author: pr.author?.login || null, association: null, bot: botLogin(m.repo, pr.author?.login), labels: pr.labels.map((l) => l.name), body: '' });
    return !pr;
  });
  for (const r of readsOf(unlisted).slice(0, READS)) {
    if (budget.paused()) break;
    let found: Map<number, Origin>;
    try { found = r.read(); } catch (e) { unread(r.of, e); continue; }
    for (const m of r.of) keep(m, found.get(m.number));
  }
  if (changed) writeJson(originsFile(), origins);
  settled = { file, due: Math.min(...missing.filter((m) => !Object.hasOwn(origins, m.key)).map((m) => later.get(m.key) ?? 0)) };
}
