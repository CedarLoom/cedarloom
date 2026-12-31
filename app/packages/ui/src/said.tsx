import './said.css';
import type { Finding, SettingField } from '@cedarloom/core';
import { Button, Text } from '@mantine/core';
import { createContext, type ReactNode, use, useEffect, useEffectEvent, useId, useRef, useState } from 'react';
import { WithFindings } from './findings.tsx';
import { InNote, InUndo } from './frame.tsx';
import { Failed, focused } from './load.tsx';
import { text } from './message.ts';

type Changed = Pick<SettingField, 'path' | 'scope'>;

// The page's last change: the control that made it and its setting.
interface Last extends Changed {
  id: string;
}
// Null where no page holds it, as in an extension's slot: a control then knows only its own.
const LastChange = createContext<readonly [Last | null, (last: Last) => void] | null>(null);

/** A page whose settings save at once: only its last change shows Undo. */
export const OneUndo = ({ children }: { children: ReactNode }): ReactNode => (
  <LastChange value={useState<Last | null>(null)}>{children}</LastChange>
);

/** Whether a setting is the one the page changed last: two scopes can have a key of the same name. */
export const useIsLast = (): ((field: Changed) => boolean) => {
  const last = use(LastChange)?.[0];
  return ({ path, scope }) => last?.scope === scope && last?.path.join('.') === path.join('.');
};

/** Whether the page's last change came from this component, and `mark`, which says that one of the setting it is given just did. */
export const useLastChange = (): { isLast: boolean; mark: (field: Changed) => void } => {
  const id = useId();
  const own = useState<Last | null>(null);
  const [last, setLast] = use(LastChange) ?? own;
  return { isLast: last?.id === id, mark: ({ path, scope }) => setLast({ id, path, scope }) };
};

/** A change made on a page that was left, or why it was `failed`, as the page it leads to says it. */
export interface Carried {
  /** What Undo calls it. */
  name: string;
  words: string;
  /** What the change left to look at. */
  findings?: readonly Finding[];
  failed?: boolean;
  /** `run` takes it back and gives why it could not, else null; `ask` draws the question before it, null for none. */
  undo: {
    run: () => Promise<string | null>;
    ask: ((send: () => void, cancel: () => void) => ReactNode) | null;
  } | null;
}

/** Shows a change on the page after the one that made it; null once a newer one says what came last. */
export const CarryContext = createContext<(change: Carried | null) => void>(() => undefined);

/**
 * Hands `shown`, the change the page says it made, to the next page as this component goes; null for none. What it gives
 * hands over a change that ends only after that, and does nothing before.
 */
export const useCarry = (shown: Carried | null): ((change: Carried) => void) => {
  const carry = use(CarryContext);
  const gone = useRef(false);
  const leave = useEffectEvent(() => {
    if (shown !== null) carry(shown);
  });
  useEffect(() => {
    gone.current = false;
    return () => {
      gone.current = true;
      leave();
    };
  }, []);
  return (change) => {
    if (gone.current) carry(change);
  };
};

const UndoButton = ({ name, undo }: { name: string; undo: () => void }): ReactNode => (
  <InUndo>
    <Button
      size="compact-sm"
      variant="default"
      aria-label={text('ui.settings.undo', { key: name })}
      onClick={() => undo()}
    >
      {text('ui.settings.undo', { key: 'none' })}
    </Button>
  </InUndo>
);

// The line hides the row's key and origin, which can hold the focus, as after a Tab from a field that saves.
const takeHiddenFocus = (node: HTMLElement | null): void => {
  const origin = node?.closest('.setting-line-where')?.querySelector(':scope > .setting-line-origin');
  if (origin?.contains(document.activeElement)) node?.focus();
};

/**
 * Says in the line under the page's title that a change of the setting `name` is made, with Undo in the status line unless
 * `undo` is null; with `focus` it takes the focus as it appears, as where the button that had it is gone.
 */
export const SavedLine = ({
  name,
  undo,
  focus,
  findings = [],
  children,
}: {
  name: string;
  undo: (() => void) | null;
  focus: boolean;
  /** What the change left to look at. */
  findings?: readonly Finding[];
  children: ReactNode;
}): ReactNode => {
  const [takesFocus] = useState(focus);
  const carry = use(CarryContext);
  useEffect(() => carry(null), [carry]);
  return (
    <InNote>
      <div className="page-said">
        <WithFindings findings={findings}>
          <Text size="sm" c="dimmed" role="status" tabIndex={-1} ref={takesFocus ? focused : takeHiddenFocus}>
            {children}
          </Text>
        </WithFindings>
      </div>
      {undo !== null && <UndoButton name={name} undo={undo} />}
    </InNote>
  );
};

/** Says in the line under the page's title why a change was refused. */
export const RefusedLine = ({ message, focus }: { message: string; focus: boolean }): ReactNode => (
  <InNote>
    <div className="page-said">
      <Failed message={message} focus={focus} />
    </div>
  </InNote>
);

/** What the page's last change did, with its Undo; a new `id` for each. */
export interface Said {
  id: number;
  name: string;
  words: string;
  undo: (() => void) | null;
  /** Whether the control that made it is gone, so the line takes the focus also beside an Undo. */
  isControlGone?: boolean;
}

/** The page's last change, or why it `failed`, in the line under the title, so it moves nothing; without an Undo it takes the focus, which the used Undo had. A failure keeps the Undo of what was done before it. */
export const SaidLine = ({ said, failed }: { said: Said | null; failed: string | null }): ReactNode => {
  if (failed !== null) {
    return (
      <>
        <RefusedLine message={failed} focus={false} />
        {said !== null && said.undo !== null && <UndoButton name={said.name} undo={said.undo} />}
      </>
    );
  }
  return (
    said !== null && (
      <SavedLine
        key={said.id}
        name={said.name}
        undo={said.undo}
        focus={said.undo === null || said.isControlGone === true}
      >
        {said.words}
      </SavedLine>
    )
  );
};

/** What a call came to: done, failed, or neither; null before one. */
export type CallResult = { tone: 'ok' | 'bad' | 'info'; message: string } | null;

/** The line beside a control that says what its call came to, as high without one. */
export const ResultLine = ({ result }: { result: CallResult }): ReactNode => (
  <div className="result-line" role="status">
    {result !== null && (
      <Text
        size="xs"
        c={result.tone === 'bad' ? 'var(--cl-danger-text)' : 'dimmed'}
        style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}
      >
        {result.message}
      </Text>
    )}
  </div>
);
