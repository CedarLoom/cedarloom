import { Refusal } from '@cedarloom/core';
import { Alert, Loader } from '@mantine/core';
import { type ReactNode, useEffect, useState } from 'react';
import { text } from './message.ts';

export type Answer<T> = { response: Response } & ({ data: T; error?: never } | { data?: never; error: Refusal });

/**
 * The answer of `request`, sent when it mounts and, with `every`, again every that many milliseconds: a loader until
 * the first arrives, then the latest answer's data or its refusal, or an alert when the server cannot be reached or
 * answers with neither; with `focus`, the alert takes the focus.
 */
export const Load = <T,>({
  request,
  children,
  focus = false,
  every,
}: {
  request: () => Promise<Answer<T>>;
  children: (data: T) => ReactNode;
  focus?: boolean;
  every?: number;
}): ReactNode => {
  const [answer, setAnswer] = useState<Answer<T> | 'unreachable' | null>(null);
  // Sent once, or again `every` after each answer, so a slow answer never overlaps the next request; a parent remounts
  // it with a key to ask again.
  useEffect(() => {
    let mounted = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const next = (): void => {
      if (mounted && every !== undefined) timer = setTimeout(ask, every);
    };
    const ask = (): void =>
      void request().then(
        (received) => {
          if (mounted) setAnswer(received);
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
  if (answer === null) return <Loader role="status" aria-label={text('ui.loading')} />;
  if (answer === 'unreachable') return <Failed message={text('ui.unreachable')} focus={focus} />;
  if (answer.response.ok && answer.data !== undefined) return children(answer.data);
  return <Failed message={refusalText(answer.error)} focus={focus} />;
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
