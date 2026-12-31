import { Anchor, Group, Stack, Text } from '@mantine/core';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { type ReactNode, useEffect, useRef, useState } from 'react';
import { SentAnswer } from './action.tsx';
import type { Api } from './api.ts';
import { useReadOnly } from './client-context.ts';
import { Ask, type Step } from './kaizen-run.tsx';
import { Listing } from './listing.tsx';
import { focused, Load, refusalText, Shown } from './load.tsx';
import { text } from './message.ts';
import { NoProject } from './no-project.tsx';
import type { components } from './openapi.d.ts';
import { Scoped } from './repo-scope.tsx';
import { accepted, useRequest } from './request.ts';
import { Section } from './section.tsx';
import type { WatchedRepos } from './watched-repos.ts';
import { When } from './when.tsx';

type Last = NonNullable<components['schemas']['TriageRead']['last']>;
type Ticket = Last['tickets'][number];

// What came of a ticket: the labels set, that its text is too thin, or that it got no triage; and why.
const resultOf = ({ labels, missing, problem }: Ticket): string => {
  if (problem !== null) return text('ui.triage.result', { result: 'none' });
  if (missing.length > 0) return text('ui.triage.result', { result: 'thin' });
  return labels.length > 0 ? labels.join(', ') : text('ui.triage.result', { result: 'complete' });
};
const whyOf = ({ reason, value, missing, problem }: Ticket): string =>
  problem ?? (missing.length > 0 ? missing : [reason, value].filter((why) => why !== null)).join(' ');

// How often a page reads a run that still goes.
const READ_MS = 1000;

/** Starts a repository's triage after a yes and shows it while it goes, also after a reload. */
const RunTriage = ({ client, repo }: { client: Api; repo: string }): ReactNode => {
  const queries = useQueryClient();
  const queryKey = ['triage-run', repo];
  const state = useQuery({
    queryKey,
    queryFn: async () => accepted(await client.GET('/api/triage-run', { params: { query: { repo } } })),
    refetchInterval: ({ state: { data } }) => (data?.running === true ? READ_MS : false),
  }).data;
  const request = useRequest(async () => {
    const answer = accepted(await client.POST('/api/triage-run', { body: { repo } }));
    // A read that started before the request answered the run as it was before it.
    await queries.cancelQueries({ queryKey });
    queries.setQueryData(queryKey, answer);
  });
  const [step, setStep] = useState<Step>('closed');
  const running = state?.running === true;
  // The rounds that ended are recorded, also of a run that failed.
  const went = useRef(false);
  useEffect(() => {
    if (went.current && !running) void queries.invalidateQueries({ queryKey: ['triage', { repo }] });
    went.current = running;
  }, [queries, repo, running]);
  return (
    <Stack gap="xs" align="flex-start">
      {running ? (
        <Text size="sm" role="status" tabIndex={-1} ref={step === 'started' ? focused : undefined}>
          {text('ui.triage.running')}
        </Text>
      ) : (
        <Ask
          label={text('ui.triage.run')}
          question={text('ui.triage.question', { repo })}
          disabled={state === undefined}
          sending={request.sending}
          step={step}
          setStep={setStep}
          confirm={() => void request.send().then((sent) => setStep(sent ? 'started' : 'closed'))}
        />
      )}
      <SentAnswer failed={request.error} />
      {state?.refusal !== undefined && (
        <>
          <SentAnswer failed={refusalText(state.refusal)} />
          <Text size="sm">{text('ui.triage.again')}</Text>
        </>
      )}
    </Stack>
  );
};

/** A repository's last triage: when it ran, then each ticket with its result and why. */
const TriageOf = ({ repo, last, run }: { repo: string; last: Last | null; run: ReactNode }): ReactNode => (
  <Section
    title={repo}
    aside={
      last === null ? undefined : (
        <Group gap={4}>
          <Text size="sm" c="dimmed">
            {text('ui.triage.ran', { by: last.run === null ? 'hand' : 'trigger' })}
          </Text>
          <When time={last.at} />
        </Group>
      )
    }
  >
    {run}
    <Listing
      columns={['task', 'title', 'outcome', 'reason']}
      empty={text('ui.triage.empty', { ran: last === null ? 'no' : 'yes' })}
      rows={(last?.tickets ?? []).map((ticket) => {
        const name = `${ticket.repo}#${String(ticket.number)}`;
        return [name, <Anchor href={ticket.url}>{name}</Anchor>, ticket.title, resultOf(ticket), whyOf(ticket)];
      })}
    />
  </Section>
);

/** The last triage of each watched repository the filter keeps, from `cedarloom triage <owner/repo> --last --json`. */
export const TriageView = ({ client, watched }: { client: Api; watched: WatchedRepos }): ReactNode => {
  const readOnly = useReadOnly();
  return (
    <Shown {...watched}>
      {({ repos }) =>
        repos.length === 0 ? (
          <NoProject />
        ) : (
          <Scoped refs={repos.map(({ repo }) => repo)}>
            {(keep) => (
              <Stack gap="xl">
                {repos
                  .filter(({ repo }) => keep(repo))
                  .map(({ repo }) => (
                    <Load
                      key={repo}
                      queryKey={['triage', { repo }]}
                      request={() => client.GET('/api/triage', { params: { query: { repo } } })}
                    >
                      {({ last }) => (
                        <TriageOf
                          repo={repo}
                          last={last}
                          run={readOnly ? null : <RunTriage client={client} repo={repo} />}
                        />
                      )}
                    </Load>
                  ))}
              </Stack>
            )}
          </Scoped>
        )
      }
    </Shown>
  );
};
