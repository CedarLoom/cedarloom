import { Anchor, Button, Code, Stack, Text, Title } from '@mantine/core';
import type { Api } from './api.ts';
import { type ReactNode, useState } from 'react';
import { text } from './message.ts';
import { Listing } from './listing.tsx';
import { Load } from './load.tsx';
import { Undo } from './undo.tsx';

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

const Run = ({ client, id, back }: { client: Api; id: string; back: () => void }): ReactNode => (
  <Stack align="flex-start">
    {/* The link that opened the run is gone: focus moves into the run. */}
    <Button variant="subtle" onClick={back} autoFocus>
      {text('ui.runs.back')}
    </Button>
    {/* A run that is gone answers with an alert, which takes the focus from the button. */}
    <Load request={() => client.GET('/api/runs/{id}', { params: { path: { id } } })} focus>
      {(run) => (
        <>
          <Title order={2}>{run.id}</Title>
          <Text>{text('ui.run.status', { status: run.status })}</Text>
          <Listing
            columns={['operation', 'path', 'status']}
            rows={run.operations.map(({ kind, path, status }, index) => [
              // A run may hold more than one operation on a path.
              String(index),
              text('ui.operation.kind', { kind }),
              path,
              text('ui.operation.status', { status }),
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
  // The run last opened: its link takes the focus back when the list returns.
  const [run, setRun] = useState<{ id: string; open: boolean } | null>(null);
  if (run?.open === true) {
    return <Run key={run.id} client={client} id={run.id} back={() => setRun({ id: run.id, open: false })} />;
  }
  return (
    // Back from a run whose link cannot come back, the list's alert takes the focus.
    <Load request={() => client.GET('/api/runs')} focus={run !== null}>
      {({ runs }) => (
        <Listing
          columns={['run', 'action', 'subject', 'status', 'started']}
          rows={runs.map(({ id, action, subject, status, startedAt }) => [
            id,
            <Anchor component="button" key={id} onClick={() => setRun({ id, open: true })} autoFocus={id === run?.id}>
              {id}
            </Anchor>,
            action,
            subject,
            text('ui.run.status', { status }),
            startedAt,
          ])}
          empty={text('ui.runs.empty')}
        />
      )}
    </Load>
  );
};
