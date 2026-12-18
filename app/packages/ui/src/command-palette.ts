import type { ReactNode } from 'react';
import type { Outcome } from './action.tsx';
import { type Picks, rankEntries } from './command-rank.ts';

/** What an entry does: opens a view or page, runs an action, opens a pull request or issue, or another item. */
type CommandKind = 'view' | 'action' | 'issue' | 'item';

/** One entry in the command palette: either an internal action or an external link opened in a new tab. */
export interface PaletteCommand {
  id: string;
  label: string;
  group: string;
  kind: CommandKind;
  keywords?: string | undefined;
  icon: ReactNode;
  /** The key that does the same outside the palette, shown on its row. */
  shortcut?: string | undefined;
  href?: string | undefined;
  run?: (() => void) | undefined;
  /** Whether `run` navigates inside the app, so closing the palette moves focus to `main` instead of the opener. */
  navigates?: boolean | undefined;
  /** Whether picking this entry stays out of browser pick history, as transient Inbox findings do. */
  ephemeral?: boolean | undefined;
  /** A request the palette sends in place, after the question `ask` where the app asks it elsewhere, showing its outcome and,
   *  before it, any answer `run` gives `shown`. */
  send?: { ask: string | null; run: (shown: (interim: Outcome) => void) => Promise<Outcome> } | undefined;
}

/** A row of the palette: an entry, or the one that shows the rest of its group. */
export type PaletteRow = { command: PaletteCommand } | { more: string; count: number };

/** Rows under a title, or the untitled rows of a search. */
export interface PaletteSection {
  title: string | null;
  rows: PaletteRow[];
}

// The prefixes that narrow a search to one kind: # to pull requests and issues, > to actions.
const PREFIXES: Readonly<Record<string, CommandKind>> = { '#': 'issue', '>': 'action' };

/** The kind a prefix narrows the query to, and the query after it. */
const queryOf = (query: string): { kind: CommandKind | null; needle: string } => {
  const trimmed = query.trim();
  const kind = PREFIXES[trimmed.charAt(0)];
  return kind === undefined ? { kind: null, needle: trimmed } : { kind, needle: trimmed.slice(1).trim() };
};

// The entries a group shows before its Show all row.
const FIRST = 4;

// The groups of the entries in their first order, each with its first entries and a row for the rest unless expanded.
const groupSections = (commands: readonly PaletteCommand[], expanded: ReadonlySet<string>): PaletteSection[] => {
  const groups = Map.groupBy(commands, ({ group }) => group);
  return [...groups].map(([group, entries]) => ({
    title: group,
    rows:
      expanded.has(group) || entries.length <= FIRST + 1
        ? entries.map((command) => ({ command }))
        : [...entries.slice(0, FIRST).map((command) => ({ command })), { more: group, count: entries.length }],
  }));
};

/**
 * The palette's sections: for a query, the matching entries of its kind ranked as one list; without one, the suggested
 * entries first, then every group of its kind.
 */
export const paletteSections = ({
  commands,
  query,
  suggested,
  suggestedTitle,
  expanded,
  picks,
  now,
}: {
  commands: readonly PaletteCommand[];
  query: string;
  suggested: readonly PaletteCommand[];
  suggestedTitle: string;
  expanded: ReadonlySet<string>;
  picks: Picks;
  now: number;
}): PaletteSection[] => {
  const { kind, needle } = queryOf(query);
  const ofKind = kind === null ? commands : commands.filter((command) => command.kind === kind);
  if (needle !== '')
    return [{ title: null, rows: rankEntries(ofKind, needle, picks, now).map((command) => ({ command })) }];
  const first =
    kind === null && suggested.length > 0
      ? [{ title: suggestedTitle, rows: suggested.map((command) => ({ command })) }]
      : [];
  return [...first, ...groupSections(ofKind, expanded)];
};
