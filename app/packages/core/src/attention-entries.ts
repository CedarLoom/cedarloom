import type { MishapLog } from './machine.ts';
import type { AttentionMarks, OwnerSteps, RunHistory } from './watcher-control.ts';
import type { ProposalList } from './kaizen.ts';
import type { TaskRows } from './measures.ts';
import type { ChoiceMade } from './choices.ts';
import type { Finding } from './finding.ts';
import { restartedAt } from './watcher-runs.ts';

/** The outcomes of a task that gave up: the watcher starts no further job; capped, limit and stopped ones go on or were the owner's. */
export const GAVE_UP: ReadonlySet<string | null> = new Set(['failed', 'refused', 'timed out', 'stalled']);

/** Where an entry that asks for the owner stands (docs/decisions/0021-attention-states.md). */
export type EntryState = 'new' | 'seen' | 'resolved';

/** An entry: its id, as `cedarloom attention` takes it, and the time of its latest event, null where it has none. */
export interface Entry {
  id: string;
  event: string | null;
}

/** The marks an entry's state rests on: null while they are not read, which leaves every entry new. */
export type Marks = AttentionMarks['marks'] | null;

// The most characters `cedarloom attention` takes of a subject.
const SUBJECT_MAX = 200;
// A subject cut to that length, its end a checksum of all of it, so two that differ only past the cut stay apart.
const shortened = (subject: string): string => {
  if (subject.length <= SUBJECT_MAX) return subject;
  const sum = Array.from(subject)
    .reduce((n, char) => (n * 31 + char.charCodeAt(0)) % 4_294_967_291, 0)
    .toString(36);
  return `${subject.slice(0, SUBJECT_MAX - sum.length - 1)}~${sum}`;
};

// A subject keeps its printable ASCII; a space or another character becomes its URI escape, so the id stays one argument.
const entryId = (kind: string, subject: string): string =>
  subject === '' ? kind : `${kind}:${shortened(subject.replace(/[^\x21-\x7E]/gu, encodeURIComponent))}`;

/** An entry's state: new without a mark or when its latest event is newer than the marked one (the mark where it holds none), else the mark's. */
export const entryState = ({ id, event }: Entry, marks: Marks): EntryState => {
  const mark = marks?.find((m) => m.id === id);
  if (mark === undefined || (event !== null && Date.parse(event) > Date.parse(mark.event ?? mark.at))) return 'new';
  return mark.state;
};

/** An entry as the argument that marks it: its id, with the time of its latest event where it has one. */
export const markArgument = ({ id, event }: Entry): string =>
  event === null || Number.isNaN(Date.parse(event)) ? id : `${id}=${new Date(event).toISOString()}`;

/** A task as Home names it: `owner/repo#n` by its issue, else its pull request, else its repository. */
export const taskRef = ({ repo, issue, pr }: Pick<TaskRows[number], 'repo' | 'issue' | 'pr'>): string => {
  const number = issue ?? pr;
  return number === null ? repo : `${repo}#${String(number)}`;
};

/** A choice made for the owner as an entry, its time its event. */
export const choiceEntry = ({ task, at }: ChoiceMade): Entry => ({ id: entryId('choice', `${task}@${at}`), event: at });

/** A mishap's cause as an entry, its latest place its event, from the start of that day. */
export const mishapEntry = ({ slug, places }: Pick<MishapLog['causes'][number], 'slug' | 'places'>): Entry => ({
  id: entryId('mishap', slug),
  event: places.reduce<string | null>((latest, { date }) => (latest === null || date > latest ? date : latest), null),
});

/** A proposal as an entry: it changes when it is proposed again or its state changes. */
export const proposalEntry = ({ id, updatedAt }: ProposalList['proposals'][number]): Entry => ({
  id: entryId('proposal', id),
  event: updatedAt,
});

/** What the entries of attention items rest on beyond the items themselves. */
export interface EntryReads {
  overview: {
    health: { ended: string | null; polled: string | null; beat: string | null };
    inProgress: readonly { job: string; lastOutput: string | null }[];
  } | null;
  tasks: TaskRows | null;
  runs: RunHistory | null;
  steps: OwnerSteps | null;
}

