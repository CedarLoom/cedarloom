import { Refusal } from '@cedarloom/core';
import { Alert, Button, Group, Loader, Stack, Text } from '@mantine/core';
import { type QueryKey, useQuery, useQueryClient } from '@tanstack/react-query';
import { createContext, type ReactNode, use, useEffect, useState } from 'react';
import { RefusalAction } from './cli-update.tsx';
import { InNote, useLost } from './frame.tsx';
import { text } from './message.ts';
import { clockText } from './task-format.ts';
import { relativeText, useNow } from './when.tsx';

export type Answer<T> = { response: Response } & ({ data: T; error?: never } | { data?: never; error: Refusal });

// An answer the server gave from memory: when its read ended, when it arrived, when the read after it failed, why, and whether a newer one is being read.
interface Kept {
  at: number;
  arrived: number;
  failure: string | null;
  refusal: Refusal | null;
  reading: boolean;
}

// The refusal the server sent as URI-encoded JSON; one that does not decode is none.
const keptFailure = (header: string): { failure: string; refusal: Refusal | null } => {
  try {
    const parsed = Refusal.safeParse(JSON.parse(decodeURIComponent(header)));
    return parsed.success
      ? { failure: text(parsed.data.code, parsed.data.params), refusal: parsed.data }
      : { failure: text('ui.unreachable'), refusal: null };
  } catch (error) {
    if (error instanceof SyntaxError || error instanceof URIError)
      return { failure: text('ui.unreachable'), refusal: null };
    throw error;
  }
};

// The server sends the age of an answer from memory in whole seconds, and the refusal of a failed read after it.
const keptOf = ({ headers }: Response, arrived: number): Kept | null => {
  const age = headers.get('age');
  if (age === null || !/^\d+$/.test(age)) return null;
  const header = headers.get('cedarloom-failure');
  const { failure, refusal } = header === null ? { failure: null, refusal: null } : keptFailure(header);
  return { at: arrived - Number(age) * 1000, arrived, failure, refusal, reading: headers.has('cedarloom-reading') };
};

/** An answer as it arrived, with its age when it came from the server's memory. */
export interface Received<T> {
  answer: Answer<T>;
  kept: Kept | null;
  /** When it arrived. */
  arrived?: number;
  /** A later read that failed, under which the answer before it stays: refused, or without an answer. */
  refused?: Answer<T> | 'unreachable';
}

/** `answer` as it arrived now. */
export const received = <T,>(answer: Answer<T>): Received<T> => ({
  answer,
  kept: keptOf(answer.response, Date.now()),
  arrived: Date.now(),
});

// A refused read, as of a half written config file, leaves what the page showed, with the refusal beside it.
const overLast = <T,>(last: Received<T> | undefined, next: Received<T>): Received<T> =>
  next.answer.response.ok || last?.answer.response.ok !== true ? next : { ...last, refused: next.answer };

/** An answer as it shows: null until it arrives, 'unreachable' when the server could not be reached. */
export type Answered<T> = Received<T> | 'unreachable' | null;

/**
 * A query's answer as it shows. An answer stays under a later read that failed. A first read that failed stays
 * unreachable while it is asked again until an answer arrives, since a refetch turns a query that never had data pending
 * again; a reset clears the failure and shows it loading.
 */
export const answeredOf = <T,>({
  status,
  data,
  errorUpdatedAt,
}: {
  status: 'pending' | 'error' | 'success';
  data: Received<T> | undefined;
  errorUpdatedAt: number;
}): Answered<T> => {
  if (data === undefined) return status === 'error' || errorUpdatedAt > 0 ? 'unreachable' : null;
  return status === 'error' ? { ...data, refused: 'unreachable' } : data;
};

/** Whether `now` was true once: what waited for a read stays while that read is asked again. */
export const useOnceTrue = (now: boolean): boolean => {
  const [was, setWas] = useState(now);
  if (now && !was) setWas(true);
  return was || now;
};

/** An answer as it shows, and how to ask for it again in place. */
export interface Asked<T> {
  answered: Answered<T>;
  again: () => void;
}

/** An answer as it shows, and how to ask for it again while it stays. */
export type Renewed<T> = Asked<T> & { refresh: () => void };

// How long a kept answer waits for the event of its newer read.
const RENEWED_MS = 30_000;

