import './command-palette.css';
import { Kbd, Modal, Text, TextInput, VisuallyHidden } from '@mantine/core';
import { ChevronsDown, Search } from 'lucide-react';
import {
  type Dispatch,
  type KeyboardEvent,
  type ReactNode,
  type RefObject,
  type SetStateAction,
  useCallback,
  useEffect,
  useId,
  useRef,
  useState,
} from 'react';
import { keepPicks, readPicks, recentIds, withPick } from './command-picks.ts';
import type { Picks } from './command-rank.ts';
import { type PaletteCommand, type PaletteRow, type PaletteSection, paletteSections } from './command-palette.ts';
import { text } from './message.ts';
import { StepPanel, usePaletteStep } from './palette-step.tsx';

// The latest picks the Suggested group shows.
const RECENT = 5;

const rowLabel = (row: PaletteRow): string =>
  'command' in row ? row.command.label : text('ui.show-all', { count: row.count });

const rowGroup = (row: PaletteRow): string => ('command' in row ? row.command.group : row.more);

const rowKey = (row: PaletteRow): string => ('command' in row ? row.command.id : `more:${row.more}`);

// The active row, kept by its section and entry while entries that load later move it, else by its place, as after Show
// all replaced the row; the first row once the query changes, pinned as soon as it shows.
const useActiveRow = (sections: readonly PaletteSection[], opened: boolean) => {
  const [active, setState] = useState<{ key: string | null; index: number }>({ key: null, index: 0 });
  const keys = sections.flatMap(({ title, rows }) => rows.map((row) => `${title ?? ''}|${rowKey(row)}`));
  const kept = active.key === null ? -1 : keys.indexOf(active.key);
  const place = kept === -1 ? Math.min(active.index, keys.length - 1) : kept;
  // Pins the row the open list starts on, so entries that load before it do not move the choice.
  if (opened && active.key === null && keys[place] !== undefined) setState({ key: keys[place], index: place });
  const setActive = (index: number): void => setState({ key: keys[index] ?? null, index });
  const first = useCallback((): void => setState({ key: null, index: 0 }), []);
  return { clamped: keys.length === 0 ? -1 : place, setActive, first };
};

// An option of the listbox; the input keeps the focus, so a click must not take it.
const Option = ({
  id,
  row,
  active,
  onHover,
  onPick,
}: {
  id: string;
  row: PaletteRow;
  active: boolean;
  onHover: () => void;
  onPick: () => void;
}): ReactNode => {
  const shortcut = 'command' in row ? row.command.shortcut : undefined;
  return (
    <li
      id={id}
      role="option"
      aria-selected={active}
      aria-keyshortcuts={shortcut}
      className="palette-item"
      data-active={active ? 'true' : undefined}
      onMouseMove={active ? undefined : onHover}
      onMouseDown={(event) => event.preventDefault()}
      onClick={onPick}
    >
      <span className="palette-item-main">
        {'command' in row ? row.command.icon : <ChevronsDown size={16} aria-hidden />}
        <span>{rowLabel(row)}</span>
      </span>
      <span className="palette-item-meta">
        {shortcut !== undefined && <Kbd aria-hidden>{shortcut}</Kbd>}
        {rowGroup(row)}
      </span>
    </li>
  );
};

// One section: a group with its heading, or the untitled options of a search; first is the index of its first row.
const SectionRows = ({
  listId,
  at,
  section: { title, rows },
  first,
  active,
  setActive,
  pick,
}: {
  listId: string;
  at: number;
  section: PaletteSection;
  first: number;
  active: number;
  setActive: (index: number) => void;
  pick: (row: PaletteRow) => void;
}): ReactNode => {
  const heading = `${listId}-group-${String(at)}`;
  return (
    <ul role={title === null ? 'presentation' : 'group'} aria-labelledby={title === null ? undefined : heading}>
      {title !== null && (
        <li role="presentation" id={heading} className="palette-group">
          {title}
        </li>
      )}
      {rows.map((row, index) => (
        <Option
          key={rowKey(row)}
          id={`${listId}-${String(first + index)}`}
          row={row}
          active={first + index === active}
          onHover={() => setActive(first + index)}
          onPick={() => pick(row)}
        />
      ))}
    </ul>
  );
};

// The sections as a listbox of groups, with the message for no match.
const PaletteResults = ({
  listRef,
  sections,
  ...rest
}: {
  listId: string;
  listRef: RefObject<HTMLDivElement | null>;
  sections: readonly PaletteSection[];
  active: number;
  setActive: (index: number) => void;
  pick: (row: PaletteRow) => void;
}): ReactNode => {
  let next = 0;
  const firsts = sections.map(({ rows }) => {
    const first = next;
    next += rows.length;
    return first;
  });
  return (
    <>
      <div ref={listRef} id={rest.listId} role="listbox" aria-label={text('ui.palette.title')}>
        {sections.map((section, at) => (
          <SectionRows key={section.title ?? ''} at={at} section={section} first={firsts[at] ?? 0} {...rest} />
        ))}
      </div>
      {sections.every(({ rows }) => rows.length === 0) && (
        <Text size="sm" c="dimmed" py="sm" role="status">
          {text('ui.palette.empty')}
        </Text>
      )}
    </>
  );
};

