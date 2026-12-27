import type { Links } from './github-page.ts';
import { isTicket } from './starts.tsx';
import { type MishapRow, mishapRanking } from './kaizen-measures.ts';
import type { components } from './openapi.d.ts';
import { itemOf, type Start } from './starts.tsx';

type MishapCauses = components['schemas']['MishapLog']['causes'];
type ImprovementCause = components['schemas']['Improvements']['causes'][number];
type Overview = components['schemas']['WatcherOverview'];
type Queue = components['schemas']['StartQueue'];
type LogLine = components['schemas']['LogRead']['lines'][number];
type ReportCall = components['schemas']['Report']['calls'][number];

/** One repository's share of a mishap cause, with its GitHub page when named. */
interface MishapRepo {
  repo: string | null;
  url: string | null;
  count: number;
}

/** One sighting of a mishap cause, with its repository's GitHub page when named. */
interface MishapSighting {
  date: string;
  repo: string | null;
  url: string | null;
}

/** Everything the CLI reports for a mishap cause, including any matching kaizen proposal issue. */
export interface MishapDetail {
  row: MishapRow;
  repos: MishapRepo[];
  sightings: MishapSighting[];
  improvement: ImprovementCause | null;
  githubUrl: string | null;
}

const mishapRepos = (places: MishapCauses[number]['places'], links: Links): MishapRepo[] => {
  const byRepo = new Map<string | null, number>();
  for (const { repo } of places) byRepo.set(repo, (byRepo.get(repo) ?? 0) + 1);
  return [...byRepo.entries()]
    .map(([repo, count]) => ({ repo, url: repo === null ? null : links.page(repo, null), count }))
    .toSorted((a, b) => b.count - a.count || (a.repo ?? '').localeCompare(b.repo ?? ''));
};

/** Builds a mishap cause's details from `cedarloom mishaps --json` and optional `cedarloom improvements --json`. */
export const mishapDetail = (
  causes: MishapCauses,
  slug: string,
  improvements: readonly ImprovementCause[],
  { today, links }: { today: string; links: Links },
): MishapDetail | null => {
  const cause = causes.find((one) => one.slug === slug);
  const ranked = cause === undefined ? undefined : mishapRanking([cause], () => true, today).rows[0];
  if (cause === undefined || ranked === undefined) return null;
  const repos = mishapRepos(cause.places, links);
  const sightings: MishapSighting[] = cause.places
    .map(({ date, repo }) => ({ date, repo, url: repo === null ? null : links.page(repo, null) }))
    .toSorted((a, b) => b.date.localeCompare(a.date));
  const improvement = improvements.find((one) => one.cause === slug) ?? null;
  const githubUrl = improvement?.issue?.url ?? repos.find(({ url }) => url !== null)?.url ?? null;
  return { row: ranked, repos, sightings, improvement, githubUrl };
};

/** A ready issue matching a held start, with links on its blockers. */
export interface HeldReadyIssue {
  repo: string;
  number: number;
  title: string;
  priority: string | null;
  size: string | null;
  blocks: number | null;
  blockers: { ref: string; url: string | null }[];
}

/** A held start from `cedarloom overview --json` with its GitHub page. */
interface HeldEntry {
  at: string;
  time: string;
  reason: string;
  url: string | null;
}

/** A held entry of the watcher's start order with its GitHub page. */
interface HeldStart {
  start: Start;
  item: string;
  url: string | null;
}

/** Everything the CLI reports for a held start or a held-start reason class. */
export interface HeldDetail {
  at: string | null;
  time: string | null;
  reason: string | null;
  githubUrl: string | null;
  ready: HeldReadyIssue | null;
  held: HeldEntry[];
  starts: HeldStart[];
  logs: LogLine[];
}

const LOG_LIMIT = 25;

// Parses `owner/repo#12` into its repository and issue number, else null.
const parseIssue = (ref: string): { repo: string; number: number } | null => {
  const match = /^([\w.-]+\/[\w.-]+)#(\d+)$/.exec(ref);
  return match?.[1] === undefined || match[2] === undefined ? null : { repo: match[1], number: Number(match[2]) };
};

const normalize = (value: string): string => value.toLowerCase().replaceAll(/[-_]/g, ' ');

// Matches a held reason text against a reason class or full reason (normalized for spaces, dashes and underscores).
const reasonMatches = (text: string, query: string): boolean => normalize(text).includes(normalize(query));

const readyIssueOf = (overview: Overview, at: string | null, links: Links): HeldReadyIssue | null => {
  const parsed = at === null ? null : parseIssue(at);
  if (parsed === null) return null;
  const group = overview.ready.find(({ repo }) => repo.toLowerCase() === parsed.repo.toLowerCase());
  const issue = group?.issues.find(({ number }) => number === parsed.number);
  if (group === undefined || issue === undefined) return null;
  const blockers = (issue.blockers ?? []).map((blocker) => {
    const full = blocker.startsWith('#') ? `${group.repo}${blocker}` : blocker;
    return { ref: full, url: links.blocker(group.repo, blocker) };
  });
  return {
    repo: group.repo,
    number: issue.number,
    title: issue.title,
    priority: issue.priority,
    size: issue.size,
    blocks: issue.blocks,
    blockers,
  };
};

