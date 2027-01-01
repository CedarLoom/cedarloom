// `cedarloom health`: how CedarLoom performs, from the watcher's state files and the machine, with no model call. Each check has an id,
// an area, a status (ok, warn, fail or unknown), its value, its threshold and a command to look further.
// Usage: node health.mts [--json]
import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { PLUGIN } from '@cedarloom/shared/plugin-folder';
import { parseArgs } from 'node:util';
import { goneStyles } from '@cedarloom/hosts/short-answers';
import { type Check, type Status } from '@cedarloom/shared/health-check';
import { activeClaims } from '@cedarloom/flow/journal';
import { startTime, withLock } from '@cedarloom/shared/lock';
import { checkStates } from '@cedarloom/config/merge';
import { stateFolder } from '@cedarloom/shared/state';
import { writeFileAtomic } from '@cedarloom/shared/atomic-write';
import { parsed, readLog } from '@cedarloom/shared/log';
import { releaseOf, type Pr } from '@cedarloom/watcher/watch';
import { keepCpu, type Machine, readHost, readMachine } from '@cedarloom/watcher/capacity';
import { readResources } from '@cedarloom/watcher/resources';
import { rounds } from '@cedarloom/shared/task-filters';
import { fold, hoursToMerge, read, tokensKnown } from '@cedarloom/watcher/tasks';
import { continued, endedInQueue, median, total, type Task } from '@cedarloom/shared/task-record';

export type Health = { schema_version: 1; at: string; checks: Check[] };

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
// Past these, a check warns, then fails.
const LIMITS = {
  pollAgeMin: [15, 60], unreadMin: 15, pollSeconds: [120, 600], readyToMergeHours: [24, 72], followUpRounds: [2, 4], failedShare: [0.25, 0.5],
  startupMs: [5000, 15_000], renderMs: [2000, 10_000], routeMs: [1000, 5000], clientErrors: [0, 10], readyWaitHours: [6, 24], staleClaimHours: [24, 72], releaseHours: [12, 48], freeMiB: [256, 64], logErrors: [5, 50], repeatedFailures: [3, 6], tokenRatio: [3, 6],
} as const;

// A value past the warn limit warns, past the fail limit fails; null is unknown.
const over = (value: number | null, [warn, fail]: readonly [number, number]): Status => (value === null ? 'unknown' : value > fail ? 'fail' : value > warn ? 'warn' : 'ok');
const round = (n: number) => Math.round(n * 100) / 100;
// A finding that did not pass names what to look at before its number.
const named = <V extends number | null>(status: Status, what: string | undefined, value: V) => (status === 'ok' || status === 'unknown' || !what ? value : `${what}: ${value}`);
const ref = (t: Task) => `${t.repo}#${t.issue ?? t.pr}`;
// The task with the highest of a number.
const top = (tasks: Task[], of: (t: Task) => number) => tasks.toSorted((a, b) => of(b) - of(a))[0];
// A worker stopped because its pull request merged or closed (records/closed.mts) or somebody else went on with its branch (poll/pull.mts) while it ran, or by a person (starts.mts), did not fail.
const settled = (j: Task['jobs'][number]) => j.reason?.class === 'stopped' && /^(its pull request (merged|closed) while it ran|its head moved to [0-9a-f]+|a session works on its branch|cancelled by cedarloom cancel|stopped by cedarloom stop)$/.test(j.reason.text);

const MOVED_ON: ReadonlySet<string> = new Set(['conflict', 'branch moved']);

const json = <T,>(file: string): T | null => {
  try { return JSON.parse(readFileSync(file, 'utf8')) as T; } catch (e) { if ((e as NodeJS.ErrnoException).code === 'ENOENT') return null; throw e; }
};

// What the checks read; each one that fails to read is unknown, never an error of the command.
export type Sources = { folder: string; now: number; machine: () => Machine | null; containers: () => string[] | null; orphans: () => number | null; goneStyles: () => string[] };

