// The baseline of the watcher's recorded runs: per repository and in total, the share of the issues a coordinator started for in a
// window whose pull request merged, merged without a follow-up, closed unmerged or is still open, carries needs-owner, and the
// follow-ups and conflict follow-ups per build. Reads the watcher log and, per build, the issue and its closing pull requests with gh.
// Usage: node bench/baseline.mts --log <watcher log> --since <YYYY-MM-DD> --until <YYYY-MM-DD> [--json]
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { conflicted, NEEDS_OWNER } from '../plugins/cedarloom/watcher/watch.mts';
import { options } from './lib.mts';

// The issue's labels and the pull requests that close it, as GitHub's closedByPullRequestsReferences gives them.
export type IssueState = { labels: string[]; prs: { number: number; state: 'OPEN' | 'CLOSED' | 'MERGED'; labels: string[] }[] };
type Stats = { builds: number; merged: number; mergedClean: number; followUps: number; conflictFollowUps: number; needsOwner: number; closed: number; open: number };

// The log lines of cedarloom.mts: a coordinator start (pollIssues) and a follow-up start (pollPrs), each after its ISO time.
const COORDINATOR = /^(\d{4}-\d\d-\d\d)T\S+ (\S+?) ready issues: coordinator \S+ started for (#\d+(?:, #\d+)*)/;
const FOLLOW_UP = /^\S+ (\S+?)#(\d+): (?:follow-up \d+|conflict follow-up) started: (.*)$/;
const DAY = /^\d{4}-\d\d-\d\d$/;

const empty = (): Stats => ({ builds: 0, merged: 0, mergedClean: 0, followUps: 0, conflictFollowUps: 0, needsOwner: 0, closed: 0, open: 0 });
const rates = (s: Stats) => {
  const share = (n: number) => (s.builds ? n / s.builds : null);
  return { merge: share(s.merged), mergedClean: share(s.mergedClean), followUps: share(s.followUps), conflictFollowUps: share(s.conflictFollowUps), needsOwner: share(s.needsOwner), closed: share(s.closed), open: share(s.open) };
};

// Each issue counts once, at its first coordinator start in the window (since and until inclusive, UTC days). Its pull request is the
// merged one, else an open one, else a closed one; without one the build is still open. Its follow-ups are every follow-up start the
// log holds for that pull request.
export function tally(log: string, since: string, until: string, state: (repo: string, issue: number) => IssueState) {
  const lines = log.split('\n');
  const builds = new Map<string, { repo: string; issue: number }>();
  const followUps = new Map<string, string[][]>();
  for (const line of lines) {
    const c = COORDINATOR.exec(line);
    if (c) {
      const [, day, repo, issues] = c as unknown as [string, string, string, string];
      if (day < since || day > until) continue;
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
  const repos: Record<string, Stats> = {};
  const total = empty();
  for (const { repo, issue } of builds.values()) {
    const s = state(repo, issue);
    const pr = s.prs.find((p) => p.state === 'MERGED') ?? s.prs.find((p) => p.state === 'OPEN') ?? s.prs.find((p) => p.state === 'CLOSED');
    const runs = pr ? (followUps.get(`${repo.toLowerCase()}#${pr.number}`) ?? []) : [];
    const merged = pr?.state === 'MERGED';
    const counts = {
      builds: 1, merged: +merged, mergedClean: +(merged && runs.length === 0), followUps: runs.length,
      conflictFollowUps: runs.filter(conflicted).length,
      needsOwner: +[...s.labels, ...(pr?.labels ?? [])].some((l) => l.toLowerCase() === NEEDS_OWNER),
      closed: +(pr?.state === 'CLOSED'), open: +(!pr || pr.state === 'OPEN'),
    };
    const r = (repos[repo] ??= empty());
    for (const key of Object.keys(counts) as (keyof Stats)[]) { r[key] += counts[key]; total[key] += counts[key]; }
  }
  const withRates = (s: Stats) => ({ ...s, rates: rates(s) });
  return { since, until, repos: Object.fromEntries(Object.entries(repos).map(([repo, s]) => [repo, withRates(s)])), total: withRates(total) };
}

const QUERY = 'query($owner: String!, $name: String!, $number: Int!) { repository(owner: $owner, name: $name) { issue(number: $number) { labels(first: 100) { nodes { name } } closedByPullRequestsReferences(first: 20, includeClosedPrs: true) { nodes { number state labels(first: 100) { nodes { name } } } } } } }';
type Names = { nodes: { name: string }[] };
function fromGitHub(repo: string, issue: number): IssueState {
  const [owner, name] = repo.split('/') as [string, string];
  const out = execFileSync('gh', ['api', 'graphql', '-f', `query=${QUERY}`, '-f', `owner=${owner}`, '-f', `name=${name}`, '-F', `number=${issue}`, '--jq', '.data.repository.issue'], { encoding: 'utf8', timeout: 120_000 });
  const i = JSON.parse(out) as { labels: Names; closedByPullRequestsReferences: { nodes: { number: number; state: 'OPEN' | 'CLOSED' | 'MERGED'; labels: Names }[] } } | null;
  if (!i) throw new Error(`${repo}#${issue}: no such issue`);
  const names = (l: Names) => l.nodes.map((n) => n.name);
  return { labels: names(i.labels), prs: i.closedByPullRequestsReferences.nodes.map((p) => ({ number: p.number, state: p.state, labels: names(p.labels) })) };
}

function table(title: string, s: ReturnType<typeof tally>['total']) {
  const row = (what: string, n: number, rate: number | null) => `| ${what} | ${n} | ${rate === null ? '-' : rate.toFixed(2)} |`;
  return [`## ${title}`, '', `Builds: ${s.builds}`, '', '| | Count | Per build |', '| --- | --- | --- |',
    row('Merged', s.merged, s.rates.merge), row('Merged without a follow-up', s.mergedClean, s.rates.mergedClean),
    row('Follow-ups', s.followUps, s.rates.followUps), row('Conflict follow-ups', s.conflictFollowUps, s.rates.conflictFollowUps),
    row(NEEDS_OWNER, s.needsOwner, s.rates.needsOwner), row('Closed unmerged', s.closed, s.rates.closed), row('Still open', s.open, s.rates.open), ''].join('\n');
}

function main(argv: string[]) {
  const { values: v, set, rest } = options(argv, { log: undefined, since: undefined, until: undefined }, ['json']);
  if (rest.length || !v['log']) throw new Error('usage: node bench/baseline.mts --log <watcher log> --since <YYYY-MM-DD> --until <YYYY-MM-DD> [--json]');
  for (const k of ['since', 'until']) if (!DAY.test(v[k] ?? '')) throw new Error(`--${k} takes a date as YYYY-MM-DD, not ${v[k]}`);
  const t = tally(readFileSync(v['log'], 'utf8'), v['since'] as string, v['until'] as string, fromGitHub);
  if (set.has('json')) return console.log(JSON.stringify(t, null, 2));
  console.log([`# Baseline ${t.since} to ${t.until}`, '', ...Object.entries(t.repos).map(([repo, s]) => table(repo, s)), table('Total', t.total)].join('\n'));
}

if (process.argv[1] && resolve(process.argv[1]) === import.meta.filename) {
  try {
    main(process.argv.slice(2));
  } catch (e) {
    console.error(`baseline: ${(e as Error).message}`);
    process.exitCode = 1;
  }
}
