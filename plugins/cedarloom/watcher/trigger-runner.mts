// The user flow triggers the poll fires: each enabled trigger of a repository, but the default ones (pollIssues and pollShape start
// those), whose event has an issue or a pull request as its subject. A trigger reads its events since its cursor (trigger-state.mts)
// from the provider that reports them, and starts its flow as a flow run on each event once, by the event's key (startTriggered).
import { type EventFilter, type EventMatch, TRIGGER_EVENTS, type TriggerEvent } from '../core/trigger-events.mts';
import type { Item } from '../providers/issues/contract.mts';
import type { PullRequest } from '../providers/repository/contract.mts';
import { DEFAULT_TRIGGERS, eventSupport, inActiveHours, type TriggerSpec, withinRunWindow } from '../core/triggers.mts';
import { isFlowRun, issueHome, newFlowRunId, openFlowRuns, startFlowRun, type FlowStart } from './flow-runner.mts';
import { listRuns } from '../core/journal.mts';
import { type Config, key, message, note, type Poll, repositoryOf, trackerOf } from './common.mts';
import { headOf, withBot } from './ends.mts';
import { flowHooks } from './issues.mts';
import { authorLogin, trusts } from './precheck.mjs';
import { issueRisk } from './ready.mts';
import { readyHold } from './start-points.mts';
import { advanceCursor, startTriggered, triggerCursor } from './trigger-state.mts';
import { isOwnAuthor } from './watch.mts';

// The subject kind of each event category the poll fires on; the others have no issue or pull request.
const SUBJECTS: Partial<Record<string, 'issue' | 'pull-request'>> = { issues: 'issue', 'pull-requests': 'pull-request' };
// The branch a trigger's run of issue or pull request n starts on, where it continues no pull request's head branch.
const triggerBranch = (trigger: string, n: number) => `cedarloom/${trigger}-${n}`;

// What the triggers read and start through: the events of a capability's provider, an issue and a pull request read again, a
// branch's head on origin (null where it is not there), and a flow run's start.
export type TriggerIo = {
  events: (capability: 'issues' | 'repository', repo: string, event: TriggerEvent, filter: EventFilter, since: string) => EventMatch[];
  issue: (repo: string, n: number) => Item;
  pull: (repo: string, n: number) => PullRequest;
  head: (repo: string, branch: string) => string | null;
  start: (start: FlowStart) => void;
};
const IO: TriggerIo = {
  events: (capability, repo, ...ask) => (capability === 'issues' ? trackerOf(repo) : repositoryOf(repo)).triggerEvents(repo, ...ask),
  issue: (repo, n) => trackerOf(repo).read(repo, n),
  pull: (repo, n) => repositoryOf(repo).pullRequest(repo, n),
  head: (repo, branch) => headOf({ repo, branch }),
  start: (start) => { startFlowRun(start, flowHooks); },
};

// Fires the user triggers of repo (cfg its config, base its default branch, clone its watched clone), as the poll reads issues. Each
// trigger is held, logged once per reason: one whose event its provider does not report, outside its activeHours, at its
// maxRunsPerWindow or under a ready.before hold, the last two leaving its cursor at the event they held. A trigger seen the first time
// fires on no event before it, unless its event is a state, which it fires on as it holds now. A run of an issue's event starts on
// cedarloom/<trigger>-<n> from the default branch; one of an open pull request's continues the pull request's head branch, never a
// fork's. An issue or pull request whose text no trusted author wrote (precheck.mjs trusts, the watcher and its App's bot for a pull
// request), or that an open flow run holds, starts nothing, and the cursor moves past its event. writes: whether a login can write
// to repo.
export function fireTriggers(repo: string, clone: () => string, base: string, cfg: Config, writes: (login: string | undefined) => boolean, poll: Pick<Poll, 'seen' | 'appBot' | 'self' | 'cfg'>, now = new Date(), io: TriggerIo = IO) {
  let runs: ReturnType<typeof listRuns>['runs'] | undefined;
  const startsOf = (name: string) => (runs ??= listRuns({ only: isFlowRun }).runs)
    .filter((r) => r.repo?.toLowerCase() === repo.toLowerCase() && r.trigger === name && r.startedAt !== null).map((r) => new Date(r.startedAt!));
  for (const [name, spec] of Object.entries(cfg.flow.triggers).sort(([a], [b]) => a.localeCompare(b))) {
    if ((DEFAULT_TRIGGERS as readonly string[]).includes(name) || !spec.enabled) continue;
    const at = `${repo} trigger ${name}`;
    try { fire(repo, name, spec, clone, base, cfg, writes, poll, now, () => startsOf(name), io); } catch (e) { note(poll, at, `not fired: ${message(e)}`, 'warn'); }
  }
}

