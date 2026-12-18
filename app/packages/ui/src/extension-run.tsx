import './extension-run.css';
import type { JsonValue } from '@cedarloom/core';
import { Anchor, Box, Button, Stack, Text } from '@mantine/core';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Fragment, type ReactNode, useEffect, useRef, useState } from 'react';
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
type Read = { state: RunState } | { failed: string };

// How often a page reads a run that has not ended.
const READ_MS = 1000;

const readOf = (answer: { data?: RunState; error?: unknown }): Read =>
  answer.data === undefined ? { failed: refusalText(answer.error) } : { state: answer.data };

// A run's output or refusal once it ends, or why it could not be read; nothing while it runs.
const outcomeOf = (read: Read | undefined): Sent => {
  if (read === undefined) return null;
  if ('failed' in read) return read;
  if (!read.state.ended) return null;
  return read.state.output === undefined ? { failed: refusalText(read.state.refusal) } : { shown: read.state.output };
};

// The run as the last read or request answered it, read again every second until it ends or cannot be read.
const useRead = (client: Api, run: string | null): Read | undefined =>
  useQuery({
    queryKey: ['extension-runs', run],
    enabled: run !== null,
    queryFn: async (): Promise<Read> =>
      readOf(await client.GET('/api/extension-runs/{run}', { params: { path: { run: run ?? '' } } })),
    refetchInterval: ({ state }) =>
      state.data !== undefined && 'state' in state.data && !state.data.state.ended ? READ_MS : false,
  }).data;

// Sends a request on a run: each one answers the run as it stands, so the page shows it at once rather than at the next
// read, and `onRun` gets its id; a refused request leaves the run as it was and says why.
const useSent = (onRun: (run: string) => void) => {
  const queries = useQueryClient();
  const [sending, setSending] = useState(false);
  const [refused, setRefused] = useState<string | null>(null);
  const sent = async (request: () => Promise<{ data?: RunState; error?: unknown }>): Promise<void> => {
    setSending(true);
    setRefused(null);
    try {
      const answer = await request();
      if (answer.data === undefined) setRefused(refusalText(answer.error));
      else {
        queries.setQueryData(['extension-runs', answer.data.run], { state: answer.data });
        onRun(answer.data.run);
      }
    } finally {
      setSending(false);
    }
  };
  return { sending, refused, sent };
};

/**
 * A long-running action's run, read every second until it ends: `start` starts it with its row and input, `reply` answers
 * its question and `stop` stops it. `outcome` is its output or refusal once it ends, or why a request was refused; the
 * views of `refresh` read their data again when it ends.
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
  const queries = useQueryClient();
  const [run, setRun] = useState<string | null>(null);
  const { sending, refused, sent } = useSent(setRun);
  const read = useRead(client, run);
  const state = read !== undefined && 'state' in read ? read.state : null;
  const ended = state?.ended === true;
  useEffect(() => {
    if (ended) void queries.invalidateQueries({ queryKey: refresh });
  }, [ended, queries, refresh]);
  const path = { params: { path: { run: run ?? '' } } };
  return {
    state,
    sending,
    running: state !== null && !ended,
    outcome: refused === null ? outcomeOf(read) : { failed: refused },
    start: (input: JsonValue | undefined) =>
      sent(() =>
        client.POST('/api/extensions/{id}/actions/{action}/runs', {
          params: { path: { id, action } },
          body: { confirm: true, ...(row === undefined ? {} : { row }), ...(input === undefined ? {} : { input }) },
        }),
      ),
    reply: (value: JsonValue) =>
      sent(() => client.POST('/api/extension-runs/{run}/reply', { ...path, body: { value } })),
    stop: () => sent(() => client.POST('/api/extension-runs/{run}/stop', path)),
  };
};

// A progress line's text with each http or https address in it as a link that opens apart from the app.
const Linked = ({ line }: { line: string }): ReactNode =>
  line.split(/(https?:\/\/\S+)/).map((part, at) =>
    at % 2 === 1 ? (
      <Anchor key={at} href={part} target="_blank" rel="noreferrer">
        {part}
      </Anchor>
    ) : (
      <Fragment key={at}>{part}</Fragment>
    ),
  );

/**
 * The lines a run printed so far, in an area of a fixed height that is there before the first line, so a line arriving
 * moves nothing; it scrolls to the newest line.
 */
export const RunLines = ({ action, lines }: { action: string; lines: readonly Line[] }): ReactNode => {
  const area = useRef<HTMLDivElement>(null);
  useEffect(() => {
    area.current?.scrollTo({ top: area.current.scrollHeight });
  }, [lines.length]);
  return (
    <Box ref={area} className="extension-run-lines" role="log" aria-label={text('ui.extension.run-lines', { action })}>
      {lines.length === 0 ? (
        <Text size="sm" c="dimmed">
          {text('ui.extension.run-waiting')}
        </Text>
      ) : (
        lines.map((line, at) =>
          'ask' in line ? (
            <Text key={at} size="sm" fw={600}>
              {line.ask}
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

// The field a question asks for, built from the action's reply schema, and Send, which passes its value on.
const ReplyField = ({
  action,
  ask,
  schema,
  sending,
  onSend,
}: {
  action: string;
  ask: string;
  schema: unknown;
  sending: boolean;
  onSend: (value: JsonValue) => void;
}): ReactNode => {
  const [field] = useState(() => extensionField({ name: action, description: ask, schema, value: undefined }));
  const [draft, edit] = useState<FieldDraft>(() => initialDraft(field));
  const value = currentDraftValue(field, draft);
  return (
    <Stack gap="xs" align="flex-start">
      <SettingControl field={field} draft={draft} knownModels={{}} disabled={sending} onChange={edit} />
      <Button
        size="xs"
        loading={sending}
        disabled={value === undefined}
        onClick={() => value !== undefined && onSend(value)}
      >
        {text('ui.extension.send')}
      </Button>
    </Stack>
  );
};

/** While a run asks, the field its last question asks for, empty for each new question; nothing while it asks nothing. */
export const RunReply = ({
  action,
  state,
  schema,
  sending,
  onSend,
}: {
  action: string;
  state: RunState;
  schema: unknown;
  sending: boolean;
  onSend: (value: JsonValue) => void;
}): ReactNode => {
  const asked = state.lines.findLast((line) => 'ask' in line);
  return (
    state.asking &&
    asked !== undefined &&
    'ask' in asked && (
      <ReplyField
        key={state.lines.indexOf(asked)}
        action={action}
        ask={asked.ask}
        schema={schema}
        sending={sending}
        onSend={onSend}
      />
    )
  );
};
