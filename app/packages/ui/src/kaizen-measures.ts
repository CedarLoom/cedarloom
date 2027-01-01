import type { components } from './openapi.d.ts';
import { DAY_MS } from './task-format.ts';

type Scores = components['schemas']['RubricScores'];
type Improvements = components['schemas']['Improvements'];

export type FailedRun = Scores['failed'][number];

/** A scorer's graded, passed and partly passed runs of the window, apart from each other, and each kind per day. */
export interface Timeline extends Omit<Scores['scorers'][number], 'days'> {
  graded: number;
  passed: number;
  partly: number;
  perDay: { passed: number[]; partly: number[]; failed: number[] };
}

/** Failed runs of one cause. */
export interface FailureGroup {
  /** The reason they share, with `N` for each number where theirs differ. */
  reason: string;
  mixed: boolean;
  runs: FailedRun[];
}

/**
 * A check's failed runs by reason, the most frequent first, the newest first among equals. A script writes counts into its
 * reason, so those split no cause.
 */
export const failureGroups = (failed: readonly FailedRun[], script: boolean): FailureGroup[] => {
  const groups = Map.groupBy(failed, ({ reason }) => (script ? reason.replaceAll(/\d+/g, 'N') : reason));
  return [...groups]
    .map(([shared, runs]) => {
      const mixed = runs.some(({ reason }) => reason !== runs[0]?.reason);
      return { reason: mixed ? shared : (runs[0]?.reason ?? shared), mixed, runs };
    })
    .toSorted((a, b) => b.runs.length - a.runs.length);
};

/** The tokens of a bucket of runs (scorer or tune) in a window: their sum, breakdown and unread run count. */
export interface TokenFigure {
  total: number;
  input: number;
  output: number;
  cacheWrite: number;
  unread: number;
}

/** Scorer (judge) and tune (kaizen) run tokens of the window. */
export const scoreTokens = ({ tokens }: Scores): { scorer: TokenFigure; tune: TokenFigure } => {
  const figure = ({ input, output, cacheWrite, unread }: Scores['tokens']['judge']): TokenFigure => ({
    total: input + output + cacheWrite,
    input,
    output,
    cacheWrite,
    unread,
  });
  return { scorer: figure(tokens.judge), tune: figure(tokens.kaizen) };
};

// Every UTC day from the one of `since` to the one before `until`, which the window leaves out.
const daysOf = (since: string, until: string): string[] => {
  const first = Date.parse(since.slice(0, 10));
  const count = Math.floor((Date.parse(until) - 1 - first) / DAY_MS) + 1;
  return Array.from({ length: count }, (_, index) => new Date(first + index * DAY_MS).toISOString().slice(0, 10));
};

/** Every UTC day the window touches, and each scorer's passed, partly passed and failed runs per day over them with its totals. */
export const scoreTimelines = ({ window, scorers }: Scores): { days: string[]; timelines: Timeline[] } => {
  const days = daysOf(window.since, window.until);
  return {
    days,
    timelines: scorers.map(({ days: graded, ...scorer }) => {
      const byDay = new Map(graded.map((day) => [day.day, day]));
      // The report counts a partly passed run as passed too.
      const sum = (of: (day: (typeof graded)[number]) => number): number =>
        graded.reduce((total, day) => total + of(day), 0);
      const perDay = (of: (day: (typeof graded)[number]) => number): number[] =>
        days.map((day) => {
          const found = byDay.get(day);
          return found === undefined ? 0 : of(found);
        });
      return {
        ...scorer,
        graded: sum((day) => day.graded),
        passed: sum((day) => day.passed - day.partly),
        partly: sum((day) => day.partly),
        perDay: {
          passed: perDay((day) => day.passed - day.partly),
          partly: perDay((day) => day.partly),
          failed: perDay((day) => day.graded - day.passed),
        },
      };
    }),
  };
};

/** The ranked causes that yield a proposal, and their issues by state. */
export const proposalCounts = ({
  causes,
  counts,
}: Improvements): { proposals: number; open: number; closed: number } => ({
  proposals: causes.filter(({ proposal }) => proposal).length,
  ...counts,
});

type Cause = components['schemas']['MishapLog']['causes'][number];

/** The causes with each Seen line's repository, which the log writes in lower case, named as one of `names` that matches it. */
export const withNamesOf = (causes: readonly Cause[], names: readonly string[]): Cause[] => {
  const named = new Map(names.map((name) => [name.toLowerCase(), name]));
  return causes.map((cause) => ({
    ...cause,
    places: cause.places.map(({ date, repo }) => ({ date, repo: repo === null ? null : (named.get(repo) ?? repo) })),
  }));
};

/** A cause of the mishap log as the Mishaps tab ranks it, by the Seen lines of the kept repositories. */
export interface MishapRow {
  slug: string;
  kind: string;
  status: string;
  /** The date its status was set, null where none. */
  date: string | null;
  /** Seen again on the version that holds its repair or a later one. */
  returned: boolean;
  /** Its Seen lines of the last 7 and 14 days, today included, and of all time. */
  week: number;
  fortnight: number;
  total: number;
  /** Its Seen lines per day of the last 14, oldest first. */
  days: number[];
  /** Its Seen lines per week in the 28 days to its status date, and in the 28 after it once they are over; null unless accepted or done. */
  before: number | null;
  after: number | null;
}

// The day number of a YYYY-MM-DD date, counted in UTC.
const dayOf = (date: string): number => Date.parse(date) / DAY_MS;

// The Seen lines per week of the days from `from` to `to`, both included.
const perWeek = (days: readonly number[], from: number, to: number): number =>
  days.filter((day) => day >= from && day <= to).length / 4;

// As cedarloom mishaps rates a cause: the status day counts before; after waits until its 28 days are over.
const rates = ({ status, status_date: date }: Cause, days: number[], today: number) => {
  if ((status !== 'accepted' && status !== 'done') || date === null) return { before: null, after: null };
  const at = dayOf(date);
  return { before: perWeek(days, at - 27, at), after: today - at > 28 ? perWeek(days, at + 1, at + 28) : null };
};

/**
 * The causes with a Seen line `keep` keeps (it gets each line's repository, null where it names none), returned ones first,
 * then ranked by their Seen lines of the last 14 days, then of all time, then by slug, and the Seen lines of the last 7 and 14 days of them all.
 */
export const mishapRanking = (
  causes: readonly Cause[],
  keep: (repo: string | null) => boolean,
  today: string,
): { week: number; fortnight: number; rows: MishapRow[] } => {
  const now = dayOf(today);
  const rows = causes
    .map((cause): MishapRow => {
      const days = cause.places.filter(({ repo }) => keep(repo)).map(({ date }) => dayOf(date));
      const recent = Array.from({ length: 14 }, (_, index) => days.filter((day) => day === now - 13 + index).length);
      return {
        slug: cause.slug,
        kind: cause.kind,
        status: cause.status,
        date: cause.status_date,
        returned: cause.returned,
        week: recent.slice(7).reduce((sum, count) => sum + count, 0),
        fortnight: recent.reduce((sum, count) => sum + count, 0),
        total: days.length,
        days: recent,
        ...rates(cause, days, now),
      };
    })
    .filter(({ total }) => total > 0)
    .toSorted(
      (a, b) =>
        Number(b.returned) - Number(a.returned) ||
        b.fortnight - a.fortnight ||
        b.total - a.total ||
        a.slug.localeCompare(b.slug),
    );
  return {
    week: rows.reduce((sum, row) => sum + row.week, 0),
    fortnight: rows.reduce((sum, row) => sum + row.fortnight, 0),
    rows,
  };
};
