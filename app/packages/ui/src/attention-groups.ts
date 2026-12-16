import type { AttentionReads, Finding } from '@cedarloom/core';

type WarningGroupKind =
  | 'merge'
  | 'pull-needs-owner'
  | 'owner-issue'
  | 'owner-step'
  | 'check-warned'
  | 'job-capped'
  | 'job-set-aside'
  | 'usage-near'
  | 'watcher-restarted'
  | 'choices-made'
  | 'other';

type AttentionPill =
  | 'needs-owner'
  | 'needs-human'
  | 'merge-ready'
  | 'release'
  | 'plan'
  | 'owner-step'
  | 'check-warned'
  | 'job-capped'
  | 'job-set-aside'
  | 'usage-near'
  | 'watcher-restarted'
  | 'choices-made';

/** One row inside a warning group: its title text (null to format `item` with its catalog message), optional ref and detail, and its pill. */
export interface WarningRow {
  item: Finding;
  title: string | null;
  ref: string | null;
  detail: string | null;
  pill: AttentionPill;
}

/** A warning group: its kind, rows in order, and whether it starts collapsed. */
export interface WarningGroup {
  kind: WarningGroupKind;
  rows: readonly WarningRow[];
  collapsed: boolean;
}

/** Home's attention items split into problems (always expanded above) and grouped warnings below. */
export interface AttentionLayout {
  problems: readonly Finding[];
  groups: readonly WarningGroup[];
}

type Classified = { kind: WarningGroupKind; row: WarningRow };

// Groups appear in this order, each omitted when empty.
const GROUP_ORDER: readonly WarningGroupKind[] = [
  'merge',
  'pull-needs-owner',
  'owner-issue',
  'owner-step',
  'check-warned',
  'job-capped',
  'job-set-aside',
  'usage-near',
  'watcher-restarted',
  'choices-made',
  'other',
];

// A group starts collapsed when it holds more than three rows or the whole warning list holds more than five.
const COLLAPSE_GROUP_AT = 3;
const COLLAPSE_TOTAL_AT = 5;

const LABELED_START = /^labell?ed\s+/i;
const PLAN_TITLE = /^plan(?:\s*\([^)]*\))?:\s*/i;
const RELEASE_REASON = /\brelease[- ]please\b/i;
const RELEASE_TITLE = /^chore(?:\([^)]*\))?:\s*release\b/i;

const isPlan = (title: string | null): boolean => title !== null && PLAN_TITLE.test(title);
const isRelease = (title: string | null, reason: string): boolean =>
  RELEASE_REASON.test(reason) || (title !== null && RELEASE_TITLE.test(title));

// The label list and remaining text of a reason starting with "labeled <labels>: <rest>" (US or UK spelling), or null.
const labeledParts = (reason: string): { labels: string; rest: string } | null => {
  const start = LABELED_START.exec(reason);
  if (start === null) return null;
  const tail = reason.slice(start[0].length);
  // Labels may hold colons (such as cl:needs-human); the separator before the title is a colon before whitespace or at end.
  const sep = tail.search(/:(?:\s|$)/);
  if (sep === -1) return null;
  return { labels: tail.slice(0, sep).trim(), rest: tail.slice(sep + 1).trim() };
};

const pillOfPull = (title: string | null, reason: string): AttentionPill => {
  if (isRelease(title, reason)) return 'release';
  if (isPlan(title)) return 'plan';
  return 'needs-owner';
};

const pillOfIssue = (title: string, labels: string): AttentionPill => {
  if (isPlan(title)) return 'plan';
  if (/\bcl:needs-human\b/i.test(labels) && !/\bneeds-owner\b/i.test(labels)) return 'needs-human';
  return 'needs-owner';
};

// Pull request titles keyed by lowercase `owner/repo#number`.
const pullTitlesOf = (overview: AttentionReads['overview']): Map<string, string> =>
  new Map(
    (overview?.pullRequests ?? []).map(({ repo, number, title }) => [`${repo}#${String(number)}`.toLowerCase(), title]),
  );

// Splits `step` ("<kind>" or "<kind> <target>") at its first space.
const splitStep = (step: string): { kind: string; target: string } => {
  const space = step.indexOf(' ');
  return space === -1 ? { kind: step, target: '' } : { kind: step.slice(0, space), target: step.slice(space + 1) };
};

const stringParam = (params: Finding['params'], key: string): string =>
  typeof params[key] === 'string' ? params[key] : '';

const detailOf = (cleaned: string, title: string): string | null =>
  cleaned !== '' && cleaned !== title ? cleaned : null;

