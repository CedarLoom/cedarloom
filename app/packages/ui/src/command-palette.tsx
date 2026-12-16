import './command-palette.css';
import { Modal, Text, TextInput, VisuallyHidden } from '@mantine/core';
import { Search } from 'lucide-react';
import { type KeyboardEvent, type ReactNode, type RefObject, useCallback, useEffect, useRef, useState } from 'react';
import { filterCommands, type PaletteCommand } from './command-palette.ts';
import { text } from './message.ts';

const PaletteRow = ({
  command,
  active,
  onHover,
  onClose,
  onRun,
}: {
  command: PaletteCommand;
  active: boolean;
  onHover: () => void;
  onClose: () => void;
  onRun: () => void;
}): ReactNode => {
  const content = (
    <>
      <span className="palette-item-main">
        {command.icon}
        <span>{command.label}</span>
      </span>
      <span className="palette-item-meta">{command.group}</span>
    </>
  );
  if (command.href !== undefined) {
    return (
      <a
        href={command.href}
        target="_blank"
        rel="noreferrer"
        className="palette-item"
        data-active={active ? 'true' : undefined}
        onMouseEnter={onHover}
        onClick={onClose}
      >
        {content}
      </a>
    );
  }
  return (
    <button
      type="button"
      className="palette-item"
      data-active={active ? 'true' : undefined}
      onMouseEnter={onHover}
      onClick={onRun}
    >
      {content}
    </button>
  );
};

const PaletteResults = ({
  listRef,
  matched,
  active,
  setActive,
  onClose,
  execute,
}: {
  listRef: RefObject<HTMLUListElement | null>;
  matched: readonly PaletteCommand[];
  active: number;
  setActive: (index: number) => void;
  onClose: () => void;
  execute: (command: PaletteCommand) => void;
}): ReactNode =>
  matched.length === 0 ? (
    <div className="palette-list" role="status">
      <Text size="sm" c="dimmed" py="sm">
        {text('ui.palette.empty')}
      </Text>
    </div>
  ) : (
    <ul ref={listRef} className="palette-list">
      {matched.map((command, index) => (
        <li key={command.id}>
          <PaletteRow
            command={command}
            active={index === active}
            onHover={() => setActive(index)}
            onClose={onClose}
            onRun={() => execute(command)}
          />
        </li>
      ))}
    </ul>
  );

const nextIndex = (key: string, current: number, length: number): number | null => {
  if (key === 'ArrowDown') return (current + 1) % length;
  if (key === 'ArrowUp') return (current - 1 + length) % length;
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
  input: RefObject<HTMLInputElement | null>;
  listRef: RefObject<HTMLUListElement | null>;
  navigated: RefObject<boolean>;
  reset: () => void;
}

const usePaletteLifecycle = ({ opened, clamped, input, listRef, navigated, reset }: PaletteLifecycleArgs) => {
  const opener = useRef<HTMLElement | null>(null);
  const wasOpen = useRef(false);

  useEffect(() => {
    const prev = wasOpen.current;
    wasOpen.current = opened;
    if (opened && !prev) {
      opener.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
      navigated.current = false;
      const frame = requestAnimationFrame(() => input.current?.focus());
      return () => cancelAnimationFrame(frame);
    }
    if (!opened && prev) {
      reset();
      const target = navigated.current ? document.getElementById('main') : opener.current;
      const frame = requestAnimationFrame(() => target?.focus());
      return () => cancelAnimationFrame(frame);
    }
    return undefined;
  }, [opened, input, navigated, reset]);

  useEffect(() => {
    if (!opened || clamped < 0) return;
    const row = listRef.current?.querySelector<HTMLElement>('[data-active="true"]');
    if (typeof row?.scrollIntoView === 'function') row.scrollIntoView({ block: 'nearest' });
  }, [opened, clamped, listRef]);
};

const usePaletteState = ({ opened, onClose, commands }: PaletteProps) => {
  const [query, setQuery] = useState('');
  const [active, setActive] = useState(0);
  const input = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLUListElement>(null);
  const navigated = useRef(false);
  const matched = filterCommands(commands, query);
  const clamped = matched.length === 0 ? -1 : Math.min(active, matched.length - 1);
  const reset = useCallback((): void => {
    setQuery('');
    setActive(0);
  }, []);
  usePaletteLifecycle({ opened, clamped, input, listRef, navigated, reset });

  const execute = (command: PaletteCommand): void => {
    if (command.href !== undefined) {
      onClose();
      window.open(command.href, '_blank', 'noopener,noreferrer');
    } else {
      navigated.current = true;
      onClose();
      command.run?.();
    }
  };

  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>): void => {
    const moved = matched.length === 0 ? null : nextIndex(event.key, Math.max(clamped, 0), matched.length);
    if (moved !== null) {
      event.preventDefault();
      setActive(moved);
    } else if (event.key === 'Enter' && clamped >= 0 && matched[clamped] !== undefined) {
      event.preventDefault();
      execute(matched[clamped]);
    }
  };
  return { query, setQuery, setActive, input, listRef, matched, clamped, dismiss: onClose, execute, onKeyDown };
};

/** Keyboard-accessible command palette for navigating views and opening GitHub links such as Report a bug. */
export const CommandPalette = (props: PaletteProps): ReactNode => {
  const { query, setQuery, setActive, input, listRef, matched, clamped, dismiss, execute, onKeyDown } =
    usePaletteState(props);
  const selected = clamped >= 0 ? matched[clamped] : undefined;
  return (
    <Modal
      opened={props.opened}
      onClose={dismiss}
      title={text('ui.palette.title')}
      size="md"
      centered
      returnFocus={false}
      transitionProps={{ duration: 0 }}
      closeButtonProps={{ 'aria-label': text('ui.palette.close') }}
    >
      <TextInput
        ref={input}
        value={query}
        onChange={(event) => {
          setQuery(event.currentTarget.value);
          setActive(0);
        }}
        onKeyDown={onKeyDown}
        placeholder={text('ui.palette.search')}
        aria-label={text('ui.palette.search')}
        leftSection={<Search size={16} aria-hidden />}
      />
      <VisuallyHidden aria-live="polite">
        {selected === undefined
          ? ''
          : `${selected.label}, ${selected.group} (${String(clamped + 1)}/${String(matched.length)})`}
      </VisuallyHidden>
      <PaletteResults
        listRef={listRef}
        matched={matched}
        active={clamped}
        setActive={setActive}
        onClose={dismiss}
        execute={execute}
      />
    </Modal>
  );
};
