// The default branch of a polled repository: its notes, and its red fix while it is red.
import { sameRepo } from '@cedarloom/shared/repository';
import { message, note, noteHeld, notes, repositoryOf } from '../common.mts';
import { listedOf, runsOf } from '../records/flow-runs.mts';
import { flowHooks } from '../runs/ended.mts';
import { isFlowRun, redOf } from '../runs/facts.mts';
import { fixRed, markRed, type RedFix, redLine, redRun } from '../select/red.mts';
import { isRed } from '../watch.mts';
import type { RepoPoll, RepoRead } from './repo.mts';

type RedInput = Pick<RepoPoll, 'repo' | 'poll' | 'prs' | 'base' | 'defaultHead' | 'cfg' | 'configRead' | 'clone' | 'owners' | 'watchOnly'>;
// Notes the state of the default branch's checks: a failed push-only run, and a branch no longer red.
function noteDefaultBranch({ repo, base, defaultHead, configRead, poll }: RedInput, pushOnly: RepoRead['pushOnly'], red: string | null) {
  // A failed push-only run on the newest commit holds no merge and starts no fix: it is one owner step (cedarloom todo), said
  // until a read of the newest commit finds none; a read that failed (pushOnly null) changes nothing.
  const pushAt = `${repo} ${base} push-only`;
  const checksPage = defaultHead && repositoryOf(repo).webUrl(repo, { kind: 'checks', sha: defaultHead.oid });
  if (configRead && pushOnly?.length) note(poll, pushAt, `failed at ${defaultHead?.oid.slice(0, 7)}, merges go on: ${pushOnly.map((p) => `${p.workflow} ${p.url || checksPage}`).join(', ')}`, 'warn', 'owner');
  else if (configRead && pushOnly && poll.seen.has(pushAt)) {
    note(poll, pushAt, `none failed at ${defaultHead?.oid.slice(0, 7)}`);
    poll.seen.delete(pushAt);
  }
  // A default branch no longer red ends its merges hold (cedarloom overview), also while GitHub's state stays red for a push-only run.
  if (configRead && red === null && defaultHead && notes.get(`${repo} ${base}`.toLowerCase())?.hold === 'merges') note(poll, `${repo} ${base}`, `not red at ${defaultHead.oid.slice(0, 7)}, merges go on`);
}
// The default branch while it is red: its commit, the pull request whose own fix the watcher adopted, and the branches of its red fix runs.
export type RedBranch = { red: string | null; adoptedRed: number | null; redFixes: string[] };
export function pollRed(r: RedInput, pushOnly: RepoRead['pushOnly']): RedBranch {
  const { repo, poll, prs, base, defaultHead, cfg, configRead, clone, owners, watchOnly } = r;
  // A red default branch holds every merge but its fixes' (decide), and gets one fix flow run per red commit (fixRed), first in the start
  // order. A red fix's run of the commit, or its entry in red, keeps it to one, also across a restart.
  const red = defaultHead && isRed(defaultHead) ? defaultHead.oid : null;
  if (configRead) markRed(poll.red, repo, defaultHead);
  noteDefaultBranch(r, pushOnly, red);
  let adoptedRed: number | null = null;
  // The repository's red fix runs, oldest first, each with the commit it fixes. No second fix starts for a commit a red fix's run took,
  // also after a restart: a flow run of repo without an issue whose start cannot be read may be a red fix's, as may a flow run journal
  // that cannot be read, so then none starts this poll.
  const unreadJournal = listedOf(poll).unreadable.find((u) => isFlowRun(u.runId));
  let redUnread = unreadJournal ? `flow run ${unreadJournal.runId}'s journal not read: ${unreadJournal.error}` : undefined;
  const redFixRuns: RedFix[] = runsOf(poll).filter((r) => isFlowRun(r.runId) && r.issue === null && sameRepo(r.repo, repo)).flatMap((run) => {
    try { const fixed = redOf(run); return fixed ? [{ run, red: fixed }] : []; } catch (e) { redUnread ??= `flow run ${run.runId}'s start not read: ${message(e)}`; return []; }
  }).sort((a, b) => (a.run.startedAt ?? '').localeCompare(b.run.startedAt ?? ''));
  if (red !== null && !poll.red.get(repo.toLowerCase())?.fixed && !redFixRuns.some((f) => f.red.oid === red)) {
    if (redUnread !== undefined) noteHeld(poll, `${repo} ${base}`, `${redLine(red, defaultHead?.failed)}, fix not started: ${redUnread}`, 'merges', 'error');
    else try { adoptedRed = fixRed(repo, base, red, defaultHead?.failed, clone, cfg, watchOnly, prs, owners, redFixRuns, poll, flowHooks); } catch (e) { noteHeld(poll, `${repo} ${base}`, `${redLine(red, defaultHead?.failed)}, fix not started: ${message(e)}`, 'merges', 'error'); }
  }
  // The fix flow run a red commit has says how it goes, and once it is used up, the owner's step (redRun); a branch no longer red ends it.
  else if (configRead) redRun(repo, base, defaultHead, redFixRuns, prs, poll);
  // The repository's red fix runs, whose branches merge past a red default branch (decide) only while it is red.
  const redFixes = red === null ? [] : redFixRuns.flatMap(({ run }) => (run.branch === null ? [] : [run.branch]));
  return { red, adoptedRed, redFixes };
}
