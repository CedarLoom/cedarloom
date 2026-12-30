// The security alerts of a repository: the issues and fix runs they start.
import type { Selected } from '@cedarloom/config/flow-select';
import { inActiveHours, inMode, triggerState } from '@cedarloom/config/triggers';
import { FlowValidationError } from '@cedarloom/config/flow';
import { ALERT_KINDS, type AlertKind, type SecurityAlert } from '@cedarloom/contracts/alerts';
import type { Issue } from '@cedarloom/contracts/tracker';
import { readJournal, reduceRun } from '@cedarloom/flow/journal';
import type { Risk } from '@cedarloom/shared/ranks';
import { sameRepo } from '@cedarloom/shared/repository';
import { agentPost } from '@cedarloom/shared/thread';
import { type Alert, alertTask, type AlertUpdates, gone, grouped, type Handled, type OpenPr, reopen, REOPEN_DAYS, reopenText, reportText, retry, sentKey, todo, triage, turnOf, twin } from '../alerts.mts';
import { ALERTS, branchKey, type Config, edited, key, message, note, noteHeld, type Poll, readJson, repositoryOf, trackerOf, UNSETTLED, writeJson } from '../common.mts';
import { closeCompleted } from '../not-closed.mts';
import { issueAt, issueState, ownerIssue } from '../ends.mts';
import { listedOf, runsOf } from '../records/flow-runs.mts';
import { flowHooks } from '../runs/ended.mts';
import { alertsOf, isFlowRun } from '../runs/facts.mts';
import { pickAt, pickFlow } from '../runs/plan.mts';
import { startFlowRun } from '../runs/start.mts';
import { admitted, queue, scopeHeld } from '../starts.mts';