const ownerIssueRow = (item: Finding, target: string, reason: string): Classified => {
  const labeled = labeledParts(reason);
  const title = labeled?.rest || reason.trim() || target;
  return {
    kind: 'owner-issue',
    row: {
      item,
      title,
      ref: target !== '' && target !== title ? target : null,
      detail: null,
      pill: pillOfIssue(title, labeled?.labels ?? ''),
    },
  };
};

const mergeStepRow = (item: Finding, target: string, reason: string, prTitle: string | null): Classified => ({
  kind: 'merge',
  row: {
    item,
    title: prTitle ?? (target || reason),
    ref: prTitle !== null ? target : null,
    detail: null,
    pill: isRelease(prTitle, reason) ? 'release' : 'merge-ready',
  },
});

const pullNeedsOwnerRow = (item: Finding, target: string, reason: string, prTitle: string | null): Classified => {
  const labeled = labeledParts(reason);
  const cleaned = labeled === null ? reason.trim() : labeled.rest;
  const title = prTitle ?? (target || cleaned);
  return {
    kind: 'pull-needs-owner',
    row: {
      item,
      title,
      ref: prTitle !== null ? target : null,
      detail: detailOf(cleaned, title),
      pill: pillOfPull(prTitle, reason),
    },
  };
};

const stepRow = (item: Finding, pullTitles: ReadonlyMap<string, string>): Classified => {
  const { kind, target } = splitStep(stringParam(item.params, 'step'));
  const reason = stringParam(item.params, 'reason');
  const prTitle = target === '' ? null : (pullTitles.get(target.toLowerCase()) ?? null);
  if (kind === 'owner-issue') return ownerIssueRow(item, target, reason);
  if (kind === 'merge') return mergeStepRow(item, target, reason, prTitle);
  if (kind === 'needs-owner') return pullNeedsOwnerRow(item, target, reason, prTitle);
  return {
    kind: 'owner-step',
    row: {
      item,
      title: target !== '' ? target : reason,
      ref: null,
      detail: target !== '' && reason !== '' ? reason : null,
      pill: 'owner-step',
    },
  };
};

const WARNING_CODES: Partial<Record<Finding['code'], { kind: WarningGroupKind; pill: AttentionPill }>> = {
  'attention.check-warned': { kind: 'check-warned', pill: 'check-warned' },
  'attention.job-capped': { kind: 'job-capped', pill: 'job-capped' },
  'attention.job-set-aside': { kind: 'job-set-aside', pill: 'job-set-aside' },
  'attention.usage-near': { kind: 'usage-near', pill: 'usage-near' },
  'attention.watcher-restarted': { kind: 'watcher-restarted', pill: 'watcher-restarted' },
  'attention.choices-made': { kind: 'choices-made', pill: 'choices-made' },
};

const classifyWarning = (item: Finding, pullTitles: ReadonlyMap<string, string>): Classified => {
  if (item.code === 'attention.pull-needs-owner') {
    const pull = stringParam(item.params, 'pull');
    const reason = stringParam(item.params, 'reason');
    return pullNeedsOwnerRow(item, pull, reason, pullTitles.get(pull.toLowerCase()) ?? null);
  }
  if (item.code === 'attention.owner-step') return stepRow(item, pullTitles);
  const mapped = WARNING_CODES[item.code] ?? { kind: 'other' as const, pill: 'owner-step' as const };
  return { kind: mapped.kind, row: { item, title: null, ref: null, detail: null, pill: mapped.pill } };
};

/**
 * Splits Home's attention findings into problems (kept expanded at the top) and collapsible warning groups ordered by
 * kind, replacing repeated owner-step prefixes with issue or pull request titles and state pills.
 */
export const attentionLayout = (
  items: readonly Finding[],
  reads: Pick<AttentionReads, 'overview'>,
): AttentionLayout => {
  const problems: Finding[] = [];
  const buckets = new Map<WarningGroupKind, WarningRow[]>();
  const pullTitles = pullTitlesOf(reads.overview);
  let warningCount = 0;

  for (const item of items) {
    if (item.severity === 'error') {
      problems.push(item);
      continue;
    }
    warningCount += 1;
    const { kind, row } = classifyWarning(item, pullTitles);
    const existing = buckets.get(kind);
    if (existing === undefined) buckets.set(kind, [row]);
    else existing.push(row);
  }

  const groups: WarningGroup[] = [];
  for (const kind of GROUP_ORDER) {
    const rows = buckets.get(kind);
    if (rows !== undefined && rows.length > 0) {
      groups.push({
        kind,
        rows,
        collapsed: rows.length > COLLAPSE_GROUP_AT || warningCount > COLLAPSE_TOTAL_AT,
      });
    }
  }

  return { problems, groups };
};
