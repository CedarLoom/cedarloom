// The machine and the guard before and during a poll: the container engine, the hooks' guard, and follow-ups paused for memory.
import { execFile, execFileSync } from 'node:child_process';
import { join } from 'node:path';
import { HOST_DEFAULTS, type HostConfig } from '@cedarloom/config/host';
import { extensionNotify } from '@cedarloom/extensions/notify';
import { guardProblem } from '@cedarloom/guard/probe';
import { HOSTS, isAgent } from '@cedarloom/hosts/registry';
import { notice } from '@cedarloom/contracts/notify';
import { notify } from '@cedarloom/providers/notify/registry';
import { escaped, watcherEnv } from '@cedarloom/shared/child';
import { requireProgram } from '@cedarloom/shared/lock';
import { chatNotify } from '../chat.mts';
import { endContainers, followUpThrottle, idleJobs, type Machine, measureMachine } from '../capacity.mts';
import { isTaken, DIR, HOUR, type Job, live, loader, log, message, readJson, removals, writeJobs, writeJson } from '../common.mts';
import { wait, waitsOn } from '../ends.mts';
import { ANSWERS, dockerReadings, type Incident, readings, step } from '../machine.mts';
import { endWaits, provider } from '../starts.mts';
import type { JobsPoll } from './jobs.mts';

// How long a follow-up stays paused for memory: it holds its memory while paused, so the readings may not recover without it.
const PAUSE_LIMIT = 30 * 60_000;

// Pauses running follow-ups past a hard memory threshold and resumes paused ones once the readings recover (capacity.mts
// followUpThrottle). One paused PAUSE_LIMIT resumes whatever the readings, and is not paused again. Returns true when any job changed state.
export function throttleFollowUps(
  jobs: Job[],
  running: Set<string>,
  host: { config: HostConfig | null; machine: Machine | null },
  act: (job: Job, command: 'pause' | 'resume') => { paused?: unknown; resumed?: unknown; reason?: unknown } = (j, cmd) => provider(j.sessionProvider, cmd, j.job) as { paused?: unknown; resumed?: unknown; reason?: unknown },
  now = Date.now(),
): boolean {
  const followUps = jobs.filter((j) => !j.handled && !isTaken(j) && !j.stopped && !j.outOfTime && !j.limited && !j.waitedOut && !j.regenerate && j.followUp === true && running.has(live(j)) && (j.paused || !waitsOn(j, 'owner')));
  const overdue = followUps.filter((j) => j.paused && (j.waited ?? []).some((w) => w.cause === 'unwatched' && w.to === undefined && now - Date.parse(w.from) >= PAUSE_LIMIT));
  const decision = followUpThrottle(host.machine, host.config, followUps.filter((j) => !j.pauseSpent && !overdue.includes(j)));
  const steps: [Job, 'pause' | 'resume', string][] = [
    ...overdue.map((j): [Job, 'resume', string] => [j, 'resume', `paused ${PAUSE_LIMIT / 60_000} minutes, the longest a pause lasts`]),
    ...decision.jobs.flatMap((id): [Job, 'pause' | 'resume', string][] => {
      const job = followUps.find((j) => j.job === id);
      return job && decision.action !== 'none' ? [[job, decision.action, decision.reason ?? '']] : [];
    }),
  ];
  let changed = false;
  for (const [job, command, reason] of steps) {
    const at = `${job.repo}${job.pr === undefined ? ` ${job.branch}` : `#${job.pr}`}`;
    try {
      const out = act(job, command);
      if (command === 'pause') {
        if (out.paused === true) {
          job.paused = true;
          wait(job, 'unwatched', now);
          changed = true;
          log(`${at}: worker ${job.job} paused: ${reason}`, 'warn');
        } else log(`${at}: worker ${job.job} not paused: ${escaped(String(out.reason ?? 'not supported'))}`, 'warn');
      } else if (out.resumed === true) {
        delete job.paused;
        if (overdue.includes(job)) job.pauseSpent = true;
        endWaits(job, now, 'unwatched');
        changed = true;
        log(`${at}: worker ${job.job} resumed: ${reason}`);
      } else log(`${at}: worker ${job.job} not resumed: ${escaped(String(out.reason ?? 'not supported'))}`, 'warn');
    } catch (e) {
      log(`${at}: worker ${job.job} not ${command === 'pause' ? 'paused' : 'resumed'}: ${message(e)}`, 'warn');
    }
  }
  return changed;
}

// The machine checks (machine.mts), before each poll, on the engine the user config names (containerEngine) and no other: an unused
// engine holds nothing. Each failed check is logged; a notification goes out at an incident's start and at its recovery, and a Podman
// that does not answer gets one `podman machine start` per incident, which the poll does not wait for.
export async function checkMachine(machine: { incident: Incident | null }) {
  const cfg = loader();
  const engine = cfg.containerEngine;
  if (engine === null) {
    if (machine.incident) log('machine check: no containerEngine, the machine incident ends');
    machine.incident = null;
    return;
  }
  // An incident of the engine the config named before ends: the other engine never reads its check.
  if (machine.incident && !machine.incident.reading.command.startsWith(`${engine} `)) {
    log(`machine check: containerEngine is ${engine} now, the machine incident ends`);
    machine.incident = null;
  }
  // An engine on no folder of PATH fails its answers check.
  const run = (args: string[]) => execFileSync(requireProgram(engine), args, { encoding: 'utf8', env: watcherEnv(), stdio: ['ignore', 'pipe', 'pipe'], timeout: 30_000, killSignal: 'SIGKILL', windowsHide: true });
  const now = engine === 'docker' ? dockerReadings(run) : readings(run, process.platform === 'linux');
  for (const r of now) if (!r.ok) log(`machine check: ${r.check} failed (${r.value})`, 'warn');
  const { incident, notification } = step(machine.incident, now);
  machine.incident = incident;
  if (incident && !incident.started && now.some((r) => r.check === ANSWERS && !r.ok)) {
    incident.started = true;
    const done = (e: unknown) => (e ? log(`machine check: podman machine start failed: ${message(e)}`, 'warn') : log('machine check: podman machine start ran'));
    try { execFile(requireProgram('podman'), ['machine', 'start'], { env: watcherEnv(), timeout: 5 * 60_000, killSignal: 'SIGKILL', windowsHide: true }, done); } catch (e) { done(e); }
  }
  if (notification) await notify(notice(incident ? 'machine incident' : 'machine recovery', notification), cfg.files.user, log, extensionNotify, chatNotify);
}

