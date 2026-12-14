// The improvement step of the tune skill, with features.improve on (docs/monitor.md#improvements). The model groups the failures that
// read prints by cause; this script decides which causes qualify, ranks them and checks each proposal's branch before its push. report
// prints the ranked causes with their pull requests, whatever the switch.
// Usage: node improve.mts read [--since <n>m|h|d | <date>] [--until <n>m|h|d | <date>]   (default: the last 7 days)
//        node improve.mts rank <failures file> <causes file>
//        node improve.mts check <base>   (in a checkout of the CedarLoom repository, on the proposal's branch)
//        node improve.mts report [--since <n>m|h|d | <date>]   (default: the last 7 days)
import { appendFileSync, mkdirSync, readFileSync, realpathSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { isAbsolute, join, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { program } from '../../hooks/git-program.mts';
import { byAgent } from '../../pipeline/thread.mjs';
import { hookFreeGit } from '../../watcher/delete-branch.mjs';
import { escaped, sh } from '../../watcher/policy.mjs';
import { findings, read, since, type Event } from '../../watcher/tasks.mts';
import type { Text } from '../../watcher/watch.mts';
import { resolveConfig } from '../workflow/config.mts';

const PLUGIN = fileURLToPath(new URL('../..', import.meta.url));
// The plugin's folder in the CedarLoom repository, and the folders of the plugin a proposal may change: its instruction surfaces, of
// which it changes Markdown files only. claude-code/agents/ is the source of the agents; .github/scripts/host-files.mjs writes their
// copies for the other hosts (copies).
const PLUGIN_PATH = 'plugins/cedarloom/';
const SURFACES = ['skills/', 'instructions/', 'claude-code/agents/', 'hosts/'];
// The review agent's definition, the surface the owner's replies to its reviews give feedback on.
const REVIEW_AGENT = 'claude-code/agents/review.md';
// The severity of a failure by its source: a failed job lost its work, an owner's reply to a review corrected it, a rubric score below
// passing flagged it. A cause takes the highest severity of its failures.
const SEVERITY = { job: 3, review: 2, score: 1 } as const;
// The job outcomes that count as failed: the job ended without its work, not by the owner's stop, a host's refusal, a usage limit or a question.
const FAILED = ['failed', 'timed out', 'stalled', 'capped'];
// A cause qualifies when seen in this many runs; at most this many proposals open.
const MIN_RUNS = 2;
const MAX_PROPOSALS = 3;
// The most characters of one text of a failure.
const PART = 1_000;

type Failure = { run: string; source: keyof typeof SEVERITY; repo: string | null; pr: number | null } & Record<string, unknown>;
type Cause = { cause: string; surface: string; runs: string[]; rule: string | null; change: string };
export type Ranked = { cause: string; surface: string; runs: number; severity: number; score: number; proposal: boolean; reason: string; change: string; branch: string };
type PullRequest = { number: number; url: string; state: 'open' | 'merged' | 'closed'; draft: boolean };

const stateDir = () => {
  const xdg = process.env['XDG_STATE_HOME'];
  return join(xdg && isAbsolute(xdg) ? xdg : join(homedir(), '.local', 'state'), 'cedarloom');
};
const onSurface = (path: string) => path.endsWith('.md') && SURFACES.some((s) => path.startsWith(s));
// The files host-files.mjs writes from a surface, as repository paths: an agent's copy for Antigravity, Codex and OpenCode.
function copies(surface: string): string[] {
  const agent = /^claude-code\/agents\/([\w-]+)\.md$/.exec(surface)?.[1];
  return agent ? [`agents/${agent}.md`, `codex/agents/cedarloom-${agent}.toml`, `opencode/agents/cedarloom-${agent}.md`].map((p) => PLUGIN_PATH + p) : [];
}
// The branch a cause's proposal is pushed to.
const branchOf = (cause: string) => `tune/${cause.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '')}`;
const part = (text: string) => (text.length > PART ? `${text.slice(0, PART)}...` : text);
const lines = <T,>(text: string) => text.split('\n').filter(Boolean).map((line) => JSON.parse(line) as T);

// The owner's replies to the reviewer's texts on one pull request, each as feedback on the review agent. Agents post as self, so a
// reviewer text is self's agent text with findings (the review kind of the workflow's text.mts); a reply is self's text that is no
// agent text, after a reviewer text with no other agent text between them, such as a fixer's answer in a thread.
export function feedback(texts: Text[], self: string): { review: string; reply: string; at: string }[] {
  const own = (t: Text) => t.author?.toLowerCase() === self.toLowerCase();
  let last: Text | undefined;
  const out: { review: string; reply: string; at: string }[] = [];
  for (const t of texts.filter((t) => !Number.isNaN(Date.parse(t.at))).toSorted((a, b) => Date.parse(a.at) - Date.parse(b.at))) {
    if (byAgent(t.body)) last = own(t) && Object.values(findings(t.body)).some(Boolean) ? t : undefined;
    else if (last && own(t) && t.body.trim()) out.push({ review: part(last.body), reply: part(t.body), at: t.at });
  }
  return out;
}

// The texts of pull request n, as the watcher reads them (watcher/cedarloom.mts texts).
function texts(gh: (...args: string[]) => string, repo: string, n: number): Text[] {
  const fields = (at: string) => `.[] | {author: .user.login, association: .author_association, body: (.body // ""), at: ${at}}`;
  return [
    ...lines<Text>(gh('api', `repos/${repo}/issues/${n}/comments`, '--paginate', '--jq', fields('.created_at'))).map((t) => ({ ...t, kind: 'comment' as const })),
    ...lines<Text>(gh('api', `repos/${repo}/pulls/${n}/reviews`, '--paginate', '--jq', fields('.submitted_at'))).map((t) => ({ ...t, kind: 'review' as const })),
    ...lines<Text>(gh('api', `repos/${repo}/pulls/${n}/comments`, '--paginate', '--jq', fields('.created_at'))).map((t) => ({ ...t, kind: 'review comment' as const })),
  ];
}

// The failures of [from, until): the failed rubric scores of scores.jsonl, the failed jobs of tasks.jsonl and the owner's replies to
// the reviewer on the pull requests that merged or closed then. A run is a task: repo#issue, else repo#pr, as fold joins a pull
// request to its issue (GitHub numbers both in one series); a job with neither, or a local session, is a run of its own, one with
// the jobs it continued (first).
function failures(from: string, until: string, gh: (...args: string[]) => string): Failure[] {
  const inWindow = (t: string) => t >= from && t < until;
  const events = read(join(stateDir(), 'watcher', 'tasks.jsonl'));
  const ended = events.filter((e): e is Extract<Event, { event: 'ended' }> => e.event === 'ended');
  const chainOf = new Map<string | null, string>(ended.map((e) => [e.job, e.first ?? e.job]));
  const issueOf = new Map(events.flatMap((e) => (e.issue !== null && e.pr !== null ? [[`${e.repo.toLowerCase()}#${e.pr}`, e.issue] as const] : [])));
  const taskOf = (repo: string, issue: number | null, pr: number | null, alone: string) => {
    const n = issue ?? (pr === null ? null : (issueOf.get(`${repo.toLowerCase()}#${pr}`) ?? pr));
    return n === null ? alone : `${repo.toLowerCase()}#${n}`;
  };
  let scores: { at: string; scorer: string; label: string; reason: string; passed: boolean; repo: string | null; issue: number | null; pr: number | null; job: string | null; sessions: string[] }[] = [];
  try { scores = readFileSync(join(stateDir(), 'scores.jsonl'), 'utf8').split('\n').flatMap((line) => { try { return line ? [JSON.parse(line)] : []; } catch { return []; } }); } catch (e) { if ((e as NodeJS.ErrnoException).code !== 'ENOENT') throw e; }
  const self = gh('api', 'user', '--jq', '.login').trim();
  const closed = events.filter((e) => e.event === 'closed' && e.pr !== null && inWindow(e.at));
  return [
    ...scores.filter((r) => !r.passed && inWindow(r.at) && (r.repo || r.sessions.length)).map((r): Failure => ({
      run: r.repo ? taskOf(r.repo, r.issue, r.pr, `${r.repo} ${chainOf.get(r.job) ?? r.job}`) : `session ${r.sessions[0]}`, source: 'score', repo: r.repo, pr: r.pr, scorer: r.scorer, label: r.label, reason: r.reason,
    })),
    ...ended.filter((e) => e.outcome !== null && FAILED.includes(e.outcome) && inWindow(e.at)).map((e): Failure => ({
      run: taskOf(e.repo, e.issue, e.pr, `${e.repo} ${e.first ?? e.job}`), source: 'job', repo: e.repo, pr: e.pr, issue: e.issue, job: e.job, kind: e.kind, outcome: e.outcome, host: e.host, sessions: e.sessions,
    })),
    ...closed.flatMap((e) => feedback(texts(gh, e.repo, e.pr!), self).map((f): Failure => ({ run: taskOf(e.repo, e.issue, e.pr, ''), source: 'review', repo: e.repo, pr: e.pr, surface: REVIEW_AGENT, ...f }))),
  ];
}

const isString = (v: unknown): v is string => typeof v === 'string' && v.trim() !== '';

// The causes of the model, checked against the failures they group: each names a surface of the plugin that exists, the runs of the
// failures it groups and, where the plugin already states a rule against it, that rule.
function causesOf(value: unknown, known: Set<string>): Cause[] {
  if (!Array.isArray(value)) throw new Error('the causes file must hold a JSON array');
  const branches = new Map<string, number>();
  return value.map((c: Partial<Cause>, i) => {
    const at = `cause ${i + 1}`;
    if (!isString(c?.cause) || !isString(c.change)) throw new Error(`${at}: cause and change must be non-empty text`);
    const branch = branchOf(c.cause);
    if (branch === 'tune/') throw new Error(`${at}: cause must hold a letter a-z or a digit, for its branch tune/<cause in kebab case>`);
    if (branches.has(branch)) throw new Error(`${at}: cause ${branches.get(branch)} has its branch ${branch}`);
    branches.set(branch, i + 1);
    if (!isString(c.surface) || normalize(c.surface) !== c.surface || !onSurface(c.surface) || !statSync(join(PLUGIN, c.surface), { throwIfNoEntry: false })?.isFile()) throw new Error(`${at}: surface must be a Markdown file of the plugin under ${SURFACES.join(', ')}, not ${JSON.stringify(c.surface)}`);
    if (!Array.isArray(c.runs) || !c.runs.length || !c.runs.every(isString)) throw new Error(`${at}: runs must list the runs of its failures`);
    const unknown = c.runs.filter((r) => !known.has(r));
    if (unknown.length) throw new Error(`${at}: the failures hold no run ${unknown.join(', ')}`);
    if (c.rule !== null && !isString(c.rule)) throw new Error(`${at}: rule must be null or the rule it ignored`);
    return { cause: c.cause, surface: c.surface, runs: [...new Set(c.runs)], rule: c.rule, change: c.change };
  });
}

// The causes ranked by the runs they affect times their severity, each with whether it yields a proposal and why. A cause qualifies
// when seen in MIN_RUNS runs and no existing rule against it was ignored; the top MAX_PROPOSALS that qualify become proposals.
export function rank(found: Failure[], causes: Cause[]): Ranked[] {
  const severityOf = new Map<string, number>();
  for (const f of found) severityOf.set(f.run, Math.max(severityOf.get(f.run) ?? 0, SEVERITY[f.source]));
  let proposals = 0;
  return causes
    .map((c) => {
      const severity = Math.max(...c.runs.map((r) => severityOf.get(r)!));
      return { ...c, severity, score: c.runs.length * severity };
    })
    .sort((a, b) => b.score - a.score || b.runs.length - a.runs.length || a.cause.localeCompare(b.cause))
    .map((c) => {
      const why = c.rule !== null ? `an existing rule was ignored, so more text would not prevent it: ${c.rule}`
        : c.runs.length < MIN_RUNS ? `seen in ${c.runs.length} run, a proposal needs ${MIN_RUNS}`
        : proposals >= MAX_PROPOSALS ? `ranked below the top ${MAX_PROPOSALS} proposals`
        : null;
      if (why === null) proposals++;
      return { cause: c.cause, surface: c.surface, runs: c.runs.length, severity: c.severity, score: c.score, proposal: why === null, reason: why ?? `seen in ${c.runs.length} runs at severity ${c.severity}`, change: c.change, branch: branchOf(c.cause) };
    });
}

// Why the branch's diff against base is no proposal, or none: it changes one Markdown file of an instruction surface, with the copies
// host-files.mjs writes from it, adds or deletes no file, and removes at least as many lines of the surface as it adds. numstat: git
// diff --numstat -z of the changed files; others: the files it adds, deletes or changes in type.
export function refusals(numstat: string, others: string[]): string[] {
  const files = numstat.split('\0').filter(Boolean).map((entry) => {
    const [added = '', removed = '', ...path] = entry.split('\t');
    return { added: Number(added), removed: Number(removed), path: path.join('\t') };
  });
  const out = others.map((path) => `${escaped(path)}: a proposal adds or deletes no file`);
  const surfaces = files.filter((f) => f.path.startsWith(PLUGIN_PATH) && onSurface(f.path.slice(PLUGIN_PATH.length)));
  const copied = surfaces.length === 1 ? copies(surfaces[0]!.path.slice(PLUGIN_PATH.length)) : [];
  out.push(...files.filter((f) => !surfaces.includes(f) && !copied.includes(f.path)).map((f) => `${escaped(f.path)} is outside the instruction surfaces, the Markdown files under ${SURFACES.map((s) => PLUGIN_PATH + s).join(', ')}`));
  const [surface] = surfaces;
  if (surfaces.length !== 1 || !surface) out.push(`a proposal changes one instruction surface, a Markdown file under ${SURFACES.map((s) => PLUGIN_PATH + s).join(', ')}; the branch changes ${surfaces.length}`);
  // git counts no lines of a binary file: -.
  else if (Number.isNaN(surface.added)) out.push(`${escaped(surface.path)} is binary`);
  else if (surface.added > surface.removed) out.push(`the branch adds ${surface.added} lines to ${escaped(surface.path)} and removes ${surface.removed}: a proposal replaces text rather than appends`);
  return out;
}

// The pull request of each branch in the CedarLoom repository, the newest from a branch of its own, in one query: an alias per branch.
function pullRequests(gh: (...args: string[]) => string, branches: string[]): Map<string, PullRequest> {
  if (!branches.length) return new Map();
  const query = `query(${branches.map((_, i) => `$b${i}: String!`).join(', ')}) { repository(owner: "CedarLoom", name: "cedarloom") { ${branches.map((_, i) => `b${i}: pullRequests(headRefName: $b${i}, first: 10, orderBy: {field: CREATED_AT, direction: DESC}) { nodes { number url state isDraft isCrossRepository } }`).join(' ')} } }`;
  type Node = { number: number; url: string; state: string; isDraft: boolean; isCrossRepository: boolean };
  const found = (JSON.parse(gh('api', 'graphql', '-f', `query=${query}`, ...branches.flatMap((b, i) => ['-f', `b${i}=${b}`]))) as { data: { repository: Record<string, { nodes: Node[] }> } }).data.repository;
  return new Map(branches.flatMap((b, i) => {
    const pr = found[`b${i}`]?.nodes.find((n) => !n.isCrossRepository);
    return pr ? [[b, { number: pr.number, url: pr.url, state: pr.state.toLowerCase() as PullRequest['state'], draft: pr.isDraft }] as const] : [];
  }));
}

// The causes of improvements.jsonl ranked in [from, until): the newest row of each, by score, each with its branch's pull request or
// null, and the pull requests counted by state. A line a crash cut off is left out.
function report(from: string, until: string, gh: () => (...args: string[]) => string) {
  let text = '';
  try { text = readFileSync(join(stateDir(), 'improvements.jsonl'), 'utf8'); } catch (e) { if ((e as NodeJS.ErrnoException).code !== 'ENOENT') throw e; }
  const newest = new Map<string, Ranked & { at: string }>();
  for (const line of text.split('\n')) {
    let row: (Ranked & { at: string }) | null;
    try { row = JSON.parse(line) as typeof row; } catch { continue; }
    if (typeof row?.at !== 'string' || typeof row.cause !== 'string' || row.at < from || row.at >= until) continue;
    const seen = newest.get(row.cause);
    if (!seen || seen.at <= row.at) newest.set(row.cause, row);
  }
  const ranked = [...newest.values()].sort((a, b) => b.score - a.score || b.runs - a.runs || a.cause.localeCompare(b.cause));
  const branches = [...new Set(ranked.flatMap((r) => (isString(r.branch) ? [r.branch] : [])))];
  const prs = branches.length ? pullRequests(gh(), branches) : new Map<string, PullRequest>();
  const causes = ranked.map(({ cause, surface, runs, severity, score, proposal, reason, change, branch }) => ({ cause, surface, runs, severity, score, proposal, reason, change, pullRequest: prs.get(branch) ?? null }));
  const counts = { open: 0, merged: 0, closed: 0 };
  // Each pull request once: causes of other names in other runs can share a branch.
  for (const pr of new Map(causes.flatMap((c) => (c.pullRequest ? [[c.pullRequest.number, c.pullRequest] as const] : []))).values()) counts[pr.state]++;
  return { window: { since: from, until }, causes, counts };
}

// gh as an absolute program, run in the current folder.
function ghHere(): (...args: string[]) => string {
  const gh = program('gh');
  if (!gh) throw new Error('gh is in no absolute folder of PATH');
  return (...a) => sh(process.cwd(), gh, a);
}

function main(args: string[]) {
  const [command, ...rest] = args;
  if (command === 'report') {
    const { values } = parseArgs({ args: rest, options: { since: { type: 'string' } } });
    return console.log(JSON.stringify(report(since(values.since ?? '7d'), new Date().toISOString(), ghHere), null, 2));
  }
  if (!resolveConfig({ project: null }).features.improve) throw new Error('features.improve is off; turn it on in the user config: cedarloom config set features.improve true');
  if (command === 'read') {
    const { values } = parseArgs({ args: rest, options: { since: { type: 'string' }, until: { type: 'string' } } });
    const from = since(values.since ?? '7d');
    const until = values.until === undefined ? new Date().toISOString() : since(values.until);
    if (from >= until) throw new Error(`--since ${from} is not before --until ${until}`);
    console.log(JSON.stringify({ window: { since: from, until }, failures: failures(from, until, ghHere()) }, null, 2));
  } else if (command === 'rank' && rest.length === 2) {
    const [found, given] = rest.map((file) => JSON.parse(readFileSync(file, 'utf8')));
    if (!Array.isArray(found?.failures)) throw new Error(`${rest[0]}: not the output of improve.mts read`);
    const ranked = rank(found.failures, causesOf(given, new Set(found.failures.map((f: Failure) => f.run))));
    mkdirSync(stateDir(), { recursive: true, mode: 0o700 });
    const at = new Date().toISOString();
    // Each row after a line break, as scores.jsonl: a write a crash cut off stays a line of its own.
    for (const r of ranked) appendFileSync(join(stateDir(), 'improvements.jsonl'), `\n${JSON.stringify({ at, window: found.window, ...r })}`);
    console.log(JSON.stringify(ranked, null, 2));
  } else if (command === 'check' && rest.length === 1) {
    const git = hookFreeGit(process.cwd());
    const diff = (...args: string[]) => git('-c', 'core.quotePath=false', 'diff', '--no-renames', '-z', ...args, `${rest[0]}...HEAD`);
    const out = refusals(diff('--numstat', '--diff-filter=M'), diff('--name-only', '--diff-filter=m').split('\0').filter(Boolean));
    if (out.length) throw new Error(`refused, push nothing:\n${out.join('\n')}`);
    console.log('ok');
  } else throw new Error('usage: improve.mts read [--since <time>] [--until <time>] | rank <failures file> <causes file> | check <base> | report [--since <time>]');
}

const isMain = () => { try { return realpathSync(process.argv[1] ?? '') === realpathSync(fileURLToPath(import.meta.url)); } catch { return false; } };
if (isMain()) {
  try { main(process.argv.slice(2)); } catch (e) {
    console.error(`improve: ${(e as Error).message}`);
    process.exitCode = 1;
  }
}
