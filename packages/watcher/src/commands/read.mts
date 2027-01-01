// The subcommands that only read: status, resources, list, logs, sensitive, clones, pages, actions and overview. They load nothing of the poll.
import { statSync } from 'node:fs';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { OWNER_KIND_NAMES } from '@cedarloom/contracts/owner-paths';
import { actionCounts } from '@cedarloom/guard/action-log';
import { jiraSite, links } from '@cedarloom/providers/registry';
import { type Level, LEVELS, logLines, readLog } from '@cedarloom/shared/log';
import { CAPS as DEFAULT_CAPS, type Metric, onOf } from '@cedarloom/shared/metrics';
import { readMachine } from '../capacity.mts';
import { applied, capOf, type Caps } from '../caps.mts';
import { cloneDir, DIR, HOUR, isClone, isTaken, isUp, type Job, lead, loader, message, namesOf, POLL_STATE, readDisk, readJobs, readJson, rememberAll, RESOURCES, watchEntries, type Watcher, WATCHER } from '../common.mts';
import { waitsOn } from '../ends.mts';
import { memory } from '../memory-use.mts';
import { heldFiles, type OwnerLists } from '../merge/hold.mts';
import { readActiveTakes, takenOf } from '../records/takes.mts';
import { resources } from '../records/watcher-process.mts';
import { pastReadings } from '../day-readings.mts';
import type { Reading } from '../resources.mts';
import { readCaps, timesOf } from '../starts.mts';
import { runsOf } from '../supervisor.mts';
import { since as sinceOf } from '../tasks.mts';

// Whether the watcher runs, the process `start` started (its supervisor), when its last poll ended, whether one runs now, each scope's use against its
// limits after it and, once it ran, the end line of its last run; when the running watcher and its supervisor started, and the runs of
// the last 7 days in the log (runsOf), and autonomy while the user config sets full. A log that cannot be read gives no runs, and
// a config that cannot be read gives no autonomy; either writes a warning to stderr and exits 1 with the rest of the document.
export function status() {
  const w = readJson<Watcher | null>(WATCHER, null);
  const ended = w ? w.ended ?? null : undefined;
  const running = lead(w);
  const log = join(DIR, 'watcher.log');
  let text = '';
  // The last 7 days, and the running watcher's run from its start.
  const week = new Date(Date.now() - 7 * 24 * HOUR).toISOString();
  const since = running?.at !== undefined && running.at < week ? running.at : week;
  // shortcut: reads the log from that time whole for the runs on each status, 0.2 s with a 3.4 MB log; read its tail from the end once logs grow far past that.
  try { text = readLog(DIR, since); } catch (e) { process.exitCode = 1; console.error(`warning: ${log} not read, no runs: ${message(e)}`); }
  const sup = w?.supervisor;
  let full = false;
  // The user config alone: a refused project config of the folder status runs in must not hide it.
  try { full = loader(undefined, '{}').autonomy.level === 'full'; } catch (e) { process.exitCode = 1; console.error(`warning: config not read, no autonomy: ${message(e)}`); }
  const machine = w?.machine ?? readMachine();
  return {
    running: running !== null, ...(running ? { pid: running.pid } : {}), ...(ended === undefined || running ? {} : { ended }), polled: w?.polled ?? null, began: running ? w?.began ?? null : null, beat: running ? w?.beat ?? null : null, failed: running ? w?.failed ?? null : null, // A watcher that ended leaves its last room check behind, which says nothing now.
    scopes: (w?.scopes ?? []).map((s) => (running === null && 'room' in s ? { ...s, room: null } : s)), machine, log,
    started: isUp(w) ? w.at ?? null : null, supervisor: isUp(sup) ? { pid: sup.pid, started: sup.at ?? null } : null, runs: runsOf(text, Date.now(), isUp(w) && w.level !== 'off'),
    ...(full ? { autonomy: 'full' } : {}),
    // Null before the first cleanup.
    leftovers: readDisk(),
  };
}

