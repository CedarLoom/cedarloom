import { useSyncExternalStore } from 'react';
import type { FlowDraft } from './flow-draft.ts';
import { historyOf, type History } from './flow-history.ts';

/** The addresses of a new flow and a new chain that are not saved yet. */
export const NEW_FLOW = '~new';
export const NEW_CHAIN = '~chain';

type Draft = Omit<FlowDraft, 'template'> & { template: object };
type Drafts = ReadonlyMap<string, History<Draft>>;

const STORED = 'cedarloom.flow-drafts';

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const isStep = (step: unknown): boolean =>
  isRecord(step) && typeof step['id'] === 'string' && typeof step['kind'] === 'string';

// What the browser kept may be of anything: only what the page can draw is taken.
const isDraft = (value: unknown): value is Draft => {
  if (!isRecord(value) || !isRecord(value['template'])) return false;
  const { name, id, steps, chain, entry } = value['template'];
  const drawn = Array.isArray(steps) ? steps.every(isStep) && typeof entry === 'string' : Array.isArray(chain);
  return (
    drawn &&
    typeof name === 'string' &&
    typeof id === 'string' &&
    typeof value['expect'] === 'string' &&
    ['user', 'project'].includes(String(value['scope']))
  );
};

const read = (): Drafts => {
  try {
    const stored: unknown = JSON.parse(localStorage.getItem(STORED) ?? '{}');
    return new Map(
      Object.entries(isRecord(stored) ? stored : {}).flatMap(([key, draft]) =>
        isDraft(draft) ? [[key, historyOf(draft)] as const] : [],
      ),
    );
  } catch (error) {
    reportError(error);
    return new Map();
  }
};

const NONE: Drafts = new Map();
let drafts: Drafts | null = null;
// False once the browser refused to keep a draft, which then lasts as long as the window.
let kept = true;
const listeners = new Set<() => void>();

const all = (): Drafts => (drafts ??= read());

const subscribe = (listener: () => void): (() => void) => {
  listeners.add(listener);
  return () => listeners.delete(listener);
};

// shortcut: a reload keeps the draft but not its undo steps, and two windows write over each other; keep the history when asked.
const write = (next: Drafts): void => {
  drafts = next;
  try {
    const changed = [...next].flatMap(([key, { present }]) => (present.dirty ? [[key, present] as const] : []));
    localStorage.setItem(STORED, JSON.stringify(Object.fromEntries(changed)));
    kept = true;
  } catch (error) {
    reportError(error);
    kept = false;
  }
  for (const listener of listeners) listener();
};

export const draftKey = (clone: string | undefined, id: string): string => `${clone ?? ''}|${id}`;

export const putDraftAt = <T extends Draft>(key: string, history: History<T> | null): void => {
  const next = new Map(all());
  if (history === null) next.delete(key);
  else next.set(key, history);
  write(next);
};

/** Drops the draft at `key` while it still is `saved`: one changed since the save stays. */
export const dropSaved = (key: string, saved: object): void => {
  if (all().get(key)?.present === saved) putDraftAt(key, null);
};

/** The unsaved flows and chains of `clone`, kept over a change of page, and whether the browser holds them past the window. */
export const useDrafts = (clone: string | undefined) => {
  // A server render has no browser to have kept one.
  const map = useSyncExternalStore(subscribe, all, () => NONE);
  const prefix = draftKey(clone, '');
  return {
    kept,
    // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- a chain's keys hold chains, a template's templates
    at: <T extends Draft>(id: string): History<T> | null => (map.get(prefix + id) as History<T> | undefined) ?? null,
    changed: [...map].flatMap(([key, { present }]) =>
      key.startsWith(prefix) && present.dirty
        ? [{ id: key.slice(prefix.length), name: String((present.template as { name?: unknown }).name) }]
        : [],
    ),
  };
};
