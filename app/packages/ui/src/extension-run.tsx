import './extension-run.css';
import { type JsonValue, Refusal } from '@cedarloom/core';
import { Anchor, Box, Button, Stack, Text } from '@mantine/core';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Fragment, type ReactNode, type RefObject, useEffect, useRef, useState } from 'react';
import type { Sent } from './action.tsx';
import type { Api } from './api.ts';
import { extensionField } from './extension-field.ts';
import { refusalText } from './load.tsx';
import { text } from './message.ts';
import type { components } from './openapi.d.ts';
import { type FieldDraft, SettingControl } from './setting-control.tsx';
import { currentDraftValue, initialDraft } from './settings-form.tsx';

type RunState = components['schemas']['ExtensionRunState'];
type Line = RunState['lines'][number];
// The run as the last read or request answered it, why the last read failed, when it did, and whether the server knows
// the run no more, as after the app restarted.
type Read = { state: RunState | null; failed: string | null; gone: boolean };

// How often a page reads a run that has not ended.
const READ_MS = 1000;

const keyOf = (run: string | null): unknown[] => ['extension-runs', run];

// Whether the server answered that it does not know the run.
const unknownRun = (error: unknown): boolean => Refusal.safeParse(error).data?.code === 'extension.run-unknown';

// The id of a run that still goes as far as the page knows: not ended, and known to the server. A read that failed
// otherwise, as when the network dropped, leaves it going, so Stop stays and the page reads it again.
const goingOf = (read: Read | undefined): string | null =>
  read !== undefined && !read.gone && read.state !== null && !read.state.ended ? read.state.run : null;

// Why a request was refused while the run goes, else the run's output or refusal once it ends, or why it could not be
// read; nothing while it runs.
const sentOf = (read: Read | undefined, refused: string | null): Sent => {
  if (refused !== null && read?.state?.ended !== true) return { failed: refused };
  if (read === undefined) return null;
  if (read.failed !== null) return { failed: read.failed };
  if (read.state === null || !read.state.ended) return null;
  return read.state.output === undefined ? { failed: refusalText(read.state.refusal) } : { shown: read.state.output };
};

// What shows below the confirmation, and whether it takes the focus: a failed read of a run that still goes shows
// without it, so a reply being typed keeps it, while a refused request takes it, as the control that sent it may go.
const outcomeOf = (read: Read | undefined, refused: string | null): { sent: Sent; focus: boolean } => ({
  sent: sentOf(read, refused),
  focus: refused !== null || read?.failed == null || goingOf(read) === null,
});

// The run read again every second until it ends or the server knows it no more; a failed read keeps the lines read
// before it, and the next read may answer again.
const useRead = (client: Api, run: string | null): Read | undefined => {
  const queries = useQueryClient();
  return useQuery({
    queryKey: keyOf(run),
    enabled: run !== null,
    refetchOnWindowFocus: false,
    queryFn: async (): Promise<Read> => {
      const before = queries.getQueryData<Read>(keyOf(run))?.state ?? null;
      try {
        const answer = await client.GET('/api/extension-runs/{run}', { params: { path: { run: run ?? '' } } });
        return answer.data === undefined
          ? { state: before, failed: refusalText(answer.error), gone: unknownRun(answer.error) }
          : { state: answer.data, failed: null, gone: false };
      } catch {
        // A server that cannot be reached answers nothing: the run is shown as unreachable until a read answers.
        return { state: before, failed: refusalText(undefined), gone: false };
      }
    },
    refetchInterval: ({ state: { data } }) => (goingOf(data) === null ? false : READ_MS),
  }).data;
};

// Sends a request on a run, after dropping a read in flight so an older answer cannot undo it; its answer is the run as
// it stands, shown at once, and `onRun` gets its id. A refused request leaves the run as it was and says why; `sent`
// says whether it was taken.
const useRequest = (run: string | null, onRun: (run: string) => void) => {
  const queries = useQueryClient();
  const [sending, setSending] = useState(false);
  const [refused, setRefused] = useState<string | null>(null);
  const sent = async (request: () => Promise<{ data?: RunState; error?: unknown }>): Promise<boolean> => {
    setSending(true);
    setRefused(null);
    try {
      await queries.cancelQueries({ queryKey: keyOf(run) });
      const answer = await request();
      // A read that started while the request went out answered the run as it was before it.
      await queries.cancelQueries({ queryKey: keyOf(run) });
      if (answer.data === undefined) {
        setRefused(refusalText(answer.error));
        if (unknownRun(answer.error)) queries.setQueryData<Read>(keyOf(run), (read) => read && { ...read, gone: true });
        return false;
      }
      queries.setQueryData<Read>(keyOf(answer.data.run), { state: answer.data, failed: null, gone: false });
      onRun(answer.data.run);
      return true;
    } catch (error) {
      setRefused(refusalText(undefined));
      throw error;
    } finally {
      setSending(false);
    }
  };
  return { sending, refused, sent };
};

