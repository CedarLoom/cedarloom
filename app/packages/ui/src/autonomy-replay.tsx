import './autonomy-replay.css';
import { actionTitle } from '@cedarloom/core';
import { Anchor, Stack, Text, Title } from '@mantine/core';
import { useQuery } from '@tanstack/react-query';
import { type ReactNode, useId } from 'react';
import type { Api } from './api.ts';
import { type Asked, answeredOf, dataOf, received, Shown } from './load.tsx';
import { text } from './message.ts';
import type { components } from './openapi.d.ts';
import { When } from './when.tsx';

type Replayed = components['schemas']['ChoicesReplayed'];
interface Query {
  as: string;
  repo?: string;
}

const answerText = (answer: string): string => text('ui.autonomy.answer', { answer });

// The replay of `query`, none without one. One that is read again shows as not there yet: the answer before it may be of other settings.
const useReplay = (client: Api, query: Query | null): Asked<Replayed> => {
  const read = useQuery({
    queryKey: ['replay', query],
    enabled: query !== null,
    ...(query !== null && {
      queryFn: async () => received(await client.GET('/api/choices/as', { params: { query } })),
    }),
    refetchOnWindowFocus: ({ state }) => state.isInvalidated,
  });
  return { answered: read.isFetching ? null : answeredOf(read), again: () => void read.refetch() };
};

// A decision the level would answer otherwise: when, what and at which risk, both answers, and the way to its page.
const Changed = ({
  made: { at, task, url, reason, action, risk, answer, would },
}: {
  made: Replayed['changed'][number];
}): ReactNode => (
  <li>
    <Text size="sm">
      {text('ui.autonomy.replay.changed', {
        action: actionTitle(action),
        risk: text('ui.agents.risk', { risk }),
        would: answerText(would),
        answer: answerText(answer),
      })}
    </Text>
    <Text size="xs" c="dimmed">
      {url === null ? task : <Anchor href={url}>{task}</Anchor>} · <When time={at} /> · {reason}
    </Text>
  </li>
);

// What there is to say: no record, none that can be compared, no difference, or some.
const foundIn = ({ changed, same, notReplayable }: Replayed): 'none' | 'unknown' | 'same' | 'changed' => {
  if (changed.length > 0) return 'changed';
  if (same > 0) return 'same';
  return notReplayable > 0 ? 'unknown' : 'none';
};

const foundText = (read: Replayed): string => {
  const { as, changed, same, notReplayable } = read;
  const of = (answer: string): number => changed.filter(({ would }) => would === answer).length;
  const result = text('ui.autonomy.replay.result', {
    found: foundIn(read),
    level: text('ui.autonomy.level', { level: as }),
    changed: changed.length,
    replayed: changed.length + same,
    ask: of('ask'),
    notify: of('notify'),
    allow: of('allow'),
  });
  return notReplayable === 0 ? result : `${result} ${text('ui.autonomy.replay.unknown', { count: notReplayable })}`;
};

const saidOf = (query: Query | null, { answered }: Asked<Replayed>): string => {
  if (query === null) return text('ui.autonomy.replay.hint');
  if (answered === null) return text('ui.loading');
  const replayed = dataOf(answered);
  return replayed === null ? '' : foundText(replayed);
};

/**
 * "What would have happened?": the recorded decisions of the last 30 days that would be answered otherwise today with
 * `level` in place of the user config's own, or of that of `repo`. Without a level it says how to get there, in the same
 * place and height.
 */
export const AutonomyReplay = ({
  client,
  level,
  repo,
}: {
  client: Api;
  level: string | null;
  repo?: string;
}): ReactNode => {
  const id = useId();
  const query = level === null ? null : { as: level, ...(repo !== undefined && { repo }) };
  const read = useReplay(client, query);
  return (
    // It scrolls, so the keyboard has to reach it.
    <section className="autonomy-replay" aria-labelledby={id} tabIndex={0}>
      <Stack gap="xs">
        <Title order={3} size="h5" id={id}>
          {text('ui.autonomy.replay')}
        </Title>
        {/* Always there, so a screen reader hears each new text. */}
        <Text size="sm" aria-live="polite">
          {saidOf(query, read)}
        </Text>
        {query !== null && (
          <Shown {...read} pending={null}>
            {({ changed }) => (
              <>
                {changed.length > 0 && (
                  <ul>
                    {changed.map((made, index) => (
                      <Changed key={`${made.at} ${made.task} ${made.action} ${String(index)}`} made={made} />
                    ))}
                  </ul>
                )}
                <Text size="xs" c="dimmed">
                  {text('ui.autonomy.replay.about', { place: repo === undefined ? 'all' : 'project' })}
                </Text>
              </>
            )}
          </Shown>
        )}
      </Stack>
    </section>
  );
};
