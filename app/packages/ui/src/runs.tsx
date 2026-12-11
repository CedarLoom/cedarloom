import { Anchor, Button, Code, Stack, Text, Title } from '@mantine/core';
import type { Api } from './api.ts';
import { Link, useLocation, useRouter } from '@tanstack/react-router';
import type { ReactNode } from 'react';
import { text } from './message.ts';
import { Listing } from './listing.tsx';
import { focused, Load } from './load.tsx';
import { Undo } from './undo.tsx';
import { StatusBadge } from './badge.tsx';
import { When } from './when.tsx';

declare module '@tanstack/react-router' {
  interface HistoryState {
    /** On a list's entry, the run it was left for: its link takes the focus back when the list returns. */
    run?: string;
  }
}

// Each step's diff, or why it shows none; a long line scrolls, so the block takes the focus to scroll by keyboard.
const Diffs = ({ client, id }: { client: Api; id: string }): ReactNode => (
  <Stack align="stretch" w="100%">
    <Title order={3}>{text('ui.diff')}</Title>
    <Load request={() => client.GET('/api/runs/{id}/diff', { params: { path: { id } } })}>
      {({ steps }) =>
        steps.length === 0 ? (
          <Text>{text('ui.run.empty')}</Text>
        ) : (
          steps.map((step, index) => (
            // A run may hold more than one operation on a path.
            <Stack key={String(index)} gap="xs">
              <Title order={4}>{`${String(index)} ${step.path}`}</Title>
              {'diff' in step ? (
                <Code block tabIndex={0}>
                  {step.diff}
                </Code>
              ) : (
                <Text>{text('ui.diff.withheld', { reason: step.withheld })}</Text>
              )}
            </Stack>
          ))
        )
      }
    </Load>
  </Stack>
);

/** A run's operations and its undo, with a link back to the list. */
export const Run = ({ client, id }: { client: Api; id: string }): ReactNode => (
  <Stack align="flex-start">
    {/* The link that opened the run is gone: focus moves into the run. */}
    <Button variant="subtle" component={Link} to="/runs" state={{ run: id }} ref={focused}>
      {text('ui.runs.back')}
    </Button>
    {/* A run that is gone answers with an alert, which takes the focus from the button. */}
    <Load request={() => client.GET('/api/runs/{id}', { params: { path: { id } } })} focus>
      {(run) => (
        <>
          <Title order={2}>{run.id}</Title>
          <StatusBadge kind="run" status={run.status}>
            {text('ui.run.status', { status: run.status })}
          </StatusBadge>
          <Listing
            columns={['operation', 'path', 'status']}
            rows={run.operations.map(({ kind, path, status }, index) => [
              // A run may hold more than one operation on a path.
              String(index),
              text('ui.operation.kind', { kind }),
              path,
              <StatusBadge kind="operation" status={status}>
                {text('ui.operation.status', { status })}
              </StatusBadge>,
            ])}
            empty={text('ui.run.empty')}
          />
          <Diffs client={client} id={id} />
          <Undo client={client} id={id} />
        </>
      )}
    </Load>
  </Stack>
);

/** The project's runs, newest first as the server lists them; a run's id opens its operations. */
export const Runs = ({ client }: { client: Api }): ReactNode => {
  const run = useLocation({ select: ({ state }) => state.run });
  const { history } = useRouter();
  return (
    // Back from a run whose link cannot come back, the list's alert takes the focus.
    <Load request={() => client.GET('/api/runs')} focus={run !== undefined}>
      {({ runs }) => (
        <Listing
          columns={['run', 'action', 'subject', 'status', 'started']}
          rows={runs.map(({ id, action, subject, status, startedAt }) => [
            id,
            <Anchor
              key={id}
              renderRoot={(props) => <Link to="/runs/$id" params={{ id }} {...props} />}
              // Back to this entry from the run, its link takes the focus; flushed, as the history batches it with the push.
              onClick={() => {
                history.replace(history.location.href, { run: id });
                history.flush();
              }}
              ref={id === run ? focused : undefined}
            >
              {id}
            </Anchor>,
            action,
            subject,
            <StatusBadge kind="run" status={status}>
              {text('ui.run.status', { status })}
            </StatusBadge>,
            <When time={startedAt} />,
          ])}
          empty={text('ui.runs.empty')}
        />
      )}
    </Load>
  );
};