const matchingLogs = (logs: readonly LogLine[], at: string | null, reason: string | null): LogLine[] =>
  logs
    .filter((line) => {
      if (at !== null && (line.ref?.toLowerCase() === at.toLowerCase() || line.text.includes(at))) return true;
      return at === null && reason !== null && reasonMatches(line.text, reason);
    })
    .toReversed()
    .slice(0, LOG_LIMIT);

const matchedHeldEntries = (
  entries: Overview['held'],
  at: string | null,
  reason: string | null,
  links: Links,
): HeldEntry[] =>
  entries
    .filter((entry) =>
      at !== null
        ? entry.at.toLowerCase() === at.toLowerCase()
        : reason !== null && reasonMatches(entry.reason, reason),
    )
    .map(({ at: item, time, reason: text }) => ({ at: item, time, reason: text, url: links.reference(item) }));

const matchedHeldStarts = (
  starts: readonly Start[],
  at: string | null,
  reason: string | null,
  links: Links,
): HeldStart[] =>
  starts
    .filter((start) => {
      if (start.held === null) return false;
      if (at !== null) return itemOf(start).toLowerCase() === at.toLowerCase();
      return reason !== null && reasonMatches(start.held, reason);
    })
    .map((start) => ({
      start,
      item: itemOf(start),
      url: links.page(start.repo, start.number, isTicket(start) ? 'issue' : 'item'),
    }));

const heldGithubUrl = (
  at: string | null,
  held: readonly HeldEntry[],
  starts: readonly HeldStart[],
  links: Links,
): string | null => (at === null ? null : links.reference(at)) ?? held[0]?.url ?? starts[0]?.url ?? null;

/** Builds a held start's details from `cedarloom overview`, `cedarloom queue` and `cedarloom logs`. */
export const heldDetail = (
  sources: { overview: Overview; queue: Queue | null; logs: readonly LogLine[] },
  query: { at?: string | undefined; time?: string | undefined; reason?: string | undefined },
  links: Links,
): HeldDetail => {
  const at = query.at ?? null;
  const reason = query.reason ?? null;
  const held = matchedHeldEntries(sources.overview.held, at, reason, links);
  const starts = matchedHeldStarts(sources.queue?.starts ?? sources.overview.next, at, reason, links);
  return {
    at,
    time: query.time ?? null,
    reason,
    githubUrl: heldGithubUrl(at, held, starts, links),
    ready: readyIssueOf(sources.overview, at, links),
    held,
    starts,
    logs: matchingLogs(sources.logs, at, reason),
  };
};

/** One repository's totals for a tool, skill or subagent call, with its page when known. */
interface ToolCallRepo {
  repo: string | null;
  url: string | null;
  count: number;
  errors: number;
  errorRate: number | null;
  sessions: number | null;
  repeats: number;
}

/** One UTC day's totals for a tool, skill or subagent call. */
interface ToolCallDay {
  day: string;
  count: number;
  errors: number;
}

/** Everything `cedarloom report --json` reports for one tool, skill or subagent row. */
export interface ToolCallDetail {
  kind: string;
  name: string;
  agent: string;
  count: number;
  errors: number;
  errorRate: number | null;
  repeats: number;
  sessions: number | null;
  repos: ToolCallRepo[];
  days: ToolCallDay[];
  githubUrl: string | null;
}

const aggregateDays = (rows: readonly ReportCall[]): ToolCallDay[] => {
  const byDay = new Map<string, { count: number; errors: number }>();
  for (const row of rows) {
    for (const entry of row.days ?? []) {
      const current = byDay.get(entry.day) ?? { count: 0, errors: 0 };
      current.count += entry.count;
      current.errors += entry.errors;
      byDay.set(entry.day, current);
    }
  }
  return [...byDay.entries()]
    .toSorted(([a], [b]) => a.localeCompare(b))
    .map(([day, { count, errors }]) => ({ day, count, errors }));
};

/** Builds a tools table row's details from `cedarloom report --json`. */
export const toolCallDetail = (
  calls: readonly ReportCall[],
  query: { kind: string; name: string; agent: string },
  links: Links,
): ToolCallDetail => {
  const matched = calls.filter(
    (row) => row.kind === query.kind && row.name === query.name && row.agent === query.agent,
  );
  const count = matched.reduce((sum, row) => sum + row.count, 0);
  const errors = matched.reduce((sum, row) => sum + row.errors, 0);
  const repeats = matched.reduce((sum, row) => sum + (row.repeats ?? 0), 0);
  const hasSessions = matched.length > 0 && matched.every((row) => row.sessions !== undefined);
  const sessions = hasSessions ? matched.reduce((sum, row) => sum + (row.sessions ?? 0), 0) : null;
  const repos: ToolCallRepo[] = matched
    .map((row) => ({
      repo: row.repo,
      url: row.repo === null ? null : links.page(row.repo, null),
      count: row.count,
      errors: row.errors,
      errorRate: row.count === 0 ? null : row.errors / row.count,
      sessions: row.sessions ?? null,
      repeats: row.repeats ?? 0,
    }))
    .toSorted((a, b) => b.count - a.count || (a.repo ?? '').localeCompare(b.repo ?? ''));
  return {
    ...query,
    count,
    errors,
    errorRate: count === 0 ? null : errors / count,
    repeats,
    sessions,
    repos,
    days: aggregateDays(matched),
    githubUrl: repos.find(({ url }) => url !== null)?.url ?? null,
  };
};
