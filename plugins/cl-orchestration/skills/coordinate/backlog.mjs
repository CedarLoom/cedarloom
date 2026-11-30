// Usage: node backlog.mjs propose <owner/repo> --now <ISO time> [--candidates <file>]: the week's batch of open issues to close (bot-maintain.md, Backlog), as one JSON line { repo, at, proposals, skipped } with each proposal { issue, reason, link, updatedAt }: done (a merged pull request names it as closed), stale (a cl:follow-up untouched for 4 weeks), and from the candidates file, a JSON list of { issue, reason, link } the maintain run judged, duplicate or overruled (a newer issue or pull request of the repository decided otherwise). skipped names each candidate left out and why.
// Usage: node backlog.mjs close <owner/repo> <proposal file> --issues <n>[,<n>...]: closes each listed issue of the proposal file with a comment naming its reason and link, unless it is closed, held, without an updatedAt at or before the file's at, or changed since that updatedAt; prints { closed, skipped }, a failed read or close among skipped. Any error prints one line and exits 2.
import { readFileSync } from 'node:fs';
import { parseArgs } from 'node:util';
import { REPO } from './approval.mjs';
import { escaped, isMain, json, sh } from './policy.mjs';
import { agentPost } from './thread.mjs';

const STALE_DAYS = 28;
// A question or a running build holds such an issue: the pass proposes and closes none of them.
const HELD = ['cl:in-progress', 'cl:needs-human'];
const JUDGED = ['duplicate', 'overruled'];
const TEXT = { done: 'done in', duplicate: 'duplicate of', overruled: 'overruled by' };

const labels = (issue) => (issue.labels ?? []).map((label) => label.name);
const held = (issue) => labels(issue).some((name) => HELD.includes(name));
// A link to another issue or pull request of the same repository, the evidence the owner reads before answering.
const linkOf = (repo, link, issue) => {
  const prefix = `https://github.com/${repo}/`;
  if (typeof link !== 'string' || link.slice(0, prefix.length).toLowerCase() !== prefix.toLowerCase()) return null;
  const match = /^(issues|pull)\/([1-9]\d*)$/.exec(link.slice(prefix.length));
  return match && Number(match[2]) !== issue ? link : null;
};

// The proposal list from the open issues, the merged pull requests and the run's judged candidates (gh --json output).
export function proposals(repo, { issues, merged, candidates = [], now }) {
  const open = new Map(issues.filter((issue) => !held(issue)).map((issue) => [issue.number, issue]));
  const found = new Map(), skipped = [];
  for (const pull of merged) {
    for (const ref of pull.closingIssuesReferences ?? []) {
      const issue = open.get(ref.number);
      if (issue && ref.url === issue.url && !found.has(issue.number)) found.set(issue.number, { issue: issue.number, reason: 'done', link: pull.url, updatedAt: issue.updatedAt });
    }
  }
  for (const candidate of candidates) {
    const why = !JUDGED.includes(candidate.reason) ? 'a reason other than duplicate or overruled'
      : !open.has(candidate.issue) ? 'not an open issue without cl:in-progress or cl:needs-human'
      : !linkOf(repo, candidate.link, candidate.issue) ? 'no link to another issue or pull request of the repository'
      : found.has(candidate.issue) ? 'already proposed' : null;
    if (why) skipped.push({ issue: candidate.issue, why });
    else found.set(candidate.issue, { issue: candidate.issue, reason: candidate.reason, link: candidate.link, updatedAt: open.get(candidate.issue).updatedAt });
  }
  const before = Date.parse(now) - STALE_DAYS * 86_400_000;
  for (const issue of open.values()) {
    if (!found.has(issue.number) && labels(issue).includes('cl:follow-up') && Date.parse(issue.updatedAt) < before) found.set(issue.number, { issue: issue.number, reason: 'stale', link: issue.url, updatedAt: issue.updatedAt });
  }
  return { repo, at: now, proposals: [...found.values()].sort((a, b) => a.issue - b.issue), skipped };
}

