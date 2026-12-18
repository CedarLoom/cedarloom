import { APP_ISSUES_URL, type AppRestart, Refusal } from '@cedarloom/core';
import { Anchor, Button, Code, Group, Loader, Stack, Text } from '@mantine/core';
import { useQueryClient } from '@tanstack/react-query';
import { type ReactNode, useState } from 'react';
import type { Api } from './api.ts';
import { useOptionalClient } from './client-context.ts';
import { text } from './message.ts';

const refusalActionKind = (refusal: Refusal): 'update' | 'report' | null => {
  if (refusal.code === 'cli.mismatch') return 'update';
  if (refusal.code === 'command.shape') return 'report';
  return null;
};

type UpdateState =
  'idle' | 'running' | { output: string } | { failed: string } | { output: string; restart: AppRestart };

// How often and how long the page asks whether the restarted app answers, before it gives the step to start it by hand.
const RECONNECT_MS = 1000;
const RECONNECT_TRIES = 90;

/** Whether the app on the port shows `proof`, which only the app the restart started holds; a closed port answers nothing. */
const shows = async (client: Api, proof: string): Promise<boolean> => {
  try {
    return (await client.GET('/api/session/proof')).data?.proof === proof;
  } catch {
    return false;
  }
};

// Waits for the restarted app, then signs the page in there with the token it was handed: main.tsx reloads the page for a
// `#t=` fragment and exchanges it. False when the app never answered.
const reconnected = async (
  client: Api,
  restart: Extract<AppRestart, { kind: 'restarting' }>,
  tries = RECONNECT_TRIES,
): Promise<boolean> => {
  if (tries === 0) return false;
  await new Promise((done) => setTimeout(done, RECONNECT_MS));
  if (!(await shows(client, restart.proof))) return reconnected(client, restart, tries - 1);
  window.location.hash = `t=${restart.token}`;
  return true;
};

/** What follows the update when it left the app at another version: the restart under way, or the step to restart by hand. */
const RestartNote = ({ restart }: { restart: AppRestart }): ReactNode =>
  restart.kind === 'restarting' ? (
    <Group gap="xs" wrap="nowrap">
      <Loader size="xs" />
      <Text size="sm" role="status">
        {text('ui.cli.restarting', { version: restart.version })}
      </Text>
    </Group>
  ) : (
    <Text size="sm">
      {text('ui.cli.restart-manual', { version: restart.version, from: restart.from, step: restart.step })}
    </Text>
  );

/** The update's output, then the restart that follows it, or why it failed. */
const UpdateResult = ({ state }: { state: Exclude<UpdateState, string> }): ReactNode => (
  <>
    {'output' in state && state.output.trim() !== '' && (
      <Code block style={{ whiteSpace: 'pre-wrap' }}>
        {state.output}
      </Code>
    )}
    {'restart' in state && <RestartNote restart={state.restart} />}
    {'failed' in state && (
      <Text size="sm" c="red">
        {state.failed}
      </Text>
    )}
  </>
);

/** Button that runs `cedarloom update` through the app server, shows its output or refusal, and refreshes views on success;
 *  when the app restarts at the updated version, it waits for it and reloads the page. */
const CliUpdateButton = ({ client }: { client: Api }): ReactNode => {
  const queries = useQueryClient();
  const [state, setState] = useState<UpdateState>('idle');
  const run = async (): Promise<void> => {
    setState('running');
    try {
      const answer = await client.POST('/api/cli/update');
      if (answer.response.ok && answer.data !== undefined) {
        const { output, restart } = answer.data;
        if (restart === null) {
          setState({ output });
          await queries.invalidateQueries();
          return;
        }
        setState({ output, restart });
        if (restart.kind === 'restarting' && !(await reconnected(client, restart))) {
          setState({ failed: text('ui.cli.restart-failed', { step: restart.step }) });
        }
        return;
      }
      const parsed = Refusal.safeParse(answer.error);
      setState({ failed: parsed.success ? text(parsed.data.code, parsed.data.params) : text('ui.unreachable') });
    } catch {
      setState({ failed: text('ui.unreachable') });
    }
  };
  return (
    <Stack gap="xs" align="flex-start">
      <Button
        size="xs"
        variant="default"
        loading={state === 'running'}
        disabled={typeof state === 'object' && 'restart' in state}
        onClick={() => void run()}
      >
        {text('ui.cli.update')}
      </Button>
      {typeof state === 'object' && <UpdateResult state={state} />}
    </Stack>
  );
};

/** The action for a version mismatch or parse-shape refusal: an update button or an issue report link. */
export const RefusalAction = ({ refusal }: { refusal: Refusal }): ReactNode => {
  const client = useOptionalClient();
  const kind = refusalActionKind(refusal);
  if (kind === 'update') return client === null ? null : <CliUpdateButton client={client} />;
  if (kind === 'report') {
    return (
      <Anchor href={APP_ISSUES_URL} target="_blank" rel="noreferrer">
        {text('ui.cli.report')}
      </Anchor>
    );
  }
  return null;
};