/** The watcher's newest sign of life, else the end of its last poll. */
export const lastSign = ({ beat, polled }: { beat: string | null; polled: string | null }): string | null =>
  beat ?? polled;

/** An owner step as Home names it: its kind, then its target where it has one. */
export const stepRef = ({ kind, target }: OwnerSteps['steps'][number]): string =>
  target === '' ? kind : `${kind} ${target}`;

const text = (value: Finding['params'][string] | undefined): string => (typeof value === 'string' ? value : '');

// When a task Home names `ref` last gave up; a run that succeeded since leaves it as it was.
const taskEnd = (ref: string, tasks: TaskRows | null): string | null =>
  (tasks ?? []).reduce<string | null>(
    (latest, task) =>
      taskRef(task) === ref && GAVE_UP.has(task.outcome) && task.end !== null && (latest === null || task.end > latest)
        ? task.end
        : latest,
    null,
  );

// An item's subject, null for one of its kind alone, and its latest event, by its code.
type EntryOf = (params: Finding['params'], reads: EntryReads) => readonly [string | null, string | null];

const byParam =
  (name: string): EntryOf =>
  (params) => [text(params[name]), null];

// A watcher that fell silent: a newer sign of life ends that silence, so the next one is a new event.
const silence: EntryOf = (_params, { overview }) => [null, overview === null ? null : lastSign(overview.health)];

// When the watcher stopped: the time its end line starts with, or without one, as after a kill, its last poll's end or its last start,
// the newer of the two.
const stopped: EntryOf = (_params, { overview, runs }) => {
  const signs = [overview?.health.polled, runs?.runs.at(-1)?.start].filter((at) => typeof at === 'string');
  return [null, overview?.health.ended?.split(' ')[0] ?? signs.toSorted().at(-1) ?? null];
};

const ENTRIES: Partial<Record<Finding['code'], EntryOf>> = {
  'attention.watcher-stopped': stopped,
  'attention.poll-stale': silence,
  'attention.round-long': silence,
  'attention.watcher-restarted': (_params, { runs }) => [null, runs === null ? null : restartedAt(runs)],
  'attention.task-gave-up': (params, { tasks }) => [text(params['task']), taskEnd(text(params['task']), tasks)],
  // New output ends a silence, so the next one is a new event.
  'attention.agent-stuck': (params, { overview }) => [
    text(params['job']),
    overview?.inProgress.find(({ job }) => job === params['job'])?.lastOutput ?? null,
  ],
  'attention.check-failed': byParam('check'),
  'attention.check-warned': byParam('check'),
  'attention.health': (params) => [text(params['check']), text(params['since'])],
  'attention.pull-needs-owner': byParam('pull'),
  'attention.owner-step': (params, { steps }) => [
    text(params['step']),
    steps?.steps.find((step) => stepRef(step) === params['step'])?.at ?? null,
  ],
  'attention.kaizen-waits': (params) => [null, text(params['week'])],
  'attention.bench-regression': (params) => [
    ['after', 'setup', 'risk', 'measure'].map((name) => text(params[name])).join('/'),
    text(params['at']),
  ],
  'attention.job-capped': byParam('job'),
  'attention.job-set-aside': byParam('job'),
  'attention.usage-near': (params) => [
    `${text(params['agent'])}/${String(params['account'])}/${text(params['window'])}`,
    null,
  ],
};

/**
 * The entry an attention item stands for, the subject of its id taken from its parameters and its event from the reads;
 * a row that counts choices made for the owner stands for none of its own, as each choice is an entry.
 */
export const itemEntry = ({ code, params }: Finding, reads: EntryReads): Entry | null => {
  const of = ENTRIES[code];
  if (of === undefined) return null;
  const [subject, event] = of(params, reads);
  const kind = code.slice('attention.'.length);
  return { id: subject === null ? kind : entryId(kind, subject), event };
};
