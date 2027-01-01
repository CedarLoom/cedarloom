import './idea-form.css';
import { Group, NativeSelect, Stack, Text, Textarea } from '@mantine/core';
import { MAX_IDEA, Refusal } from '@cedarloom/core';
import { useQueryClient } from '@tanstack/react-query';
import { type ReactNode, useState } from 'react';
import type { Api } from './api.ts';
import { useReadOnly } from './client-context.ts';
import { dataOf } from './load.tsx';
import { LockedButton } from './locked-button.tsx';
import { text } from './message.ts';
import type { components } from './openapi.d.ts';
import { PageLink } from './page-link.tsx';
import { useScopedRepo } from './repo-scope.tsx';
import { accepted, Refused, useRequest } from './request.ts';
import type { WatchedRepos } from './watched-repos.ts';

type Idea = components['schemas']['TicketIdeaInput'];

// The refusals of a command that was stopped, or whose end the server could not tell: it may have filed the ticket.
const UNSURE = new Set<string>(['api.internal', 'command.stopped']);

// Files the idea and gives what the command printed. Where no answer says whether it did, it refuses with what to check first.
const file = async (client: Api, body: Idea): Promise<string> => {
  const answer = await client.POST('/api/tickets/idea', { body }).catch((cause: unknown) => {
    throw new Refused(text('ui.idea.lost'), { cause });
  });
  const refusal = Refusal.safeParse(answer.error);
  if (answer.data === undefined && (!refusal.success || UNSURE.has(refusal.data.code))) {
    throw new Refused(text('ui.idea.lost'));
  }
  return accepted(answer).output;
};

// Sends an idea, then reads the list anew, also after a refusal: a lost answer or a label that failed may leave a ticket.
const useFiling = (client: Api) => {
  const queries = useQueryClient();
  return useRequest((body: Idea) =>
    file(client, body).finally(() => void queries.invalidateQueries({ queryKey: ['tickets'] })),
  );
};

// What the command printed: the ticket's link on the first line, then what came of the planning.
const Filed = ({ output }: { output: string }): ReactNode => {
  const [link = '', ...rest] = output.trim().split('\n');
  return (
    <>
      {text('ui.idea.filed')}{' '}
      <PageLink href={/^https?:\/\//.test(link) ? link : null} target="_blank" rel="noreferrer">
        {link}
      </PageLink>{' '}
      {rest.join(' ')}
    </>
  );
};

// What came of the last idea, in a box of one height, which a long refusal scrolls, so it moves nothing.
const Result = ({ output, failed }: { output: string | undefined; failed: string | null }): ReactNode => (
  <div
    className="result-line idea-result"
    role="status"
    tabIndex={output === undefined && failed === null ? undefined : 0}
  >
    {failed !== null && (
      <Text size="sm" c="var(--cl-danger-text)">
        {failed}
      </Text>
    )}
    {output !== undefined && (
      <Text size="sm">
        <Filed output={output} />
      </Text>
    )}
  </div>
);

/**
 * Files an idea as a ticket of a watched project with `cedarloom issue new --idea`, planned or as it is, and says beside the
 * buttons what came of it. Only a filed text leaves its field. Nothing where the app only reads.
 */
export const IdeaForm = ({ client, watched }: { client: Api; watched: WatchedRepos }): ReactNode => {
  const scoped = useScopedRepo();
  const readOnly = useReadOnly();
  const [picked, setPicked] = useState('');
  const [idea, setIdea] = useState('');
  const filing = useFiling(client);
  if (readOnly) return null;
  const repos = (dataOf(watched.answered)?.repos ?? []).map(({ repo }) => repo);
  // Never a guess among several: the project decides who can read the text.
  const only = repos.length === 1 ? repos[0] : undefined;
  const repo = [picked, scoped, only].find((name) => name !== undefined && repos.includes(name)) ?? '';
  const send = async (plan: boolean): Promise<void> => {
    if (await filing.send({ repo, text: idea, plan })) setIdea('');
  };
  return (
    <Stack gap="sm">
      <Textarea
        label={text('ui.idea.text')}
        description={text('ui.idea.about')}
        rows={3}
        maxLength={MAX_IDEA}
        value={idea}
        readOnly={filing.sending}
        onChange={({ currentTarget }) => setIdea(currentTarget.value)}
      />
      <Group gap="sm" align="flex-end">
        <NativeSelect
          label={text('ui.column', { column: 'repo' })}
          disabled={filing.sending}
          value={repo}
          data={[{ value: '', label: text('ui.idea.pick') }, ...repos]}
          onChange={({ currentTarget }) => setPicked(currentTarget.value)}
        />
        {[true, false].map((plan) => (
          <LockedButton
            key={String(plan)}
            label={text('ui.idea.action', { plan: String(plan) })}
            name={undefined}
            off={filing.sending || repo === '' || idea.trim() === ''}
            act={() => void send(plan)}
          />
        ))}
        <Result output={filing.data} failed={filing.error} />
      </Group>
    </Stack>
  );
};
