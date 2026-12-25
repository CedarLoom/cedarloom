// The watcher's own runs beside workers: the weekly analysis (pollAnalyze), Kaizen's own runs (pollKaizen), and the end of each; and the plan a flow run files (filedPlan).
import { spawn } from 'node:child_process';
import { closeSync, openSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { running as workerRuns, startTime } from '@cedarloom/shared/lock';
import { signalGroup } from '@cedarloom/shared/process-group';
import { budget } from '@cedarloom/providers/registry';
import { sameRepo } from '@cedarloom/shared/repository';
import { escaped } from '@cedarloom/shared/child';
import { agentPost } from '@cedarloom/shared/thread';
import { hookSettings } from '@cedarloom/config/config';
import { inHours } from '@cedarloom/config/grade';
import { inMode } from '@cedarloom/config/triggers';
import { modeOf } from '@cedarloom/shared/order';
import { CHILDREN, improvers, judges as judgesOf, modelName } from './judges.mts';
import { fileRunPlan } from './schedules.mts';
import { ANALYZE_AT, ANALYZE_REPO, analyzeBrief, analyzeDue, analyzes, draftBody, skipped, toFile, type Cause } from './analyze.mts';
import type { Check } from '@cedarloom/shared/health-check';
import { healthIssues } from './health-issues.mts';
import { type Candidate, type Config, DIR, exec, type Job, HEALTH, KAIZEN, labelsOf, KAIZEN_AUTO, KAIZEN_AUTO_LOG, live, log, type Memory, message, note, noteHeld, ownerStep, ownRepository, type Poll, readJson, repositoryOf, SCHEDULES, trackerOf, watched, writeJson } from './common.mts';
import { admitted, hostRoom, MIN_ROOM, queue, scopeHeld, startWorker } from './starts.mts';
import { listRuns } from '@cedarloom/flow/journal';
import { isFlowRun } from './runs/facts.mts';
import { backgroundRun } from './background.mts';
import type { Status } from '@cedarloom/contracts/session';

// Queues the start of the analysis of repo (pollAnalyze), after the ready issues: while no pickable ready issue of repo waits
// (readyWaits), no background trigger's run of it is open (backgroundRun), build's Claude candidates have room under the cap, the candidate's usage room is above MIN_ROOM (unknown room counts as room) and its
// scope's limits have room. Then mark records the start and gives the brief, or null when the run has nothing to do; a
// start that fails, or a brief that cannot be made, runs again on its next trigger, and one a take check holds on the next poll.
function queueRun(poll: Poll, { repo, run, at, clone, base, cfg, by }: { repo: string; run: 'analyze'; at: string; clone: () => string; base: string; cfg: Config; by: string }, mark: () => string | null) {
  const build = cfg.models.analyze;
  queue(poll, { repo, work: 'scheduled', at, title: `${run} run` }, (hold) => {
    if (poll.readyWaits.has(repo.toLowerCase())) return hold('held: a ready issue waits');
    const open = backgroundRun(repo, cfg, new Date(), listRuns({ only: isFlowRun }).runs);
    if (open) return hold(`held: ${open}`);
    const room = admitted(poll, { build, only: 'claude' });
    if (!room.fits) return hold(`held: ${room.line}`);
    if (room.room !== null && room.room <= MIN_ROOM) return hold(`held: the usage room of ${room.candidate?.agent} is not above ${MIN_ROOM}%`);
    const limit = scopeHeld(poll, repo, false);
    if (limit) return hold(`held: ${limit}`);
    const marked = readJson<Record<string, unknown>>(SCHEDULES, {});
    try {
      const text = mark();
      if (text === null) return note(poll, at, 'nothing to do, not started');
      const job = startWorker(clone(), text, { repo, branch: `cedarloom/${run}`, schedule: run }, base, room, poll);
      poll.running.add(live(job));
      note(poll, at, `started ${job.job} by ${by}`);
    } catch (e) {
      // A take check (an unreadable take run since the poll's read) holds the start until the next poll, which reads the takes again:
      // the trigger stays due.
      if (message(e) === 'skip: taken') { writeJson(SCHEDULES, marked); return hold('skip: taken'); }
      hold(`not started, runs again on its next trigger: ${message(e)}`, null);
    }
  });
}
// The weekly analysis (analyze.mts) of ANALYZE_REPO: while monitor.analyze is on, one run on models.analyze's Claude candidates at
// ANALYZE_AT, started as a scheduled run (queueRun). schedules.json keeps its last start under "<repo> analyze", so a switch turned
// on waits for its next time and a restart starts nothing twice.
export function pollAnalyze(repo: string, clone: () => string, base: string, cfg: Config, poll: Poll) {
  const k = `${repo.toLowerCase()} analyze`;
  const on = analyzes(cfg.monitor.analyze, repo);
  // A value that is no time (a hand edit) counts as never seen.
  const stored = readJson<Record<string, { last?: unknown } | null>>(SCHEDULES, {})[k]?.last;
  const was = typeof stored === 'string' ? Date.parse(stored) : NaN;
  const last = Number.isNaN(was) ? undefined : was;
  const now = Date.now();
  // First seen on, its last start is now, so it waits for its next time; while off, none, so switched on again it waits too.
  const keep = on ? last ?? now : undefined;
  const save = (t: number | undefined) => writeJson(SCHEDULES, { ...readJson<Record<string, unknown>>(SCHEDULES, {}), [k]: { last: t === undefined ? undefined : new Date(t).toISOString() } });
  if (keep !== last) save(keep);
  if (!analyzeDue({ on, repo, last, now })) return;
  const at = `${repo} analyze run`;
  const mode = modeOf(cfg.watch, repo);
  if (mode !== 'build') return noteHeld(poll, at, `due, held: ${inMode(mode)}`);
  queueRun(poll, { repo, run: 'analyze', at, clone, base, cfg, by: `its time ${ANALYZE_AT}` }, () => {
    save(now);
    return analysisBrief(repo);
  });
}
// The open issues of repo, for skipped(): shortcut: the newest 1000.
const openIssues = (repo: string) => trackerOf(repo).list(repo, { state: 'open', limit: 1000 });
// The list of the mishap log's one writer, the kaizen skill's script.
const SKILL_RUN = fileURLToPath(new URL('../../shared/src/skill-run.mts', import.meta.url));
const mishapList = (...args: string[]) => exec(process.execPath, [SKILL_RUN, 'kaizen', 'mishap.mts', 'list', ...args]);
const mishapCauses = () => (JSON.parse(mishapList('--json')) as { schema_version: number; causes: Cause[] });
// The mishap folder, by the first line of the plain list.
function mishapFolder(): string {
  const dir = /^folder: (.+)$/m.exec(mishapList())?.[1];
  if (dir === undefined) throw new Error('the mishap list names no folder');
  return dir;
}
// The analysis's brief (analyzeBrief): the mishap list --json and the cause files in the mishap folder, without the causes skipped()
// skips by repo's open issues, and kaizen.mts of the last 7 days, without and with --rows; null when no cause is left.
function analysisBrief(repo: string): string | null {
  const doc = mishapCauses();
  const skip = skipped(doc.causes, openIssues(repo));
  const causes = doc.causes.filter((c) => !skip.has(c.slug));
  if (!causes.length) return null;
  const dir = mishapFolder();
  const files = causes.map((c) => ({ slug: c.slug, text: readFileSync(join(dir, `${c.slug}.md`), 'utf8') }));
  return analyzeBrief({ list: JSON.stringify({ ...doc, causes }, null, 2), files, measures: exec(process.execPath, [KAIZEN]).trim(), rows: exec(process.execPath, [KAIZEN, '--rows']).trim(), health: exec(process.execPath, [HEALTH, '--json']).trim() });
}
// The names a filed draft must not name: the watched repositories and the other repositories of the watched owners (watched() lists
// them, also on the first poll after a restart), the repositories of the last 7 days' jobs, which the brief's rows name, each as owner/repo,
// by its name and by its owner, the owners watch.owners lists and the watcher's login; all but the analysis repository, its name and its owner.
function privateNames(cfg: Config, memory: Memory): string[] {
  memory.self ||= ownRepository().login();
  const listed = watched(cfg, memory).map(([r]) => r);
  const rows = (JSON.parse(exec(process.execPath, [KAIZEN, '--rows'])) as { repo: string | null }[]).flatMap((r) => (r.repo ? [r.repo] : []));
  const repos = [...listed, ...[...memory.discovered.values()].flatMap((d) => d.listed.map((l) => l.nameWithOwner)), ...rows];
  const names = [...repos, ...repos.flatMap((r) => r.split('/')), ...Object.keys(cfg.watch.owners), memory.self, ...(memory.appBotCache ? [memory.appBotCache.login, memory.appBotCache.login.slice(0, -5)] : [])];
  const own = [ANALYZE_REPO, ...ANALYZE_REPO.split('/')].map((n) => n.toLowerCase());
  return [...new Set(names.filter((n) => n && !own.includes(n.toLowerCase())))];
}
// The end of the analysis: each draft of a done run's result that toFile passes, with the causes and open issues read again so a cause
// decided or named during the run is skipped, is filed with the agent line as an issue labelled PLAN for the owner to plan. A run that
// asks, and any other end, files nothing.
export function endAnalysis(job: Job, s: Status, cfg: Config, memory: Memory): string {
  const reason = s.result?.question ? `it asks: ${s.result.question.text}` : s.result?.reason || s.reason;
  if (job.stopped || s.status !== 'done' || !s.result || s.result.question) return `no draft filed${reason ? `: ${reason}` : ''}`;
  try {
    const { causes } = mishapCauses();
    const { file, dropped } = toFile(s.result.drafts ?? [], { causes: causes.map((c) => c.slug), skip: skipped(causes, openIssues(job.repo)), private: privateNames(cfg, memory) });
    const lines = file.map((d) => {
      try { return `${d.slug} filed as ${trackerOf(job.repo).create(job.repo, d.title, [labelsOf(job.repo).plan], agentPost(draftBody(d)))}`; } catch (e) { return `${d.slug} not filed: ${message(e)}`; }
    });
    const out = [...lines, ...dropped.map((d) => `${d.slug ?? 'a draft'} not filed: ${d.why}`)];
    return out.length ? out.join('; ') : `no draft${s.result.summary ? `: ${s.result.summary.slice(0, 300)}` : ''}`;
  } catch (e) { return `no draft filed: ${message(e)}`; }
}
// The daily health notices: with monitor.issues on and the analysis repository watched, each warned or failed health check that names a fix
// files one issue there, or edits its open one when its status changed (health-issues.mts). Says what it did; a failed call throws.
export function fileHealthIssues(cfg: Config, memory: Memory): string {
  if (!watched(cfg, memory).some(([r]) => sameRepo(r, ANALYZE_REPO))) return `${ANALYZE_REPO} is not watched`;
  const { checks } = JSON.parse(exec(process.execPath, [HEALTH, '--json'])) as { checks: Check[] };
  const tracker = trackerOf(ANALYZE_REPO);
  // Only issues this login filed count: another machine's watcher, or a person, may use the same title.
  memory.self ||= ownRepository().login();
  if (!memory.self) throw new Error('gh names no login');
  const issues = checks.filter((c) => c.fix !== null && c.status !== 'ok' && c.status !== 'unknown').flatMap((c) => tracker.list(ANALYZE_REPO, { state: 'all', search: `author:${memory.self} in:title "health: ${c.id}"`, limit: 20 }));
  const plan = healthIssues({ checks, issues, hidden: privateNames(cfg, memory) });
  for (const c of plan.create) tracker.create(ANALYZE_REPO, c.title, [labelsOf(ANALYZE_REPO).plan], c.body);
  for (const e of plan.edit) tracker.edit(ANALYZE_REPO, e.number, { body: e.body });
  return [`${plan.create.length} filed`, `${plan.edit.length} updated`, ...plan.skipped.map((s) => `${s.id} not filed: ${s.why}`)].join(', ');
}
// Files the drafts of flow run run in repo as a plan issue of kind, or adds them to the open one (schedules.mts fileRunPlan), and says
// what it filed; an added item is the owner's step. A filing that fails throws.
export function filedPlan(repo: string, kind: string, run: string, drafts: unknown[]): string {
  const out = fileRunPlan({ repo, kind, run, drafts, gh: budget, now: new Date() });
  // An added item labels the plan issue needs-human (plan.mts).
  const plan = out.added.length && out.plan ? repositoryOf(repo).parseWebUrl(out.plan) : undefined;
  if (plan?.kind === 'issue') ownerStep('needs-human', repo, plan.number, 'issue');
  else if (out.added.length) log(`${repo}: the plan ${escaped(out.plan ?? '')} names no issue, so no owner step is noticed`, 'warn');
  const filed = out.added.length ? `items ${out.added.map((i) => i.n).join(', ')} filed in the plan ${out.plan}` : 'no new item';
  return [filed, ...out.skipped.map((i) => `${i.title} not filed: ${i.why}`), ...out.dropped.map((why) => `not filed: ${why}`)].join('; ');
}
// kaizen-auto.json: at, when Kaizen's last own run started, from which the next one waits an hour, and run, its process while it goes (pid
// and start time, as startTime of packages/shared/src/lock.mts reads them).
type AutoRun = { at?: string; run?: { pid: number; started: string } };
const AUTO = fileURLToPath(new URL('../../monitor/src/kaizen-auto.mts', import.meta.url));
// The wrapper of the run, which stops it at the end of kaizen.auto.hours, and the last line of kaizen-auto.log, which it writes with the
// script's exit status.
const TIMED_RUN = fileURLToPath(new URL('timed-run.mts', import.meta.url));
const EXIT = /^run exit (-?\d+)$/;
const EVERY = 3_600_000;
const kaizenRun = () => readJson<AutoRun>(KAIZEN_AUTO, {});
// Stops Kaizen's own run while it still goes (its process group, with SIGTERM), and gives what it stopped.
export function stopKaizen(why: string): string | null {
  const { run } = kaizenRun();
  if (!run || !workerRuns(run)) return null;
  signalGroup(run.pid, 'SIGTERM');
  return `the kaizen run ${run.pid} stopped: ${why}`;
}
// The first minute after now, which hours holds, that they no longer hold, in epoch ms. Minute by minute, as a clock change repeats or
// skips local times.
export function windowEnd(hours: string, now: Date): number {
  let end = Math.floor(now.getTime() / 60_000) * 60_000;
  do end += 60_000; while (inHours(hours, new Date(end)));
  return end;
}
// What Kaizen does by itself (kaizen-auto.mts), while kaizen.auto is set: a run at most each hour, within its hours, which holds itself to the
// week's tokens. It gives way to workers: none starts while a start waits for the host limit (hostWaits), and one that goes is
// stopped then, as it is once kaizen.auto is gone. One goes at a time, as its own process group, on the models with room.
export function pollKaizen(poll: Poll, repos: [string, string | undefined][]) {
  const at = 'kaizen run', { cfg } = poll, { auto } = cfg.kaizen;
  // A ready issue read on an earlier poll may wait for the host limit (readyWaits) while this poll reads no ready issues. Only a
  // watched repository in work mode build counts: no other reads its ready issues again, which would clear its entry.
  const readyWaits = [...poll.readyWaits].filter(([repo, host]) => host && modeOf(cfg.watch, repo) === 'build' && repos.some(([r]) => r.toLowerCase() === repo)).map(([repo]) => repo);
  const waits = [...poll.hostWaits][0] ?? (readyWaits.length ? `a ready issue of ${readyWaits.join(', ')} waits for room` : undefined);
  const { at: last, run } = kaizenRun(), now = new Date();
  if (run && workerRuns(run)) return note(poll, at, (!auto ? stopKaizen('kaizen.auto is off') : waits ? stopKaizen(`a start waits (${waits})`) : null) ?? `the kaizen run ${run.pid} goes`);
  if (run) {
    let lines: string[] = [];
    try { lines = readFileSync(KAIZEN_AUTO_LOG, 'utf8').trimEnd().split('\n'); } catch { /* no output */ }
    const exit = EXIT.exec(lines.at(-1) ?? '')?.[1];
    log(`${at}: ${run.pid} ended${exit === undefined ? ' without an exit status' : ` with exit status ${exit}`}${lines.length > 1 ? `, last: ${escaped(lines.at(-2)!)}` : ''}; its output in ${KAIZEN_AUTO_LOG}`);
    writeJson(KAIZEN_AUTO, { at: last });
  }
  if (!auto || (auto.hours !== null && !inHours(auto.hours, now)) || now.getTime() - Date.parse(last ?? '') < EVERY) return;
  if (waits) return noteHeld(poll, at, `held: a start waits (${waits})`);
  // A batch provider's judge has no usage room to read, so cedarloom score runs it.
  const candidates = [...(auto.actions.includes('score') ? judgesOf() : []), ...(auto.actions.includes('causes') && hookSettings().features.kaizen ? improvers() : [])];
  const models = [...new Map(candidates.filter((c) => Object.hasOwn(CHILDREN, c.agent)).map((c) => [modelName(c), c as Candidate]))];
  if (!models.length) return note(poll, at, 'nothing it may do: features.judge and features.kaizen are off, or their models name no agent it runs on', 'warn');
  const rooms = models.map(([model, c]) => ({ model, room: hostRoom(poll, { build: { candidates: [c] }, judge: true }) }));
  const free = rooms.filter(({ room }) => room.fits);
  if (!free.length) return noteHeld(poll, at, `held: ${rooms[0]!.room.line}`);
  const out = openSync(KAIZEN_AUTO_LOG, 'w');
  let pid: number | undefined;
  try {
    const child = spawn(process.execPath, [TIMED_RUN, String(auto.hours === null ? Infinity : windowEnd(auto.hours, now)), AUTO, 'run', ...free.flatMap(({ model }) => ['--model', model])], { cwd: DIR, detached: true, stdio: ['ignore', out, out], windowsHide: true });
    child.on('error', (e) => log(`${at}: ${message(e)}`, 'warn'));
    child.unref();
    pid = child.pid;
  } finally { closeSync(out); }
  const started = pid === undefined ? null : startTime(pid);
  // Its start counts even when it failed, so it is not tried again on each poll.
  writeJson(KAIZEN_AUTO, { at: now.toISOString(), ...(started === null ? {} : { run: { pid, started } }) });
  if (started === null) return note(poll, at, 'it did not start', 'warn');
  log(`${at}: started ${pid} on ${free.map(({ model }) => model).join(', ')}`);
}
