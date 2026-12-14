import { Refusal } from '@cedarloom/core';
import { Alert, Button, Group, Loader, Stack, Text } from '@mantine/core';
import { type ReactNode, useCallback, useEffect, useState } from 'react';
import { text } from './message.ts';
import { relativeText, useNow } from './when.tsx';

export type Answer<T> = { response: Response } & ({ data: T; error?: never } | { data?: never; error: Refusal });

// An answer the server gave from memory: when its read ended, when it arrived and, when the read after it failed, why.
interface Kept {
  at: number;
  arrived: number;
  failure: string | null;
}

// The refusal the server sent as URI-encoded JSON; one that does not decode is none.
const failureText = (header: string): string => {
  try {
    return refusalText(JSON.parse(decodeURIComponent(header)));
  } catch (error) {
    if (error instanceof SyntaxError || error instanceof URIError) return refusalText(undefined);
    throw error;
  }
};

// The server sends the age of an answer from memory in whole seconds, and the refusal of a failed read after it.
const keptOf = ({ headers }: Response, arrived: number): Kept | null => {
  const age = headers.get('age');
  if (age === null || !/^\d+$/.test(age)) return null;
  const failure = headers.get('cedarloom-failure');
  return { at: arrived - Number(age) * 1000, arrived, failure: failure === null ? null : failureText(failure) };
};

/** An answer as it shows: null until it arrives, 'unreachable' when the server could not be reached. */
export type Answered<T> = { answer: Answer<T>; kept: Kept | null } | 'unreachable' | null;

/** An answer as it shows, and how to ask for it again in place. */
export interface Asked<T> {
  answered: Answered<T>;
  again: () => void;
}

/** An answer as it shows, and how to ask for it again while it stays. */
export type Renewed<T> = Asked<T> & { refresh: () => void };

/**
 * The answer of `request`, sent when the component mounts or `request` stops being null and, with `every`, again every
 * that many milliseconds while the page is visible; the latest one stays until the next arrives, which `refresh` asks
 * for at once, and `again` drops it and asks at once.
 */
export const useAnswer = <T,>(request: (() => Promise<Answer<T>>) | null, every?: number): Renewed<T> => {
  const [answer, setAnswer] = useState<Answered<T>>(null);
  const [asked, setAsked] = useState(0);
  const refresh = useCallback(() => setAsked((count) => count + 1), []);
  // Sent once, or again `every` after each answer, so a slow answer never overlaps the next request; a hidden page holds
  // the next request until it shows, and sends it then if it was due. A parent remounts it with a key to ask again.
  useEffect(() => {
    if (request === null) return undefined;
    let mounted = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    // When the next request is due, while none is open.
    let due: number | undefined;
    const schedule = (): void => {
      clearTimeout(timer);
      if (due !== undefined && document.visibilityState !== 'hidden')
        timer = setTimeout(ask, Math.max(0, due - Date.now()));
    };
    const next = (): void => {
      if (!mounted || every === undefined) return;
      due = Date.now() + every;
      schedule();
    };
    const ask = (): void => {
      due = undefined;
      void request().then(
        (received) => {
          if (mounted) setAnswer({ answer: received, kept: keptOf(received.response, Date.now()) });
          next();
        },
        (error: unknown) => {
          if (mounted) setAnswer('unreachable');
          next();
          throw error;
        },
      );
    };
    ask();
    document.addEventListener('visibilitychange', schedule);
    return () => {
      mounted = false;
      clearTimeout(timer);
      document.removeEventListener('visibilitychange', schedule);
    };
  }, [asked, request === null]);
  return {
    answered: answer,
    again: () => {
      setAnswer(null);
      setAsked((count) => count + 1);
    },
    refresh,
  };
};

/** The data of an answer that arrived without a refusal, else null. */
export const dataOf = <T,>(answered: Answered<T>): T | null =>
  answered === null || answered === 'unreachable' || !answered.answer.response.ok
    ? null
    : (answered.answer.data ?? null);

/** The message of an answer that failed, else null. */
export const failureOf = <T,>(answered: Answered<T>): string | null => {
  if (answered === null) return null;
  if (answered === 'unreachable') return text('ui.unreachable');
  const { answer } = answered;
  return answer.response.ok && answer.data !== undefined ? null : refusalText(answer.error);
};

// In the place of the data, so views shown before or instead of it keep their state when the data arrives.
const inPlace = (node: ReactNode): ReactNode => (
  <>
    {null}
    {node}
  </>
);

