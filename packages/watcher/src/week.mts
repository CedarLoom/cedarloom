// The weekly token limits (docs/watcher/start-order.md#limits-per-scope): what the jobs of the last 7 days used, from the task records of
// the ended ones and the last usage read of the running ones, and the scopes whose limit holds new work.
import { type Scope, type Week, weekHeld, weekLimitsOf } from '@cedarloom/shared/order';
import { measure } from '@cedarloom/shared/metrics';
import { HOUR, message, note, type Poll, TASKS } from './common.mts';
import { type EndedStep, read, readAgain } from './tasks.mts';

const WEEK = 7 * 24 * HOUR;
type Use = NonNullable<Poll['week']>[number];

// The use of each job, once per poll: an ended one's leaves the 7 days a week after its end, a running one's a week from now at the
// earliest. Tokens a job's end could not read count for none. null where the records cannot be read, which holds each scope with a limit.
function usesOf(poll: Poll): Use[] | null {
  if (poll.week !== undefined) return poll.week;
  const now = Date.now(), at = new Date(now).toISOString();
  const running = poll.jobs.flatMap((j) => (j.outcome || !j.spent ? [] : [{ job: j.job, ...(j.first === undefined ? {} : { first: j.first }), sessions: j.spent.sessions, at, repo: j.repo, tokens: j.spent.tokens }]));
  try {
    const ended = read(TASKS).flatMap((e) => (e.event === 'ended' && Date.parse(e.at) > now - WEEK ? [e] : []));
    // A job counts once: its last ended event, or its usage while it runs again.
    const last = new Map<string, EndedStep | (typeof running)[number]>([...ended, ...running].map((e) => [e.job, e]));
    const all = [...last.values()];
    poll.week = all.flatMap((e) => ('event' in e
      ? Array.isArray(e.tokens) && !readAgain(e, all) ? [{ repo: e.repo.toLowerCase(), tokens: measure(e.tokens).tokens, leaves: Date.parse(e.at) + WEEK }] : []
      : [{ repo: e.repo.toLowerCase(), tokens: e.tokens, leaves: now + WEEK }]));
  } catch (e) {
    note(poll, 'weekly token limits', `tasks.jsonl not read, so no new work starts where one is set: ${message(e)}`, 'error');
    poll.week = null;
  }
  return poll.week;
}
// The use of limit by the jobs of the repositories match takes; nothing without a limit.
function weekOf(poll: Poll, limit: number | false | undefined, match: (repo: string) => boolean): { week?: Week } {
  if (!limit) return {};
  const uses = usesOf(poll)?.filter((u) => match(u.repo)).toSorted((a, b) => a.leaves - b.leaves);
  if (!uses) return { week: { limit, tokens: null, until: null } };
  const tokens = uses.reduce((sum, u) => sum + u.tokens, 0);
  let left = tokens;
  const room = tokens < limit ? undefined : uses.find((u) => (left -= u.tokens) < limit);
  return { week: { limit, tokens, until: room ? new Date(room.leaves).toISOString() : null } };
}
// The use of each weekly token limit over repo: the host's, its owner's and its own.
export function weeksOf(poll: Poll, repo: string): Record<'host' | 'owner' | 'repo', { week?: Week }> {
  const limits = weekLimitsOf(poll.cfg.watch, repo), name = repo.toLowerCase(), owner = `${name.split('/')[0] ?? ''}/`;
  return { host: weekOf(poll, poll.cfg.maxTokensPerWeek, () => true), owner: weekOf(poll, limits.owner, (r) => r.startsWith(owner)), repo: weekOf(poll, limits.repo, (r) => r === name) };
}
// The weekly token limit that holds new work in repo, or with null the host's own; null while none does.
export function weekHold(poll: Poll, repo: string | null): string | null {
  const host: Pick<Scope, 'name' | 'week'>[] = [{ name: 'host', ...weekOf(poll, poll.cfg.maxTokensPerWeek, () => true) }];
  if (repo === null) return weekHeld(host);
  const { owner, repo: own } = weeksOf(poll, repo);
  return weekHeld([...host, { name: `owner ${repo.split('/')[0] ?? ''}`, ...owner }, { name: `repo ${repo}`, ...own }]);
}
