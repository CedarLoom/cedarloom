// An objection to a pull request: the owner or a trusted reviewer asks for changes (watch.mts objections). The watcher makes the pull
// request a draft, which no merge and no merge queue takes, and ready again once it is settled. A draft anybody else made stays theirs.
import { join } from 'node:path';
import { comment, DIR, edited, HOUR, key, message, note, type Poll, readJson, repositoryOf, writeJson } from '../common.mts';
import type { PullAct } from '../poll/pull-poll.mts';
import type { Pr, Text } from '../records/pull-request.mts';
import { passing } from '../starts/lost-runner.mts';
import { approvedSince, asksChanges } from '../watch.mts';
import { DRAFTED } from './comments.mts';

// drafts.json: each pull request the watcher made a draft, by key(repo, n), for 90 days: when, its head then, the objections (textKey), told
// once a comment said so, and ready once it was no draft again. It is never read from the pull request's comments, which any agent with the watcher's login could write.
export type Drafted = { at: string; head: string; asked: string[]; told?: true; ready?: true };
const DRAFTS = join(DIR, 'drafts.json');
const recordOf = (repo: string, n: number): Drafted | undefined => readJson<Record<string, Drafted>>(DRAFTS, {})[key(repo, n)];
function record(repo: string, n: number, made: Drafted | undefined) {
  const since = new Date(Date.now() - 90 * 24 * HOUR).toISOString();
  edited(DRAFTS, () => {
    const { [key(repo, n)]: _, ...others } = readJson<Record<string, Drafted>>(DRAFTS, {});
    writeJson(DRAFTS, Object.fromEntries(Object.entries({ ...others, ...(made ? { [key(repo, n)]: made } : {}) }).filter(([, d]) => d.at >= since)));
  });
}
// A host may give several change requests one page.
const textKey = (t: Text) => `${t.url} ${t.author} ${t.at}`;
// How long after the watcher's record of its own draft the host may date it.
const DRAFT_SLACK = 60_000;

// The record of pr where it is a draft the watcher made: neither ready since then nor made a draft again later, which a person did. A
// record or a date that cannot be read leaves the draft alone.
export function ownDraft(poll: Poll, repo: string, pr: Pr): Drafted | null {
  try {
    const made = recordOf(repo, pr.number);
    if (!made || made.ready) return null;
    if (!pr.isDraft) {
      // A list read before the watcher's change still shows it ready.
      if (Date.parse(pr.updatedAt) > Date.parse(made.at)) record(repo, pr.number, { ...made, ready: true });
      return null;
    }
    const at = repositoryOf(repo).pullRequestDraftedAt(repo, pr.number);
    return at === null || Date.parse(at) <= Date.parse(made.at) + DRAFT_SLACK ? made : null;
  } catch (e) {
    note(poll, `${repo}#${pr.number} draft`, `not read who made it a draft, left alone: ${message(e)}`, 'warn');
    return null;
  }
}
// Whether one of texts, the objections that stand, is newer than the record of the watcher's last draft of the pull request: one a person
// made ready again stays so until then. refused: those the host already made no draft for.
export function newObjection(repo: string, n: number, texts: Text[], refused: string[] = []): boolean {
  if (!texts.length) return false;
  const known = [...recordOf(repo, n)?.asked ?? [], ...refused];
  return texts.some((t) => !known.includes(textKey(t)));
}
// Whether the objections of made ended, none of them unanswered: by a push, by the owner, who took needs-human off since (unlabelled), or
// by their authors, who took all of them back.
export const settled = (made: Drafted, head: string, texts: Text[], unlabelled: string | null) => head !== made.head
  || Date.parse(unlabelled ?? '') > Date.parse(made.at) || !texts.some((t) => asksChanges(t) && made.asked.includes(textKey(t)) && !approvedSince(t, texts));

// Says on the pull request why the watcher made it a draft, once.
function tell({ r: { repo }, pr }: PullAct, made: Drafted) {
  comment(repo, pr.number, `${DRAFTED} ${made.head}: a trusted text asks for changes. It becomes ready again once a fix is pushed and the text is answered. To merge it as it is, mark it ready yourself: only a newer request makes it a draft again.`);
  record(repo, pr.number, { ...made, told: true });
}
// Makes the pull request a draft for objected, the objections that stand, and says so on it; null where it is one already, closed, or the host makes none: the
// follow-up its text starts then holds the merge as before.
export function makeDraft(act: PullAct, objected: Text[]): string | null {
  const { r: { repo, poll }, pr, at, fence } = act;
  fence();
  const host = repositoryOf(repo), n = pr.number, asked = objected.map(textKey);
  const open = () => { const now = host.pullRequest(repo, n); return now.state === 'OPEN' && !now.isDraft; };
  let made: Drafted;
  try {
    // A draft a person made since the poll's list was read stays theirs.
    if (!open()) return null;
    const before = recordOf(repo, n);
    // Recorded first, so a watcher stopped in between still knows its own draft, but with the new objections only once it is one: a call
    // whose outcome is not known is made again.
    made = { at: new Date().toISOString(), head: pr.headRefOid, asked: before?.asked ?? [] };
    record(repo, n, made);
    try { host.setPullRequestDraft(repo, n, true); } catch (e) {
      if (open()) {
        record(repo, n, before);
        if (!passing(e)) (poll.undrafted ??= new Map()).set(at, asked);
        throw e;
      }
    }
    // The host's own date where its clock is ahead.
    let since: string | null = null;
    try { since = host.pullRequestDraftedAt(repo, n); } catch { /* this machine's date stands */ }
    made = { ...made, at: since !== null && Date.parse(since) > Date.parse(made.at) ? since : made.at, asked };
    record(repo, n, made);
  } catch (e) {
    note(poll, `${at} draft`, `not made a draft, though a trusted text asks for changes: ${message(e)}`, 'warn');
    return null;
  }
  pr.isDraft = true;
  tell(act, made);
  return 'made a draft: a trusted text asks for changes';
}
// Adds objected, the objections that stand and came while the pull request was the watcher's draft, to its record: marked ready by a
// person, it stays ready for them too. Posts the comment on the draft where that failed.
export function keepDraft(act: PullAct, made: Drafted, objected: Text[]) {
  if (objected.length) record(act.r.repo, act.pr.number, made = { ...made, asked: [...new Set([...made.asked, ...objected.map(textKey)])] });
  if (made.told) return;
  act.fence();
  tell(act, made);
}
// Makes the watcher's own draft ready for review again.
export function makeReady({ r: { repo }, pr, drafted, fence }: PullAct) {
  fence();
  repositoryOf(repo).setPullRequestDraft(repo, pr.number, false);
  pr.isDraft = false;
  if (drafted) record(repo, pr.number, { ...drafted, ready: true });
}
