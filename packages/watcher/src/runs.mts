// Kaizen's own runs (pollKaizen) and their end, the issues the watcher files of this machine's health
// checks (fileHealthIssues), and what a done flow run's drafts file: a plan (filedPlan) or the weekly analysis's issues (filedAnalysis).
import { spawn } from 'node:child_process';
import { closeSync, openSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { running as workerRuns, startTime } from '@cedarloom/shared/lock';
import { signalGroup } from '@cedarloom/shared/process-group';
import { budget } from '@cedarloom/providers/registry';
import { escaped } from '@cedarloom/shared/child';
import { agentPost } from '@cedarloom/shared/thread';
import { hookSettings } from '@cedarloom/config/config';
import { inHours } from '@cedarloom/config/grade';
import { triggerState } from '@cedarloom/config/triggers';
import { modeOf } from '@cedarloom/shared/order';
import { CHILDREN, improvers, judges as judgesOf, modelName } from './judges.mts';
import { fileRunPlan } from './schedules.mts';
import { draftBody, skipped, toFile } from './analyze.mts';
import { mishapCauses, openIssues } from './mishap-data.mts';
import { appBotOf } from './issue-trust.mts';
import type { Check } from '@cedarloom/shared/health-check';
import { healthIssues } from './health-issues.mts';
import { issueLoginAt, loginAt } from './branch-rules.mts';
import { type Candidate, type Config, DIR, exec, HEALTH, KAIZEN, labelsOf, KAIZEN_AUTO, KAIZEN_AUTO_LOG, type Listing, loader, log, type Memory, message, note, noteHeld, ownerStep, type Poll, readJson, repoConfig, repositoryOf, trackerOf, watched, writeJson } from './common.mts';
import { hostRoom } from './starts.mts';
import { weekHold } from './week.mts';

// The names an issue filed in repo must not name: the watched repositories and the other repositories of the watched owners (watched() lists
// them, also on the first poll after a restart), the repositories of the last 7 days' jobs, which the analysis's rows name, each as owner/repo,
// by its name and by its owner, the owners watch.owners lists, the watcher's logins and the App bot's (appBot); all but repo, its name and
// its owner. An owner whose repositories were not listed throws: its names are unknown.
function privateNames(repo: string, cfg: Config, memory: Listing, appBot: string | null | undefined): string[] {
  const listed = watched(cfg, memory).map(([r]) => r);
  for (const r of [repo, ...listed]) loginAt(r, memory);
  const unlisted = Object.keys(cfg.watch.owners).find((o) => cfg.watch.owners[o]?.workMode !== 'off' && !memory.discovered.has(o.toLowerCase()));
  if (unlisted !== undefined) throw new Error(`the repositories of ${unlisted} were not listed, so no text is checked for their names`);
  const rows = (JSON.parse(exec(process.execPath, [KAIZEN, '--rows'])) as { repo: string | null }[]).flatMap((r) => (r.repo ? [r.repo] : []));
  const repos = [...listed, ...[...memory.discovered.values()].flatMap((d) => d.listed.map((l) => l.nameWithOwner)), ...rows];
  const names = [...repos, ...repos.flatMap((r) => r.split('/')), ...Object.keys(cfg.watch.owners), ...memory.logins!.values(), ...(appBot ? [appBot, appBot.slice(0, -5)] : [])];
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
  const author = issueLoginAt(repo, memory);
  const issues = checks.filter((c) => c.fix !== null && c.status !== 'ok' && c.status !== 'unknown').flatMap((c) => tracker.list(repo, { state: 'all', search: `author:${author} in:title "health: ${c.id}"`, limit: 20 }));
  const plan = healthIssues({ checks, issues, hidden: privateNames(repo, cfg, memory, memory.appBotCache?.login) });
  for (const c of plan.create) tracker.create(repo, c.title, [labelsOf(repo).plan], c.body);
  for (const e of plan.edit) tracker.edit(repo, e.number, { body: e.body });
  return [`${plan.create.length} filed`, `${plan.edit.length} updated`, ...plan.skipped.map((s) => `${s.id} not filed: ${s.why}`)].join(', ');
}
// Files the drafts of run, a run of the flow template flow, in repo as a plan issue, or adds them to the open one (schedules.mts fileRunPlan), and says
// what it filed; an added item is the owner's step. A filing that fails throws.
export function filedPlan(repo: string, flow: string, run: string, drafts: unknown[]): string {
  const out = fileRunPlan({ repo, flow, run, drafts, gh: budget, now: new Date() });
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
  const week = weekHold(poll, null);
  if (week !== null) return noteHeld(poll, at, `held: ${week}`);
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
