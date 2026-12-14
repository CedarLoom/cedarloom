import { ChoiceLevel, ChoiceQuery, ChoiceRisk } from '@cedarloom/core';
import { Anchor, Box, Group, Stack } from '@mantine/core';
import { useNavigate, useSearch } from '@tanstack/react-router';
import type { ReactNode } from 'react';
import type { Api } from './api.ts';
import { StatusBadge } from './badge.tsx';
import { Choice } from './choice.tsx';
import { type ChoiceMade, keptChoices } from './choices-kept.ts';
import { Listing } from './listing.tsx';
import { Shown, useAnswer } from './load.tsx';
import { text } from './message.ts';
import type { ScopeSearch } from './repo-filter.ts';
import { Scoped } from './repo-scope.tsx';
import { ItemLink } from './starts.tsx';
import type { ChoicesSearch } from './view-search.ts';
import { When } from './when.tsx';

const WINDOWS = ChoiceQuery.shape.since.options;
const ALL = 'all';

// The watcher takes defaults while the view shows; a minute keeps it current.
const REFRESH_MS = 60_000;

/** The defaults taken in a window, asked again every minute; Home's last day shares the 24-hour answer. */
export const useChoices = (client: Api, since: ChoiceQuery['since']) =>
  useAnswer(['choices', { since }], () => client.GET('/api/choices', { params: { query: { since } } }), REFRESH_MS);

const Rows = ({ choices }: { choices: readonly ChoiceMade[] }): ReactNode => (
  <Listing
    columns={['time', 'task', 'level', 'risk', 'choice', 'reason', 'link']}
    empty={text('ui.choices.none')}
    rows={choices.map(({ at, task, ask, risk, choice, reason, url }, index) => [
      `${at} ${task} ${String(index)}`,
      <Box component="span" style={{ whiteSpace: 'nowrap' }}>
        <When time={at} />
      </Box>,
      <ItemLink item={task} />,
      <StatusBadge kind="ask" status={ask}>
        {text('ui.choices.level', { level: ask })}
      </StatusBadge>,
      <StatusBadge kind="risk" status={risk}>
        {text('ui.choices.risk', { risk })}
      </StatusBadge>,
      choice,
      reason,
      url === null ? null : <Anchor href={url}>{text('ui.choices.link')}</Anchor>,
    ])}
  />
);

// The window, risk and level the view keeps, each changed in the address.
const Filters = ({
  since,
  risk,
  level,
  choose,
}: {
  since: ChoiceQuery['since'];
  risk: ChoiceRisk | undefined;
  level: ChoiceLevel | undefined;
  choose: (next: ChoicesSearch) => void;
}): ReactNode => (
  <Group align="flex-end">
    <Choice
      name={text('ui.choices.filter', { filter: 'since' })}
      value={since}
      values={WINDOWS}
      label={(value) => text('ui.choices.since', { since: value })}
      choose={(value) => choose({ since: value })}
    />
    <Choice
      name={text('ui.choices.filter', { filter: 'risk' })}
      value={risk ?? ALL}
      values={[ALL, ...ChoiceRisk.options]}
      label={(value) => text('ui.choices.risk', { risk: value })}
      choose={(value) => choose({ risk: value === ALL ? undefined : value })}
    />
    <Choice
      name={text('ui.choices.filter', { filter: 'level' })}
      value={level ?? ALL}
      values={[ALL, ...ChoiceLevel.options]}
      label={(value) => text('ui.choices.level', { level: value })}
      choose={(value) => choose({ level: value === ALL ? undefined : value })}
    />
  </Group>
);

/**
 * The defaults CedarLoom took in place of asking the owner, from `cedarloom choices --json`, newest first: those of the
 * window, risk and level the address names and of the repositories the filter keeps.
 */
export const ChoicesView = ({ client }: { client: Api }): ReactNode => {
  const { since = '7d', risk, level } = useSearch({ from: '/choices' });
  const navigate = useNavigate();
  const choose = (next: ChoicesSearch): void =>
    void navigate({
      to: '/choices',
      search: (prev: ScopeSearch & ChoicesSearch) => ({ ...prev, ...next }),
      replace: true,
    });
  return (
    <Stack gap="xl">
      <Filters since={since} risk={risk} level={level} choose={choose} />
      <Shown {...useChoices(client, since)}>
        {({ choices }) => (
          <Scoped refs={choices.map(({ task }) => task)}>
            {(keep) => <Rows choices={keptChoices(choices, { risk, level }, keep)} />}
          </Scoped>
        )}
      </Shown>
    </Stack>
  );
};
