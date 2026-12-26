// An objection to a pull request: the owner or a trusted reviewer asks for changes (watch.mts objections). The watcher makes the pull
// request a draft, which no merge and no merge queue takes, and ready again once it is settled. A draft anybody else made stays theirs.
import { join } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { comment, DIR, edited, HOUR, key, message, note, type Poll, readJson, repositoryOf, writeJson } from '../common.mts';
import type { PullAct } from '../poll/pull-poll.mts';
import type { Pr, Text } from '../records/pull-request.mts';
import { passing } from '../starts/lost-runner.mts';
import { approvedSince, asksChanges } from '../watch.mts';
import { DRAFTED } from './comments.mts';

// drafts.json: each pull request the watcher made a draft, by key(repo, n), as long as pruneDrafts keeps it: when, its head
// then, the objections (textKey), each with the head it was seen at, told once a comment said so, and when it was no draft again (ready). It is never read from the pull request's comments, which any agent with the watcher's login could write.
export type Drafted = { at: string; head: string; asked: Record<string, string>; told?: true; ready?: string };
const DRAFTS = join(DIR, 'drafts.json');
const recordOf = (repo: string, n: number): Drafted | undefined => readJson<Record<string, Drafted>>(DRAFTS, {})[key(repo, n)];
function record(repo: string, n: number, made: Drafted | undefined) {
  edited(DRAFTS, () => {
    const { [key(repo, n)]: _, ...others } = readJson<Record<string, Drafted>>(DRAFTS, {});
    writeJson(DRAFTS, { ...others, ...(made ? { [key(repo, n)]: made } : {}) });
  });
}
// The oldest date a record may have that nothing else keeps.
const oldest = () => new Date(Date.now() - 90 * 24 * HOUR).toISOString();
// Removes the records of repo that are ready again for 90 days, or older than that with their pull request closed (closed): an open draft
// stays the watcher's own however old. One it cannot tell stays, and the first such error is thrown after the others. One another process
// wrote again meanwhile stays too.
export function pruneDrafts(repo: string, closed: (pr: number) => boolean): void {
  const since = oldest();
  const errors: unknown[] = [];
  for (const [id, made] of Object.entries(readJson<Record<string, Drafted>>(DRAFTS, {}))) {
    const n = Number(id.slice(id.lastIndexOf('#') + 1));
    if (id !== key(repo, n) || (made.ready ?? made.at) >= since) continue;
    try {
      if (made.ready || closed(n)) edited(DRAFTS, () => {
        const { [id]: now, ...others } = readJson<Record<string, Drafted>>(DRAFTS, {});
        if (isDeepStrictEqual(now, made)) writeJson(DRAFTS, others);
      });
    } catch (e) { errors.push(e); }
  }
  if (errors.length) throw errors[0];
}
// A host may give several change requests one page.
const textKey = (t: Text) => `${t.url} ${t.author} ${t.at}`;
const askedAt = (texts: Text[], pr: Pr) => Object.fromEntries(texts.map((t) => [textKey(t), pr.headRefOid]));
// How long after the watcher's record of its own draft the host may date it.
const DRAFT_SLACK = 60_000;

