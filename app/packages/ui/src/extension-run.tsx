import './extension-run.css';
import './live-log.css';
import { type JsonValue, Refusal } from '@cedarloom/core';
import { Anchor, Box, Button, Stack, Text } from '@mantine/core';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Fragment, type ReactNode, type RefObject, useEffect, useRef, useState } from 'react';
import type { Api } from './api.ts';
import { extensionField } from './extension-field.ts';
import { refusalText } from './load.tsx';
import { Refused, useRequest } from './request.ts';
import { text } from './message.ts';
import type { components } from './openapi.d.ts';
import { type FieldDraft, SettingControl } from './setting-control.tsx';
import { currentDraftValue, initialDraft } from './settings-form.tsx';

/** A run as the server answers it. */
export type RunState = components['schemas']['ExtensionRunState'];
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
const answerOf = (read: Read | undefined, refused: string | null): { shown?: string; failed?: string } => {
  if (refused !== null && read?.state?.ended !== true) return { failed: refused };
  if (read === undefined) return {};
  if (read.failed !== null) return { failed: read.failed };
  if (read.state === null || !read.state.ended) return {};
  return read.state.output === undefined ? { failed: refusalText(read.state.refusal) } : { shown: read.state.output };
};

// What shows below the confirmation, and whether it takes the focus: a failed read of a run that still goes shows
// without it, so a reply being typed keeps it, while a refused request takes it, as the control that sent it may go.
const outcomeOf = (read: Read | undefined, refused: string | null) => ({
  ...answerOf(read, refused),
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
// it stands, shown at once, and `onRun` gets its id. A refused request leaves the run as it was and says why.
const useRunRequest = (run: string | null, onRun: (run: string) => void) => {
  const queries = useQueryClient();
  return useRequest(async (post: () => Promise<{ data?: RunState; error?: unknown }>) => {
    await queries.cancelQueries({ queryKey: keyOf(run) });
    const answer = await post();
    // A read that started while the request went out answered the run as it was before it.
    await queries.cancelQueries({ queryKey: keyOf(run) });
    if (answer.data === undefined) {
      if (unknownRun(answer.error)) queries.setQueryData<Read>(keyOf(run), (read) => read && { ...read, gone: true });
      throw new Refused(refusalText(answer.error));
    }
    queries.setQueryData<Read>(keyOf(answer.data.run), { state: answer.data, failed: null, gone: false });
    onRun(answer.data.run);
  });
};

// The views of `refresh` read their data again once per run that ends, where it changes any; `refresh` is a new array at each render.
const useRefreshOnEnd = (state: RunState | null, refresh: readonly unknown[] | undefined): void => {
  const queries = useQueryClient();
  const refreshed = useRef<string | null>(null);
  useEffect(() => {
    if (refresh === undefined || state === null || !state.ended || refreshed.current === state.run) return;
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
  // A renewed session brings another client, which leaves the run alone.
  const sender = useRef(client);
  useEffect(() => {
    sender.current = client;
  }, [client]);
  useEffect(() => {
    live.current = going;
  }, [going]);
  useEffect(() => {
    left.current = false;
    const away = (): void => {
      if (live.current !== null) void stopRun(sender.current, live.current, true);
    };
    window.addEventListener('pagehide', away);
    return () => {
      window.removeEventListener('pagehide', away);
      left.current = true;
      if (live.current !== null) void stopRun(sender.current, live.current);
    };
  }, [left, live]);
};

/**
 * A run of a long-running action, a sign-in or a tried pull request, read every second until it ends: `begin` is the request that starts it, `reply` answers
 * its question and `stop` stops it. `outcome` is why a request was refused while the run goes, else its output or refusal
 * once it ends, and whether it takes the focus; the views of `refresh` read their data again when it ends. The run stops as
 * the component that called this goes, or the document.
 */
export const useExtensionRun = <Input = JsonValue | undefined>({
  client,
  begin,
  refresh,
}: {
  client: Api;
  begin: (input: Input) => Promise<{ data?: RunState; error?: unknown }>;
  refresh?: readonly unknown[];
}) => {
  const [run, setRun] = useState<string | null>(null);
  const left = useRef(false);
  const live = useRef<string | null>(null);
  // A run that starts after the page was left is stopped at once; one that starts before is stopped if the page leaves
  // before it renders.
  const request = useRunRequest(run, (started) => {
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
    sending: request.sending,
    running: going !== null,
    // A run the server knows no more asks nothing, whatever its last read said.
    asking: going !== null && state?.asking === true,
    outcome: outcomeOf(read, request.error),
    start: (input: Input) => {
      // A new run starts from nothing: the last one's lines and outcome go.
      setRun(null);
      return request.send(() => begin(input));
    },
    reply: (value: JsonValue, ask: number) =>
      request.send(() => client.POST('/api/extension-runs/{run}/reply', { ...path, body: { value, ask } })),
    stop: () => request.send(() => client.POST('/api/extension-runs/{run}/stop', path)),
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
  waiting = text('ui.extension.run-waiting'),
}: {
  action: string;
  lines: readonly Line[];
  ref: RefObject<HTMLDivElement | null>;
  /** What stands there before the first line. */
  waiting?: string;
}): ReactNode => {
  const area = ref;
  useEffect(() => {
    area.current?.scrollTo({ top: area.current.scrollHeight });
  }, [lines.length]);
  return (
    <Box
      ref={area}
      tabIndex={0}
      className="live-log extension-run-lines"
      role="log"
      aria-label={text('ui.extension.run-lines', { action })}
    >
      {lines.length === 0 ? (
        <Text size="sm" c="dimmed">
          {waiting}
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
  command,
  sending,
  onSend,
}: {
  action: string;
  schema: unknown;
  command: string;
  sending: boolean;
  onSend: (value: JsonValue) => void;
}): ReactNode => {
  const [field] = useState(() =>
    extensionField({ name: action, description: text('ui.extension.reply'), schema, value: undefined, command }),
  );
  const [draft, edit] = useState<FieldDraft>(() => initialDraft(field));
  const value = currentDraftValue(field, draft);
  return (
    <Stack gap="xs" align="flex-start">
      <SettingControl field={field} draft={draft} disabled={sending} onChange={edit} />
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
  command,
  sending,
  onSend,
}: {
  action: string;
  lines: readonly Line[];
  asking: boolean;
  schema: unknown;
  command: string;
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
        command={command}
        sending={sending}
        onSend={(value) => onSend(value, at)}
      />
    </Box>
  );
};