// The workers of jobs.json the watcher has not handled.
const liveJobs = (folder: string) => (json<{ job: string; repo?: string; pr?: number; issue?: number; agent?: string; model?: string; started?: string; worktree?: string | null; handled?: boolean }[]>(join(folder, 'jobs.json')) ?? []).filter((j) => !j.handled);

const defaults = (): Sources => {
  const folder = join(stateFolder(), 'watcher');
  return {
    folder,
    now: Date.now(),
    machine: readMachine,
    // shortcut: containers count only while no worker of jobs.json runs, so a job's own never counts; narrow by label once an idle job's containers are listable.
    containers: () => {
      if (liveJobs(folder).length) return [];
      // Every engine that answers counts: an empty Podman service does not hide the containers of Docker, and a Docker that is a Podman shim lists the same names.
      const names = new Set<string>();
      let answered = false;
      for (const engine of ['podman', 'docker']) {
        try {
          for (const name of execFileSync(engine, ['ps', '--format', '{{.Names}}'], { encoding: 'utf8', timeout: 10_000, stdio: ['ignore', 'pipe', 'ignore'] }).split('\n').filter(Boolean)) names.add(name);
          answered = true;
        } catch { /* the next engine */ }
      }
      return answered ? [...names] : null;
    },
    // A CedarLoom process outside the watcher, its workers and the app, whose parent has ended, as resources.mts attributes it.
    orphans: () => {
      const w = json<{ pid?: number; started?: string; supervisor?: { pid: number; started: string } }>(join(folder, 'watcher.json'));
      const up = (p?: { pid?: number; started?: string } | null) => (p?.pid !== undefined && startTime(p.pid, { excludeExited: true }) === p.started ? p.pid : null);
      const jobs = liveJobs(folder).map((j) => ({ job: j.job, repo: j.repo ?? '', number: j.pr ?? j.issue ?? null, agent: j.agent ?? null, model: j.model ?? null, started: j.started ?? '', worktree: j.worktree ?? null }));
      // A container's processes are in this process table on Linux alone: elsewhere they run in a VM, and their listing, which takes seconds on a loaded machine, tells nothing here.
      const rs = readResources({ jobs, supervisor: up(w?.supervisor), run: up(w), plugin: PLUGIN, folder }, undefined, undefined, undefined, process.platform === 'linux' ? undefined : () => null);
      return rs.components.find((c) => c.id === 'other')?.orphans ?? 0;
    },
    goneStyles,
  };
};

type Found = Omit<Check, 'since' | 'fix'>;
const one = (id: string, area: string, status: Status, value: string | number | null, threshold: string | number | null, command: string): Found => ({ id, area, status, value, threshold, command });

// What to do about a check, by its id, for the checks of the machine alone: none of them names a repository, so an issue of one is public text.
const FIXES: Record<string, string> = {
  'watcher-alive': 'Start the watcher with `cedarloom start`.',
  'stale-claims': 'Release a claim nothing tracks with `cedarloom claim release --owner <name>`.',
  'leftover-containers': 'Stop the containers `podman ps` or `docker ps` lists that no worker uses.',
  'orphan-processes': 'Stop the CedarLoom processes that `cedarloom resources` counts under other and whose parent process has ended.',
  'short-answers': 'Replace the output style your settings name, which no longer exists: `cedarloom setup` names the file and the new value.',
};

// The checks as health.json last recorded them, by id: each keeps the time its status changed.
type Recorded = Record<string, { status: Status; since: string }>;

