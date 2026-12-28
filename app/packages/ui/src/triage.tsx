import { Anchor, Group, Stack, Text } from '@mantine/core';
import type { ReactNode } from 'react';
import type { Api } from './api.ts';
import { Listing } from './listing.tsx';
import { Load, Shown } from './load.tsx';
import { text } from './message.ts';
import { NoProject } from './no-project.tsx';
import type { components } from './openapi.d.ts';
import { Scoped } from './repo-scope.tsx';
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

/** A repository's last triage: when it ran, then each ticket with its result and why. */
const TriageOf = ({ repo, last }: { repo: string; last: Last | null }): ReactNode => (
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
export const TriageView = ({ client, watched }: { client: Api; watched: WatchedRepos }): ReactNode => (
  <Shown {...watched}>
    {({ repos }) =>
      repos.length === 0 ? (
        <NoProject link />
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
                    {({ last }) => <TriageOf repo={repo} last={last} />}
                  </Load>
                ))}
            </Stack>
          )}
        </Scoped>
      )
    }
  </Shown>
);