// The guard's newest failure to run on this host, which hooks/guard/guard.mts keeps in guard-failure.json, and, at the watcher's start
// and hourly after, a guard hook of the watcher's own plugin copy that does not run (packages/guard/src/probe.mts): each logged as an error
// and returned as the owner's notice, once per cause a day, which guard-noticed.json keeps for each. A file that holds no failure throws.
let probed = 0;
type Noticed = { at: string; cause: string; sent: number };
export function guardFailures(now = Date.now()): string[] {
  const noticed = readJson<{ kept?: Noticed; probe?: Noticed }>(join(DIR, 'guard-noticed.json'), {});
  const found: { source: 'kept' | 'probe'; at: string; agent: unknown; cause: unknown }[] = [];
  if (now - probed >= HOUR) {
    probed = now;
    const problem = guardProblem();
    if (problem) found.push({ source: 'probe', at: new Date(now).toISOString(), agent: 'the watcher\'s plugin copy', cause: `its hook does not run: ${problem}` });
  }
  const kept = readJson<unknown>(join(DIR, 'guard-failure.json'), null);
  if (kept !== null) {
    if (typeof kept !== 'object' || typeof (kept as Record<string, unknown>)['at'] !== 'string') throw new Error('guard-failure.json holds no failure');
    const { at, agent, cause } = kept as { at: string; agent?: unknown; cause?: unknown };
    if (!(Date.parse(at) <= Date.parse(noticed.kept?.at ?? ''))) found.push({ source: 'kept', at, agent, cause });
  }
  const notices: string[] = [];
  for (const f of found) {
    const cause = escaped(String(f.cause).slice(0, 200)), last = noticed[f.source];
    if (cause === last?.cause && now - last.sent < 24 * HOUR) continue;
    const repair = (isAgent(f.agent) ? HOSTS[f.agent].repair : null) ?? 'run cedarloom update';
    const line = `the guard could not run on ${escaped(String(f.agent).slice(0, 40))} at ${escaped(f.at.slice(0, 40))} (${cause}): ${repair}, then cedarloom doctor`;
    log(`guard: ${line}`, 'error');
    notices.push(`CedarLoom: ${line}.`);
    noticed[f.source] = { at: f.at, cause, sent: now };
  }
  if (notices.length) writeJson(join(DIR, 'guard-noticed.json'), noticed);
  return notices;
}

// The polls in a row whose machine reading failed after which paused follow-ups resume (throttleFollowUps).
const UNREAD_POLLS = 3;
// Reads the machine, resumes or pauses follow-ups by it, and stops the containers of jobs that ended or idle.
export function restContainers({ cfg, memory, jobs, dropped, running, waiting }: JobsPoll, unhandled: Job[]): ReturnType<typeof measureMachine> {
  const host = measureMachine(DIR);
  // One unreadable reading, as a vm_stat that fails under the pressure that paused follow-ups, resumes none: UNREAD_POLLS in a row do.
  memory.unread = host.machine ? 0 : (memory.unread ?? 0) + 1;
  if ((host.machine || memory.unread >= UNREAD_POLLS) && throttleFollowUps(jobs, running, host)) writeJobs(jobs);
  // A job that ended this poll stops its containers, so the next workers get their memory; its cleanup removes them later. One whose
  // job folder is gone may still run: its containers stay.
  for (const job of unhandled.filter((j) => j.handled && j.worktree && !dropped.has(j))) {
    const lines = removals({ ...endContainers(job.worktree as string, cfg.containerEngine), removed: [] });
    if (lines.length) log(`${job.repo}${job.pr === undefined ? ` ${job.branch}` : `#${job.pr}`}: worker ${job.job} ended: ${lines.join('; ')}`);
  }
  // A job that has waited host.json's containers.idleMinutes, for an answer, its usage limit or set aside, stops its containers too.
  const unrun = unhandled.filter((j) => !j.handled && j.worktree && !dropped.has(j));
  for (const id of idleJobs(unrun.map((j) => ({ job: j.job, runs: !(waiting.has(live(j)) || j.limited || j.waitedOut) })), (memory.idle ??= new Map()), Date.now(), (host.config ?? HOST_DEFAULTS).containerIdleMinutes)) {
    const job = unrun.find((j) => j.job === id) as Job;
    const lines = removals({ ...endContainers(job.worktree as string, cfg.containerEngine), removed: [] });
    if (lines.length) log(`${job.repo}${job.pr === undefined ? ` ${job.branch}` : `#${job.pr}`}: worker ${job.job} idle: ${lines.join('; ')}`);
  }
  return host;
}