export function health(src: Sources = defaults()): Health {
  const { folder, now } = src;
  const checks: Found[] = [];
  const guard = (area: string, ids: string[], f: () => Found[]) => {
    try { checks.push(...f()); } catch { checks.push(...ids.map((id) => one(id, area, 'unknown', null, null, 'cedarloom logs'))); }
  };
  const tasks = (() => { try { return fold(read(join(folder, 'tasks.jsonl'))); } catch { return null; } })();
  const week = tasks?.filter((t) => Date.parse(t.start) >= now - 7 * DAY) ?? null;

  guard('watcher', ['watcher-alive', 'watcher-poll-age', 'watcher-poll-duration'], () => {
    const w = json<{ pid?: number; started?: string; polled?: string }>(join(folder, 'watcher.json'));
    const alive = w?.pid !== undefined && startTime(w.pid, { excludeExited: true }) === w.started;
    const age = w?.polled === undefined ? null : (now - Date.parse(w.polled)) / 60_000;
    const poll = json<{ ms?: number }>(join(folder, 'poll.json'));
    return [
      one('watcher-alive', 'watcher', alive ? 'ok' : 'fail', alive ? 'running' : 'not running', 'running', 'cedarloom status'),
      one('watcher-poll-age', 'watcher', alive ? over(age, LIMITS.pollAgeMin) : 'unknown', age === null ? null : round(age), `${LIMITS.pollAgeMin[0]} minutes`, 'cedarloom status'),
      one('watcher-poll-duration', 'watcher', over(poll?.ms === undefined ? null : poll.ms / 1000, LIMITS.pollSeconds), poll?.ms === undefined ? null : round(poll.ms / 1000), `${LIMITS.pollSeconds[0]} seconds`, 'cedarloom logs'),
    ];
  });

  guard('watcher', ['repo-read'], () => {
    const state = json<{ repos?: Record<string, { since: string; error?: string }> }>(join(folder, 'poll.json'));
    // Up to the last poll, a failed one too, which leaves poll.json as it was: a watcher that stopped polling is watcher-poll-age's finding.
    const w = json<{ polled?: string; failed?: string }>(join(folder, 'watcher.json'));
    const polled = Date.parse(w?.polled ?? '');
    const fresh = now - polled <= LIMITS.pollAgeMin[1] * 60_000;
    return Object.entries(state?.repos ?? {}).map(([repo, r]) => {
      const age = (polled - Date.parse(r.since)) / 60_000;
      const status = !fresh ? 'unknown' : age >= LIMITS.unreadMin ? 'warn' : 'ok';
      return one(`repo-read:${repo}`, 'watcher', status, !fresh ? null : named(status, (r.error ?? w?.failed)?.slice(0, 200), Math.round(age)), `read within ${LIMITS.unreadMin} minutes`, 'cedarloom logs --level error');
    });
  });

  guard('throughput', ['merges-per-day', 'ready-to-merge-hours', 'follow-up-rounds', 'failed-runs'], () => {
    if (week === null) throw new Error('no tasks');
    const merged = week.filter((t) => t.outcome === 'merged');
    const started = week.some((t) => !endedInQueue(t));
    const hours = median(merged.flatMap((t) => hoursToMerge(t) ?? []));
    const roundsPerTask = merged.length ? merged.reduce((s, t) => s + rounds(t), 0) / merged.length : null;
    const jobs = week.flatMap((t) => t.jobs).filter((j) => !continued(j.outcome));
    const isFailed = (j: Task['jobs'][number]) => j.outcome !== null && !continued(j.outcome) && !['merged', 'closed', 'question'].includes(j.outcome) && !settled(j);
    const failed = jobs.filter(isFailed);
    const share = jobs.length ? failed.length / jobs.length : null;
    // A record whose tasks all started within the last day has had no day to merge in.
    const young = !tasks?.some((t) => Date.parse(t.start) <= now - DAY);
    const idle = young ? 'unknown' : started && !merged.length ? 'warn' : 'ok';
    const slow = over(merged.length ? hours : null, LIMITS.readyToMergeHours);
    const reworked = over(roundsPerTask, LIMITS.followUpRounds);
    const failing = over(share, LIMITS.failedShare);
    const worstFailed = top(week.filter((t) => t.jobs.some(isFailed)), (t) => t.jobs.filter(isFailed).length);
    return [
      one('merges-per-day', 'throughput', idle, young ? null : named(idle, week.filter((t) => !endedInQueue(t)).map(ref)[0], round(merged.length / 7)), '> 0 with work started', 'cedarloom tasks --since 7d'),
      one('ready-to-merge-hours', 'throughput', slow, named(slow, merged.length ? ref(top(merged, (t) => hoursToMerge(t) ?? 0)!) : undefined, merged.length ? round(hours) : null), `${LIMITS.readyToMergeHours[0]} hours`, 'cedarloom tasks --since 7d'),
      one('follow-up-rounds', 'throughput', reworked, named(reworked, merged.length ? ref(top(merged, rounds)!) : undefined, roundsPerTask === null ? null : round(roundsPerTask)), `${LIMITS.followUpRounds[0]} per merged task`, 'cedarloom tasks --since 7d'),
      one('failed-runs', 'throughput', failing, named(failing, worstFailed && ref(worstFailed), failed.length), `${LIMITS.failedShare[0] * 100}% of ${jobs.length} runs`, 'cedarloom tasks --since 7d'),
    ];
  });

  guard('queue', ['oldest-ready-wait', 'stale-claims'], () => {
    // Every task that still waits, however long ago it queued: an issue left over a week is the one that matters most.
    // Only what the watcher would start now: a watched repository's issue, open and ready at a recent ready read or in the owner's queue.
    const watched = new Set(Object.keys(json<{ repos?: Record<string, unknown> }>(join(folder, 'pulls.json'))?.repos ?? {}).map((r) => r.toLowerCase()));
    const ready = json<Record<string, { read: string; issues: { number: number }[] }>>(join(folder, 'ready.json')) ?? {};
    const queued = new Set((json<string[]>(join(folder, 'queue.json')) ?? []).map((e) => e.toLowerCase()));
    const startable = (t: Task) => {
      const repo = t.repo.toLowerCase();
      const read = ready[repo];
      return watched.has(repo) && (queued.has(`${repo}#${t.issue}`) || (read !== undefined && now - Date.parse(read.read) <= LIMITS.pollAgeMin[1] * 60_000 && read.issues.some((i) => i.number === t.issue)));
    };
    const age = (t: Task) => (now - Date.parse(t.phases.queued!.start)) / HOUR;
    const waiting = (tasks ?? []).filter((t) => t.phases.queued && !t.phases.claimed && t.outcome === null && startable(t));
    const longest = top(waiting, age);
    const oldest = tasks === null ? null : longest ? age(longest) : 0;
    const waits = over(oldest, LIMITS.readyWaitHours);
    const claims = Object.values(activeClaims({ env: { ...process.env, CEDARLOOM_STATE_DIR: dirname(folder) } }).claims).filter((c) => now - Date.parse(c.at) > LIMITS.staleClaimHours[0] * HOUR);
    return [
      one('oldest-ready-wait', 'queue', waits, named(waits, longest && ref(longest), oldest === null ? null : round(oldest)), `${LIMITS.readyWaitHours[0]} hours`, 'cedarloom queue'),
      one('stale-claims', 'queue', claims.length ? 'warn' : 'ok', named(claims.length ? 'warn' : 'ok', [...new Set(claims.map((c) => c.holder))].join(', '), claims.length), `claims older than ${LIMITS.staleClaimHours[0]} hours`, 'cedarloom list'),
    ];
  });

  guard('branches', ['branches'], () => {
    const state = json<{ at?: string; red?: Record<string, { oid: string; since: string }> }>(join(folder, 'poll.json'));
    // A poll.json the watcher stopped writing says nothing of the branches now.
    const fresh = state?.at !== undefined && now - Date.parse(state.at) <= LIMITS.pollAgeMin[1] * 60_000;
    const red = state?.red ?? {};
    // The faults of merge queues the watcher keeps (merge/queue-fault.mts): one holds pull requests until its fix took effect.
    const faults = json<Record<string, { since: string; pulls: object; settled?: string }[]>>(join(folder, 'queue-faults.json')) ?? {};
    const pulls = json<{ repos?: Record<string, unknown>; pulls?: Record<string, { headRefName: string; isCrossRepository: boolean; checks: Pr['checks']; mergeStateStatus: string; createdAt: string }> }>(join(folder, 'pulls.json'));
    const out: Found[] = [];
    for (const repo of Object.keys(pulls?.repos ?? {})) {
      const r = red[repo.toLowerCase()];
      out.push(one(`branch-red:${repo}`, 'branches', !fresh ? 'unknown' : r ? 'fail' : 'ok', !fresh ? null : r ? round((now - Date.parse(r.since)) / HOUR) : 0, 'green', `cedarloom overview`));
      const broken = (faults[repo.toLowerCase()] ?? []).filter((f) => f.settled === undefined && Object.keys(f.pulls).length > 0).map((f) => Date.parse(f.since));
      out.push(one(`queue-broken:${repo}`, 'branches', !fresh ? 'unknown' : broken.length ? 'fail' : 'ok', !fresh ? null : broken.length ? round((now - Math.min(...broken)) / HOUR) : 0, 'no check that fails alike for several pull requests', 'cedarloom overview'));
      const release = Object.entries(pulls?.pulls ?? {}).find(([k, p]) => k.toLowerCase().startsWith(`${repo.toLowerCase()}#`) && releaseOf(p) !== null)?.[1];
      if (!release) { out.push(one(`release-pr:${repo}`, 'branches', 'ok', 0, `${LIMITS.releaseHours[0]} hours`, 'cedarloom todo')); continue; }
      const age = (now - Date.parse(release.createdAt)) / HOUR;
      const bad = checkStates(release.checks).some((c) => c.state === 'red') || release.mergeStateStatus === 'BEHIND';
      // shortcut: its age since it opened stands for the time it was red or behind, which no state file records; track the change once one does.
      out.push(one(`release-pr:${repo}`, 'branches', bad ? over(age, LIMITS.releaseHours) : 'ok', bad ? round(age) : 0, `${LIMITS.releaseHours[0]} hours open, red or behind`, 'cedarloom todo'));
    }
    return out;
  });

  guard('resources', ['cpu-busy', 'free-memory', 'leftover-containers', 'orphan-processes'], () => {
    // The CPU use window spans the two slow listings, so the machine's reading after them need not wait for one.
    keepCpu();
    const containers = src.containers();
    const orphans = src.orphans();
    const m = src.machine();
    const host = readHost(folder);
    const busy = m?.cpu == null ? null : round(m.cpu * 100);
    // The load average decides only where CPU use cannot be read.
    const load = m && m.cpu == null ? round((m.load / m.cores) * 100) : null;
    // Only a lasting use above hardPct fails: the watcher's reading of the last poll, over a minute or more, and the one taken now.
    const hardPct = host?.hardCpuPct ?? 98;
    const w = json<{ polled?: string; machine?: Machine | null }>(join(folder, 'watcher.json'));
    const before = w?.polled !== undefined && now - Date.parse(w.polled) <= LIMITS.pollAgeMin[0] * 60_000 ? w.machine : null;
    const hard = (x: Machine) => (x.cpu == null ? x.load >= (host?.hardLoadPerCore ?? 2) * x.cores : x.cpu * 100 > hardPct);
    const lasting = m && before ? hard(m) && hard(before) : false;
    const free = m ? round(m.available / 2 ** 20) : null;
    return [
      one('cpu-busy', 'resources', (busy ?? load) === null ? 'unknown' : lasting ? 'fail' : 'ok', busy ?? load, busy === null && load !== null ? `${(host?.hardLoadPerCore ?? 2) * 100}% load` : `${hardPct}% busy`, 'cedarloom resources'),
      one('free-memory', 'resources', free === null ? 'unknown' : free < LIMITS.freeMiB[1] ? 'fail' : free < LIMITS.freeMiB[0] ? 'warn' : 'ok', free, `${LIMITS.freeMiB[0]} MiB`, 'cedarloom resources'),
      one('leftover-containers', 'resources', containers === null ? 'unknown' : containers.length ? 'warn' : 'ok', containers === null ? null : containers.length, '0', 'cedarloom resources'),
      one('orphan-processes', 'resources', orphans === null ? 'unknown' : orphans ? 'warn' : 'ok', orphans, '0', 'cedarloom resources'),
    ];
  });

  guard('bugs', ['log-errors', 'repeated-job-failures'], () => {
    const logged = readLog(folder, new Date(now - DAY).toISOString()).split('\n').flatMap((l) => { const p = parsed(l); return p && p.level === 'error' && Date.parse(p.at) >= now - DAY ? [{ at: Date.parse(p.at), text: p.text.replace(/\b[0-9a-f]{7,40}\b|\d+/g, 'N') }] : []; });
    // A pattern counts only while it still occurs: since the watcher's last start, and within its last 3 finished rounds.
    const rounds = json<{ rounds?: string[] }>(join(folder, 'poll.json'))?.rounds ?? [];
    const since = Math.max(logged.findLast((l) => l.text === 'started')?.at ?? 0, rounds.length === 3 ? Date.parse(rounds[0]!) : 0);
    const current = new Set(logged.filter((l) => l.at >= since).map((l) => l.text));
    const errors = logged.flatMap((l) => (current.has(l.text) ? [l.text] : []));
    const worst = [...Map.groupBy(errors, (e) => e)].toSorted((a, b) => b[1].length - a[1].length)[0];
    // A conflict and a moved branch come from the base or the branch moving on, so they repeat without a fault; failed-runs still counts their jobs.
    // other is no one cause, so its ends add up only where their raw reason is the same.
    const failures = Map.groupBy((week ?? []).flatMap((t) => t.jobs).filter((j) => j.reason && !MOVED_ON.has(j.reason.class) && !settled(j)), (j) => (j.reason!.class === 'other' ? `other: ${j.reason!.text.replace(/\s+/g, ' ')}` : j.reason!.class));
    const repeated = [...failures].toSorted((a, b) => b[1].length - a[1].length)[0];
    const noisy = over(worst ? worst[1].length : 0, LIMITS.logErrors);
    return [
      one('log-errors', 'bugs', noisy, named(noisy, worst?.[0].slice(0, 80), worst ? worst[1].length : 0), `${LIMITS.logErrors[0]} of one pattern in 24 hours`, 'cedarloom logs --level error --since 24h'),
      // Without the task history no failure is known, which is no zero.
      one('repeated-job-failures', 'bugs', week === null ? 'unknown' : over(repeated ? repeated[1].length : 0, LIMITS.repeatedFailures), week === null ? null : repeated ? `${repeated[0].slice(0, 80)}: ${repeated[1].length}` : 0, `${LIMITS.repeatedFailures[0]} of one reason in 7 days`, 'cedarloom tasks --since 7d'),
    ];
  });

  guard('tokens', ['tokens-per-task'], () => {
    const spent = (t: Task) => t.jobs.reduce((s, j) => s + (total(j.tokens) ?? 0), 0);
    const known = (week ?? []).filter((t) => tokensKnown(t)).toSorted((a, b) => spent(b) - spent(a));
    const mid = median(known.map(spent));
    const ratio = (t: Task | undefined) => (t && mid > 0 ? spent(t) / mid : null);
    // One large task alone only warns; it fails once a second one is as large.
    const [first, second] = [ratio(known[0]), ratio(known[1])];
    const status = over(second, LIMITS.tokenRatio) === 'fail' ? 'fail' : over(first, LIMITS.tokenRatio) === 'fail' ? 'warn' : over(first, LIMITS.tokenRatio);
    return [one('tokens-per-task', 'tokens', status, named(status, known[0] && ref(known[0]), first === null ? null : round(first)), `${LIMITS.tokenRatio[0]}x the median`, 'cedarloom tasks --since 7d')];
  });

  guard('app', ['app-startup', 'app-render-p95', 'app-route-p95', 'app-client-errors'], () => {
    // The app's lines, those of the last 24 hours for all but its last startup; none where it has not run, which reads unknown.
    let text: string;
    try { text = readFileSync(join(dirname(folder), 'app-metrics.jsonl'), 'utf8'); } catch (e) { if ((e as NodeJS.ErrnoException).code === 'ENOENT') text = ''; else throw e; }
    const all = text.split('\n').flatMap((l) => { try { return [JSON.parse(l) as { at?: string; kind?: string; ms?: number }]; } catch { return []; } });
    // shortcut: the app keeps its newest 2000 route lines, so the route p95 is that of the newest 2000 within 24 hours; raise it by keeping a full day.
    const lines = all.filter((m) => m.at !== undefined && now - Date.parse(m.at) >= 0 && now - Date.parse(m.at) <= DAY);
    const p95 = (kind: string) => { const ms = lines.filter((m) => m.kind === kind).map((m) => m.ms ?? 0).toSorted((a, b) => a - b); return ms.length ? ms[Math.ceil(ms.length * 0.95) - 1] ?? null : null; };
    const startup = all.findLast((m) => m.kind === 'startup')?.ms ?? null;
    const errors = lines.length ? lines.filter((m) => m.kind === 'error').length : null;
    return [
      one('app-startup', 'app', over(startup, LIMITS.startupMs), startup, `${LIMITS.startupMs[0]} ms`, 'cedarloom doctor'),
      one('app-render-p95', 'app', over(p95('render'), LIMITS.renderMs), p95('render'), `${LIMITS.renderMs[0]} ms`, 'cedarloom doctor'),
      one('app-route-p95', 'app', over(p95('route'), LIMITS.routeMs), p95('route'), `${LIMITS.routeMs[0]} ms`, 'cedarloom doctor'),
      one('app-client-errors', 'app', over(errors, LIMITS.clientErrors), errors, `${LIMITS.clientErrors[0]} in 24 hours`, 'cedarloom doctor'),
    ];
  });

  guard('settings', ['short-answers'], () => {
    const gone = src.goneStyles();
    return [one('short-answers', 'settings', gone.length ? 'warn' : 'ok', gone.join(', ') || 'ok', 'a style that exists', 'cedarloom setup')];
  });

  const at = new Date(now).toISOString();
  const before = (() => { try { return json<Recorded>(join(folder, 'health.json')) ?? {}; } catch { return {}; } })();
  return { schema_version: 1, at, checks: checks.map((c) => ({ ...c, since: before[c.id]?.status === c.status ? before[c.id]!.since : at, fix: c.status === 'ok' ? null : FIXES[c.id] ?? null })) };
}

