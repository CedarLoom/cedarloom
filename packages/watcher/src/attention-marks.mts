// The owner's marks on the entries that ask for them (docs/decisions/0021-attention-states.md), without I/O: attention.json in the
// watcher's state folder lists each marked entry's id, its state, when it was set and the time of the event it marks, where the entry
// has one. A reader applies a mark while the entry's latest event is no newer than that event, or than the mark where it holds none.

// An entry's id: its kind, then its subject where it has one, as in task-gave-up:owner/repo#12; never a flag, a space or a control character.
const ENTRY_ID = /^[a-z][a-z-]*(?::[\x21-\x7E]{1,200})?$/;
const STATES = ['seen', 'resolved'] as const;
type Mark = { id: string; state: (typeof STATES)[number]; at: string; event?: string };
// An entry to mark: its id, and the time of its latest event where it has one.
export type Marking = Pick<Mark, 'id' | 'event'>;
const isTime = (value: string) => !Number.isNaN(Date.parse(value)) && new Date(value).toISOString() === value;
// A mark this old is dropped on the next edit: its entry is gone or comes back as new.
const KEPT_MS = 90 * 24 * 3_600_000;

// An entry as an argument, <id> or <id>=<time>, the time as Date.toISOString writes it; null for anything else, also
// for an id with another form of a date behind =, which would mark an entry that does not exist.
export function marking(arg: string): Marking | null {
  const at = arg.lastIndexOf('='), timed = at > 0 && /^\d{4}-\d\d-\d\d/.test(arg.slice(at + 1));
  const id = timed ? arg.slice(0, at) : arg, event = timed ? arg.slice(at + 1) : undefined;
  return !ENTRY_ID.test(id) || (event !== undefined && !isTime(event)) ? null : { id, ...(event === undefined ? {} : { event }) };
}

// An edit of the marks: seen or resolve marks each entry at `at`, over an earlier mark of it; restore takes each mark out. Returns the new
// list, or throws why the edit does not apply: a proposal resolves in proposals.jsonl, and restore needs a mark.
export function marked(list: Mark[], verb: 'seen' | 'resolve' | 'restore', entries: Marking[], at: string): Mark[] {
  const ids = entries.map(({ id }) => id);
  if (verb === 'resolve' && ids.some((id) => /^proposal(?::|$)/.test(id))) throw new Error('a proposal resolves by cedarloom proposals file or dismiss');
  const unmarked = verb === 'restore' ? ids.filter((id) => !list.some((m) => m.id === id)) : [];
  if (unmarked.length) throw new Error(`not marked: ${unmarked.join(', ')}`);
  const since = Date.parse(at) - KEPT_MS;
  const rest = list.filter((m) => !ids.includes(m.id) && Date.parse(m.at) > since);
  return verb === 'restore' ? rest : [...rest, ...entries.map(({ id, event }) => ({ id, state: verb === 'seen' ? 'seen' as const : 'resolved' as const, at, ...(event === undefined ? {} : { event }) }))];
}

// Whether value is a list of marks as marked writes them.
export const isMarks = (value: unknown): value is Mark[] =>
  Array.isArray(value) && value.every((m) => typeof m === 'object' && m !== null && typeof m.id === 'string' && ENTRY_ID.test(m.id) && (STATES as readonly unknown[]).includes(m.state) && typeof m.at === 'string' && isTime(m.at) && (m.event === undefined || (typeof m.event === 'string' && isTime(m.event))));