// The record of pr where it is a draft the watcher made: neither ready since then nor made a draft again later, which a person did. A
// record or a date that cannot be read leaves the draft alone. Where the host gives no date, a person's later draft cannot be told from the
// watcher's, so the record counts for 90 days only.
export function ownDraft(poll: Poll, repo: string, pr: Pr): Drafted | null {
  try {
    const made = recordOf(repo, pr.number);
    if (!made || made.ready) return null;
    if (!pr.isDraft) {
      // A list read before the watcher's change still shows it ready.
      if (Date.parse(pr.updatedAt) > Date.parse(made.at)) record(repo, pr.number, { ...made, ready: new Date().toISOString() });
      return null;
    }
    const at = repositoryOf(repo).pullRequestDraftedAt(repo, pr.number);
    return (at === null ? made.at >= oldest() : Date.parse(at) <= Date.parse(made.at) + DRAFT_SLACK) ? made : null;
  } catch (e) {
    note(poll, `${repo}#${pr.number} draft`, `not read who made it a draft, left alone: ${message(e)}`, 'warn');
    return null;
  }
}
// Whether one of texts, the objections that stand, is newer than the record of the watcher's last draft of the pull request: one a person
// made ready again stays so until then. refused: those the host already made no draft for.
export function newObjection(repo: string, n: number, texts: Text[], refused: string[] = []): boolean {
  if (!texts.length) return false;
  const known = [...Object.keys(recordOf(repo, n)?.asked ?? {}), ...refused];
  return texts.some((t) => !known.includes(textKey(t)));
}
// When the watcher's last draft of the pull request was ready again (ms), NaN without one.
export const readyAt = (repo: string, n: number) => Date.parse(recordOf(repo, n)?.ready ?? '');
// Whether the objections of made ended, none of them unanswered: their authors took them back, or each got a push since, or the owner took
// needs-human off since (unlabelled). A worker that got one and did not finish (cut) may have pushed a part: then only the owner's word counts.
export function settled(made: Drafted, head: string, texts: Text[], unlabelled: string | null, cut: string | null): boolean {
  const left = texts.filter((t) => asksChanges(t) && textKey(t) in made.asked && !approvedSince(t, texts));
  if (!left.length) return true;
  const unfinished = Date.parse(cut ?? '') > Date.parse(made.at);
  return Date.parse(unlabelled ?? '') > Date.parse(unfinished ? cut! : made.at) || (!unfinished && left.every((t) => made.asked[textKey(t)] !== head));
}

// Says on the pull request why the watcher made it a draft, once: a failed comment is posted again on the next poll.
export function tellDraft({ r: { repo, poll }, pr, at, fence }: PullAct, made: Drafted) {
  fence();
  try {
    comment(repo, pr.number, `${DRAFTED} ${made.head}: a trusted text asks for changes. It becomes ready again once a fix is pushed and the text is answered, unless the worker on it stopped before it finished. To merge it as it is, mark it ready yourself: only a newer request makes it a draft again.`);
    record(repo, pr.number, { ...made, told: true });
  } catch (e) { note(poll, `${at} draft`, `its comment not posted, tried again next poll: ${message(e)}`, 'warn'); }
}
// Makes the pull request a draft for objected, the objections that stand, and says so on it; null where it is one already, closed, or the host makes none: the
// follow-up its text starts then holds the merge as before.
export function makeDraft(act: PullAct, objected: Text[]): string | null {
  const { r: { repo, poll }, pr, at, fence } = act;
  fence();
  const host = repositoryOf(repo), n = pr.number, asked = askedAt(objected, pr);
  const open = () => { const now = host.pullRequest(repo, n); return now.state === 'OPEN' && !now.isDraft; };
  let made: Drafted;
  try {
    // A draft a person made since the poll's list was read stays theirs.
    if (!open()) return null;
    const before = recordOf(repo, n);
    // Recorded first, so a watcher stopped in between still knows its own draft, but with the new objections only once it is one: a call
    // whose outcome is not known is made again.
    made = { at: new Date().toISOString(), head: pr.headRefOid, asked: before?.asked ?? {} };
    record(repo, n, made);
    try { host.setPullRequestDraft(repo, n, true); } catch (e) {
      if (open()) {
        record(repo, n, before);
        if (!passing(e)) (poll.undrafted ??= new Map()).set(at, Object.keys(asked));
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
  tellDraft(act, made);
  return 'made a draft: a trusted text asks for changes';
}
// The record of the watcher's own draft with objected, the objections that stand and came while it was one: marked ready by a person, it
// stays ready for them too.
export function keepDraft({ r: { repo }, pr }: PullAct, made: Drafted, objected: Text[]): Drafted {
  if (!objected.length) return made;
  const kept = { ...made, asked: { ...askedAt(objected, pr), ...made.asked } };
  record(repo, pr.number, kept);
  return kept;
}
// Makes the watcher's own draft ready for review again.
export function makeReady({ r: { repo }, pr, drafted, fence }: PullAct) {
  fence();
  repositoryOf(repo).setPullRequestDraft(repo, pr.number, false);
  pr.isDraft = false;
  if (drafted) record(repo, pr.number, { ...drafted, ready: new Date().toISOString() });
}
