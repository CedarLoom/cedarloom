// The baseline of the watcher's recorded runs: per repository and in total, the share of the issues a coordinator started for in a
// window whose pull request merged, merged without a follow-up, closed unmerged or is still open, carries needs-owner, and the
// follow-ups and conflict follow-ups per build. Reads the watcher log and, per build, the issue and its closing pull requests with gh.
// Usage: node bench/baseline.mts --log <watcher log> --since <YYYY-MM-DD> --until <YYYY-MM-DD> [--json]
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { conflicted, NEEDS_OWNER } from '../plugins/cedarloom/watcher/watch.mts';
import { options } from './lib.mts';

// The issue's state and labels, and the pull requests of its own repository that close it (GitHub's closedByPullRequestsReferences).
export type IssueState = { state: 'OPEN' | 'CLOSED'; labels: string[]; prs: { number: number; state: 'OPEN' | 'CLOSED' | 'MERGED'; labels: string[] }[] };
type Stats = { builds: number; merged: number; mergedClean: number; followUps: number; conflictFollowUps: number; needsOwner: number; closed: number; open: number };

// The log lines of cedarloom.mts: a coordinator start (pollIssues) and a follow-up start (pollPrs), each after its ISO time.
const COORDINATOR = /^(\d{4}-\d\d-\d\d)T\S+ (\S+?) ready issues: coordinator \S+ started for (#\d+(?:, #\d+)*)/;
const FOLLOW_UP = /^\S+ (\S+?)#(\d+): (?:follow-up \d+|conflict follow-up) started: (.*)$/;
// A YYYY-MM-DD calendar day survives the round trip; Date.parse rolls 2026-02-30 over to March 2 and rejects month 13.
const isDay = (day: string) => { const t = Date.parse(day); return !Number.isNaN(t) && new Date(t).toISOString().slice(0, 10) === day; };
const USAGE = 'usage: node bench/baseline.mts --log <watcher log> --since <YYYY-MM-DD> --until <YYYY-MM-DD> [--json]';

const empty = (): Stats => ({ builds: 0, merged: 0, mergedClean: 0, followUps: 0, conflictFollowUps: 0, needsOwner: 0, closed: 0, open: 0 });
const withRates = (s: Stats) => {
  const share = (n: number) => (s.builds ? n / s.builds : null);
  return { ...s, rates: { merged: share(s.merged), mergedClean: share(s.mergedClean), followUps: share(s.followUps), conflictFollowUps: share(s.conflictFollowUps), needsOwner: share(s.needsOwner), closed: share(s.closed), open: share(s.open) } };
};

// Each issue counts once, at its first coordinator start in the window (since and until inclusive, UTC days). Its pull request is the
// merged one, else an open one, else a closed one; without one it is closed unmerged once the issue is closed, else still open. Its
// follow-ups are every follow-up start the log holds for that pull request. A repository's first spelling in the log names it.
export function tally(log: string, since: string, until: string, state: (repo: string, issue: number) => IssueState) {
  const builds = new Map<string, { repo: string; issue: number }>();
  const names = new Map<string, string>();
  const followUps = new Map<string, string[][]>();
  for (const line of log.split('\n')) {
    const c = COORDINATOR.exec(line);
    if (c) {
      const [, day, logged, issues] = c as unknown as [string, string, string, string];
      if (day < since || day > until) continue;
      const repo = names.get(logged.toLowerCase()) ?? logged;
      names.set(repo.toLowerCase(), repo);
      for (const n of issues.split(', ')) {
        const issue = Number(n.slice(1));
        const k = `${repo.toLowerCase()}#${issue}`;
        if (!builds.has(k)) builds.set(k, { repo, issue });
      }
      continue;
    }
    const f = FOLLOW_UP.exec(line);
    if (f) {
      const [, repo, pr, reasons] = f as unknown as [string, string, string, string];
      const k = `${repo.toLowerCase()}#${pr}`;
      followUps.set(k, [...(followUps.get(k) ?? []), reasons.split('; ')]);
    }
  }
  const repos: Record<string, Stats & { issues: number[] }> = {};
  const total = empty();
  for (const { repo, issue } of builds.values()) {
    const s = state(repo, issue);
    const pr = s.prs.find((p) => p.state === 'MERGED') ?? s.prs.find((p) => p.state === 'OPEN') ?? s.prs.find((p) => p.state === 'CLOSED');
    const runs = pr ? (followUps.get(`${repo.toLowerCase()}#${pr.number}`) ?? []) : [];
    const merged = pr?.state === 'MERGED';
    const closed = pr ? pr.state === 'CLOSED' : s.state === 'CLOSED';
    const counts: Stats = {
      builds: 1, merged: +merged, mergedClean: +(merged && runs.length === 0), followUps: runs.length,
      conflictFollowUps: runs.filter(conflicted).length,
      needsOwner: +[...s.labels, ...(pr?.labels ?? [])].some((l) => l.toLowerCase() === NEEDS_OWNER),
      closed: +closed, open: +(!merged && !closed),
    };
    const r = (repos[repo] ??= { ...empty(), issues: [] });
    r.issues.push(issue);
    for (const key of Object.keys(counts) as (keyof Stats)[]) { r[key] += counts[key]; total[key] += counts[key]; }
  }
  return { since, until, repos: Object.fromEntries(Object.entries(repos).map(([repo, { issues, ...s }]) => [repo, { issues, ...withRates(s) }])), total: withRates(total) };
}

const QUERY = 'query($owner: String!, $name: String!, $number: Int!) { repository(owner: $owner, name: $name) { issue(number: $number) { state labels(first: 100) { nodes { name } } closedByPullRequestsReferences(first: 20, includeClosedPrs: true) { nodes { number state repository { nameWithOwner } labels(first: 100) { nodes { name } } } } } } }';
type Names = { nodes: { name: string }[] };
type Found = { state: 'OPEN' | 'CLOSED'; labels: Names; closedByPullRequestsReferences: { nodes: ({ number: number; state: 'OPEN' | 'CLOSED' | 'MERGED'; repository: { nameWithOwner: string }; labels: Names } | null)[] } };
function fromGitHub(repo: string, issue: number): IssueState {
  const [owner, name] = repo.split('/') as [string, string];
  const out = execFileSync('gh', ['api', 'graphql', '-f', `query=${QUERY}`, '-f', `owner=${owner}`, '-f', `name=${name}`, '-F', `number=${issue}`, '--jq', '.data.repository.issue'], { encoding: 'utf8', timeout: 120_000, killSignal: 'SIGKILL', windowsHide: true });
  const i = JSON.parse(out) as Found | null;
  if (!i) throw new Error(`${repo}#${issue}: no such issue`);
  const labels = (l: Names) => l.nodes.map((n) => n.name);
  // A pull request of another repository can close the issue too; its number means nothing in this repository's log lines.
  const own = i.closedByPullRequestsReferences.nodes.filter((p) => p !== null && p.repository.nameWithOwner.toLowerCase() === repo.toLowerCase()) as NonNullable<Found['closedByPullRequestsReferences']['nodes'][number]>[];
  return { state: i.state, labels: labels(i.labels), prs: own.map((p) => ({ number: p.number, state: p.state, labels: labels(p.labels) })) };
}

function table(title: string, s: ReturnType<typeof withRates>, issues?: number[]) {
  const row = (what: string, n: number, rate: number | null) => `| ${what} | ${n} | ${rate === null ? '-' : rate.toFixed(2)} |`;
  return [`## ${title}`, '', `Builds: ${s.builds}${issues ? ` (${issues.map((n) => `#${n}`).join(', ')})` : ''}`, '', '| | Count | Per build |', '| --- | --- | --- |',
    row('Merged', s.merged, s.rates.merged), row('Merged without a follow-up', s.mergedClean, s.rates.mergedClean),
    row('Follow-ups', s.followUps, s.rates.followUps), row('Conflict follow-ups', s.conflictFollowUps, s.rates.conflictFollowUps),
    row(NEEDS_OWNER, s.needsOwner, s.rates.needsOwner), row('Closed unmerged', s.closed, s.rates.closed), row('Still open', s.open, s.rates.open), ''].join('\n');
}

function main(argv: string[]) {
  const { values: v, set, rest } = options(argv, { log: undefined, since: undefined, until: undefined }, ['json']);
  const { log, since, until } = v;
  if (rest.length || !log || !since || !until) throw new Error(USAGE);
  for (const [k, day] of [['since', since], ['until', until]]) if (!isDay(day as string)) throw new Error(`--${k} takes a date as YYYY-MM-DD, not ${day}`);
  if (since > until) throw new Error(`--since ${since} is after --until ${until}`);
  const t = tally(readFileSync(log, 'utf8'), since, until, fromGitHub);
  if (set.has('json')) return console.log(JSON.stringify(t, null, 2));
  console.log([`# Baseline ${t.since} to ${t.until}`, '', ...Object.entries(t.repos).map(([repo, s]) => table(repo, s, s.issues)), table('Total', t.total)].join('\n'));
}

if (process.argv[1] && resolve(process.argv[1]) === import.meta.filename) {
  try {
    main(process.argv.slice(2));
  } catch (e) {
    console.error(`baseline: ${(e as Error).message}`);
    process.exitCode = 1;
  }
}
