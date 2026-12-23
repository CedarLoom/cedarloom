// What a job's ended event says of its place in a flow, of what made it start and of its reviews (docs/monitor.md#tokens-per-step).
import { atPlace, type JournalEvent, readJournal, reduceRun } from '@cedarloom/flow/journal';
import { total } from '@cedarloom/config/verdict';
import { authorLogin } from '@cedarloom/shared/precheck';
import type { Cause, Reviewed } from '@cedarloom/shared/task-record';
import type { Job } from '../common.mts';
import { conflicted } from '../merge/comments.mts';
import { placeOf } from '../runs/places.mts';
import type { Ended } from '../run-journal.mts';
import type { FollowUp } from './pull-request.mts';

// Each name once, sorted, without the control characters a check's name may hold, at most 200 characters.
const names = (all: string[]) => [...new Set(all.map((n) => n.replace(/\p{C}/gu, ' ').slice(0, 200)))].sort();

// Why a follow-up starts, the cause its tokens count against first: a review's findings, red checks, comments of a review bot (bots: the
// logins of reviewBots) or of a person, a merge conflict. other: none of them, as unsigned commits.
export function causesOf(f: FollowUp, bots: string[]): Cause[] {
  if ('review' in f && f.review) return [{ kind: 'review', names: [] }];
  const logins = new Set(bots.map(authorLogin));
  const byBot = (t: { author: string | null }) => t.author !== null && logins.has(authorLogin(t.author));
  const bot = names([...(f.threads ?? []), ...f.texts].filter(byBot).map((t) => authorLogin(t.author)));
  const causes: Cause[] = [
    ...(f.failed.length ? [{ kind: 'checks' as const, names: names(f.failed) }] : []),
    ...(bot.length ? [{ kind: 'review bot' as const, names: bot }] : []),
    ...(f.texts.some((t) => !byBot(t)) ? [{ kind: 'owner' as const, names: [] }] : []),
    ...(conflicted(f.reasons) ? [{ kind: 'conflict' as const, names: [] }] : []),
  ];
  return causes.length ? causes : [{ kind: 'other', names: [] }];
}

// The verdicts of events that count findings, each reviewer's raised (null where its line gave none) and taken.
export const reviewed = (events: JournalEvent[]): Reviewed[] => events.flatMap((e) => (e.event === 'verdict.recorded' && e.findings ? [{ reviewer: e.reviewer, raised: e.raised ? total(e.raised) : null, taken: total(e.findings) }] : []));

// The flow, step, risk class, causes and reviews of a flow run's step job, by its run's journal once the step's end is recorded there. A
// fix step's cause is the findings taken since the fix before it, else the step that sent the run there.
export function flowPart(flow: NonNullable<Job['flow']>): Pick<Ended, 'flow' | 'step' | 'risk' | 'causes' | 'reviews'> {
  const { events } = readJournal(flow.run);
  const state = reduceRun(flow.run, events);
  const mine = (e: JournalEvent) => (e.event === 'step.started' || e.event === 'step.ended') && e.step === flow.step && atPlace(e, placeOf(flow));
  const starts = events.flatMap((e, i) => (e.event === 'step.started' && mine(e) ? [i] : []));
  const start = starts[flow.occurrence - 1] ?? events.length;
  const end = events.findIndex((e, i) => i > start && e.event === 'step.ended' && mine(e));
  // A step's verdicts are recorded right before its end, after any step event of a parallel branch.
  const from = events.slice(0, Math.max(end, 0)).findLastIndex((e) => e.event === 'step.started' || e.event === 'step.ended');
  const reviews = end < 0 ? [] : reviewed(events.slice(from, end).filter((e) => e.event === 'verdict.recorded' && e.step === flow.step));
  const before = events.slice(starts[flow.occurrence - 2] ?? 0, start);
  const found = names(reviewed(before).filter((r) => r.taken > 0).map((r) => r.reviewer));
  const sent = before.findLast((e) => e.event === 'step.ended');
  const causes: Cause[] = found.length ? [{ kind: 'review', names: found }] : [{ kind: 'checks', names: sent?.event === 'step.ended' ? [sent.step] : [] }];
  const name = state.chainOf ?? state.template;
  return { ...(name === null ? {} : { flow: name }), step: flow.step, ...(state.risk === null ? {} : { risk: state.risk }), ...(flow.kind === 'follow-up' ? { causes } : {}), ...(reviews.length ? { reviews } : {}) };
}