// Why an approved proposal stays open, from what gh issue view printed now and the proposal file's at; null closes it. Any edit, comment or label since the proposal moves updatedAt: the owner approved the issue as it was.
export function keepOpen(view, item, at) {
  if (view.state !== 'OPEN') return 'not open';
  if (held(view)) return 'held by cl:in-progress or cl:needs-human';
  // Fail closed: a missing or unparsable time compares false, so it keeps the issue open.
  if (!(Date.parse(item.updatedAt) <= Date.parse(at))) return 'no updatedAt at or before the proposal';
  if (!(Date.parse(view.updatedAt) <= Date.parse(item.updatedAt))) return 'changed since the proposal';
  return null;
}

const comment = (item) => (item.reason === 'stale' ? 'Closed in the weekly backlog pass: a follow-up untouched for 4 weeks.' : `Closed in the weekly backlog pass: ${TEXT[item.reason]} ${item.link}`);

const gh = (args) => sh(process.cwd(), 'gh', args);

if (isMain(import.meta.url)) {
  try {
    const usage = 'usage: node backlog.mjs propose <owner/repo> --now <ISO time> [--candidates <file>] | close <owner/repo> <proposal file> --issues <n>[,<n>...]';
    const { values, positionals } = parseArgs({ args: process.argv.slice(2), allowPositionals: true, strict: true, options: { now: { type: 'string' }, candidates: { type: 'string' }, issues: { type: 'string' } } });
    const [mode, repo, file, ...rest] = positionals;
    if (!REPO.test(repo ?? '') || rest.length) throw new Error(usage);
    if (mode === 'propose' && !file && values.now && !Number.isNaN(Date.parse(values.now)) && !values.issues) {
      const issues = JSON.parse(gh(['issue', 'list', '-R', repo, '--state', 'open', '--limit', '1000', '--json', 'number,url,labels,updatedAt']));
      const merged = JSON.parse(gh(['pr', 'list', '-R', repo, '--state', 'merged', '--limit', '1000', '--json', 'url,closingIssuesReferences']));
      const candidates = values.candidates ? JSON.parse(readFileSync(values.candidates, 'utf8')) : [];
      if (!Array.isArray(candidates)) throw new Error('the candidates file is no JSON list');
      console.log(json(proposals(repo, { issues, merged, candidates, now: new Date(values.now).toISOString() })));
    } else if (mode === 'close' && file && /^[1-9]\d*(,[1-9]\d*)*$/.test(values.issues ?? '') && !values.now && !values.candidates) {
      const proposal = JSON.parse(readFileSync(file, 'utf8'));
      if (proposal.repo !== repo) throw new Error(`the proposal file is of ${proposal.repo}, not ${repo}`);
      const closed = [], skipped = [];
      for (const number of new Set(values.issues.split(',').map(Number))) {
        const item = proposal.proposals.find((p) => p.issue === number);
        try {
          const why = item ? keepOpen(JSON.parse(gh(['issue', 'view', String(number), '-R', repo, '--json', 'state,labels,updatedAt'])), item, proposal.at) : 'not in the proposal';
          if (why) { skipped.push({ issue: number, why }); continue; }
          gh(['issue', 'close', String(number), '-R', repo, '--reason', item.reason === 'done' ? 'completed' : 'not planned', '--comment', agentPost(comment(item))]);
          closed.push(number);
        } catch (e) {
          // One failed read or close leaves that issue open and the others still go: the report names it.
          skipped.push({ issue: number, why: `failed: ${escaped(String(e.stderr || e.message).trim().split('\n')[0])}` });
        }
      }
      console.log(json({ closed, skipped }));
    } else throw new Error(usage);
  } catch (e) {
    console.error(escaped(String(e.stderr || e.message).trim().split('\n')[0]));
    process.exitCode = 2;
  }
}