// The views of `refresh` read their data again once per run that ends; `refresh` is a new array at each render.
const useRefreshOnEnd = (state: RunState | null, refresh: readonly unknown[]): void => {
  const queries = useQueryClient();
  const refreshed = useRef<string | null>(null);
  useEffect(() => {
    if (state === null || !state.ended || refreshed.current === state.run) return;
    refreshed.current = state.run;
    void queries.invalidateQueries({ queryKey: refresh });
  }, [state, queries, refresh]);
};

// `keepalive` lets the stop outlive a document that goes away as it is sent.
const stopRun = (client: Api, run: string, keepalive = false) =>
  client.POST('/api/extension-runs/{run}/stop', { params: { path: { run } }, keepalive });

// A run still going when the page leaves it is stopped: no page could reach it again. `left` says the page left, for a
// start that answers after that, and `live` is the run still going, which a start sets at once, before its render. A
// reload or a closed tab unmounts nothing, so the stop goes out as the document goes. Either stop is a request that may
// not arrive: the run then ends at its timeout or when the app stops.
const useStopOnLeave = (
  client: Api,
  going: string | null,
  { left, live }: { left: RefObject<boolean>; live: RefObject<string | null> },
): void => {
  useEffect(() => {
    live.current = going;
  }, [going]);
  useEffect(() => {
    left.current = false;
    const away = (): void => {
      if (live.current !== null) void stopRun(client, live.current, true);
    };
    window.addEventListener('pagehide', away);
    return () => {
      window.removeEventListener('pagehide', away);
      left.current = true;
      if (live.current !== null) void stopRun(client, live.current);
    };
  }, [client, left, live]);
};

// A start's body: the confirmation, and the row key and input where the action takes them.
const startOf = (row: string | number | undefined, input: JsonValue | undefined) => ({
  confirm: true as const,
  ...(row === undefined ? {} : { row }),
  ...(input === undefined ? {} : { input }),
});

/**
 * A long-running action's run, read every second until it ends: `start` starts it with its row and input, `reply` answers
 * its question and `stop` stops it. `outcome` is why a request was refused while the run goes, else its output or refusal
 * once it ends, and whether it takes the focus; the views of `refresh` read their data again when it ends, and leaving the page stops it.
 */
export const useExtensionRun = ({
  client,
  id,
  action,
  row,
  refresh,
}: {
  client: Api;
  id: string;
  action: string;
  row: string | number | undefined;
  refresh: readonly unknown[];
}) => {
  const [run, setRun] = useState<string | null>(null);
  const left = useRef(false);
  const live = useRef<string | null>(null);
  // A run that starts after the page was left is stopped at once; one that starts before is stopped if the page leaves
  // before it renders.
  const { sending, refused, sent } = useRequest(run, (started) => {
    if (left.current) {
      void stopRun(client, started);
      return;
    }
    live.current = started;
    setRun(started);
  });
  const read = useRead(client, run);
  const state = read?.state ?? null;
  const going = goingOf(read);
  useRefreshOnEnd(state, refresh);
  useStopOnLeave(client, going, { left, live });
  const path = { params: { path: { run: run ?? '' } } };
  return {
    lines: state?.lines ?? [],
    sending,
    running: going !== null,
    // A run the server knows no more asks nothing, whatever its last read said.
    asking: going !== null && state?.asking === true,
    outcome: outcomeOf(read, refused),
    start: (input: JsonValue | undefined) => {
      // A new run starts from nothing: the last one's lines and outcome go.
      setRun(null);
      return sent(() =>
        client.POST('/api/extensions/{id}/actions/{action}/runs', {
          params: { path: { id, action } },
          body: startOf(row, input),
        }),
      );
    },
    reply: (value: JsonValue, ask: number) =>
      sent(() => client.POST('/api/extension-runs/{run}/reply', { ...path, body: { value, ask } })),
    stop: () => sent(() => client.POST('/api/extension-runs/{run}/stop', path)),
  };
};