// `status --full`: the status with what CedarLoom uses now, the machine's memory use and how many workers run, taken ones included; each
// null with a warning and exit 1 when it is not read. A flag of its own, as Podman's listings take seconds on a loaded machine; macOS' top
// runs beside them.
export async function fullStatus() {
  const failed = (what: string, e: unknown) => { process.exitCode = 1; console.error(`warning: ${what}: ${message(e)}`); return null; };
  const orNull = <T,>(what: string, read: () => T): T | null => { try { return read(); } catch (e) { return failed(what, e); } };
  const used = memory().catch((e: unknown) => failed('memory', e));
  return {
    ...status(),
    resources: orNull('resources', resources),
    runningWorkers: orNull('running workers', () => {
      const { jobs } = readJobs();
      const takes = readActiveTakes((line) => console.error(line));
      return jobs.filter((j) => !j.handled && ['running', 'taken'].includes(statusOf(j, jobs, takes))).length;
    }),
    memory: await used,
  };
}

// `logs [--since <t>] [--level <level>] [-n <lines>]`: the log's lines since --since (sinceOf), at --level or above it (debug: all), the
// last n of them (all), with the log file, its size and the log level of the watcher's last start (null before one).
export function logs(args: string[]) {
  const { values } = parseArgs({ args, options: { since: { type: 'string' }, level: { type: 'string' }, lines: { type: 'string', short: 'n' } } });
  const { level = 'debug', lines } = values;
  if (level === 'off' || !(LEVELS as readonly string[]).includes(level)) throw new Error(`--level takes error, warn, info or debug, not ${level}`);
  if (lines !== undefined && !/^\d{1,9}$/.test(lines)) throw new Error(`-n takes a count of lines, not ${lines}`);
  const file = join(DIR, 'watcher.log');
  const since = values.since === undefined ? null : sinceOf(values.since);
  const text = readLog(DIR, since);
  return { file, bytes: statSync(file, { throwIfNoEntry: false })?.size ?? 0, level: readJson<Watcher | null>(WATCHER, null)?.level ?? null, lines: logLines(text, { since, level: level as Level, n: lines === undefined ? Infinity : Number(lines) }) };
}

// The usage of each metric switched on and its cap in force, the one a stopped job passed (metricsOf): used as the last poll that
// found it running read it (null: not read yet), cap null for none.
export function metricsOf(job: Job, caps: Caps, jobs: Job[], on: Metric[]): Partial<Record<Metric, { used: number | null; cap: number | null }>> {
  const cap = applied(capOf(caps, job, jobs), job.caps ?? {}, on);
  if (job.capped !== undefined) cap[job.capped.metric] = job.capped.cap;
  return Object.fromEntries(on.map((m) => [m, { used: job.used?.[m] ?? null, cap: cap[m] ?? null }]));
}

// The metrics the user config's caps switches on, for list and cap; a config the loader refuses gives the defaults, said with why, so
// its error hides no job.
export function metricsOn(): Metric[] {
  try { return onOf(loader().caps); } catch (e) {
    console.error(`config not read, the default usage metrics apply: ${message(e)}`);
    return onOf(DEFAULT_CAPS);
  }
}

// A job handed back since the last poll stays taken until the next one reads its status: its worker is still stopped.
const statusOf = (j: Job, jobs: Job[], takes: ReturnType<typeof readActiveTakes>) =>
  takenOf(takes, j, jobs) !== null || isTaken(j) ? 'taken' : j.stopped ? 'stopped' : j.waitedOut ? 'waited out' : j.outOfTime ? (j.capped ? 'capped' : j.stalled ? 'stalled' : 'out of time') : j.ended ? 'ended' : j.paused ? 'paused' : waitsOn(j, 'owner') ? 'needs-you' : 'running';