/** What a slow read waits for, as `ui.reading` names it. */
export type Reads = 'pulls' | 'steps' | 'checks' | 'repos' | 'owner' | 'status' | 'logs' | 'list';

// How long a read runs before the loader says what it waits for.
const SLOW_MS = 2000;

/** A loader; with `reads`, once the read runs longer than SLOW_MS, a line beside it that names what it waits for. */
const Pending = ({ reads }: { reads: Reads | undefined }): ReactNode => {
  const [slow, setSlow] = useState(false);
  useEffect(() => {
    const timer = setTimeout(() => setSlow(true), SLOW_MS);
    return () => clearTimeout(timer);
  }, []);
  return (
    <Group gap="sm">
      <Loader role="status" aria-label={text('ui.loading')} />
      {slow && reads !== undefined && (
        <Text size="sm" c="dimmed">
          {text('ui.reading', { reads })}
        </Text>
      )}
    </Group>
  );
};

/** How an answer shows before it arrives and when it fails. */
interface Placed {
  focus?: boolean;
  reads?: Reads;
  pending?: ReactNode;
  failed?: (alert: ReactNode) => ReactNode;
}

/**
 * An answer: `pending`, by default a loader that names what it `reads` when slow, until it arrives, then its data or
 * its refusal, or an alert with Try again when the server cannot be reached or answers with neither, placed by `failed`;
 * with `focus`, the alert takes the focus. Data from the server's memory shows its age, in an amber note when the read
 * after it failed.
 */
export const Shown = <T,>({
  answered,
  again,
  children,
  focus = false,
  reads,
  pending = <Pending reads={reads} />,
  failed = (alert) => alert,
}: Placed &
  Asked<T> & {
    children: (data: T) => ReactNode;
  }): ReactNode => {
  if (answered === null) return inPlace(pending);
  if (answered === 'unreachable')
    return inPlace(failed(<Failed message={text('ui.unreachable')} focus={focus} again={again} />));
  const { answer: shown, kept } = answered;
  if (!shown.response.ok || shown.data === undefined)
    return inPlace(failed(<Failed message={refusalText(shown.error)} focus={focus} again={again} />));
  // The same tree with and without the age, so the data's views keep their state when it shows.
  return (
    <>
      {kept !== null && <Age kept={kept} />}
      {children(shown.data)}
    </>
  );
};

/** The answer of `request`, shown as `Shown` shows it; with `every`, asked again every that many milliseconds. */
export const Load = <T,>({
  request,
  children,
  every,
  ...placed
}: Placed & {
  request: () => Promise<Answer<T>>;
  children: (data: T) => ReactNode;
  every?: number;
}): ReactNode => (
  <Shown {...useAnswer(request, every)} {...placed}>
    {children}
  </Shown>
);

// How old an answer from memory is; amber when the read after it failed.
const Age = ({ kept: { at, arrived, failure } }: { kept: Kept }): ReactNode => {
  // The Clock reads up to a minute late; the answer arrived after `at` by its age.
  const ago = relativeText(at, Math.max(useNow(), arrived));
  if (failure === null) {
    return (
      <Text size="sm" c="dimmed" mb="md">
        {text('ui.kept', { ago })}
      </Text>
    );
  }
  return (
    <Alert color="yellow" role="status" mb="md">
      {text('ui.kept.failed', { ago, reason: failure })}
    </Alert>
  );
};

/** The message of the server's refusal; another answer, such as a 503 while it closes or an empty body, is none. */
export const refusalText = (error: unknown): string => {
  const refusal = Refusal.safeParse(error);
  return refusal.success ? text(refusal.data.code, refusal.data.params) : text('ui.unreachable');
};

/** A ref that focuses its element when it mounts, as where the element that had the focus is gone. */
export const focused = (node: HTMLElement | null): void => node?.focus();

/**
 * An alert; with `focus`, it takes the focus when it shows, as where the element that had it is gone; with `again`, a
 * button that asks again.
 */
export const Failed = ({
  message,
  focus,
  again,
}: {
  message: string;
  focus: boolean;
  again?: () => void;
}): ReactNode => (
  <Alert color="red" role="alert" tabIndex={-1} ref={focus ? focused : undefined}>
    {again === undefined ? (
      message
    ) : (
      <Stack gap="xs" align="flex-start">
        {message}
        <Button
          size="xs"
          variant="light"
          color="red"
          onClick={(event) => {
            // The button goes with the alert, so the focus waits in the main content, where the next Tab starts.
            event.currentTarget.closest('main')?.focus();
            again();
          }}
        >
          {text('ui.again')}
        </Button>
      </Stack>
    )}
  </Alert>
);
