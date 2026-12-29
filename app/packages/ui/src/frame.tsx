import { pressedAlone } from './typing.ts';
import './frame.css';
import { Button, CloseButton, Kbd, Modal, Portal, Switch, Text, Title } from '@mantine/core';
import { type QueryClient, useQueryClient } from '@tanstack/react-query';
import {
  createContext,
  type ReactNode,
  type RefObject,
  use,
  useEffect,
  useEffectEvent,
  useId,
  useLayoutEffect,
  useRef,
  useState,
} from 'react';
import { createPortal } from 'react-dom';
import { detectOs } from './github-page.ts';
import { text } from './message.ts';
import { useBackCloses } from './pane-back.ts';
import { useRows } from './rows.ts';
import { setSingleKeys, singleKeys, useSingleKeys } from './single-keys.ts';
import { clockText } from './task-format.ts';

/** The frame's places a page fills from below: the line under its title and the Undo of the status line. */
export const FrameSlots = createContext<{ note: HTMLElement | null; undo: HTMLElement | null }>({
  note: null,
  undo: null,
});

/** `children` in the fixed line under the page's title; in place where no frame stands around them. */
export const InNote = ({ children }: { children: ReactNode }): ReactNode => {
  const { note } = use(FrameSlots);
  return note === null ? children : createPortal(children, note);
};

/** `children` as the status line's Undo; in place where no frame stands around them. */
export const InUndo = ({ children }: { children: ReactNode }): ReactNode => {
  const { undo } = use(FrameSlots);
  return undo === null ? children : createPortal(children, undo);
};

/** Whether a read a view shows got no answer after it had one: the app's server is lost. */
export const unansweredLeft = (queries: QueryClient): boolean =>
  queries
    .getQueryCache()
    .findAll({ type: 'active' })
    .some(({ state }) => state.status === 'error' && state.error instanceof TypeError && state.data !== undefined);

// How often a lost connection is tried again.
const RETRY_MS = 5000;

/**
 * Since when the app's server does not answer a read it answered before, null while it does. Meanwhile the failed reads
 * are tried again.
 */
export const useLostSince = (): number | null => {
  const queries = useQueryClient();
  const [since, setSince] = useState<number | null>(null);
  useEffect(
    () =>
      queries.getQueryCache().subscribe((event) => {
        if (event.type !== 'updated') return;
        const { action, query } = event;
        // Until every read a view shows is answered again, so no failure shows alone on the way back.
        if (action.type === 'success' && action.manual !== true && !unansweredLeft(queries)) setSince(null);
        // A TypeError is what fetch throws where no answer came.
        else if (action.type === 'error' && action.error instanceof TypeError && query.state.data !== undefined)
          setSince((before) => before ?? Date.now());
      }),
    [queries],
  );
  useEffect(() => {
    if (since === null) return undefined;
    const timer = setInterval(
      () => void queries.refetchQueries({ type: 'active', predicate: ({ state }) => state.status === 'error' }),
      RETRY_MS,
    );
    return () => clearInterval(timer);
  }, [queries, since]);
  return since;
};

export const LostContext = createContext(false);
/** Whether the app's server does not answer, so nothing can be changed. */
export const useLost = (): boolean => use(LostContext);

/** The line under every title. It is always there, so no message pushes the page. */
export const PageNote = ({ since, ref }: { since: number | null; ref: (node: HTMLElement | null) => void }) => {
  const queries = useQueryClient();
  return (
    <div className="page-note" ref={ref}>
      {since !== null && (
        <div className="page-offline" role="alert">
          <Text size="sm" fw={600}>
            {text('ui.offline', { since: clockText(new Date(since).toISOString(), Date.now()) })}
          </Text>
          <Button size="compact-sm" variant="default" onClick={() => void queries.refetchQueries({ type: 'active' })}>
            {text('ui.offline.again')}
          </Button>
        </div>
      )}
    </div>
  );
};

// The keys, each with what it does; the single characters can be switched off.
const keyRows = (): [string, string][] => [
  [text('ui.palette.shortcut', { os: detectOs() === 'macOS' ? 'mac' : 'other' }), 'find'],
  ['?', 'keys'],
  ['t', 'theme'],
  ['z', 'undo'],
  ['q', 'questions'],
  ['n', 'approvals'],
  ['s', 'steps'],
  ['p', 'problems'],
  ['j k', 'rows'],
  ['x', 'tick'],
  ['↑ ↓ Home End', 'move'],
  ['Enter', 'open'],
  ['Esc', 'close'],
  ['Delete', 'delete'],
];

const KeyList = (): ReactNode => (
  <>
    <dl className="keys">
      {keyRows().map(([key, does]) => (
        <div key={does}>
          <dt>
            <kbd>{key}</kbd>
          </dt>
          <dd>{text('ui.keys.does', { does })}</dd>
        </div>
      ))}
    </dl>
    <Text size="sm" c="dimmed">
      {text('ui.keys.off')}
    </Text>
  </>
);

/** The switch of the keys of one character, with the settings of this browser. */
export const KeysSwitch = (): ReactNode => (
  <Switch
    label={text('ui.keys.switch')}
    checked={useSingleKeys()}
    onChange={(event) => setSingleKeys(event.currentTarget.checked)}
  />
);

