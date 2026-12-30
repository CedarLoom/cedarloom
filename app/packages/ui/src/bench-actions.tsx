import './bench.css';
import type { BenchRunSummary } from '@cedarloom/core';
import { Button, Group, Modal, Stack, Text } from '@mantine/core';
import { useQueryClient } from '@tanstack/react-query';
import { type ReactNode, useState } from 'react';
import type { Api } from './api.ts';
import { SaveRun } from './bench-save.tsx';
import { Failed } from './load.tsx';
import { text } from './message.ts';
import { accepted, useRequest } from './request.ts';
import { costText, durationText, tokensText } from './task-format.ts';

type Kind = 'stop' | 'again' | 'rescore';

const sendTo = async (client: Api, { run, repo }: BenchRunSummary, kind: Kind): Promise<Kind> => {
  const path = { path: { run } };
  const body = { repo: repo ?? '' };
  if (kind === 'stop') accepted(await client.POST('/api/bench/runs/{run}/stop', { params: path }));
  else if (kind === 'again') accepted(await client.POST('/api/bench/runs/{run}/again', { params: path, body }));
  else accepted(await client.POST('/api/bench/runs/{run}/rescore', { params: path, body }));
  return kind;
};

// Asks before an action, in a dialog so the page below stays as it is; a refused one says why there.
const Ask = ({
  run,
  kind,
  sending,
  failed,
  close,
  confirm,
}: {
  run: BenchRunSummary;
  kind: Kind;
  sending: boolean;
  failed: string | null;
  close: () => void;
  confirm: () => void;
}): ReactNode => (
  <Stack>
    <Text>
      {text('ui.bench.action.ask', {
        kind,
        tries: run.planned ?? run.tries,
        done: run.tries,
        tokens: tokensText(run.tokens),
        cost: costText(run.usd),
        time: durationText(run.ms),
      })}
    </Text>
    {failed !== null && <Failed message={failed} focus />}
    <Group justify="flex-end" gap="xs">
      <Button variant="default" disabled={sending} onClick={close}>
        {text('ui.feature.cancel')}
      </Button>
      <Button {...(kind === 'stop' ? { color: 'red' } : {})} loading={sending} onClick={confirm}>
        {text('ui.bench.action', { kind })}
      </Button>
    </Group>
  </Stack>
);

const Buttons = ({ run, ask }: { run: BenchRunSummary; ask: (kind: Kind) => void }): ReactNode => {
  const kinds: Kind[] = run.state === 'running' ? ['stop'] : ['again', 'rescore'];
  return (
    <Group gap="xs">
      {kinds.map((kind) => (
        <Button
          // Stop and what takes its place share a key, so the focus stays when the run ends.
          key={kind === 'rescore' ? 'second' : 'first'}
          size="xs"
          variant="default"
          // A run outside a GitHub repository names no clone to run in.
          disabled={kind !== 'stop' && run.repo === null}
          onClick={() => ask(kind)}
        >
          {text('ui.bench.action', { kind })}
        </Button>
      ))}
    </Group>
  );
};

/**
 * What can be done with a run: stop one that runs; save an ended one as a file, run it again or score it again. All but the save ask
 * first in a dialog, as each spends usage or ends work, and say what they did in a line that keeps its place.
 */
export const RunActions = ({ client, run }: { client: Api; run: BenchRunSummary }): ReactNode => {
  const queries = useQueryClient();
  const [asked, setAsked] = useState<Kind | null>(null);
  const request = useRequest((kind: Kind) => sendTo(client, run, kind));
  const close = (): void => {
    if (!request.sending) setAsked(null);
  };
  const confirm = async (kind: Kind): Promise<void> => {
    if (await request.send(kind)) setAsked(null);
    await queries.invalidateQueries({ queryKey: ['bench'] });
  };
  return (
    // As wide as its three buttons, so the end of a run, which swaps one for two, moves nothing beside it.
    <Stack gap={4} align="flex-end" miw={{ base: 0, sm: '19rem' }} className="bench-actions">
      <Group gap="xs">
        <SaveRun client={client} run={run} />
        <Buttons
          run={run}
          ask={(kind) => {
            request.reset();
            setAsked(kind);
          }}
        />
      </Group>
      <Text size="sm" c="dimmed" mih="1.5rem" aria-live="polite">
        {request.data !== undefined &&
          (request.data !== 'stop' || run.state === 'running') &&
          text('ui.bench.action.done', { kind: request.data })}
      </Text>
      <Modal
        opened={asked !== null}
        onClose={close}
        title={text('ui.bench.action', { kind: asked ?? 'stop' })}
        closeButtonProps={{ 'aria-label': text('ui.feature.cancel') }}
      >
        {asked !== null && (
          <Ask
            run={run}
            kind={asked}
            sending={request.sending}
            failed={request.error}
            close={close}
            confirm={() => void confirm(asked)}
          />
        )}
      </Modal>
    </Stack>
  );
};