// Written beside the other state of the watcher, whole through a rename, so a reader never sees half of it.
const record = (h: Health): void => {
  const file = join(stateFolder(), 'watcher', 'health.json');
  mkdirSync(dirname(file), { recursive: true, mode: 0o700 });
  // An unknown read keeps the check's last known state, so a fail that reads unknown once is still the same episode when it fails again.
  const before = (() => { try { return json<Recorded>(file) ?? {}; } catch { return {}; } })();
  // The per-repository checks (their id holds a colon) keep their last state while the branches read unknown.
  const kept = h.checks.some((c) => (c.id === 'branches' || c.id === 'repo-read') && c.status === 'unknown') ? Object.entries(before).filter(([id]) => id.includes(':')) : [];
  writeFileAtomic(file, JSON.stringify({ ...Object.fromEntries(kept), ...Object.fromEntries(h.checks.map((c) => [c.id, c.status === 'unknown' && before[c.id] ? before[c.id] : { status: c.status, since: c.since }])) }));
};

const line = (c: Check) => `${c.status.padEnd(7)} ${c.id.padEnd(28)} ${String(c.value ?? '-').padEnd(24)} ${c.threshold ?? '-'}${c.fix === null || c.status === 'unknown' ? '' : `\n        ${c.fix}`}`;

if (import.meta.main) {
  const { values } = parseArgs({ options: { json: { type: 'boolean' } }, strict: true });
  // One run at a time reads the baseline and writes the next, so overlapping runs agree on each check's since; a report whose since no run stored is not printed.
  const state = join(stateFolder(), 'watcher');
  let h: Health;
  try { mkdirSync(state, { recursive: true, mode: 0o700 }); h = withLock(join(state, 'health.lock'), () => { const r = health(); record(r); return r; }, 30_000); } catch (error) { console.error(`health.json not written: ${(error as Error).message}`); process.exit(1); }
  console.log(values.json ? JSON.stringify(h, null, 2) : h.checks.map(line).join('\n'));
}