// `?` lists the keys and `z` clicks the Undo of the status line `undoId`, else the one in a setting's row, outside fields
// and dialogs.
const useStatusKeys = (undoId: string, list: () => void): void => {
  const onKeyDown = useEffectEvent((event: KeyboardEvent): void => {
    if (!singleKeys() || !pressedAlone(event)) return;
    if (event.key === '?') list();
    else if (event.key === 'z')
      (
        document.getElementById(undoId)?.querySelector<HTMLElement>(':scope > :last-child') ??
        document.querySelector<HTMLElement>('.setting-line-said > button')
      )?.click();
    else return;
    event.preventDefault();
  });
  useEffect(() => {
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, []);
};

/**
 * The last line of the window: Undo of the page's last change, the list of keys, and whether everything is sent. It opens
 * that list by `?` and undoes by `z`.
 */
export const StatusLine = ({
  undoRef,
  outbox,
}: {
  undoRef: (node: HTMLElement | null) => void;
  /** Says what is not sent yet and opens it. */
  outbox: ReactNode;
}) => {
  const on = useSingleKeys();
  useEffect(() => {
    document.documentElement.dataset['keys'] = on ? 'on' : 'off';
  }, [on]);
  const [keys, setKeys] = useState(false);
  const undoId = useId();
  useStatusKeys(undoId, () => setKeys(true));
  useRows();
  return (
    <footer className="status-line">
      <span className="undo-slot" id={undoId} ref={undoRef} />
      <Button className="undo-idle" size="compact-sm" variant="default" disabled>
        {text('ui.settings.undo', { key: 'none' })}
      </Button>
      <Button
        className="keys-open"
        size="compact-sm"
        variant="default"
        rightSection={<Kbd aria-hidden>?</Kbd>}
        aria-keyshortcuts={on ? '?' : undefined}
        aria-haspopup="dialog"
        onClick={() => setKeys(true)}
      >
        {text('ui.keys')}
      </Button>
      {outbox}
      <Modal
        opened={keys}
        onClose={() => setKeys(false)}
        title={text('ui.keys')}
        closeButtonProps={{ 'aria-label': text('ui.keys.close') }}
      >
        <KeyList />
      </Modal>
    </footer>
  );
};

// Gives the focus back to where it was on mount, unless it has meanwhile moved outside the side pane.
const useFocusReturn = (): RefObject<HTMLElement | null> => {
  const pane = useRef<HTMLElement>(null);
  const [opener] = useState(() => document.activeElement);
  useLayoutEffect(
    () => () => {
      const now = document.activeElement;
      if (now !== document.body && now?.closest('.side-pane') === null) return;
      // This runs before the pane leaves the page, and a pane it covers is not displayed until then, so takes no focus.
      if (pane.current !== null) pane.current.hidden = true;
      if (opener instanceof HTMLElement && opener.isConnected) opener.focus({ preventScroll: true });
    },
    [opener],
  );
  return pane;
};

// Whether a dialog lay over the page as the last key went down. Noted before the dialog closes itself on Escape: it takes
// the focus only a tick after it opens, so the key can still come from the pane.
const useKeyOverDialog = (): { current: boolean } => {
  const over = useRef(false);
  // A layout effect: a dialog listens from a passive one, so this listener is added, and runs, before it.
  useLayoutEffect(() => {
    const note = (): void => void (over.current = document.querySelector('[aria-modal="true"]') !== null);
    window.addEventListener('keydown', note, true);
    return () => window.removeEventListener('keydown', note, true);
  }, []);
  return over;
};

/**
 * A question or detail in the side column, under the top bar and above the status line, with its buttons at its foot and
 * the `steps` to its neighbors beside its title. It takes no other part of the page, so nothing moves. Escape closes it, and
 * Back where it fills a narrow window; the focus then returns to where it came from.
 */
export const SidePane = ({
  title,
  onClose,
  steps,
  foot,
  footKey,
  linked = false,
  children,
}: {
  title: string;
  onClose: () => void;
  steps?: ReactNode;
  foot?: ReactNode;
  /** Names what the foot asks, null at rest: another question is another foot, so none moves as its height changes. */
  footKey?: string | null;
  /** Whether a link opened it, so Back closes it at every width. */
  linked?: boolean;
  children: ReactNode;
}): ReactNode => {
  const pane = useFocusReturn();
  const overDialog = useKeyOverDialog();
  const close = useBackCloses(onClose, linked);
  return (
    <Portal>
      <aside
        ref={pane}
        className="side-pane"
        aria-label={title}
        onKeyDown={(event) => {
          // Not from a dialog or popover opened from here: React brings its keys, though it closes on its own.
          const inPane = event.target instanceof Node && event.currentTarget.contains(event.target);
          if (event.key === 'Escape' && inPane && !overDialog.current) close();
        }}
      >
        <div className="side-pane-head">
          <Title order={2} size="h4">
            {title}
          </Title>
          {steps}
          <CloseButton aria-label={text('ui.proposals.close-dialog')} onClick={close} />
        </div>
        <div className="side-pane-body">{children}</div>
        {foot !== undefined && (
          <div key={footKey} className="side-pane-foot">
            {foot}
          </div>
        )}
      </aside>
    </Portal>
  );
};