// The workers of jobs.json the watcher has not handled yet, as its last poll left them, each with the flow run whose step it runs (run, absent for none), its agent, model and effort, its metrics (metricsOf), its active
// time and waits until now (timesOf), its last progress (null: none read), its agent's last output (null: its provider named none, the last poll could not read its status, or no poll of the watcher process that runs has ended) and its worktree as its provider last reported it, at its start or in a status (null: none yet).
export function list() {
  const { jobs } = readJobs();
  const now = Date.now();
  const caps = readCaps((line) => console.error(line));
  const takes = readActiveTakes((line) => console.error(line));
  const on = metricsOn();
  // Before the first poll of the watcher process that runs has ended, an output time is an earlier process's reading, which says nothing of the time since.
  const w = readJson<Watcher | null>(WATCHER, null);
  const polled = isUp(w) && w.at !== undefined && (readJson<{ at?: string } | null>(POLL_STATE, null)?.at ?? '') >= w.at;
  return jobs.filter((j) => !j.handled).map((j) => ({
    job: j.job, sessionProvider: j.sessionProvider, repo: j.repo, branch: j.branch, started: j.started,
    ...(j.pr === undefined ? {} : { pr: j.pr }), ...(j.followUp ? { followUp: true } : {}), ...(j.issue === undefined ? {} : { issue: j.issue }), ...(j.tracker === undefined ? {} : { tracker: j.tracker }), ...(j.flow ? { run: j.flow.run } : {}),
    ...(j.conflict ? { conflict: true } : {}), ...(j.review ? { review: true } : {}), ...(j.agent ? { agent: j.agent } : {}), ...(j.model ? { model: j.model } : {}), ...(j.effort ? { effort: j.effort } : {}),
    status: statusOf(j, jobs, takes),
    metrics: metricsOf(j, caps, jobs, on), ...timesOf(j, now), lastProgress: j.lastProgress ?? null, lastOutput: (polled ? j.lastOutput : null) ?? null, worktree: j.worktree ?? null, session: j.session ?? null,
  }));
}

// The changed files of a pull request that bring needs-human back at its merge gate (heldFiles), for the CLI's todo: input is
// {"files": [...], "sensitivePaths": [...], "ownerPaths": {<kind>: {"asks", "allow": [...], "block": [...]}}}, the sensitive paths that
// hold the repository's merges (none where its sensitivePaths row does not ask) and each kind of the built-in list with whether its row
// asks. Links of the base are not read: this calls no GitHub.
export function sensitive(input: string): string[] {
  const doc = JSON.parse(input) as { files?: unknown; sensitivePaths?: unknown; ownerPaths?: Record<string, { asks?: unknown; allow?: unknown; block?: unknown }> } | null;
  const strings = (v: unknown): v is string[] => Array.isArray(v) && v.every((x) => typeof x === 'string');
  const kinds = OWNER_KIND_NAMES.every((k) => typeof doc?.ownerPaths?.[k]?.asks === 'boolean' && strings(doc?.ownerPaths?.[k]?.allow) && strings(doc?.ownerPaths?.[k]?.block));
  if (!strings(doc?.files) || !strings(doc.sensitivePaths) || !kinds) throw new Error('sensitive: input is {"files": [...], "sensitivePaths": [...], "ownerPaths": {<kind>: {"asks", "allow": [...], "block": [...]}}}');
  return heldFiles(doc.files, doc.sensitivePaths, doc.ownerPaths as OwnerLists, []);
}

// The clone the watcher works in for each repository of the JSON list input (cloneDir, by its repos entry's path, case aside), and
// whether the watcher would work there (isClone). It makes no clone and reads no GitHub.
export function clones(input: string): Record<string, { clone: string; cloned: boolean }> {
  const repos = JSON.parse(input) as unknown;
  if (!Array.isArray(repos) || !repos.every((r): r is string => typeof r === 'string')) throw new Error('clones: input is a JSON list of owner/repo');
  const entries = watchEntries(loader());
  rememberAll(repos);
  return Object.fromEntries(repos.map((repo) => {
    const path = entries.get(repo.toLowerCase())?.[1];
    return [repo, { clone: cloneDir(repo, path), cloned: isClone(repo, path) }];
  }));
}

