import { ApplyRefusal, type Finding } from '@cedarloom/core';
import { Button, Stack, Text, Title } from '@mantine/core';
import { type ReactNode, useState } from 'react';
import type { Api } from './api.ts';
import { WithFindings } from './findings.tsx';
import { Listing } from './listing.tsx';
import { Failed, Load } from './load.tsx';
import { text } from './message.ts';

type Applied = { run: string; findings: Finding[] } | { refusal: ApplyRefusal | null };

// The answer replaces the button that asked for it, so it takes the focus.
const focused = (node: HTMLElement | null): void => node?.focus();

const Answered = ({ applied }: { applied: Applied }): ReactNode => {
  if ('run' in applied) {
    return (
      <WithFindings findings={applied.findings}>
        <Text tabIndex={-1} ref={focused}>
          {text('ui.undo.done', { run: applied.run })}
        </Text>
      </WithFindings>
    );
  }
  const { refusal } = applied;
  if (refusal === null) return <Failed message={text('ui.unreachable')} focus />;
  const message = text(refusal.code, refusal.params);
  // A run that recorded the undo before it stopped may have changed files with its earlier steps.
  const recorded = refusal.run === undefined ? '' : ` ${text('ui.undo.recorded', { run: refusal.run })}`;
  return <Failed message={`${message}${recorded}`} focus />;
};

// The undo's plan, or the refusals that stop it, with a button that applies the plan.
const Preview = ({
  client,
  id,
  sending,
  send,
}: {
  client: Api;
  id: string;
  sending: boolean;
  send: (planHash: string) => void;
}): ReactNode => (
  <Load request={() => client.GET('/api/runs/{id}/undo', { params: { path: { id } } })}>
    {({ plan, refusals, findings }) => (
      <WithFindings findings={findings}>
        {refusals.map((refusal) => (
          <Text key={refusal.code}>{text(refusal.code, refusal.params)}</Text>
        ))}
        {plan !== null && (
          <>
            <Listing
              columns={['operation', 'path']}
              rows={plan.operations.map(({ kind, path }, index) => [
                String(index),
                text('ui.operation.kind', { kind }),
                path,
              ])}
              empty={text('ui.undo.nothing')}
            />
            <Button onClick={() => send(plan.planHash)} loading={sending}>
              {text('ui.undo.apply')}
            </Button>
          </>
        )}
      </WithFindings>
    )}
  </Load>
);

/** The undo of a run: its plan from a preview that changes nothing, then the apply of that plan by its hash. */
export const Undo = ({ client, id }: { client: Api; id: string }): ReactNode => {
  const [applied, setApplied] = useState<Applied | 'sending' | null>(null);
  const send = async (planHash: string): Promise<void> => {
    setApplied('sending');
    try {
      const { data, error } = await client.POST('/api/runs/{id}/undo', {
        params: { path: { id } },
        body: { planHash },
      });
      if (data !== undefined) {
        setApplied({ run: data.run.id, findings: data.findings });
        return;
      }
      // A failed step's 500 names the run it recorded, as a refusal does; any other answer is not the server's own.
      const refusal = ApplyRefusal.safeParse(error);
      setApplied({ refusal: refusal.success ? refusal.data : null });
    } catch (error) {
      setApplied({ refusal: null });
      throw error;
    }
  };
  return (
    <Stack align="flex-start">
      <Title order={3}>{text('ui.undo')}</Title>
      {applied !== null && applied !== 'sending' ? (
        <Answered applied={applied} />
      ) : (
        <Preview client={client} id={id} sending={applied === 'sending'} send={(planHash) => void send(planHash)} />
      )}
    </Stack>
  );
};