const nextIndex = (key: string, current: number, length: number): number | null => {
  if (key === 'ArrowDown') return (current + 1) % length;
  if (key === 'ArrowUp') return (current - 1 + length) % length;
  if (key === 'Home') return 0;
  if (key === 'End') return length - 1;
  return null;
};

interface PaletteProps {
  opened: boolean;
  onClose: () => void;
  commands: readonly PaletteCommand[];
  /** The entries that fit now, which Suggested shows before the latest picks. */
  fitting: readonly PaletteCommand[];
}

interface PaletteLifecycleArgs {
  opened: boolean;
  listed: boolean;
  clamped: number;
  listRef: RefObject<HTMLDivElement | null>;
  navigated: RefObject<boolean>;
  reset: () => void;
}

const usePaletteLifecycle = ({ opened, listed, clamped, listRef, navigated, reset }: PaletteLifecycleArgs) => {
  const opener = useRef<HTMLElement | null>(null);
  const wasOpen = useRef(false);

  useEffect(() => {
    const prev = wasOpen.current;
    wasOpen.current = opened;
    if (opened && !prev) {
      opener.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
      navigated.current = false;
      return undefined;
    }
    if (!opened && prev) {
      reset();
      const target = navigated.current ? document.getElementById('main') : opener.current;
      const frame = requestAnimationFrame(() => {
        // The view opened may have put the focus on what was picked, as a setting's row.
        if (navigated.current && target?.contains(document.activeElement) === true) return;
        target?.focus();
      });
      return () => cancelAnimationFrame(frame);
    }
    return undefined;
  }, [opened, navigated, reset]);

  useEffect(() => {
    if (!opened || !listed || clamped < 0) return;
    const row = listRef.current?.querySelector<HTMLElement>('[data-active="true"]');
    if (typeof row?.scrollIntoView === 'function') row.scrollIntoView({ block: 'nearest' });
  }, [opened, listed, clamped, listRef]);
};

const browserStorage = (): Storage | null => {
  try {
    return localStorage;
  } catch {
    // Restricted browser contexts can throw SecurityError when reading the localStorage getter.
    return null;
  }
};

// The picks this browser kept, read when the palette first renders, and the function that adds one.
const usePicks = (): { picks: Picks; addPick: (id: string) => void } => {
  const [picks, setPicks] = useState<Picks>(() => {
    const storage = browserStorage();
    return storage === null ? {} : readPicks(storage);
  });
  const addPick = (id: string): void => {
    const next = withPick(picks, id, Date.now());
    const storage = browserStorage();
    if (storage !== null) keepPicks(storage, next);
    setPicks(next);
  };
  return { picks, addPick };
};

// The sections the query, the expanded groups and the kept picks show, and their rows in order.
const usePaletteSections = (
  { commands, fitting }: Pick<PaletteProps, 'commands' | 'fitting'>,
  query: string,
  expanded: ReadonlySet<string>,
) => {
  const { picks, addPick } = usePicks();
  const byId = new Map(commands.map((command) => [command.id, command]));
  const recent = recentIds(picks).flatMap((id) => byId.get(id) ?? []);
  const sections = paletteSections({
    commands,
    query,
    suggested: [...new Set([...fitting, ...recent])].slice(0, fitting.length + RECENT),
    suggestedTitle: text('ui.palette.group', { group: 'suggested' }),
    expanded,
    picks,
    now: Date.now(),
  });
  return { sections, rows: sections.flatMap((section) => section.rows), addPick };
};

// What picking a row does: Show all expands its group, a request runs in place, a link opens a tab, any other entry
// closes the palette and runs.
const pickOf =
  ({
    onClose,
    setExpanded,
    addPick,
    begin,
    navigated,
  }: {
    onClose: () => void;
    setExpanded: Dispatch<SetStateAction<ReadonlySet<string>>>;
    addPick: (id: string) => void;
    begin: (command: PaletteCommand) => void;
    navigated: RefObject<boolean>;
  }) =>
  (row: PaletteRow): void => {
    if ('more' in row) {
      setExpanded((current) => new Set([...current, row.more]));
      return;
    }
    const { command } = row;
    if (command.ephemeral !== true) addPick(command.id);
    if (command.send !== undefined) {
      begin(command);
    } else if (command.href !== undefined) {
      onClose();
      window.open(command.href, '_blank', 'noopener,noreferrer');
    } else {
      // Internal navigation moves focus to main; in-place actions return it to the opener.
      navigated.current = command.navigates === true;
      onClose();
      command.run?.();
    }
  };

