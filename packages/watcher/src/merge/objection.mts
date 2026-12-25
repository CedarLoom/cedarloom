// An objection to a pull request: the owner or a trusted reviewer asks for changes (watch.mts objections). The watcher makes the pull
// request a draft, which no merge and no merge queue takes, and ready again once it is settled. A draft anybody else made stays theirs.
import { join } from 'node:path';
import { comment, DIR, edited, HOUR, key, message, note, type Poll, readJson, repositoryOf, writeJson } from '../common.mts';
import type { PullAct } from '../poll/pull-poll.mts';
import type { Pr, Text } from '../records/pull-request.mts';
import { asksChanges } from '../watch.mts';
import { DRAFTED } from './comments.mts';

// drafts.json: each pull request the watcher made a draft, by key(repo, n), for 90 days: when, its head then, the objections (textKey), and
// ready once it was no draft again. It is never read from the pull request's comments, which any agent with the watcher's login could write.
export type Drafted = { at: string; head: string; asked: string[]; ready?: true };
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
// Whether one of texts, the objections that stand, is newer than the watcher's last draft of the pull request: one a person made ready
// again stays so until then.
export function newObjection(repo: string, n: number, texts: Text[]): boolean {
  if (!texts.length) return false;
  const known = recordOf(repo, n)?.asked ?? [];
  return texts.some((t) => !known.includes(textKey(t)));
}
// Whether the objections of made ended, none of them unanswered: by a push, by the owner, who took needs-human off since (unlabelled), or
// by their authors, who took all of them back.
export const settled = (made: Drafted, head: string, texts: Text[], unlabelled: string | null) => head !== made.head
  || Date.parse(unlabelled ?? '') > Date.parse(made.at) || !texts.some((t) => asksChanges(t) && made.asked.includes(textKey(t)));

// Makes the pull request a draft for objected, the objections that stand, and says so on it; null where it is one already, closed, or the host makes none: the
// follow-up its text starts then holds the merge as before.
export function makeDraft({ r: { repo, poll }, pr, at, fence }: PullAct, objected: Text[]): string | null {
  fence();
  const host = repositoryOf(repo), n = pr.number;
  const open = () => { const now = host.pullRequest(repo, n); return now.state === 'OPEN' && !now.isDraft; };
  try {
    // A draft a person made since the poll's list was read stays theirs.
    if (!open()) return null;
    const before = recordOf(repo, n);
    // Recorded first, so a watcher stopped in between still knows its own draft.
    record(repo, n, { at: new Date().toISOString(), head: pr.headRefOid, asked: objected.map(textKey) });
    try { host.setPullRequestDraft(repo, n, true); } catch (e) {
      if (open()) {
        record(repo, n, before);
        throw e;
      }
    }
  } catch (e) {
    note(poll, `${at} draft`, `not made a draft, though a trusted text asks for changes: ${message(e)}`, 'warn');
    return null;
  }
  pr.isDraft = true;
  comment(repo, n, `${DRAFTED} ${pr.headRefOid}: a trusted text asks for changes. It becomes ready again once a fix is pushed and the text is answered. To merge it as it is, mark it ready yourself: only a newer request makes it a draft again.`);
  return 'made a draft: a trusted text asks for changes';
}
// Makes the watcher's own draft ready for review again.
export function makeReady({ r: { repo }, pr, drafted, fence }: PullAct) {
  fence();
  repositoryOf(repo).setPullRequestDraft(repo, pr.number, false);
  pr.isDraft = false;
  if (drafted) record(repo, pr.number, { ...drafted, ready: true });
}
