import { APP_ISSUES_URL, APP_RELEASES_URL, Refusal } from '@cedarloom/core';
import { Anchor, Button, Code, Stack, Text } from '@mantine/core';
import { useQueryClient } from '@tanstack/react-query';
import { type ReactNode, useState } from 'react';
import type { Api } from './api.ts';
import { useOptionalClient } from './client-context.ts';
import { text } from './message.ts';

const refusalActionKind = (refusal: Refusal): 'update-cli' | 'releases' | 'report' | null => {
  if (refusal.code === 'cli.too-old') return 'update-cli';
  if (refusal.code === 'app.too-old') return 'releases';
  if (refusal.code === 'command.shape') return 'report';
  return null;
};

type UpdateState = 'idle' | 'running' | { output: string } | { failed: string };

/** Button that runs `cedarloom update` through the app server, shows its output or refusal, and refreshes views on success. */
const CliUpdateButton = ({ client }: { client: Api }): ReactNode => {
  const queries = useQueryClient();
  const [state, setState] = useState<UpdateState>('idle');
  const run = async (): Promise<void> => {
    setState('running');
    try {
      const answer = await client.POST('/api/cli/update');
      if (answer.response.ok && answer.data !== undefined) {
        setState({ output: answer.data.output });
        await queries.invalidateQueries();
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
      <Button size="xs" variant="default" loading={state === 'running'} onClick={() => void run()}>
        {text('ui.cli.update')}
      </Button>
      {typeof state === 'object' && 'output' in state && state.output.trim() !== '' && (
        <Code block style={{ whiteSpace: 'pre-wrap' }}>
          {state.output}
        </Code>
      )}
      {typeof state === 'object' && 'failed' in state && (
        <Text size="sm" c="red">
          {state.failed}
        </Text>
      )}
    </Stack>
  );
};

/** The action for a CLI compatibility or parse-shape refusal: an update button, release link or issue report link. */
export const RefusalAction = ({ refusal }: { refusal: Refusal }): ReactNode => {
  const client = useOptionalClient();
  const kind = refusalActionKind(refusal);
  if (kind === 'update-cli') return client === null ? null : <CliUpdateButton client={client} />;
  if (kind === 'releases') {
    return (
      <Anchor href={APP_RELEASES_URL} target="_blank" rel="noreferrer">
        {text('ui.cli.releases')}
      </Anchor>
    );
  }
  if (kind === 'report') {
    return (
      <Anchor href={APP_ISSUES_URL} target="_blank" rel="noreferrer">
        {text('ui.cli.report')}
      </Anchor>
    );
  }
  return null;
};