/**
 * The answer of `request` under `queryKey` in the cache the views share, sent unless `request` is null: a view that
 * mounts shows the answer of the same key at once and asks again in the background, and views that ask at once share
 * one request. With `every`, it asks again every that many milliseconds while the page is visible, and once the page
 * shows when it was due. An answer the watcher's data changes takes no `every`: the server's events ask again for it
 * (watcher-events.tsx), and for a kept one once the server read it anew, or after RENEWED_MS where that event came before the answer.
 * `refresh` asks at once while the answer stays; `again` drops it and asks at once.
 */
export const useAnswer = <T,>(
  queryKey: QueryKey,
  request: (() => Promise<Answer<T>>) | null,
  every?: number,
): Renewed<T> => {
  const queries = useQueryClient();
  const query = useQuery({
    queryKey,
    // Without a request the query stays off and leaves its function to a view that asks, as Try again then does.
    enabled: request !== null,
    ...(request !== null && {
      queryFn: async (): Promise<Received<T>> => {
        const next = received(await request());
        return overLast(queries.getQueryData(queryKey), next);
      },
    }),
    staleTime: every ?? 0,
    refetchInterval: ({ state }) => every ?? (state.data?.kept?.reading === true ? RENEWED_MS : false),
    // An event that arrived while the page was hidden only marks the answer.
    refetchOnWindowFocus: ({ state }) => every !== undefined || state.isInvalidated,
  });
  return {
    answered: answeredOf(query),
    // Data that stayed under a refusal stays while it is asked again.
    again: () =>
      void (query.data?.refused === undefined ? queries.resetQueries({ queryKey, exact: true }) : query.refetch()),
    refresh: query.refetch,
  };
};

/** A list's answer: until all of it arrives, `partial`, its rows with details still to come; `first`, the rows this view showed before it, for a list that keeps their order. */
export type RowsFirst<T> = Renewed<T> & { partial: boolean; first: T | null };

interface RowsReads<T> {
  request: () => Promise<Answer<T>>;
  rows: () => Promise<Answer<T>>;
  some: (data: T) => boolean;
}

/**
 * The answer of `request`, as `useAnswer` gives it, and until it arrives that of `rows`, which reads only local files. Rows
 * that fail to load, or hold none by `some`, show as not there yet: `request` reads the same and says why it fails.
 */
export const useRowsFirst = <T,>(queryKey: QueryKey, { request, rows, some }: RowsReads<T>): RowsFirst<T> => {
  const all = useAnswer(queryKey, request);
  const local = useAnswer(['rows', ...queryKey], all.answered === null ? rows : null);
  const [first, setFirst] = useState<T | null>(null);
  const early = all.answered === null ? dataOf(local.answered) : null;
  if (early === null || !some(early)) return { ...all, partial: false, first };
  // An answer with an age is the whole one the server kept.
  const partial = local.answered !== 'unreachable' && local.answered?.kept === null;
  if (partial && first === null) setFirst(early);
  return { ...all, answered: local.answered, partial, first };
};

/** The data of an answer that arrived without a refusal, else null. */
export const dataOf = <T,>(answered: Answered<T>): T | null =>
  answered === null || answered === 'unreachable' || !answered.answer.response.ok
    ? null
    : (answered.answer.data ?? null);

// The message of an answer that failed, else null; a view asks `useFailureOf`.
const failureOf = <T,>(answered: Answered<T>): string | null => {
  if (answered === null) return null;
  if (answered === 'unreachable') return text('ui.unreachable');
  const answer = answered.refused ?? answered.answer;
  if (answer === 'unreachable') return text('ui.unreachable');
  return answer.response.ok && answer.data !== undefined ? null : refusalText(answer.error);
};

/**
 * `failureOf` as a view shows it: while the connection is lost, which the line under the title says once, a read without an
 * answer and data that stays add nothing.
 */
export const useFailureOf = (): ((answered: Answered<unknown>) => string | null) => {
  const lost = useLost();
  return (answered) => {
    const quiet = answered === 'unreachable' || answered?.refused === 'unreachable' || dataOf(answered) !== null;
    return lost && quiet ? null : failureOf(answered);
  };
};

// In the place of the data, so views shown before or instead of it keep their state when the data arrives.
const inPlace = (node: ReactNode): ReactNode => (
  <>
    {null}
    {node}
  </>
);

/** What a slow read waits for, as `ui.reading` names it. */
export type Reads = 'pulls' | 'steps' | 'checks' | 'repos' | 'logs';

// How long a read runs before the loader says what it waits for.
const SLOW_MS = 2000;

