import { ApplyRefusal, type Finding, Refusal } from '@cedarloom/core';
import { Button, Stack, Text, Title } from '@mantine/core';
import { useQueryClient } from '@tanstack/react-query';
import { type ReactNode, useEffect, useState } from 'react';
import type { Api } from './api.ts';
import { WithFindings } from './findings.tsx';
import { Listing } from './listing.tsx';
import { changesKey, cloneQuery } from './changes-scope.ts';
import { Failed, focused, Load } from './load.tsx';
import { text } from './message.ts';

type Applied = { change: string; findings: Finding[] } | { refusal: ApplyRefusal | null };
type Settled = { findings: Finding[] } | { refusal: Refusal | null };

const Answered = ({ applied }: { applied: Applied }): ReactNode => {
  if ('change' in applied) {
    return (
      <WithFindings findings={applied.findings}>
        {/* The answer replaces the button that asked for it, so it takes the focus. */}
        <Text tabIndex={-1} ref={focused}>
          {text('ui.undo.done', { change: applied.change })}
        </Text>
      </WithFindings>
    );
  }
  const { refusal } = applied;
  if (refusal === null) return <Failed message={text('ui.unreachable')} focus />;
  const message = text(refusal.code, refusal.params);
  // A change that recorded the undo before it stopped may have changed files with its earlier steps.
  const recorded = refusal.change === undefined ? '' : ` ${text('ui.undo.recorded', { change: refusal.change })}`;
  return <Failed message={`${message}${recorded}`} focus />;
};

// What the recovery of the interrupted changes found, above the undo it planned again; it takes the focus from its button.
const SettleAnswer = ({ settled }: { settled: Settled }): ReactNode => {
  if ('findings' in settled) {
    return (
      <WithFindings findings={settled.findings}>
        <Text tabIndex={-1} ref={focused}>
          {text('ui.undo.settled')}
        </Text>
      </WithFindings>
    );
  }
  const { refusal } = settled;
  return <Failed message={refusal === null ? text('ui.unreachable') : text(refusal.code, refusal.params)} focus />;
};

// The undo's plan, or the refusals that stop it, with a button that applies the plan, or one that settles first.
const Preview = ({
  client,
  id,
  clone,
  sending,
  send,
  settle,
}: {
  client: Api;
  id: string;
  clone: string | undefined;
  sending: boolean;
  send: (planHash: string) => void;
  settle: () => void;
}): ReactNode => (
  <Load
    queryKey={changesKey(clone, id, 'undo')}
    request={() => client.GET('/api/changes/{id}/undo', { params: { path: { id }, query: cloneQuery(clone) } })}
  >
    {({ plan, refusals, findings }) => (
      <WithFindings findings={findings}>
        {refusals.map((refusal) => (
          <Text key={refusal.code}>{text(refusal.code, refusal.params)}</Text>
        ))}
        {refusals.some(({ code }) => code === 'undo.unsettled') && (
          <Button variant="light" onClick={settle} loading={sending}>
            {text('ui.undo.settle')}
          </Button>
        )}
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

// Settle: the recovery of the interrupted changes, its answer, and the preview of `id` loaded again once it answered.
const useSettle = (client: Api, id: string, clone: string | undefined) => {
  const queries = useQueryClient();
  const [settled, setSettled] = useState<Settled | 'sending' | null>(null);
  const settle = async (): Promise<void> => {
    setSettled('sending');
    try {
      const { data, error } = await client.POST('/api/changes/settle', { params: { query: cloneQuery(clone) } });
      const refusal = Refusal.safeParse(error);
      setSettled(data ?? { refusal: refusal.success ? refusal.data : null });
    } catch (error) {
      setSettled({ refusal: null });
      throw error;
    } finally {
      void queries.resetQueries({ queryKey: changesKey(clone, id, 'undo'), exact: true });
    }
  };
  return { settled, settle };
};

/**
 * The undo of a change: its plan from a preview that changes nothing, then the apply of that plan by its hash. While an
 * interrupted change stops the plan, Settle recovers it, shows what it found and loads the preview again.
 */
export const Undo = ({ client, id, clone }: { client: Api; id: string; clone: string | undefined }): ReactNode => {
  const [applied, setApplied] = useState<Applied | 'sending' | null>(null);
  const queries = useQueryClient();
  const { settled, settle } = useSettle(client, id, clone);
  // A plan to apply never shows from the cache: each opening of the change reads it anew.
  useEffect(
    () => () => queries.removeQueries({ queryKey: changesKey(clone, id, 'undo'), exact: true }),
    [queries, id, clone],
  );
  const send = async (planHash: string): Promise<void> => {
    setApplied('sending');
    try {
      const { data, error } = await client.POST('/api/changes/{id}/undo', {
        params: { path: { id }, query: cloneQuery(clone) },
        body: { planHash },
      });
      if (data !== undefined) {
        // The undo records a change and marks this one undone.
        void queries.invalidateQueries({ queryKey: changesKey(clone), exact: true });
        void queries.invalidateQueries({ queryKey: changesKey(clone, id), exact: true });
        setApplied({ change: data.change.id, findings: data.findings });
        return;
      }
      // A failed step's 500 names the change it recorded, as a refusal does; any other answer is not the server's own.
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
        <>
          {settled !== null && settled !== 'sending' && <SettleAnswer settled={settled} />}
          <Preview
            client={client}
            id={id}
            clone={clone}
            sending={applied === 'sending' || settled === 'sending'}
            send={(planHash) => void send(planHash)}
            settle={() => void settle()}
          />
        </>
      )}
    </Stack>
  );
};
