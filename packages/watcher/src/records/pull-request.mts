// A pull request as the watcher reads it, its texts and who they count from, and what the watcher decides on it (watch.mts decide).
import type { Editor, OpenPullRequest, Thread } from '@cedarloom/contracts/tracker';
import { authorLogin } from '@cedarloom/shared/precheck';
import type { Choice } from '@cedarloom/shared/question';
import type { Kind } from '../choices.mts';
import type { Violation } from '../branch-check.mts';
import type { WorkflowRun } from '../starts/failed-runs.mts';

// An open pull request (the repository provider's), with its files and their count where a read gave them.
export type Pr = OpenPullRequest & { files?: { path: string }[]; changedFiles?: number };
// An issue comment, a review or a review (inline) comment, as the REST API gives it; author null for a deleted account.
// url: its page on GitHub; editors: who edited it since (tracker.mts Post); thread: a review comment's thread, by the id of its opening comment (Thread's comment).
export type Text = { kind: 'comment' | 'review' | 'review comment'; author: string | null; association: string; body: string; at: string; state?: string; url: string; editors: Editor[]; thread?: string };
// writes(login): write access to the repository (precheck.mts writers); trustedAuthors: the config's list; reviewBots: the config's
// reviewBots.logins, the bots whose threads and texts follow-ups fix.
export type Trust = { writes: (login: string | undefined) => boolean; trustedAuthors: string[]; reviewBots: string[] };
// n: a counted follow-up's number, of: its repository's cap (flow.followUps), or n for the one more past it in place of asking, head: the pull request's head it starts on; conflict: a conflict follow-up's "<default branch> <head>"; threads: the review threads it answers;
// choice: the option the newest reply to resume that starts with an option letter chooses; overrules: the watcher's default post that
// a person's text among texts answers. runs: the failed runs of its merge group, with their logs, where failed names their jobs.
// broken: the branch rules its commits and files break.
// review: a fix follow-up for a review follow-up's findings, n of the risk class's fixRounds. pushed: on a second or later follow-up with
// review bot threads, the head the last counted worker follow-up started on, from which the poll reads its push (round gate shadow).
export type FollowUp = { reasons: string[]; failed: string[]; texts: Text[]; resume?: Text; choice?: Choice & { reply: Text }; overrules?: Text; threads?: Thread[]; runs?: WorkflowRun[]; broken?: Violation[] } & ({ n: number; of: number; head: string; review?: true; pushed?: string } | { conflict: string });
// comment: posted on the pull request before the label.
export type Decision =
  // ready: the watcher's own draft (merge/objection.mts) is ready for review again.
  | { action: 'skip' | 'wait' | 'lift' | 'ready'; reason: string }
  // always: it goes to the owner at every answer.
  | { action: 'needs-human'; reason: string; comment?: string; always?: true }
  // A pull request left open at full: the kind of that default and why, which its comment, once per head, records (choices.mts).
  | { action: 'wait'; reason: string; comment?: string; took: { kind: Kind; reason: string } }
  // Taken out of its base's merge queue, for the finding reason names, a trusted text's or a failed verdict's, before its follow-up
  // starts on a later poll, or for the follow-up that runs (worker). read: when its texts were read.
  | { action: 'dequeue'; by: 'text' | 'verdict' | 'worker'; reason: string; read: number }
  // The runs whose jobs never got a runner are started again, the n-th time, for reason: no worker and no follow-up. Before that they
  // wait until it is due, or for the pause to end.
  | { action: 'wait'; runner: 'due' | 'paused'; reason: string }
  | { action: 'rerun'; reason: string; runs: number[]; n: number }
  | ({ action: 'follow-up' } & FollowUp)
  // A review follow-up on head: a recheck of files since a reviewed commit, else a full review (null); findings: the findings comment of
  // the review before it, which a recheck checks again.
  | { action: 'review'; reason: string; head: string; recheck: { since: string; files: string[] } | null; findings: Text[] }
  // fix: the fix of the red default branch, own (the watcher's red fix flow run's or an adopted fix) or by its checks alone.
  | { action: 'merge'; reason: string; fix?: 'own' | 'checks'; approves?: true };

// The times the needsHuman label was last added to and removed from a pull request (its issue events), or null.
export type NeedsOwner = { labelled: string | null; unlabelled: string | null };

// Whether pr carries label, case aside, and its labels without it.
export const hasLabel = (pr: Pick<Pr, 'labels'>, label: string) => pr.labels.some((l) => l.name.toLowerCase() === label.toLowerCase());

// pr's author login, an app's as its <slug>[bot] login, in lower case; empty for a deleted account.
export const authorOf = (pr: Pr) => authorLogin(pr.author?.login);

// Whether login matches the watcher's login (self) or its configured GitHub App's bot (appBot).
export function isOwnAuthor(login: string | null | undefined, self: string, appBot?: string | null): boolean {
  const who = authorLogin(login);
  if (!who) return false;
  return (self !== '' && who === authorLogin(self)) || (Boolean(appBot) && who === authorLogin(appBot));
}
