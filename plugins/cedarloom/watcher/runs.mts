// The watcher's own runs beside workers: the scheduled runs (pollSchedules), the weekly analysis (pollAnalyze), the leftover runs on
// usage a reset would discard (pollLeftover), and the end of each.
import { spawn } from 'node:child_process';
import { closeSync, openSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { running as workerRuns, startTime } from '../providers/session/plain.mts';
import { AGENTS, type Agent } from '../providers/agent/contract.mts';
import { budget } from '../core/registry.mts';
import { resolveSkillFile, skillsVersion } from '../core/skills.mts';
import { burn, parseUsageSamples } from './account-usage.mts';
import { HARD_MAX, measure, readings as hostReadings } from './capacity.mts';
import { escaped } from './policy.mjs';
import { agentPost } from './thread.mjs';
import { accountsMap, hookSettings } from '../core/config.mts';
import { begun, claudeModels, keptOf, leftover, nextRun, withModels, type Kind as LeftoverKind } from './leftover.mts';
import { diffReviewers, ofSplit, userSuite, withModel, type Suite } from '../bench/bench.mts';
import { CHILD_ARGS, judges as judgesOf } from '../monitor/score.mts';
import { CHANGE_PAGE, fileRunPlan, issueChange, kept, mergesSince, PLANS, runBrief, RUNS, scheduled, spacingHold, trigger, type Kept, type Run, type Schedules } from './schedules.mts';
import { ANALYZE_AT, ANALYZE_REPO, analyzeBrief, analyzeDue, analyzes, draftBody, skipped, toFile, type Cause } from './analyze.mts';
import { folder as mishapFolder } from '../monitor/mishap.mts';
import { PAUSED } from './watch.mts';
import { type Build, type Candidate, cloneOf, COMMIT, type Config, DIR, exec, isPaused, type Job, KAIZEN, labelsOf, LEFTOVER, LEFTOVER_LOG, LEFTOVER_SUITE, live, loader, log, type Memory, message, MISHAP, note, noteHeld, ownerStep, ownRepository, type Poll, readJson, repositoryOf, type Role, SCHEDULES, type Status, trackerOf, watched, writeJson } from './common.mts';
import { admitted, queue, scopeHeld, startWorker } from './starts.mts';

// Each scheduled run that is switched on and whose trigger fires (schedules.mts trigger) starts as one job, on its models or else
// models.build, after the ready issues, as queueRun holds it. schedules.json keeps per run what kept gives, the time its last start or
// skip used up and the default branch's head (head, newest commits in history) at its last start, so a restart starts nothing twice, a
// run switched on waits for its next time and counts merges from then, and a backlog run counts issue changes from its last start. A
// start that fails is logged and counts as that trigger's run.
export function pollSchedules(repo: string, clone: () => string, base: string, head: string | undefined, history: { oid: string; bot: boolean }[], cfg: Config, poll: Poll) {
  const stored = readJson<Record<string, unknown>>(SCHEDULES, {});
  const now = Date.now();
  // A value that is no time or commit (a hand edit) counts as never seen.
  const time = (v: unknown) => (typeof v === 'string' && !Number.isNaN(Date.parse(v)) ? Date.parse(v) : undefined);
  const stamp = (t: number | undefined) => (t === undefined ? undefined : new Date(t).toISOString());
  const save = (k: string, value: Kept) => {
    // Read again: other starts wrote schedules.json since this repository's read.
    const all = readJson<Record<string, unknown>>(SCHEDULES, {});
    all[k] = { last: stamp(value.last), slot: stamp(value.slot), head: value.head };
    writeJson(SCHEDULES, all);
  };
  for (const run of Object.keys(RUNS) as Run[]) {
    const at = `${repo} ${run} run`;
    const k = `${repo.toLowerCase()} ${run}`;
    const r = cfg.schedules.runs[run];
    const on = scheduled(cfg.schedules, run);
    const s = stored[k] !== null && typeof stored[k] === 'object' ? stored[k] as Record<string, unknown> : {};
    const was: Kept = { last: time(s['last']), slot: time(s['slot']), head: typeof s['head'] === 'string' && COMMIT.test(s['head']) ? s['head'] : undefined };
    // First seen on, the head is the default branch's; while off, none.
    const keep: Kept = { last: kept({ on, last: was.last, at: r.time.at, now }), slot: was.slot, head: on ? was.head ?? head : undefined };
    if (JSON.stringify(keep) !== JSON.stringify(was)) save(k, keep);
    // Changes count from its last start, those made while it ran too; its own plan issues count as none (issueChange).
    const fired = on ? trigger({ run, r, last: was.last, used: was.slot, merges: mergesSince(history, keep.head), issues: () => issueChanged(repo, was.last ?? 0, poll.self ?? '', cfg.providers.issues === 'github' ? poll.appBot ?? null : null), now }) : null;
    if (!fired) continue;
    if (fired.by === 'skip') {
      save(k, { ...keep, slot: fired.slot });
      note(poll, at, `skipped its time ${new Date(fired.slot).toISOString()}: no merge since its last start${run === 'backlog' ? ', no issue change since its last run' : ''}`);
      continue;
    }
    // A run held by a pause starts once on the first poll after the resume.
    if (isPaused(cfg, repo)) { noteHeld(poll, at, `due, held: ${PAUSED}`); continue; }
    const skill = resolveSkillFile(run);
    if (!skill) {
      const pin = skillsVersion();
      noteHeld(poll, at, `due, held: ${run} skill not found (install ${pin.package}@${pin.version} or ${pin.bundle}@${pin.marketplace})`);
      continue;
    }
    queueRun(poll, { repo, run, at, clone, base, build: r.models ? { candidates: r.models } : cfg.models.build, schedules: cfg.schedules, by: `its ${fired.by} trigger` }, () => {
      save(k, { last: now, slot: fired.slot, head: head ?? keep.head });
      return runBrief({ repo, run, skill });
    });
  }
}
// Queues the start of a scheduled run of repo (pollSchedules, pollAnalyze), after the ready issues: while no pickable ready issue of
// repo waits (readyWaits), no other scheduled run of it runs, no scheduled run of the machine started this poll or less than spacing
// minutes ago, build's Claude candidates have room under the cap, the candidate's usage room is above minRoom (unknown room counts as
// room) and its scope's limits have room. Then mark records the start and gives the brief, or null when the run has nothing to do; a
// start that fails, or a brief that cannot be made, runs again on its next trigger, and one a take check holds on the next poll.
function queueRun(poll: Poll, { repo, run, at, clone, base, build, schedules: { minRoom, spacing }, by }: { repo: string; run: Run | 'analyze'; at: string; clone: () => string; base: string; build: Build; schedules: Pick<Schedules, 'minRoom' | 'spacing'>; by: string }, mark: () => string | null) {
  queue(poll, { repo, work: 'scheduled', at, title: `${run} run` }, (hold) => {
    if (poll.readyWaits.has(repo.toLowerCase())) return hold('held: a ready issue waits');
    const other = poll.jobs.find((j) => j.schedule !== undefined && !j.handled && j.repo.toLowerCase() === repo.toLowerCase());
    if (other) return hold(`held: the ${other.schedule} run ${other.job} runs`);
    const spaced = spacingHold(poll.jobs, { spacing, now: Date.now(), begun: poll.begun });
    if (spaced) return hold(spaced);
    const room = admitted(poll, { build, claude: true });
    if (!room.fits) return hold(`held: ${room.line}`);
    if (room.room !== null && room.room <= minRoom) return hold(`held: the usage room of ${room.candidate?.agent} is not above minRoom ${minRoom}%`);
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
// ANALYZE_AT, started as a scheduled run (queueRun). schedules.json keeps its last start under "<repo> analyze", as kept gives it, so
// a switch turned on waits for its next time and a restart starts nothing twice.
export function pollAnalyze(repo: string, clone: () => string, base: string, cfg: Config, poll: Poll) {
  const k = `${repo.toLowerCase()} analyze`;
  const on = analyzes(cfg.monitor.analyze, repo);
  // A value that is no time (a hand edit) counts as never seen.
  const stored = readJson<Record<string, { last?: unknown } | null>>(SCHEDULES, {})[k]?.last;
  const was = typeof stored === 'string' ? Date.parse(stored) : NaN;
  const last = Number.isNaN(was) ? undefined : was;
  const now = Date.now();
  const keep = kept({ on, last, at: ANALYZE_AT, now });
  const save = (t: number | undefined) => writeJson(SCHEDULES, { ...readJson<Record<string, unknown>>(SCHEDULES, {}), [k]: { last: t === undefined ? undefined : new Date(t).toISOString() } });
  if (keep !== last) save(keep);
  if (!analyzeDue({ on, repo, last, now })) return;
  const at = `${repo} analyze run`;
  if (isPaused(cfg, repo)) return noteHeld(poll, at, `due, held: ${PAUSED}`);
  queueRun(poll, { repo, run: 'analyze', at, clone, base, build: cfg.models.analyze, schedules: cfg.schedules, by: `its time ${ANALYZE_AT}` }, () => {
    save(now);
    return analysisBrief(repo);
  });
}
// Whether an issue or pull request of repo other than self's or appBot's run plans changed after t (ms), by GitHub's updated time (issueChange).
const issueChanged = (repo: string, t: number, self: string, appBot?: string | null) => issueChange(trackerOf(repo).updatedSince(repo, new Date(t).toISOString(), CHANGE_PAGE), self, labelsOf(repo), appBot);
// The open issues of repo, for skipped(): shortcut: the newest 1000.
const openIssues = (repo: string) => trackerOf(repo).list(repo, { state: 'open', limit: 1000 });
const mishapCauses = () => (JSON.parse(exec(process.execPath, [MISHAP, 'list', '--json'])) as { schema_version: number; causes: Cause[] });
// The analysis's brief (analyzeBrief): mishap.mts list --json and the cause files in the mishap folder, without the causes skipped()
// skips by repo's open issues, and kaizen.mts of the last 7 days, without and with --rows; null when no cause is left.
function analysisBrief(repo: string): string | null {
  const doc = mishapCauses();
  const skip = skipped(doc.causes, openIssues(repo));
  const causes = doc.causes.filter((c) => !skip.has(c.slug));
  if (!causes.length) return null;
  const dir = mishapFolder();
  const files = causes.map((c) => ({ slug: c.slug, text: readFileSync(join(dir, `${c.slug}.md`), 'utf8') }));
  return analyzeBrief({ list: JSON.stringify({ ...doc, causes }, null, 2), files, measures: exec(process.execPath, [KAIZEN]).trim(), rows: exec(process.execPath, [KAIZEN, '--rows']).trim() });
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
// The end of a scheduled run: a done one's drafts go to the owner as its plan issue, or added to its open plan (schedules.mts
// fileRunPlan); a run that files its own plan (no PLANS label) logs its summary's first line. Any other end, and a filing that fails,
// files nothing; the run runs again on its next trigger.
export function endRun(job: Job & { schedule: Run }, s: Status): string {
  const summary = s.result?.summary;
  const reason = s.result?.reason || s.reason;
  if (job.stopped || s.status !== 'done' || !summary) return `no plan filed${reason ? `: ${reason}` : ''}`;
  const first = summary.split('\n')[0]!.slice(0, 300);
  if (!PLANS[job.schedule]) return `done, its plan issue is its report: ${first}`;
  return `${first}; ${filedPlan(job.repo, job.schedule, s.result?.drafts ?? [])}`;
}
// Files run's drafts in repo as its plan issue, or adds them to its open plan (schedules.mts fileRunPlan), and says what it filed; an
// added item is the owner's step. A filing that fails files nothing.
export function filedPlan(repo: string, run: Run, drafts: unknown[]): string {
  try {
    const out = fileRunPlan({ repo, run, drafts, gh: budget, now: new Date() });
    // An added item labels the plan issue needs-human (plan.mts).
    const plan = out.added.length && out.plan ? repositoryOf(repo).parseWebUrl(out.plan) : undefined;
    if (plan?.kind === 'issue') ownerStep('needs-human', repo, plan.number);
    else if (out.added.length) log(`${repo}: the plan ${escaped(out.plan ?? '')} names no issue, so no owner step is noticed`, 'warn');
    const filed = out.added.length ? `items ${out.added.map((i) => i.n).join(', ')} filed in the plan ${out.plan}` : 'no new item';
    return [filed, ...out.skipped.map((i) => `${i.title} not filed: ${i.why}`), ...out.dropped.map((why) => `not filed: ${why}`)].join('; ');
  } catch (e) { return `plan not filed: ${message(e)}`; }
}
// A leftover run as leftover.json records it: its kind, the suite and model of a bench run and its process (pid and start time, as
// plain.mts reads them).
type LeftoverRun = { kind: LeftoverKind; suite: string | null; model: string | null; pid: number; started: string };
const MODELS = fileURLToPath(new URL('../core/models.json', import.meta.url));
const BENCH = fileURLToPath(new URL('../bench/bench.mts', import.meta.url)), SCORE = fileURLToPath(new URL('../monitor/score.mts', import.meta.url));
// The wrapper of a leftover run, which stops it at its 7-day reset, and the last line of leftover.log, which it writes with the
// script's exit status.
const LEFTOVER_RUN = fileURLToPath(new URL('leftover-run.mts', import.meta.url));
const EXIT = /^leftover run exit (-?\d+)$/;
// Stops the leftover run leftover.json names while it still runs (its process group, with SIGTERM), and gives what it stopped.
export function stopLeftover(why: string): string | null {
  const run = readJson<{ run?: LeftoverRun }>(LEFTOVER, {}).run;
  if (!run || !workerRuns(run)) return null;
  try { process.kill(-run.pid, 'SIGTERM'); } catch (e) { if ((e as NodeJS.ErrnoException).code !== 'ESRCH') throw e; }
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
  // watched repository that is not paused counts: neither reads its ready issues again, which would clear its entry.
  const readyWaits = [...poll.readyWaits].filter(([repo, host]) => host && !isPaused(poll.cfg, repo) && repos.some(([r]) => r.toLowerCase() === repo)).map(([repo]) => repo);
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
  // that cannot run (no file, an invalid one, no one watched repository, a paused one, no task of the dev split bench run runs) is
  // named and skipped: the other suites and the scoring batch still get their turn.
  const suites = new Map<string, { suite: Suite; clone: () => string; runs: Partial<Record<Agent, number>>; extra: Partial<Record<Agent, Agent[]>> }>();
  // A suite's configurations on one agent, Claude's on a waiting model.
  const onAgent = (suite: Suite, a: Agent): Suite => {
    const own = { ...suite, configurations: suite.configurations.filter((c) => c.agent === a) };
    return a === 'claude' && state.pending[0] !== undefined && own.configurations.length ? withModel(own, state.pending[0]) : own;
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
      else if (isPaused(cfg, entry[0])) noteHeld(poll, `${at} bench ${name}`, `held: ${PAUSED}`);
      else if (!tasks) skip(`the suite ${name} has no task of the dev split, which bench run runs`);
      else {
        let repoCfg: Config;
        try { repoCfg = loader(['--repo', entry[0]]); } catch (e) { skip(message(e)); continue; }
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
  // A leftover run spends a child-run judge agent's usage room; a batch provider's judge (Colab) has none, so cedarloom score runs it.
  const judges = judgeAuto ? judgesOf().filter((j) => Object.hasOwn(CHILD_ARGS, j.agent)) : [];
  const benchAgents = AGENTS.filter((a) => [...suites.values()].some((s) => (s.runs[a] ?? 0) > 0));
  const extraAgents = [...suites.values()].flatMap((s) => Object.values(s.extra).flat());
  const agents = [...new Set([...benchAgents, ...extraAgents, ...judges.map((j) => j.agent as Agent)])];
  if (!agents.length) return;
  const measured = measure(DIR, agents, () => hostReadings(accountsMap(cfg.accounts)));
  let samples: ReturnType<typeof parseUsageSamples> = null;
  try { samples = parseUsageSamples(readFileSync(join(DIR, 'usage-samples.json'), 'utf8')); } catch { /* no burn measured yet */ }
  // The most build workers: maxWorkers, else host.json's, else the host's cores, as the host limit counts them.
  const max = typeof cfg.maxWorkers === 'number' ? cfg.maxWorkers : measured.config?.maxWorkers;
  const workers = Math.min(HARD_MAX, typeof max === 'number' ? max : measured.machine?.cores ?? HARD_MAX);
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
  const role: Role = next.kind === 'bench' || !judge ? { build: { candidates: [{ agent: next.agent, model: benched?.configurations[0]?.model ?? '' }] }, ...(next.agent === 'claude' ? { claude: true } : {}), leftover: true } : { build: { candidates: [judge as Candidate] }, judge: true };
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
