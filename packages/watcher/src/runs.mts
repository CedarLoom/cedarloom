// The watcher's own runs beside workers: the weekly analysis (pollAnalyze), the leftover runs on usage a reset would discard
// (pollLeftover), and the end of each; and the plan a done builtin/maintain flow run files (filedPlan).
import { spawn } from 'node:child_process';
import { closeSync, openSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { running as workerRuns, startTime } from '@cedarloom/shared/lock';
import { signalGroup } from '@cedarloom/shared/process-group';
import { AGENTS, type Agent, HOSTS } from '@cedarloom/hosts/registry';
import { budget } from '@cedarloom/providers/registry';
import { burn, parseUsageSamples } from '@cedarloom/config/account-usage';
import { sameRepo } from '@cedarloom/shared/repository';
import { measure, readings as hostReadings } from './capacity.mts';
import { escaped } from '@cedarloom/shared/child';
import { agentPost } from '@cedarloom/shared/thread';
import { accountsMap, hookSettings, MAX_WORKERS } from '@cedarloom/config/config';
import { inMode } from '@cedarloom/config/triggers';
import { modeOf } from '@cedarloom/shared/order';
import { begun, claudeModels, keptOf, leftover, nextRun, withModels, type Kind as LeftoverKind } from './leftover.mts';
import { diffReviewers, ofSplit, userSuite, withModel, type Suite } from './bench-suite.mts';
import { CHILDREN, judges as judgesOf } from './judges.mts';
import { fileRunPlan } from './schedules.mts';
import { ANALYZE_AT, ANALYZE_REPO, analyzeBrief, analyzeDue, analyzes, draftBody, skipped, toFile, type Cause } from './analyze.mts';
import type { Check } from '@cedarloom/shared/health-check';
import { healthIssues } from './health-issues.mts';
import { type Candidate, cloneOf, type Config, DIR, exec, type Job, HEALTH, KAIZEN, labelsOf, LEFTOVER, LEFTOVER_LOG, LEFTOVER_SUITE, live, loader, log, type Memory, message, note, noteHeld, ownerStep, ownRepository, type Poll, readJson, repositoryOf, type Role, SCHEDULES, trackerOf, watched, writeJson } from './common.mts';
import { admitted, MIN_ROOM, queue, scopeHeld, startWorker } from './starts.mts';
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
// Files a done maintain run's drafts in repo as its plan issue, or adds them to its open plan (schedules.mts fileRunPlan), and says
// what it filed; an added item is the owner's step. A filing that fails throws.
export function filedPlan(repo: string, drafts: unknown[]): string {
  const out = fileRunPlan({ repo, drafts, gh: budget, now: new Date() });
  // An added item labels the plan issue needs-human (plan.mts).
  const plan = out.added.length && out.plan ? repositoryOf(repo).parseWebUrl(out.plan) : undefined;
  if (plan?.kind === 'issue') ownerStep('needs-human', repo, plan.number, 'issue');
  else if (out.added.length) log(`${repo}: the plan ${escaped(out.plan ?? '')} names no issue, so no owner step is noticed`, 'warn');
  const filed = out.added.length ? `items ${out.added.map((i) => i.n).join(', ')} filed in the plan ${out.plan}` : 'no new item';
  return [filed, ...out.skipped.map((i) => `${i.title} not filed: ${i.why}`), ...out.dropped.map((why) => `not filed: ${why}`)].join('; ');
}
// A leftover run as leftover.json records it: its kind, the suite and model of a bench run and its process (pid and start time, as
// startTime of packages/shared/src/lock.mts reads them).
type LeftoverRun = { kind: LeftoverKind; suite: string | null; model: string | null; pid: number; started: string };
const MODELS = fileURLToPath(new URL('../../config/src/models.json', import.meta.url));
const BENCH = fileURLToPath(new URL('../../bench/src/bench.mts', import.meta.url)), SCORE = fileURLToPath(new URL('../../monitor/src/score.mts', import.meta.url));
// The wrapper of a leftover run, which stops it at its 7-day reset, and the last line of leftover.log, which it writes with the
// script's exit status.
const LEFTOVER_RUN = fileURLToPath(new URL('leftover-run.mts', import.meta.url));
const EXIT = /^leftover run exit (-?\d+)$/;
// Stops the leftover run leftover.json names while it still runs (its process group, with SIGTERM), and gives what it stopped.
export function stopLeftover(why: string): string | null {
  const run = readJson<{ run?: LeftoverRun }>(LEFTOVER, {}).run;
  if (!run || !workerRuns(run)) return null;
  signalGroup(run.pid, 'SIGTERM');
  return `the ${run.kind} run ${run.pid} stopped: ${why}`;
}
// The leftover runs (leftover.mts): once no start of this poll waits for the host limit (hostWaits), one bench run of the user's
// suites of bench.suites in turn, of a suite's configurations on one agent, each in the clone of the watched repository its tasks
// name, or one scoring batch on one judge agent score.mts uses, of the jobs judged there, on room the next 7-day reset of the run's
// agent would discard; a Claude model models.json gains waits for its Claude bench run there. Each needs its feature and its auto
// switch (features.bench and bench.auto, features.judge and scoring.auto) and the host limit. One runs at a
// time, as its own process group, which is stopped once a start waits for the host limit and stops itself at that reset
// (leftover-run.mts). A model leaves the waiting ones once its run exits 0.
export function pollLeftover(poll: Poll, repos: [string, string | undefined][]) {
  const at = 'leftover run';
  const doc = readJson<Record<string, unknown>>(LEFTOVER, {});
  let state = keptOf(doc);
  const run = doc['run'] as LeftoverRun | undefined;
  const save = (r: LeftoverRun | undefined) => writeJson(LEFTOVER, { ...state, ...(r ? { run: r } : {}) });
  // A ready issue read on an earlier poll may wait for the host limit (readyWaits) while this poll reads no ready issues. Only a
  // watched repository in work mode build counts: no other reads its ready issues again, which would clear its entry.
  const readyWaits = [...poll.readyWaits].filter(([repo, host]) => host && modeOf(poll.cfg.watch, repo) === 'build' && repos.some(([r]) => r.toLowerCase() === repo)).map(([repo]) => repo);
  const waits = [...poll.hostWaits][0] ?? (readyWaits.length ? `a ready issue of ${readyWaits.join(', ')} waits for room` : undefined);
  if (run) {
    if (workerRuns(run)) {
      return note(poll, at, (waits ? stopLeftover(`a start waits (${waits})`) : null) ?? `the ${run.kind} run ${run.pid} runs`);
    }
    let last = '';
    try { last = readFileSync(LEFTOVER_LOG, 'utf8').trimEnd().split('\n').at(-1) ?? ''; } catch { /* no output */ }
    const exit = EXIT.exec(last)?.[1];
    if (exit === '0' && run.model !== null) state = { ...state, pending: state.pending.filter((m) => m !== run.model) };
    log(`${at}: the ${run.kind} run ${run.pid} ended${exit === undefined ? ' without an exit status' : ` with exit status ${exit}`}, its output in ${LEFTOVER_LOG}`);
    save(undefined);
  }
  const { features } = hookSettings();
  const { cfg } = poll;
  const benchAuto = features.bench && cfg.bench.auto, judgeAuto = features.judge && cfg.scoring.auto;
  const models = claudeModels(readJson<unknown>(MODELS, null));
  // An unreadable models.json or one without Claude grades changes nothing: its models would all count as new once it is back.
  const read = models.length ? withModels(state, models, benchAuto) : state;
  if (JSON.stringify(read) !== JSON.stringify(state)) { state = read; save(undefined); }
  if (!benchAuto && !judgeAuto) return;
  if (waits) return noteHeld(poll, at, `held: a start waits (${waits})`);
  // The user's suites of bench.suites that can run, each with the clone it runs in: the watched repository its tasks name. A suite
  // that cannot run (no file, an invalid one, no one watched repository, one in another mode than build, no task of the dev split bench run runs) is
  // named and skipped: the other suites and the scoring batch still get their turn.
  const suites = new Map<string, { suite: Suite; clone: () => string; runs: Partial<Record<Agent, number>>; extra: Partial<Record<Agent, Agent[]>> }>();
  // A suite's configurations on one agent, on a waiting model where the agent's new models are benched.
  const onAgent = (suite: Suite, a: Agent): Suite => {
    const own = { ...suite, configurations: suite.configurations.filter((c) => c.agent === a) };
    return HOSTS[a].benchesNewModels && state.pending[0] !== undefined && own.configurations.length ? withModel(own, state.pending[0]) : own;
  };
  if (benchAuto) {
    for (const name of cfg.bench.suites) {
      const skip = (why: string) => note(poll, `${at} bench ${name}`, why);
      let found: ReturnType<typeof userSuite>;
      try { found = userSuite(name); } catch (e) { skip(message(e)); continue; }
      if (!found) { skip(`no suite ${name} in the user suite folder (cedarloom bench add --suite ${name})`); continue; }
      const named = [...new Set(found.suite.tasks.map((t) => t.repo?.toLowerCase()))];
      const entry = named.length === 1 ? repos.find(([repo]) => repo.toLowerCase() === named[0]) : undefined;
      const tasks = ofSplit(found.suite, 'dev').tasks.length;
      const runs = Object.fromEntries(AGENTS.map((a) => [a, tasks * onAgent(found.suite, a).configurations.length]));
      if (!entry) skip(`the suite ${name} names no one watched repository in its tasks (repo, else a title owner/repo#n)`);
      else if (modeOf(cfg.watch, entry[0]) !== 'build') noteHeld(poll, `${at} bench ${name}`, `held: ${inMode(modeOf(cfg.watch, entry[0]))}`);
      else if (!tasks) skip(`the suite ${name} has no task of the dev split, which bench run runs`);
      else {
        let repoCfg: Config;
        try { repoCfg = loader(entry[0]); } catch (e) { skip(message(e)); continue; }
        const extra = Object.fromEntries(AGENTS.filter((a) => (runs[a] ?? 0) > 0).map((a) => {
          const { reviewer, judge } = diffReviewers(repoCfg.models, a);
          const others = reviewer && judge ? [...new Set([reviewer.agent, judge.agent].filter((x) => x !== a))] : [];
          return [a, others];
        }));
        suites.set(name, { suite: found.suite, clone: () => cloneOf(entry[0], entry[1]), runs, extra });
      }
    }
  }
  const bench = suites.size ? { suites: [...suites].map(([name, s]) => ({ name, runs: s.runs, extra: s.extra })) } : null;
  // A leftover run spends a child-run judge agent's usage room; a batch provider's judge has none, so cedarloom score runs it.
  const judges = judgeAuto ? judgesOf().filter((j) => Object.hasOwn(CHILDREN, j.agent)) : [];
  const benchAgents = AGENTS.filter((a) => [...suites.values()].some((s) => (s.runs[a] ?? 0) > 0));
  const extraAgents = [...suites.values()].flatMap((s) => Object.values(s.extra).flat());
  const agents = [...new Set([...benchAgents, ...extraAgents, ...judges.map((j) => j.agent as Agent)])];
  if (!agents.length) return;
  const measured = measure(DIR, agents, () => hostReadings(accountsMap(cfg.accounts)));
  let samples: ReturnType<typeof parseUsageSamples> = null;
  try { samples = parseUsageSamples(readFileSync(join(DIR, 'usage-samples.json'), 'utf8')); } catch { /* no burn measured yet */ }
  // The most build workers: maxWorkers, else host.json's, else the host's cores, as the host limit counts them.
  const max = typeof cfg.maxWorkers === 'number' ? cfg.maxWorkers : measured.config?.maxWorkers;
  const workers = Math.min(MAX_WORKERS, typeof max === 'number' ? max : measured.machine?.cores ?? MAX_WORKERS);
  const now = Date.now();
  const left = (agent: Agent) => leftover(measured.usage, agent, burn(samples?.[agent]?.samples ?? []), workers, cfg.usage.lines[agent], now);
  const leftByAgent = Object.fromEntries(agents.map((a) => [a, left(a)])) as Partial<Record<Agent, ReturnType<typeof left>>>;
  const benchLeft = benchAgents.map((a) => ({ agent: a, left: leftByAgent[a] ?? null }));
  const judgeLeft = judges.map((j) => ({ agent: j.agent as Agent, left: leftByAgent[j.agent as Agent] ?? null }));
  const next = nextRun(state, bench ? { agents: benchLeft, suites: bench.suites, room: leftByAgent } : null, judgeLeft);
  const chosen = (next?.kind === 'bench' ? benchLeft : judgeLeft).find((j) => j.agent === next?.agent)?.left;
  if (!next || !chosen) return note(poll, at, 'no room a 7-day reset would discard beyond what build workers could use');
  const ran = next.kind === 'bench' ? suites.get(next.suite) : undefined;
  const judge = next.kind === 'judge' ? judges.find((j) => j.agent === next.agent) : undefined;
  const benched = next.kind === 'bench' && ran ? onAgent(ran.suite, next.agent) : undefined;
  const role: Role = next.kind === 'bench' || !judge ? { build: { candidates: [{ agent: next.agent, model: benched?.configurations[0]?.model ?? '' }] }, ...(HOSTS[next.agent].benchesNewModels ? { only: next.agent } : {}), leftover: true } : { build: { candidates: [judge as Candidate] }, judge: true };
  const room = admitted(poll, role);
  if (!room.fits) return noteHeld(poll, at, `held: ${room.line}`);
  let args: string[], cwd: string;
  if (next.kind === 'judge') { cwd = DIR; args = [SCORE, '--agent', next.agent]; }
  else if (benched) {
    cwd = ran!.clone();
    writeJson(LEFTOVER_SUITE, benched);
    args = [BENCH, 'run', LEFTOVER_SUITE, '--k', '1'];
  } else return;
  const out = openSync(LEFTOVER_LOG, 'w');
  let pid: number | undefined;
  try {
    const child = spawn(process.execPath, [LEFTOVER_RUN, String(next.until), ...args], { cwd, detached: true, stdio: ['ignore', out, out], windowsHide: true });
    child.on('error', (e) => log(`${at}: ${message(e)}`, 'warn'));
    child.unref();
    pid = child.pid;
  } finally { closeSync(out); }
  const started = pid === undefined ? null : startTime(pid);
  if (pid === undefined || started === null) return note(poll, at, `the ${next.kind} run did not start`, 'warn');
  // The window and a bench run's suite count as used at the start, so a run that fails does not start again on each poll.
  state = begun(state, next, chosen.resetsAt, now);
  save({ kind: next.kind, suite: next.kind === 'bench' ? next.suite : null, model: next.kind === 'bench' ? next.model : null, pid, started });
  log(`${at}: started the ${next.kind} run ${pid}${next.kind === 'bench' ? ` of the suite ${next.suite} on ${next.agent}${next.model ? ` for ${next.model}` : ''}` : ` of the jobs judged on ${next.agent}`}, at most ${next.hours} hours before the 7-day reset at ${new Date(next.until).toISOString()}`);
}