export const ALERT_POLL = 10 * 60_000;
// The log key of a group, which names each of its alerts.
const nameOf = (repo: string, group: Alert[]) => `${repo} ${group[0]?.kind} alert ${group.map((a) => `#${a.number}`).join(', ')}`;
// The risk class of an alert fix's flow run: a security fix, critical.
const ALERT_RISK: Risk = 'critical';
// Owner issues opened, updated or closed per alert poll, below GitHub's limit on content creation.
const ISSUES_PER_POLL = 10;
const NONE_LEFT = 'No alert is left in this issue: each one is fixed, dismissed or in another open issue.';
// What the host says of its own fixes of repo's alerts. A read that fails is a gap, shown and never taken as no fix (turnOf).
function updatesOf(repo: string, poll: Poll): AlertUpdates {
  const read = <T,>(what: string, ask: () => T): T | null => {
    try {
      const value = ask();
      note(poll, `${repo} ${what}`, 'read');
      return value;
    } catch (e) { note(poll, `${repo} ${what}`, `not read: ${message(e)}`, 'warn'); return null; }
  };
  const tool = read('security updates setting', () => repositoryOf(repo).alertTool(repo));
  return { tool, updates: tool === 'none' ? {} : read('security updates', () => repositoryOf(repo).alertUpdates(repo)) };
}
// The open Dependabot, code scanning and secret scanning alerts of repo: a fix per group of fixable ones the host's own tool brings no fix for
// (turnOf), within the cap, while the trigger alerts is on, and one owner issue per group of the others (grouped). A fix is a flow run of the template pickFlow gives at ALERT_RISK, on the
// group's task (alertTask). An alert key in alerts.json or in an open fix run is handled and gets nothing again, until the owner closes
// the issue of its failed fix run (retry); an urgent alert's owner issue reopens once closed for REOPEN_DAYS. open: the open pull requests;
// failing: the checks that fail one of them.
export function pollAlerts(repo: string, clone: () => string, base: string, open: OpenPr[], failing: (pr: number) => string[], cfg: Config, poll: Poll) {
  const build = cfg.models.build, spec = cfg.flow.triggers['alerts']!;
  // A fix the mode alone holds waits as one of a trigger that is on: no owner issue takes its place.
  const { on, onLayer, mode } = triggerState(cfg, 'alerts'), fix = on || mode !== null;
  const read: Partial<Record<AlertKind, SecurityAlert[]>> = {};
  for (const kind of ALERT_KINDS) {
    try {
      read[kind] = repositoryOf(repo).alerts(repo, kind);
      note(poll, `${repo} ${kind} alerts`, 'read');
    } catch (e) { note(poll, `${repo} ${kind} alerts`, `not read: ${message(e)}`, 'warn'); }
  }
  const handled = readJson<Handled>(ALERTS, {});
  // save writes this poll's changes to handled into alerts.json as it is now, under its lock: another write since the read above (a run's
  // or a job's end, another repository's start) stays. write does the same where the caller holds the lock.
  let since = structuredClone(handled);
  const write = () => {
    const now = readJson<Handled>(ALERTS, {});
    for (const k of new Set([...Object.keys(since), ...Object.keys(handled)])) {
      if (JSON.stringify(since[k]) === JSON.stringify(handled[k])) continue;
      if (handled[k] === undefined) delete now[k];
      else now[k] = handled[k];
    }
    writeJson(ALERTS, now);
    since = structuredClone(handled);
  };
  const save = () => edited(ALERTS, write);
  const alerts = triage(repo, read, repositoryOf(repo));
  // The issue of a failed fix, read once per poll: null where it is deleted, undefined where it was not read.
  const failedIssues = new Map<number, Issue | null | undefined>();
  const failedIssue = (n: number) => {
    if (!failedIssues.has(n)) {
      try { failedIssues.set(n, issueAt(repo, n)); } catch (e) { failedIssues.set(n, undefined); note(poll, `${repo} owner issue #${n}`, `not read: ${message(e)}`, 'warn'); }
    }
    return failedIssues.get(n);
  };
  const closed = (n: number) => {
    const issue = failedIssue(n);
    if (issue === undefined) return false;
    if (issue !== null) return issue.state === 'CLOSED';
    // A deleted issue stands for nothing: its alerts keep their job and retry no more.
    for (const [k, h] of Object.entries(handled)) if (h.job !== undefined && h.issue === n) handled[k] = { job: h.job };
    save();
    note(poll, `${repo} owner issue #${n}`, 'gone: its alerts no longer retry');
    return false;
  };
  const again = retry(alerts, handled, closed);
  if (again.length) { save(); note(poll, `${repo} alerts`, `owner issue closed: ${again.map((a) => `#${a.number}`).join(', ')} get ${fix ? 'a new fix' : `an owner issue, as the trigger alerts is off (${onLayer})`}`); }
  // The issue of a's failed fix, and whether it is open and links a: null where it was not read.
  const failedOf = (a: Alert) => [a.key, twin(a.key)].map((k) => handled[k]).find((e) => e?.job !== undefined && e.issue !== undefined)?.issue;
  const linked = (a: Alert) => {
    const n = failedOf(a), issue = n === undefined ? null : failedIssue(n);
    return issue === undefined ? null : issue !== null && issue.state === 'OPEN' && issue.body.split(/\s+/).includes(a.url);
  };
  // The keys of alerts whose issue could not be read or updated: this poll opens, closes and starts nothing for them.
  const unsure = new Set<string>();
  for (const a of alerts) if (linked(a) === null) {
    for (const k of [a.key, twin(a.key)]) unsure.add(k);
    note(poll, nameOf(repo, [a]), `left as it is: owner issue #${failedOf(a)} of its failed fix was not read`, 'warn');
  }
  // The owner issue that stands for a; for an unsure one, the issue it is in or was leaving, so that issue goes on linking it.
  const issueOf = (a: Alert) => {
    const sent = sentKey(a, handled);
    if (sent !== undefined || !unsure.has(a.key)) return handled[sent ?? '']?.issue;
    const before = [a.key, twin(a.key)].map((k) => handled[k]).find((e) => e?.job === undefined && (e?.issue ?? e?.left) !== undefined);
    return before?.issue ?? before?.left;
  };
  // Gives owner issue n the text of the open alerts it stands for, which it returns.
  const retext = (n: number) => {
    const left = alerts.filter((a) => issueOf(a) === n);
    const { title, body } = left.length ? reportText(left) : { title: undefined, body: NONE_LEFT };
    trackerOf(repo).edit(repo, n, { ...(title === undefined ? {} : { title }), body: agentPost(body) });
    return left;
  };
  let issuesLeft = ISSUES_PER_POLL;
  for (const a of alerts) {
    const at = nameOf(repo, [a]), link = linked(a), own = handled[a.key];
    if (unsure.has(a.key)) continue;
    // The issue was reopened for other alerts while this one was not open: it is a new one.
    if (!link && own?.job !== undefined && own.issue !== undefined) delete handled[a.key];
    // An alert that opened again before it had left its issue stays in it while that is open, else it is a new one.
    const k = [a.key, twin(a.key)].find((name) => handled[name]?.left !== undefined), n = k === undefined ? undefined : handled[k]?.left;
    if (k === undefined || n === undefined || link || issueOf(a) !== undefined) continue;
    try {
      if (issuesLeft-- <= 0) throw new Error('it waits for the next alert poll');
      const state = issueState(repo, n);
      if (state === 'OPEN') handled[k] = { issue: n };
      else delete handled[k];
      if (state !== null) retext(n);
      if (state === 'OPEN') note(poll, at, `open again, stays in owner issue #${n}`);
    } catch (e) {
      handled[k] = { left: n };
      for (const name of [a.key, twin(a.key)]) unsure.add(name);
      note(poll, at, `left as it is: owner issue #${n} not updated: ${message(e)}`, 'warn');
    }
  }
  save();
  // An alert fix's flow run holds its alerts while it is open, also where its start was not recorded in alerts.json, and so does an ended
  // one whose end is not settled yet (unsettled.json), which may still name them. One whose start cannot be read may hold any, and so may a
  // flow run journal that cannot be read, so then no fix starts this read.
  const unreadJournal = listedOf(poll).unreadable.find((u) => isFlowRun(u.runId));
  let unread = unreadJournal ? `flow run ${unreadJournal.runId}'s journal not read: ${unreadJournal.error}` : undefined;
  const unsettledRuns = readJson<Record<string, string>>(UNSETTLED, {});
  const inRuns = new Set(runsOf(poll).filter((r) => sameRepo(r.repo, repo) && isFlowRun(r.runId) && (r.status === 'open' || Object.hasOwn(unsettledRuns, r.runId))).flatMap((r) => {
    try { return alertsOf(r).alerts; } catch (e) { unread ??= `flow run ${r.runId}'s start not read: ${message(e)}`; return []; }
  }));
  // An alert's entry holds it while it names an owner issue, or a holder still there: a flow run of the journal, or a job of jobs.json
  // that runs or has a pull request. One whose holder is gone without either (a worker that ended without a pull request, say) holds none.
  const holders = new Set([...runsOf(poll).map((r) => r.runId), ...poll.jobs.filter((j) => !(j.handled && j.pr === undefined)).map((j) => j.job)]);
  const holds = (e: Handled[string] | undefined) => e !== undefined && e.retry === undefined && e.left === undefined && (e.issue !== undefined || e.job === undefined || holders.has(e.job));
  let updates: AlertUpdates | undefined;
  const { fixes, held, reports } = todo(alerts, (k) => holds(handled[k]) || inRuns.has(k) || unsure.has(k), open, fix ? (group) => turnOf(group, open, updates ??= updatesOf(repo, poll), spec.waitHours!, failing, Date.now()) : null);
  for (const { group, turn } of held) {
    const at = nameOf(repo, group);
    if (turn.whose === 'dependabot') note(poll, at, `fix skipped: Dependabot's open pull request #${turn.pr} bumps ${group[0]?.fix?.package}`);
    else noteHeld(poll, at, `fix held: ${turn.why}`);
  }
  for (const { group, why } of fixes) {
    const first = group[0];
    if (!first) continue;
    const at = nameOf(repo, group);
    if (mode) { noteHeld(poll, at, `fix held: ${inMode(mode)}`); continue; }
    if (unread !== undefined) { noteHeld(poll, at, `fix held: ${unread}`); continue; }
    if (!inActiveHours(spec, new Date())) { noteHeld(poll, at, `fix held: outside activeHours ${spec.activeHours} of the trigger alerts`); continue; }
    const issue = group.map((a) => handled[a.key]?.retry).find((n) => n !== undefined);
    queue(poll, { repo, work: 'alert', at, number: first.number, title: `${first.kind} alert${first.fix ? ` in ${first.fix.package}` : ''}` }, (hold) => {
      try {
        const room = admitted(poll, { build, risk: ALERT_RISK, critical: true });
        if (!room.fits) return hold(`fix held: ${room.line}`);
        // A scope's limit holds this fix alone: it skips maxOpenPullRequests but takes a worker.
        const limit = scopeHeld(poll, repo, false);
        if (limit) return hold(`fix held: ${limit}`);
        const branch = `cedarloom/${first.kind}-${first.number}`, alerts = group.map((a) => a.key), files = first.fix ? [first.fix.manifest] : [];
        let picked: Selected;
        try { picked = pickFlow(cfg, 'alerts', { risk: ALERT_RISK, repo, paths: files, labels: [] }, pickAt(clone(), base, repo)); } catch (e) {
          if (e instanceof FlowValidationError) return hold(`fix held: ${e.message}`);
          throw e;
        }
        const runId = startFlowRun({ repo, clone: clone(), base, branch, issue: null, alerts, ...(issue === undefined ? {} : { retries: issue }), body: alertTask(group), risk: ALERT_RISK, labels: [], taskKeys: issue === undefined ? [] : [key(repo, issue)], template: picked.template, step: picked.step, sandbox: poll.cfg.sandbox, files, config: cfg }, flowHooks);
        // The run holds its alerts once alerts.json names it, written under the lock its end settles them under (alertRunEnded), so
        // whether it ended is read under that lock too. A run that ended first, as one whose start was not recorded or one
        // `cedarloom cancel` ended meanwhile, is not named: its end settled its alerts, or does once its unsettled end is settled.
        const ended = edited(ALERTS, () => {
          const run = reduceRun(runId, readJournal(runId).events);
          if (run.status === 'ended') return run;
          // A failed write leaves handled as it was, so no later save of this read names the run.
          const before = group.map((a) => [a.key, handled[a.key]] as const);
          for (const a of group) handled[a.key] = { job: runId };
          try { write(); } catch (e) {
            for (const [k, v] of before) { if (v === undefined) delete handled[k]; else handled[k] = v; }
            throw e;
          }
          return null;
        });
        if (ended) return hold(`fix not started: flow run ${runId} ended ${ended.outcome ?? ''} before it held its alerts: ${ended.reason ?? ''}`, null);
        // The run holds its build's slot and its files' areas from its start (holdRunSlots), as a worker does: later starts of this
        // poll count them.
        poll.running.add(branchKey(repo, branch));
        poll.runFiles.set(branchKey(repo, branch), files);
        return note(poll, at, `fix flow run ${runId} of ${picked.template} started for ${group.map((a) => `#${a.number}`).join(', ')} on ${branch}, as ${why}${issue === undefined ? '' : `, again after owner issue #${issue} was closed`}`);
      } catch (e) { hold(`fix not started: ${message(e)}`, null); }
    });
  }
  const issuesOf = (group: Alert[]) => [...new Set(group.flatMap((a) => issueOf(a) ?? []))].toSorted((a, b) => a - b);
  const openOf = (group: Alert[]) => issuesOf(group).filter((n) => issueState(repo, n) === 'OPEN');
  // Sends fresh, alerts of group no issue stands for, to the owner: with the group's open issue, else with a new one. The alerts of its closed
  // issues move along, so the group has one issue; those of another open issue stay there, but a scanning tool's move along too,
  // each once the issue it left before is cleaned up (gone below), as its entry names one such issue.
  const send = (group: Alert[], fresh: Alert[]) => {
    const open = openOf(group);
    const listed = group.filter((a) => { const n = issueOf(a); return n === undefined ? fresh.includes(a) : n === open[0] || ((!open.includes(n) || (a.tool !== undefined && handled[twin(a.key)]?.left === undefined)) && !unsure.has(a.key)); });
    const issue = ownerIssue(repo, reportText(listed), false, open[0]);
    for (const a of listed) if (!unsure.has(a.key)) {
      const from = issueOf(a);
      // The open issue a tool's alert moves from closes below (gone). The twin key is free to say so: such an alert never has a fix.
      if (a.tool !== undefined && from !== undefined && from !== issue && open.includes(from)) handled[twin(a.key)] = { left: from };
      handled[sentKey(a, handled) ?? a.key] = { issue };
    }
    save();
    note(poll, nameOf(repo, listed), `owner issue #${issue}`);
  };
  const groups = grouped(alerts), groupWith = (a: Alert) => groups.find((g) => g.includes(a)) ?? [a];
  // An urgent alert's owner issue closed REOPEN_DAYS ago reopens with one comment. Reopen first: a failed reopen posts nothing and is
  // tried on the next read, and a failed comment leaves the issue open, which ends the repeat. The closing times of the watcher's
  // closed alert issues come from one search, made only once an urgent alert's issue asks for one. The search index can lag behind a
  // reopen, so only an issue whose own state is closed counts.
  let closings: Map<number, string> | undefined;
  const closedAt = (n: number) => {
    closings ??= new Map(trackerOf(repo).list(repo, { state: 'closed', search: 'in:title "Security alert" author:@me', limit: 1000 }).flatMap((i) => (i.state === 'CLOSED' && i.closedAt !== null ? [[i.number, i.closedAt] as const] : [])));
    return closings.get(n) ?? null;
  };
  let due: ReturnType<typeof reopen> = [];
  try { due = reopen(alerts.filter((a) => !unsure.has(a.key)), handled, closedAt, Date.now()); } catch (e) { note(poll, `${repo} alerts`, `closed owner issues not read: ${message(e)}`, 'warn'); }
  for (const { issue, alert } of due) {
    const at = `${repo} ${alert.kind} alert #${alert.number}`;
    if (issuesLeft <= 0) { note(poll, `${repo} alerts`, 'owner issues to reopen wait for the next alert poll'); break; }
    issuesLeft--;
    try {
      const group = groupWith(alert);
      if (!openOf(group).length) {
        trackerOf(repo).reopen(repo, issue);
        trackerOf(repo).comment(repo, issue, agentPost(reopenText(repo, alert.key, repositoryOf(repo))));
        note(poll, at, `still open ${REOPEN_DAYS} days after owner issue #${issue} closed: reopened`);
      }
      if (issuesOf(group).length > 1) send(group, []);
    } catch (e) { note(poll, at, `owner issue #${issue} not reopened: ${message(e)}`, 'warn'); }
  }
  // An alert whose action changed keeps its owner issue, whose text gone below brings up to date.
  for (const a of reports) { const issue = issueOf(a); if (issue !== undefined) handled[a.key] = { issue }; }
  save();
  // The open issue of a failed fix still links its alerts where the patched version went away.
  for (const a of reports) if (linked(a)) note(poll, nameOf(repo, [a]), `owner issue #${failedOf(a)} of its failed fix`);
  for (const fresh of grouped(reports.filter((a) => issueOf(a) === undefined && !linked(a)))) {
    const at = nameOf(repo, fresh);
    if (issuesLeft <= 0) { note(poll, at, 'its owner issue waits for the next alert poll'); continue; }
    issuesLeft--;
    try { send(groupWith(fresh[0]!), fresh); } catch (e) { note(poll, at, `owner issue not opened: ${message(e)}`, 'warn'); }
  }
  // The alerts of one scanning tool that are in several issues, one of them open, move to the oldest open one.
  for (const group of groups.filter((g) => g[0]?.tool !== undefined && issuesOf(g).length > 1)) {
    const at = nameOf(repo, group);
    if (issuesLeft <= 0) { note(poll, at, 'their shared owner issue waits for the next alert poll'); break; }
    try {
      if (!openOf(group).length) continue;
      issuesLeft--;
      send(group, []);
    } catch (e) { note(poll, at, `not moved to one owner issue: ${message(e)}`, 'warn'); }
  }
  // One in an owner issue already leaves it for the failed fix's.
  for (const a of alerts) {
    const { job, issue } = handled[a.key] ?? {};
    if (job === undefined && issue !== undefined && linked(a)) handled[a.key] = { left: issue };
  }
  // Alerts that are not open any more leave their issue, which closes with the last one. Its text goes first and links none of them, so
  // one that opens again is not taken for one the owner closed; left, saved before it, keeps one that opens again after a failed write
  // from counting as linked.
  for (const [issue, keys] of gone(repo, handled, read, alerts, (k) => unsure.has(k) || (handled[k]?.job !== undefined && (unread !== undefined || inRuns.has(k))))) {
    if (issue === null) { for (const k of keys) delete handled[k]; save(); continue; }
    if (issuesLeft <= 0) { note(poll, `${repo} alerts`, 'owner issues to update or close wait for the next alert poll'); break; }
    issuesLeft--;
    const at = `${repo} owner issue #${issue}`;
    try {
      const state = issueState(repo, issue);
      // An alert whose other issue is closed stays with this open one.
      if (state === 'OPEN') for (const a of alerts) {
        const other = issueOf(a);
        if (keys.includes(twin(a.key)) && other !== undefined && other !== issue && issueState(repo, other) !== 'OPEN') handled[a.key] = { issue };
      }
      for (const k of keys) handled[k] = { left: issue };
      save();
      const left = state === null ? [] : retext(issue);
      const closed = left.length > 0 || state !== 'OPEN' || closeCompleted(repo, issue, NONE_LEFT);
      for (const k of keys) delete handled[k];
      save();
      note(poll, at, left.length ? `updated: ${left.map((a) => `#${a.number}`).join(', ')} still open` : `${closed ? 'closed' : 'left to the owner to close'}, no open alert is left in it`);
    } catch (e) { note(poll, at, `not updated: ${message(e)}`, 'warn'); }
  }
}