const usePaletteState = ({ opened, onClose, ...entries }: PaletteProps) => {
  const [query, setQuery] = useState('');
  const [expanded, setExpanded] = useState<ReadonlySet<string>>(new Set());
  const { sections, rows, addPick } = usePaletteSections(entries, query, expanded);
  const { clamped, setActive, first } = useActiveRow(sections, opened);
  const input = useRef<HTMLInputElement>(null);
  const steps = usePaletteStep(input);
  const listRef = useRef<HTMLDivElement>(null);
  const navigated = useRef(false);
  const { clear } = steps;
  const reset = useCallback((): void => {
    setQuery('');
    first();
    setExpanded(new Set());
    clear();
  }, [clear, first]);
  usePaletteLifecycle({ opened, listed: steps.step === null, clamped, listRef, navigated, reset });

  const pick = pickOf({ onClose, setExpanded, addPick, begin: steps.begin, navigated });

  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>): void => {
    // While a step shows or an IME composes text, a key here must not move or start a list entry.
    if (steps.step !== null || event.nativeEvent.isComposing || event.keyCode === 229) return;
    const moved = rows.length === 0 ? null : nextIndex(event.key, Math.max(clamped, 0), rows.length);
    const row = rows[clamped];
    if (moved !== null) {
      event.preventDefault();
      setActive(moved);
    } else if (event.key === 'Enter' && row !== undefined) {
      event.preventDefault();
      pick(row);
    }
  };
  const search = (value: string): void => {
    steps.clear();
    setQuery(value);
    first();
  };
  return { query, search, setActive, input, steps, listRef, sections, rows, clamped, pick, onKeyDown };
};

// The search field: a combobox that controls the list while it shows, with its active option.
const PaletteSearch = ({
  input,
  query,
  search,
  onKeyDown,
  listId,
  active,
}: {
  input: RefObject<HTMLInputElement | null>;
  query: string;
  search: (value: string) => void;
  onKeyDown: (event: KeyboardEvent<HTMLInputElement>) => void;
  listId: string | null;
  active: string | null;
}): ReactNode => (
  <TextInput
    ref={input}
    data-autofocus
    value={query}
    onChange={(event) => search(event.currentTarget.value)}
    onKeyDown={onKeyDown}
    placeholder={text('ui.palette.search')}
    aria-label={text('ui.palette.search')}
    role="combobox"
    aria-expanded={listId !== null}
    aria-autocomplete="list"
    aria-controls={listId ?? undefined}
    aria-activedescendant={active ?? undefined}
    leftSection={<Search size={16} aria-hidden />}
  />
);

// The active row and its place, said as it changes.
const Announced = ({ row, index, count }: { row: PaletteRow | undefined; index: number; count: number }): ReactNode => (
  <VisuallyHidden aria-live="polite">
    {row === undefined ? '' : `${rowLabel(row)}, ${rowGroup(row)} (${String(index + 1)}/${String(count)})`}
  </VisuallyHidden>
);

/** Keyboard-accessible command palette: suggested and grouped entries, ranked search, and # and > to narrow it. */
export const CommandPalette = (props: PaletteProps): ReactNode => {
  const { query, search, setActive, input, steps, listRef, sections, rows, clamped, pick, onKeyDown } =
    usePaletteState(props);
  const listId = useId();
  const listed = steps.step === null;
  const selected = listed ? rows[clamped] : undefined;
  return (
    <Modal
      opened={props.opened}
      onClose={props.onClose}
      title={text('ui.palette.title')}
      size="md"
      centered
      returnFocus={false}
      transitionProps={{ duration: 0 }}
      closeButtonProps={{ 'aria-label': text('ui.palette.close') }}
    >
      <PaletteSearch
        input={input}
        query={query}
        search={search}
        onKeyDown={onKeyDown}
        listId={listed ? listId : null}
        active={selected === undefined ? null : `${listId}-${String(clamped)}`}
      />
      <Announced row={selected} index={clamped} count={rows.length} />
      <div className="palette-list">
        {steps.step === null ? (
          <PaletteResults
            listId={listId}
            listRef={listRef}
            sections={sections}
            active={clamped}
            setActive={setActive}
            pick={pick}
          />
        ) : (
          <StepPanel step={steps.step} confirm={steps.confirm} back={steps.back} />
        )}
      </div>
      <Text size="xs" c="dimmed" className="palette-hint">
        {text('ui.palette.hint')}
      </Text>
    </Modal>
  );
};