// A provider's address of one page, the sample number or sha in it replaced by its slot; null where the provider gives none, as
// for a host its variables do not name.
const template = (url: () => string, sample: string, slot: string) => {
  try {
    const made = url(), at = made.lastIndexOf(sample);
    return at < 0 ? null : `${made.slice(0, at)}${slot}${made.slice(at + sample.length)}`;
  } catch { return null; }
};
const NUMBER = 987654321987, SHA = 'abcdef0123'.repeat(4);
export type Pages = Record<'repository' | 'issue' | 'pullRequest' | 'item' | 'commit' | 'rules', string | null>;
const repositoryPages = (name: string, repo: string): Pages => {
  const forge = links(name);
  const page = (make: () => string) => { try { return make(); } catch { return null; } };
  const issue = template(() => forge.webUrl(repo, { kind: 'issue', number: NUMBER }), String(NUMBER), '{number}');
  return {
    repository: page(() => forge.cloneUrl(repo).replace(/\.git$/, '')),
    issue,
    // GitLab and Azure DevOps number issues and pull requests apart, so a bare number names neither.
    item: name === 'gitlab' || name === 'azure' ? null : issue,
    pullRequest: template(() => forge.webUrl(repo, { kind: 'pullRequest', number: NUMBER }), String(NUMBER), '{number}'),
    commit: template(() => forge.webUrl(repo, { kind: 'commit', sha: SHA }), SHA, '{sha}'),
    rules: page(() => forge.webUrl(repo, { kind: 'rules' })),
  };
};
// The issue page of a tracker, by its key or path: a forge's own, or Jira's. Linear's names its workspace, which no setting holds.
const trackerIssue = (provider: string, key: string) => {
  try {
    if (provider === 'linear') return null;
    if (provider !== 'jira') return repositoryPages(provider, key).issue;
    const site = jiraSite();
    return site === null ? null : `${site}/browse/${key}-{number}`;
  } catch { return null; }
};

// The web pages of each repository of the JSON list input, of each repository an entry watches and of each tracker of providers.issueMap, by name,
// as its provider names them: {number} and {sha} stand for the page's. It reads no host.
export function pages(input: string): Record<string, Pages> {
  const repos = JSON.parse(input) as unknown;
  if (!Array.isArray(repos) || !repos.every((r): r is string => typeof r === 'string')) throw new Error('pages: input is a JSON list of owner/repo');
  const cfg = loader();
  const all = [...new Set([...repos, ...[...watchEntries(cfg).values()].map(([name]) => name)])];
  rememberAll(all);
  const found: Record<string, Pages> = {};
  for (const repo of all) {
    try {
      const names = namesOf(repo), own = repositoryPages(names.repository, repo);
      // Where another provider keeps the issues, a bare number names neither an issue nor a pull request.
      found[repo] = names.issues === names.repository ? own : { ...own, issue: trackerIssue(names.issues, repo), item: null };
    } catch { /* a repository the config refuses has no pages */ }
  }
  // A watched repository keeps its own pages, also where providers.cfg.issueMap holds its name as a key.
  const own = new Set(all.map((repo) => repo.toLowerCase()));
  for (const [key, { issues }] of Object.entries(cfg.issueMap)) {
    if (own.has(key.toLowerCase())) continue;
    const issue = trackerIssue(issues, key);
    found[key] = { repository: null, issue, pullRequest: null, item: issue, commit: null, rules: null };
  }
  return found;
}

// `resources [--since <t>]`: what CedarLoom uses now, with the readings of its polls since then.
export const resourcesSince = (since?: string) => ({ ...resources(), ...(since === undefined ? {} : { past: pastReadings<Reading>(RESOURCES, sinceOf(since)) }) });

// `actions --since <t>`: the guard's action log since then, counted.
export const actions = (since: string) => actionCounts(sinceOf(since));

// `overview --since <t>`: status, list and actions in one answer, for `cedarloom overview`. An action log that cannot be read gives
// null actions, writes a warning to stderr and exits 1 with the rest.
export function overview(since: string) {
  let counted: ReturnType<typeof actions> | null = null;
  try { counted = actions(since); } catch (e) { process.exitCode = 1; console.error(`warning: action log not read: ${message(e)}`); }
  return { status: status(), list: list(), actions: counted };
}
