// The leftover runs on usage a reset would discard (pollLeftover) and their end, the issues the watcher files of this machine's health
// checks (fileHealthIssues), and what a flow run's drafts file: a plan (filedPlan) or the weekly analysis's issues (filedAnalysis).
import { spawn } from 'node:child_process';
import { closeSync, openSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { running as workerRuns, startTime } from '@cedarloom/shared/lock';
import { signalGroup } from '@cedarloom/shared/process-group';
import { type Agent } from '@cedarloom/hosts/registry';
import { budget } from '@cedarloom/providers/registry';
import { burn, parseUsageSamples } from '@cedarloom/config/account-usage';
import { measure, readings as hostReadings } from './capacity.mts';
import { escaped } from '@cedarloom/shared/child';
import { agentPost } from '@cedarloom/shared/thread';
import { accountsMap, hookSettings, MAX_WORKERS } from '@cedarloom/config/config';
import { triggerState } from '@cedarloom/config/triggers';
import { modeOf } from '@cedarloom/shared/order';
import { begun, keptOf, leftover, nextRun } from './leftover.mts';
import { CHILDREN, judges as judgesOf } from './judges.mts';
import { fileRunPlan } from './schedules.mts';
import { draftBody, skipped, toFile } from './analyze.mts';
import { mishapCauses, openIssues } from './mishap-data.mts';
import { appBotOf } from './issue-trust.mts';
import type { Check } from '@cedarloom/shared/health-check';
import { healthIssues } from './health-issues.mts';
import { type Candidate, type Config, DIR, exec, HEALTH, KAIZEN, labelsOf, LEFTOVER, LEFTOVER_LOG, type Listing, loader, log, type Memory, message, note, noteHeld, ownerStep, ownRepository, type Poll, readJson, repoConfig, repositoryOf, trackerOf, watched, writeJson } from './common.mts';
import { admitted } from './starts.mts';

// The names an issue filed in repo must not name: the watched repositories and the other repositories of the watched owners (watched() lists
// them, also on the first poll after a restart), the repositories of the last 7 days' jobs, which the analysis's rows name, each as owner/repo,
// by its name and by its owner, the owners watch.owners lists, the watcher's login and the App bot's (appBot); all but repo, its name and
// its owner. An owner whose repositories were not listed throws: its names are unknown.
function privateNames(repo: string, cfg: Config, memory: Listing, appBot: string | null | undefined): string[] {
  memory.self ||= ownRepository().login();
  const listed = watched(cfg, memory).map(([r]) => r);
  const unlisted = Object.keys(cfg.watch.owners).find((o) => cfg.watch.owners[o]?.workMode !== 'off' && !memory.discovered.has(o.toLowerCase()));
  if (unlisted !== undefined) throw new Error(`the repositories of ${unlisted} were not listed, so no text is checked for their names`);
  const rows = (JSON.parse(exec(process.execPath, [KAIZEN, '--rows'])) as { repo: string | null }[]).flatMap((r) => (r.repo ? [r.repo] : []));
  const repos = [...listed, ...[...memory.discovered.values()].flatMap((d) => d.listed.map((l) => l.nameWithOwner)), ...rows];
  const names = [...repos, ...repos.flatMap((r) => r.split('/')), ...Object.keys(cfg.watch.owners), memory.self, ...(appBot ? [appBot, appBot.slice(0, -5)] : [])];
  const own = [repo, ...repo.split('/')].map((n) => n.toLowerCase());
  return [...new Set(names.filter((n) => n && !own.includes(n.toLowerCase())))];
}
// Files a done builtin/analyze run's drafts in repo and says what it filed: each draft toFile passes, with the causes and open issues read
// again so a cause decided or named during the run is skipped, as an issue with the agent line labelled PLAN for the owner to plan. A read that
// fails throws before anything is filed. A draft the tracker refuses is not tried again: its cause stays for the next run.
export function filedAnalysis(repo: string, drafts: unknown[]): string {
  if (!drafts.length) return 'no draft';
  const cfg = loader(), appBot = appBotOf(cfg);
  if (appBot === undefined) throw new Error('the GitHub App bot login was not read');
  const { causes } = mishapCauses();
  const { file, dropped } = toFile(drafts, { causes: causes.map((c) => c.slug), skip: skipped(causes, openIssues(repo)), private: privateNames(repo, cfg, { seen: new Map(), discovered: new Map() }, appBot) });
  const lines = file.map((d) => {
    try { return `${d.slug} filed as ${trackerOf(repo).create(repo, d.title, [labelsOf(repo).plan], agentPost(draftBody(d)))}`; } catch (e) { return `${d.slug} not filed: ${message(e)}`; }
  });
  return [...lines, ...dropped.map((d) => `${d.slug ?? 'a draft'} not filed: ${d.why}`)].join('; ');
}
// The one watched repository the trigger analyze is on in, or why there is none: a health notice files the same text, so it goes to one alone.
// The project config is read only where the other layers have it on, as it can only switch it off.
function analyzedRepo(cfg: Config, memory: Memory): { repo: string } | { none: string } {
  const on = watched(cfg, memory).map(([r]) => r).filter((r) => triggerState(loader(r), 'analyze').on && triggerState(repoConfig(r)?.cfg ?? loader(r), 'analyze').on);
  return on.length === 1 ? { repo: on[0]! } : { none: on.length ? `the trigger analyze is on in ${on.join(', ')}, and they go to one repository` : 'no watched repository has the trigger analyze on' };
}
// The daily health notices: with monitor.issues on, each warned or failed health check that names a fix files one issue in the repository
// the trigger analyze is on in, or edits its open one when its status changed (health-issues.mts). Says what it did; a failed call throws.
export function fileHealthIssues(cfg: Config, memory: Memory): string {
  const at = analyzedRepo(cfg, memory);
  if ('none' in at) return `not filed: ${at.none}`;
  const { repo } = at;
  const { checks } = JSON.parse(exec(process.execPath, [HEALTH, '--json'])) as { checks: Check[] };
  const tracker = trackerOf(repo);
  // Only issues this login filed count: another machine's watcher, or a person, may use the same title.
  memory.self ||= ownRepository().login();
  if (!memory.self) throw new Error('gh names no login');
  const issues = checks.filter((c) => c.fix !== null && c.status !== 'ok' && c.status !== 'unknown').flatMap((c) => tracker.list(repo, { state: 'all', search: `author:${memory.self} in:title "health: ${c.id}"`, limit: 20 }));
  const plan = healthIssues({ checks, issues, hidden: privateNames(repo, cfg, memory, memory.appBotCache?.login) });
  for (const c of plan.create) tracker.create(repo, c.title, [labelsOf(repo).plan], c.body);
  for (const e of plan.edit) tracker.edit(repo, e.number, { body: e.body });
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
// A leftover run as leftover.json records it: its process (pid and start time, as startTime of packages/shared/src/lock.mts reads them).
type LeftoverRun = { pid: number; started: string };
const SCORE = fileURLToPath(new URL('../../monitor/src/score.mts', import.meta.url));
// The wrapper of a leftover run, which stops it at its 7-day reset, and the last line of leftover.log, which it writes with the
// script's exit status.
const LEFTOVER_RUN = fileURLToPath(new URL('leftover-run.mts', import.meta.url));
const EXIT = /^leftover run exit (-?\d+)$/;
// Stops the leftover run leftover.json names while it still runs (its process group, with SIGTERM), and gives what it stopped.
export function stopLeftover(why: string): string | null {
  const run = readJson<{ run?: LeftoverRun }>(LEFTOVER, {}).run;
  if (!run || !workerRuns(run)) return null;
  signalGroup(run.pid, 'SIGTERM');
  return `the scoring run ${run.pid} stopped: ${why}`;
}
// The leftover runs (leftover.mts): once no start of this poll waits for the host limit (hostWaits), one scoring batch on one judge agent
// score.mts uses, of the jobs judged there, on room the next 7-day reset of that agent would discard. It needs features.judge,
// scoring.auto and the host limit. One runs at a time, as its own process group, which is stopped once a start waits for the host
// limit and stops itself at that reset (leftover-run.mts).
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
      return note(poll, at, (waits ? stopLeftover(`a start waits (${waits})`) : null) ?? `the scoring run ${run.pid} runs`);
    }
    let last = '';
    try { last = readFileSync(LEFTOVER_LOG, 'utf8').trimEnd().split('\n').at(-1) ?? ''; } catch { /* no output */ }
    const exit = EXIT.exec(last)?.[1];
    log(`${at}: the scoring run ${run.pid} ended${exit === undefined ? ' without an exit status' : ` with exit status ${exit}`}, its output in ${LEFTOVER_LOG}`);
    save(undefined);
  }
  const { cfg } = poll;
  if (!hookSettings().features.judge || !cfg.scoring.auto) return;
  if (waits) return noteHeld(poll, at, `held: a start waits (${waits})`);
  // A leftover run spends a child-run judge agent's usage room; a batch provider's judge has none, so cedarloom score runs it.
  const judges = judgesOf().filter((j) => Object.hasOwn(CHILDREN, j.agent));
  const agents = [...new Set(judges.map((j) => j.agent as Agent))];
  if (!agents.length) return;
  const measured = measure(DIR, agents, () => hostReadings(accountsMap(cfg.accounts)));
  let samples: ReturnType<typeof parseUsageSamples> = null;
  try { samples = parseUsageSamples(readFileSync(join(DIR, 'usage-samples.json'), 'utf8')); } catch { /* no burn measured yet */ }
  // The most build workers: maxWorkers, else host.json's, else the host's cores, as the host limit counts them.
  const max = typeof cfg.maxWorkers === 'number' ? cfg.maxWorkers : measured.config?.maxWorkers;
  const workers = Math.min(MAX_WORKERS, typeof max === 'number' ? max : measured.machine?.cores ?? MAX_WORKERS);
  const now = Date.now();
  const left = (agent: Agent) => leftover(measured.usage, agent, burn(samples?.[agent]?.samples ?? []), workers, cfg.usage.lines[agent], now);
  const judgeLeft = judges.map((j) => ({ agent: j.agent as Agent, left: left(j.agent as Agent) }));
  const next = nextRun(state, judgeLeft);
  const judge = judges.find((j) => j.agent === next?.agent);
  if (!next || !judge) return note(poll, at, 'no room a 7-day reset would discard beyond what build workers could use');
  const room = admitted(poll, { build: { candidates: [judge as Candidate] }, judge: true });
  if (!room.fits) return noteHeld(poll, at, `held: ${room.line}`);
  const out = openSync(LEFTOVER_LOG, 'w');
  let pid: number | undefined;
  try {
    const child = spawn(process.execPath, [LEFTOVER_RUN, String(next.until), SCORE, '--agent', next.agent], { cwd: DIR, detached: true, stdio: ['ignore', out, out], windowsHide: true });
    child.on('error', (e) => log(`${at}: ${message(e)}`, 'warn'));
    child.unref();
    pid = child.pid;
  } finally { closeSync(out); }
  const started = pid === undefined ? null : startTime(pid);
  if (pid === undefined || started === null) return note(poll, at, 'the scoring run did not start', 'warn');
  // The window counts as used at the start, so a run that fails does not start again on each poll.
  state = begun(state, next.agent, next.until);
  save({ pid, started });
  log(`${at}: started the scoring run ${pid} of the jobs judged on ${next.agent}, at most ${next.hours} hours before the 7-day reset at ${new Date(next.until).toISOString()}`);
}
