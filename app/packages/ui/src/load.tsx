import { Refusal } from '@cedarloom/core';
import { Alert, Loader, Text } from '@mantine/core';
import { type ReactNode, useEffect, useState } from 'react';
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

// Asked again only `every` after an answer, so a slow answer never overlaps the next request.
const useAnswer = <T,>(
  request: () => Promise<Answer<T>>,
  every: number | undefined,
): { answer: Answer<T>; kept: Kept | null } | 'unreachable' | null => {
  const [answer, setAnswer] = useState<{ answer: Answer<T>; kept: Kept | null } | 'unreachable' | null>(null);
  useEffect(() => {
    let mounted = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const next = (): void => {
      if (mounted && every !== undefined) timer = setTimeout(ask, every);
    };
    const ask = (): void =>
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
    ask();
    return () => {
      mounted = false;
      clearTimeout(timer);
    };
  }, []);
  return answer;
};

// In the place of the data, so views shown before or instead of it keep their state when the data arrives.
const inPlace = (node: ReactNode): ReactNode => (
  <>
    {null}
    {node}
  </>
);

/**
 * The answer of `request`, sent when it mounts and, with `every`, again every that many milliseconds: `pending`, by
 * default a loader, until the first arrives, then the latest answer's data or its refusal, or an alert when the server
 * cannot be reached or answers with neither, placed by `failed`; with `focus`, the alert takes the focus. Data from the
 * server's memory shows its age, in an amber note when the read after it failed. A parent remounts it with a key to ask
 * again.
 */
export const Load = <T,>({
  request,
  children,
  focus = false,
  every,
  pending = <Loader role="status" aria-label={text('ui.loading')} />,
  failed = (alert) => alert,
}: {
  request: () => Promise<Answer<T>>;
  children: (data: T) => ReactNode;
  focus?: boolean;
  every?: number;
  pending?: ReactNode;
  failed?: (alert: ReactNode) => ReactNode;
}): ReactNode => {
  const answer = useAnswer(request, every);
  if (answer === null) return inPlace(pending);
  if (answer === 'unreachable') return inPlace(failed(<Failed message={text('ui.unreachable')} focus={focus} />));
  const { answer: shown, kept } = answer;
  if (!shown.response.ok || shown.data === undefined)
    return inPlace(failed(<Failed message={refusalText(shown.error)} focus={focus} />));
  // The same tree with and without the age, so the data's views keep their state when it shows.
  return (
    <>
      {kept !== null && <Age kept={kept} />}
      {children(shown.data)}
    </>
  );
};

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

/** An alert; with `focus`, it takes the focus when it shows, as where the element that had it is gone. */
export const Failed = ({ message, focus }: { message: string; focus: boolean }): ReactNode => (
  <Alert color="red" role="alert" tabIndex={-1} ref={focus ? focused : undefined}>
    {message}
  </Alert>
);
