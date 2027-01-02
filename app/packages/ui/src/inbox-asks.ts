import type { AttentionReads, Finding, OwnerSteps } from '@cedarloom/core';
import { attentionLayout, type WarningGroup } from './attention-groups.ts';
import { gateTask, isCritical, type OpenGate } from './open-gates.ts';
import { type InboxGroup, type InboxPick, type InboxRow, inboxRows } from './inbox-rows.ts';
import type { Step } from './owner-steps.tsx';
import { stepName } from './row-actions.ts';

/**
 * What the Inbox asks the owner for: an approval, a critical one apart, an answer, a yes to a ticket's text or a step
 * only the owner can take.
 */
export type AskKind = 'critical' | 'question' | 'step' | 'approval' | 'plan';

/** One entry the owner decides or does: an open owner gate, or an owner step with its row. */
export interface Ask {
  key: string;
  kind: AskKind;
  title: string;
  /** The issue or pull request as owner/repo#n, a repository, or null for this machine. */
  ref: string | null;
  repo: string | null;
  reason: string | null;
  since: string | null;
  gate: OpenGate | null;
  step: Step | null;
  row: InboxRow | null;
}

const STEP_GROUPS: ReadonlySet<InboxGroup> = new Set<WarningGroup['kind']>([
  'merge',
  'pull-needs-owner',
  'owner-issue',
  'owner-step',
]);

/** Whether a row is an owner step, which the Inbox lists among what it asks for. */
export const isStepRow = ({ group }: InboxRow): boolean => STEP_GROUPS.has(group);

const param = ({ params }: Finding, name: string): string => (typeof params[name] === 'string' ? params[name] : '');

// A row's step as `cedarloom todo` names it; a pull request the overview flags stands for its needs-human step.
const nameOf = ({ item }: InboxRow): string =>
  item.code === 'attention.pull-needs-owner' ? `needs-human ${param(item, 'pull')}` : param(item, 'step');

const targetOf = (name: string): string | null => {
  const space = name.indexOf(' ');
  return space === -1 ? null : name.slice(space + 1);
};

// Why a row waits, unless its title says it already.
const reasonOf = ({ group, item }: InboxRow, title: string): string | null => {
  const reason = param(item, 'reason');
  return group === 'owner-issue' || reason === '' || reason === title ? null : reason;
};

const kindOf = (step: Step | null): AskKind => {
  if (step?.kind === 'plan') return 'plan';
  return step?.question === undefined ? 'step' : 'question';
};

// A plan's own title, else the pull request's, else the row's.
const titleOf = (
  { row }: InboxRow,
  { step, ref, name }: { step: Step | null; ref: string | null; name: string },
  titles: ReadonlyMap<string, string>,
): string => step?.title ?? ((ref !== null && titles.get(ref.toLowerCase())) || (row?.title ?? name));

const askOfRow = (row: InboxRow, steps: ReadonlyMap<string, Step>, titles: ReadonlyMap<string, string>): Ask => {
  const name = nameOf(row);
  const step = steps.get(name.toLowerCase()) ?? null;
  const ref = targetOf(name);
  const kind = kindOf(step);
  const title = titleOf(row, { step, ref, name }, titles);
  return {
    key: name.toLowerCase(),
    kind,
    title,
    ref,
    repo: row.repo,
    // A plan's reason names the command its card stands for.
    reason: kind === 'plan' ? null : reasonOf(row, title),
    since: step?.at ?? null,
    gate: null,
    step,
    row,
  };
};

const askOfGate = (gate: OpenGate, titles: ReadonlyMap<string, string>): Ask => {
  const ref = gateTask(gate);
  return {
    key: `gate ${ref} ${gate.head}`.toLowerCase(),
    kind: isCritical(gate.risk) ? 'critical' : 'approval',
    title: titles.get(ref.toLowerCase()) ?? ref,
    ref,
    repo: gate.repo,
    reason: null,
    since: gate.openedAt,
    gate,
    step: null,
    row: null,
  };
};

/** The rows of `steps` before the attention list holds them, as it would show them. */
export const rowsOfSteps = ({ steps }: OwnerSteps, reads: AttentionReads): InboxRow[] =>
  inboxRows(
    attentionLayout(
      steps.map((step) => ({
        code: 'attention.owner-step',
        severity: 'warning',
        params: { step: stepName(step), reason: step.reason },
      })),
      reads,
    ),
    reads,
  );

/** What the open `gates` and the owner's step `rows` ask for, each once, a pull request by its title in `overview`. */
export const asksOf = (
  gates: readonly OpenGate[],
  rows: readonly InboxRow[],
  { steps, overview }: { steps: readonly Step[]; overview: AttentionReads['overview'] },
): Ask[] => {
  const byName = new Map(steps.map((step) => [stepName(step).toLowerCase(), step]));
  const titles = new Map(
    (overview?.pullRequests ?? []).map(({ repo, number, title }) => [`${repo}#${String(number)}`.toLowerCase(), title]),
  );
  const asks = [
    ...gates.map((gate) => askOfGate(gate, titles)),
    ...rows.filter(isStepRow).map((row) => askOfRow(row, byName, titles)),
  ];
  return [...new Map(asks.toReversed().map((ask) => [ask.key, ask])).values()].toReversed();
};

const PICKS: Partial<Record<InboxPick, (ask: Ask) => boolean>> = {
  approvals: ({ gate, kind }) => gate !== null || kind === 'plan',
  questions: ({ kind }) => kind === 'question',
  steps: ({ kind }) => kind === 'step',
};

/** Whether the filter `picked` shows `ask`. */
export const picksAsk = (picked: InboxPick | undefined, ask: Ask): boolean =>
  picked === undefined || picked === 'dismissed' || (PICKS[picked]?.(ask) ?? false);

/** Whether an ask can be approved together with others: an approval of low or medium risk. */
export const inGroup = ({ gate }: Ask): boolean => gate?.risk === 'low' || gate?.risk === 'medium';

const ORDER: readonly AskKind[] = ['critical', 'question', 'approval', 'plan', 'step'];

/** The asks in the order they show: critical approvals, questions, other approvals, plans, steps, each the oldest first. */
export const arranged = (asks: readonly Ask[]): Ask[] =>
  asks.toSorted(
    (a, b) =>
      ORDER.indexOf(a.kind) - ORDER.indexOf(b.kind) ||
      (a.since === null ? Number.POSITIVE_INFINITY : Date.parse(a.since)) -
        (b.since === null ? Number.POSITIVE_INFINITY : Date.parse(b.since)) ||
      0,
  );
