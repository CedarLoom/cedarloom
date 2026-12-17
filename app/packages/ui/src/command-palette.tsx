import './command-palette.css';
import { Kbd, Modal, Text, TextInput, VisuallyHidden } from '@mantine/core';
import { ChevronsDown, Search } from 'lucide-react';
import {
  type KeyboardEvent,
  type ReactNode,
  type RefObject,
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

// The latest picks the Suggested group shows.
const RECENT = 5;

const rowLabel = (row: PaletteRow): string =>
  'command' in row ? row.command.label : text('ui.show-all', { count: row.count });

const rowGroup = (row: PaletteRow): string => ('command' in row ? row.command.group : row.more);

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
          key={'command' in row ? row.command.id : `more:${row.more}`}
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

// The sections as a listbox of groups, with the message for no match in the same fixed space.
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
    <div className="palette-list">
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
    </div>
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
}

interface PaletteLifecycleArgs {
  opened: boolean;
  clamped: number;
  listRef: RefObject<HTMLDivElement | null>;
  navigated: RefObject<boolean>;
  reset: () => void;
}

const usePaletteLifecycle = ({ opened, clamped, listRef, navigated, reset }: PaletteLifecycleArgs) => {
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
      const frame = requestAnimationFrame(() => target?.focus());
      return () => cancelAnimationFrame(frame);
    }
    return undefined;
  }, [opened, navigated, reset]);

  useEffect(() => {
    if (!opened || clamped < 0) return;
    const row = listRef.current?.querySelector<HTMLElement>('[data-active="true"]');
    if (typeof row?.scrollIntoView === 'function') row.scrollIntoView({ block: 'nearest' });
  }, [opened, clamped, listRef]);
};

// The picks this browser kept, read when the palette first renders, and the function that adds one.
const usePicks = (): { picks: Picks; addPick: (id: string) => void } => {
  const [picks, setPicks] = useState<Picks>(() => readPicks(localStorage));
  const addPick = (id: string): void => {
    const next = withPick(picks, id, Date.now());
    keepPicks(localStorage, next);
    setPicks(next);
  };
  return { picks, addPick };
};

// The sections the query, the expanded groups and the kept picks show, and their rows in order.
const usePaletteSections = (commands: readonly PaletteCommand[], query: string, expanded: ReadonlySet<string>) => {
  const { picks, addPick } = usePicks();
  const byId = new Map(commands.map((command) => [command.id, command]));
  const sections = paletteSections({
    commands,
    query,
    suggested: recentIds(picks)
      .flatMap((id) => byId.get(id) ?? [])
      .slice(0, RECENT),
    suggestedTitle: text('ui.palette.group', { group: 'suggested' }),
    expanded,
    picks,
    now: Date.now(),
  });
  return { sections, rows: sections.flatMap((section) => section.rows), addPick };
};

const usePaletteState = ({ opened, onClose, commands }: PaletteProps) => {
  const [query, setQuery] = useState('');
  const [active, setActive] = useState(0);
  const [expanded, setExpanded] = useState<ReadonlySet<string>>(new Set());
  const { sections, rows, addPick } = usePaletteSections(commands, query, expanded);
  const listRef = useRef<HTMLDivElement>(null);
  const navigated = useRef(false);
  const clamped = rows.length === 0 ? -1 : Math.min(active, rows.length - 1);
  const reset = useCallback((): void => {
    setQuery('');
    setActive(0);
    setExpanded(new Set());
  }, []);
  usePaletteLifecycle({ opened, clamped, listRef, navigated, reset });

  const pick = (row: PaletteRow): void => {
    if ('more' in row) {
      setExpanded((current) => new Set([...current, row.more]));
      return;
    }
    const { command } = row;
    addPick(command.id);
    if (command.href !== undefined) {
      onClose();
      window.open(command.href, '_blank', 'noopener,noreferrer');
    } else {
      // Only a view moves the focus to main; an action leaves it where the palette opened.
      navigated.current = command.kind === 'view';
      onClose();
      command.run?.();
    }
  };

  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>): void => {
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
  return { query, setQuery, setActive, listRef, sections, rows, clamped, pick, onKeyDown };
};

// The active row and its place, said as it changes.
const Announced = ({ row, index, count }: { row: PaletteRow | undefined; index: number; count: number }): ReactNode => (
  <VisuallyHidden aria-live="polite">
    {row === undefined ? '' : `${rowLabel(row)}, ${rowGroup(row)} (${String(index + 1)}/${String(count)})`}
  </VisuallyHidden>
);

/** Keyboard-accessible command palette: suggested and grouped entries, ranked search, and > to narrow it to actions. */
export const CommandPalette = (props: PaletteProps): ReactNode => {
  const { query, setQuery, setActive, listRef, sections, rows, clamped, pick, onKeyDown } = usePaletteState(props);
  const listId = useId();
  const selected = rows[clamped];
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
      <TextInput
        data-autofocus
        value={query}
        onChange={(event) => {
          setQuery(event.currentTarget.value);
          setActive(0);
        }}
        onKeyDown={onKeyDown}
        placeholder={text('ui.palette.search')}
        aria-label={text('ui.palette.search')}
        role="combobox"
        aria-expanded
        aria-autocomplete="list"
        aria-controls={listId}
        aria-activedescendant={selected === undefined ? undefined : `${listId}-${String(clamped)}`}
        leftSection={<Search size={16} aria-hidden />}
      />
      <Announced row={selected} index={clamped} count={rows.length} />
      <PaletteResults
        listId={listId}
        listRef={listRef}
        sections={sections}
        active={clamped}
        setActive={setActive}
        pick={pick}
      />
      <Text size="xs" c="dimmed" className="palette-hint">
        {text('ui.palette.hint')}
      </Text>
    </Modal>
  );
};