function fire(repo: string, name: string, spec: TriggerSpec, clone: () => string, base: string, cfg: Config, writes: (login: string | undefined) => boolean, poll: Pick<Poll, 'seen' | 'appBot' | 'self' | 'cfg'>, now: Date, startsOf: () => Date[], io: TriggerIo) {
  const at = `${repo} trigger ${name}`;
  const { capability, category, state } = TRIGGER_EVENTS[spec.trigger];
  const subject = SUBJECTS[category];
  if (capability === 'clock' || subject === undefined) return note(poll, at, `held: the poll fires no trigger whose event has no issue or pull request (${spec.trigger})`);
  const support = eventSupport(spec, { issues: cfg.providers.issues, repository: cfg.providers.repository });
  if (!support.supported) return note(poll, at, `held: ${support.reason ?? `its provider does not report ${spec.trigger}`}`);
  if (!inActiveHours(spec, now)) return note(poll, at, `held: outside its activeHours ${spec.activeHours ?? ''}`);
  const cursor = triggerCursor(repo, name);
  if (cursor === null && !state) {
    advanceCursor(repo, name, now.toISOString());
    return note(poll, at, `fires on its events from ${now.toISOString()}`);
  }
  const matches = io.events(capability, repo, spec.trigger as TriggerEvent, spec.filter ?? {}, cursor ?? new Date(0).toISOString())
    .filter((m) => m.subject.kind === subject && m.subject.number !== null).sort((a, b) => Date.parse(a.at) - Date.parse(b.at));
  const recent = startsOf();
  let last = cursor;
  const later = (t: string) => { if (last === null || Date.parse(t) > Date.parse(last)) last = t; };
  for (const m of matches) {
    if (!withinRunWindow(spec, recent, now)) {
      note(poll, at, `held: ${spec.maxRunsPerWindow?.runs} runs in ${spec.maxRunsPerWindow?.minutes} minutes (maxRunsPerWindow)`);
      break;
    }
    const n = m.subject.number!;
    const found = subject === 'issue' ? issueStart(io.issue(repo, n), repo, n, spec, cfg, writes, poll) : pullStart(io.pull(repo, n), repo, n, name, cfg, writes, poll);
    if ('hold' in found) { note(poll, at, `held: ${found.hold}`); break; }
    if ('skip' in found) { note(poll, `${repo}#${n} trigger ${name}`, `no run: ${found.skip}`); later(m.at); continue; }
    const branch = found.branch ?? triggerBranch(name, n);
    const hold = readyHold(cfg.flow.points.ready.before, { repo, issue: n, title: found.title, labels: found.labels, risk: issueRisk(found.body), branch });
    if (hold !== null) { note(poll, at, `held: ${hold}`); break; }
    const start: FlowStart = {
      repo, clone: clone(), base, branch, issue: subject === 'issue' ? n : null, body: found.body, risk: issueRisk(found.body), labels: found.labels,
      taskKeys: [key(repo, n)], template: spec.flow, ...(spec.step === undefined ? {} : { step: spec.step }), sandbox: poll.cfg.sandbox, files: [], config: cfg,
      continues: io.head(repo, branch) !== null,
    };
    const run = startTriggered({ repo, trigger: name, dedupKey: m.key, cursor: m.at, runId: newFlowRunId() }, (runId) => {
      io.start({ ...start, runId, trigger: { name, dedupKey: m.key } });
    });
    later(m.at);
    if (run.started) {
      recent.push(now);
      note(poll, `${repo}#${n} trigger ${name}`, `flow run ${run.runId} of ${spec.flow} started on ${branch} by ${spec.trigger} (${m.key})`);
    }
  }
  if (last !== null && last !== cursor) advanceCursor(repo, name, last);
}

// What a trigger's run of an event starts from: its subject's text, title and labels, and the branch it continues, if any; else why it
// starts nothing (skip, its event passed) or waits (hold, its event read again next poll).
type Found = { body: string; title: string; labels: string[]; branch?: string } | { skip: string } | { hold: string };

// Issue n of repo, item as read again as the run starts.
function issueStart(item: Item, repo: string, n: number, spec: TriggerSpec, cfg: Config, writes: (login: string | undefined) => boolean, poll: Pick<Poll, 'appBot'>): Found {
  if (item.pullRequest || item.number !== n || item.repo.toLowerCase() !== repo.toLowerCase()) return { skip: `#${n} is no issue of ${repo}` };
  if (item.state !== 'OPEN' && spec.trigger !== 'issue.closed') return { skip: `#${n} is closed` };
  if (held(repo, n)) return { skip: 'an open flow run holds it' };
  const trusted = trusts({ trustedAuthors: withBot(cfg.trustedAuthors, cfg.providers.issues === 'github' ? poll.appBot : null) }, writes);
  if (!trusted(item)) {
    // A bot's body while the App bot login is unread may be the App's: it waits for the next poll.
    if (cfg.providers.issues === 'github' && poll.appBot === undefined && authorLogin(item.author).endsWith('[bot]')) return { hold: 'the GitHub App bot login was not read this poll' };
    return { skip: `its body's author ${authorLogin(item.author) || 'unknown'} is not trusted` };
  }
  return { body: item.body, title: item.title, labels: item.labels.map((l) => l.name) };
}

// Pull request n of repo, pr as read again as the run starts: an open one's run continues its head branch.
function pullStart(pr: PullRequest, repo: string, n: number, name: string, cfg: Config, writes: (login: string | undefined) => boolean, poll: Pick<Poll, 'appBot' | 'self'>): Found {
  if (pr.number !== n) return { skip: `#${n} is no pull request of ${repo}` };
  if (pr.isCrossRepository) return { skip: 'a fork\'s pull request, whose branch the watcher does not push' };
  if (held(repo, n)) return { skip: 'an open flow run holds it' };
  const login = pr.author?.login ?? undefined;
  const trusted = isOwnAuthor(login, poll.self ?? '', poll.appBot) || cfg.trustedAuthors.some((a) => a.toLowerCase() === (login ?? '').toLowerCase()) || writes(login);
  if (!trusted) {
    if (poll.appBot === undefined && (login ?? '').endsWith('[bot]')) return { hold: 'the GitHub App bot login was not read this poll' };
    return { skip: `its author ${login ?? 'unknown'} is not trusted` };
  }
  return { body: pr.body, title: `pull request #${n}`, labels: pr.labels.map((l) => l.name), branch: pr.state === 'OPEN' ? pr.headRefName : triggerBranch(name, n) };
}

// Whether an open flow run of repo holds issue or pull request n.
const held = (repo: string, n: number) => openFlowRuns().some((r) => issueHome(r).toLowerCase() === repo.toLowerCase() && (r.issue === n || r.pr === n));