/** A loader; with `reads`, once the read runs longer than SLOW_MS, a line beside it that names what it waits for. */
export const Pending = ({ reads }: { reads: Reads | undefined }): ReactNode => {
  const [slow, setSlow] = useState(false);
  useEffect(() => {
    const timer = setTimeout(() => setSlow(true), SLOW_MS);
    return () => clearTimeout(timer);
  }, []);
  return (
    <Group gap="sm" wrap="nowrap">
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
 * after it failed; `partial` data says in the same place what it still reads.
 */
export const Shown = <T,>({
  answered,
  again,
  children,
  focus = false,
  reads,
  partial,
  pending = <Pending reads={reads} />,
  failed = (alert) => alert,
}: Placed &
  Asked<T> & {
    partial?: boolean;
    children: (data: T) => ReactNode;
  }): ReactNode => {
  if (answered === null) return inPlace(pending);
  const alert = <FailedAnswer answered={answered} again={again} focus={focus} />;
  if (answered === 'unreachable') return inPlace(failed(alert));
  const { answer: shown, kept } = answered;
  if (!shown.response.ok || shown.data === undefined) return inPlace(failed(alert));
  // The same tree with and without the age, so the data's views keep their state when it shows.
  return (
    <>
      <InNote>
        <Note kept={kept} partial={partial} reads={reads} />
      </InNote>
      {answered.refused !== undefined && (
        <InNote>
          {alert}
          {answered.arrived !== undefined && (
            <Text size="sm" c="dimmed" className="page-age">
              {text('ui.stale', { time: clockText(new Date(answered.arrived).toISOString(), Date.now()) })}
            </Text>
          )}
        </InNote>
      )}
      {children(shown.data)}
    </>
  );
};

/** The refusal of an answer that failed, or of the failed read after one from the server's memory; null for another. */
export const refusalOf = (answered: Answered<unknown>): Refusal | null => {
  if (answered === null || answered === 'unreachable') return null;
  const latest = answered.refused ?? answered.answer;
  if (latest === 'unreachable') return null;
  return Refusal.safeParse(latest.error).data ?? answered.kept?.refusal ?? null;
};

/**
 * The alert of an answer that failed, with what its refusal offers and Try again; nothing for another, as `useFailureOf`
 * says it.
 */
export const FailedAnswer = ({ answered, again, focus = false }: Asked<unknown> & { focus?: boolean }): ReactNode => {
  const message = useFailureOf()(answered);
  const said = use(LoginSaid);
  const refusal = refusalOf(answered);
  if (message === null || (said && refusal?.code === 'login.missing')) return null;
  return <Failed message={message} focus={focus} again={again} refusal={refusal} />;
};

/** `children` once every read answered, one loader until then, and an alert for each failure, whose Try again asks each read it stopped. */
export const Answers = ({ asked, children }: { asked: readonly Asked<unknown>[]; children: ReactNode }): ReactNode => {
  if (asked.some(({ answered }) => answered === null)) return <Pending reads={undefined} />;
  const failures = Map.groupBy(
    asked.filter(({ answered }) => failureOf(answered) !== null),
    ({ answered }) => failureOf(answered),
  );
  return (
    <Stack gap="md">
      {[...failures].map(([message, reads]) => (
        <FailedAnswer
          key={message}
          answered={reads[0]?.answered ?? null}
          again={() => {
            for (const { again } of reads) again();
          }}
        />
      ))}
      {children}
    </Stack>
  );
};

/** The answer of `request` under `queryKey`, shown as `Shown` shows it; with `every`, asked again every that many milliseconds. */
export const Load = <T,>({
  queryKey,
  request,
  children,
  every,
  ...placed
}: Placed & {
  queryKey: QueryKey;
  request: () => Promise<Answer<T>>;
  children: (data: T) => ReactNode;
  every?: number;
}): ReactNode => (
  <Shown {...useAnswer(queryKey, request, every)} {...placed}>
    {children}
  </Shown>
);

// The line above data: what `partial` rows still wait for or, in its place and as high, the age of an answer from memory.
const Note = ({
  kept,
  partial = false,
  reads,
}: {
  kept: Kept | null;
  partial: boolean | undefined;
  reads: Reads | undefined;
}): ReactNode => {
  if (!partial) return kept !== null && <Age kept={kept} />;
  return (
    <Text size="sm" c="dimmed" mb="md" role="status" className="page-age">
      {reads === undefined ? text('ui.loading') : text('ui.reading', { reads })}
    </Text>
  );
};

// How old an answer from memory is; amber when the read after it failed.
const Age = ({ kept: read }: { kept: Kept }): ReactNode => {
  const kept = unsaid(read, use(LoginSaid));
  const note = keptText(kept, useNow());
  if (kept.failure === null) {
    return (
      <Text size="sm" c="dimmed" mb="md" className="page-age">
        {note}
      </Text>
    );
  }
  return (
    <Alert color="yellow" role="status" mb="md" className="page-age" data-failure={kept.failure}>
      <Stack gap="xs" align="flex-start">
        {note}
        {kept.refusal !== null && <RefusalAction refusal={kept.refusal} />}
      </Stack>
    </Alert>
  );
};

/** Whether the view already says that the login is missing, so its reads do not say it again. */
export const LoginSaid = createContext(false);

// `kept` without the missing login the view already says.
const unsaid = (kept: Kept, said: boolean): Kept =>
  said && kept.refusal?.code === 'login.missing' ? { ...kept, failure: null, refusal: null } : kept;

// The age of an answer from memory, and the failed read after it where there was one.
const keptText = ({ at, arrived, failure }: Kept, now: number): string => {
  // The Clock reads up to a minute late; the answer arrived after `at` by its age.
  const ago = relativeText(at, Math.max(now, arrived));
  return failure === null ? text('ui.kept', { ago }) : text('ui.kept.failed', { ago, reason: failure });
};

/** The line on an answer from the server's memory: its age, and the failed read after it; null for a fresh answer. */
export const useKeptNote = <T,>(answered: Answered<T>): string | null => {
  const now = useNow();
  const said = use(LoginSaid);
  return answered === null || answered === 'unreachable' || answered.kept === null
    ? null
    : keptText(unsaid(answered.kept, said), now);
};

/** Why the newest read of an answer failed and from when the data under it is; null where none failed. */
export const useFailedNote = (): ((answered: Answered<unknown>) => string | null) => {
  const now = useNow();
  const failureIn = useFailureOf();
  return (answered) => {
    const failure = failureIn(answered);
    if (answered === null || answered === 'unreachable') return failure;
    const { kept, arrived, refused } = answered;
    if (failure === null) return kept === null || kept.failure === null ? null : keptText(kept, now);
    const from = refused === undefined ? undefined : (kept?.at ?? arrived);
    return from === undefined
      ? failure
      : `${failure} ${text('ui.stale', { time: clockText(new Date(from).toISOString(), now) })}`;
  };
};

/** The message of the server's refusal; another answer, such as a 503 while it closes or an empty body, is none. */
export const refusalText = (error: unknown): string => {
  const refusal = Refusal.safeParse(error);
  return refusal.success ? text(refusal.data.code, refusal.data.params) : text('ui.unreachable');
};

/** A ref that focuses its element when it mounts, as where the element that had the focus is gone. */
export const focused = (node: HTMLElement | null): void => node?.focus();

/** `focused` where the caller places the element, so the page does not scroll to it. */
export const focusedInPlace = (node: HTMLElement | null): void => node?.focus({ preventScroll: true });

const Again = ({ again, color }: { again: () => void; color: string }): ReactNode => (
  <Button
    size="xs"
    variant="light"
    color={color}
    onClick={(event) => {
      // The button goes with the alert, so the focus waits in the main content, where the next Tab starts.
      event.currentTarget.closest('main')?.focus();
      again();
    }}
  >
    {text('ui.again')}
  </Button>
);

const FAILURE = { color: 'red', role: 'alert', button: 'red' };
// A step the owner takes, such as a login.
const STEP = { color: 'yellow', role: 'status', button: 'gray' };

/**
 * An alert; with `focus`, it takes the focus when it shows, as where the element that had it is gone; with `again`, a
 * button that asks again; with the `refusal` it shows, what that offers. A missing login is a step to take, not an error.
 */
export const Failed = ({
  message,
  focus,
  again,
  refusal = null,
}: {
  message: ReactNode;
  focus: boolean;
  again?: () => void;
  refusal?: Refusal | null;
}): ReactNode => {
  const { button, ...alert } = refusal?.code === 'login.missing' ? STEP : FAILURE;
  return (
    <Alert className="failed" {...alert} tabIndex={-1} ref={focus ? focused : undefined}>
      {again === undefined && refusal === null ? (
        message
      ) : (
        <Stack gap="xs" align="flex-start">
          {message}
          {refusal !== null && <RefusalAction refusal={refusal} />}
          {again !== undefined && <Again again={again} color={button} />}
        </Stack>
      )}
    </Alert>
  );
};
