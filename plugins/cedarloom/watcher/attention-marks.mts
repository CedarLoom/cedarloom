// The owner's marks on the entries that ask for them (docs/decisions/0020-attention-states.md), without I/O: attention.json in the
// watcher's state folder lists each marked entry's id, its state and when it was set. A reader applies a mark while the entry's latest
// event is no newer than it.

// An entry's id: its kind, then its subject where it has one, as in task-gave-up:owner/repo#12; never a flag, a space or a control character.
export const ENTRY_ID = /^[a-z][a-z-]*(?::[\x21-\x7E]{1,200})?$/;
const STATES = ['seen', 'resolved'] as const;
type Mark = { id: string; state: (typeof STATES)[number]; at: string };
// A mark this old is dropped on the next edit: its entry is gone or comes back as new.
const KEPT_MS = 90 * 24 * 3_600_000;

// An edit of the marks: seen or resolve marks each id at `at`, over an earlier mark of it; restore takes each mark out. Returns the new
// list, or throws why the edit does not apply: a proposal resolves in proposals.jsonl, and restore needs a mark.
export function marked(list: Mark[], verb: 'seen' | 'resolve' | 'restore', ids: string[], at: string): Mark[] {
  if (verb === 'resolve' && ids.some((id) => /^proposal(?::|$)/.test(id))) throw new Error('a proposal resolves by cedarloom proposals file or dismiss');
  const unmarked = verb === 'restore' ? ids.filter((id) => !list.some((m) => m.id === id)) : [];
  if (unmarked.length) throw new Error(`not marked: ${unmarked.join(', ')}`);
  const since = Date.parse(at) - KEPT_MS;
  const rest = list.filter((m) => !ids.includes(m.id) && Date.parse(m.at) > since);
  return verb === 'restore' ? rest : [...rest, ...ids.map((id) => ({ id, state: verb === 'seen' ? 'seen' as const : 'resolved' as const, at }))];
}

// Whether value is a list of marks as marked writes them.
export const isMarks = (value: unknown): value is Mark[] =>
  Array.isArray(value) && value.every((m) => typeof m === 'object' && m !== null && typeof m.id === 'string' && ENTRY_ID.test(m.id) && (STATES as readonly unknown[]).includes(m.state) && typeof m.at === 'string' && !Number.isNaN(Date.parse(m.at)) && new Date(m.at).toISOString() === m.at);