// The address at the start of `match`: punctuation that ends a sentence after it is not part of it, nor is a closing
// bracket it does not open, while the bracket that closes an IPv6 host or a `(FAQ)` is. One pass from the end.
const addressOf = (match: string): string => {
  const count = (char: string): number => match.split(char).length - 1;
  const unopened = { ')': count(')') - count('('), ']': count(']') - count('[') };
  let end = match.length;
  for (;;) {
    const last = match[end - 1];
    if (last === undefined) return '';
    if (last === ')' || last === ']') {
      if (unopened[last] <= 0) return match.slice(0, end);
      unopened[last] -= 1;
    } else if (!'.,;:!?\'"'.includes(last)) return match.slice(0, end);
    end -= 1;
  }
};

// A progress line's text with each http or https address in it as a link that opens apart from the app.
const Linked = ({ line }: { line: string }): ReactNode =>
  line.split(/(https?:\/\/\S+)/).map((part, at) => {
    const address = at % 2 === 1 ? addressOf(part) : '';
    return URL.canParse(address) ? (
      <Fragment key={at}>
        <Anchor href={address} target="_blank" rel="noreferrer">
          {address}
        </Anchor>
        {part.slice(address.length)}
      </Fragment>
    ) : (
      <Fragment key={at}>{part}</Fragment>
    );
  });

/**
 * The lines a run printed so far, in an area of a fixed height that is there before the first line, so a line arriving
 * moves nothing; it scrolls to the newest line, and takes the focus by keyboard, so its older lines can be scrolled back to.
 */
export const RunLines = ({
  action,
  lines,
  ref,
}: {
  action: string;
  lines: readonly Line[];
  ref: RefObject<HTMLDivElement | null>;
}): ReactNode => {
  const area = ref;
  useEffect(() => {
    area.current?.scrollTo({ top: area.current.scrollHeight });
  }, [lines.length]);
  return (
    <Box
      ref={area}
      tabIndex={0}
      className="extension-run-lines"
      role="log"
      aria-label={text('ui.extension.run-lines', { action })}
    >
      {lines.length === 0 ? (
        <Text size="sm" c="dimmed">
          {text('ui.extension.run-waiting')}
        </Text>
      ) : (
        lines.map((line, at) =>
          'ask' in line ? (
            <Text key={at} size="sm" fw={600}>
              <Linked line={line.ask} />
            </Text>
          ) : (
            <Text key={at} size="sm">
              <Linked line={line.progress} />
            </Text>
          ),
        )
      )}
    </Box>
  );
};

// The field a question asks for, built from the action's reply schema, and Send, which passes its value on. Its
// description is the same for every question, which the lines above show, so a long question moves nothing below it.
const ReplyField = ({
  action,
  schema,
  sending,
  onSend,
}: {
  action: string;
  schema: unknown;
  sending: boolean;
  onSend: (value: JsonValue) => void;
}): ReactNode => {
  const [field] = useState(() =>
    extensionField({ name: action, description: text('ui.extension.reply'), schema, value: undefined }),
  );
  const [draft, edit] = useState<FieldDraft>(() => initialDraft(field));
  const value = currentDraftValue(field, draft);
  return (
    <Stack gap="xs" align="flex-start">
      <SettingControl field={field} draft={draft} knownModels={{}} disabled={sending} onChange={edit} />
      <Button
        size="xs"
        loading={sending}
        disabled={value === undefined}
        onClick={() => {
          if (value === undefined) return;
          onSend(value);
          // A secret leaves the page once sent, before the run stops asking and the field remounts.
          if (field.node.writeOnly === true) edit(initialDraft(field));
        }}
      >
        {text('ui.extension.send')}
      </Button>
    </Stack>
  );
};

/**
 * The field the run's last question asks for, empty for each new question, and its Send; while the run asks nothing its
 * place stays, hidden, so the field opening moves nothing below it.
 */
export const RunReply = ({
  action,
  lines,
  asking,
  schema,
  sending,
  onSend,
}: {
  action: string;
  lines: readonly Line[];
  asking: boolean;
  schema: unknown;
  sending: boolean;
  onSend: (value: JsonValue, ask: number) => void;
}): ReactNode => {
  const at = lines.findLastIndex((line) => 'ask' in line);
  const open = asking && at !== -1;
  return (
    <Box className={open ? undefined : 'extension-run-reply-closed'} inert={!open}>
      {/* A field the run no longer asks for remounts empty, so an unsent reply, a secret too, leaves the page. */}
      <ReplyField
        key={open ? at : -1}
        action={action}
        schema={schema}
        sending={sending}
        onSend={(value) => onSend(value, at)}
      />
    </Box>
  );
};
