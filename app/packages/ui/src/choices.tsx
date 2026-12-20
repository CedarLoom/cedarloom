import { type AttentionMarks, ChoiceLevel, ChoiceQuery, ChoiceRisk, choiceEntry } from '@cedarloom/core';
import { Anchor, Box, Group, Stack } from '@mantine/core';
import { useNavigate, useSearch } from '@tanstack/react-router';
import type { ReactNode } from 'react';
import type { Api } from './api.ts';
import {
  MarkButtons,
  MarkedList,
  type Marks,
  PickBox,
  type Picked,
  useEntryMarks,
  WithMarks,
} from './attention-marks.tsx';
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

// Each choice with its pick and marks; one approved leaves the list until Show resolved asks for it.
const Rows = ({ choices, marks }: { choices: readonly ChoiceMade[]; marks: Marks<ChoiceMade> }): ReactNode => (
  <MarkedList marks={marks} items={choices} approves>
    {(shown, picked) => (
      <Listing
        columns={['pick', 'time', 'task', 'level', 'risk', 'choice', 'reason', 'link', 'action']}
        empty={text('ui.choices.none')}
        rows={shown.map((made) => rowOf(made, marks, picked))}
      />
    )}
  </MarkedList>
);

// A choice as a row: its pick, time, task, level, risk, choice, reason, comment and marks.
const rowOf = (made: ChoiceMade, marks: Marks<ChoiceMade>, picked: Picked) => {
  const { at, task, ask, risk, choice, reason, url } = made;
  return [
    marks.keyOf(made),
    <PickBox marks={marks} item={made} picked={picked} />,
    <Box component="span" style={{ whiteSpace: 'nowrap' }}>
      <When time={at} />
    </Box>,
    <ItemLink item={task} />,
    <Box component="span" style={{ whiteSpace: 'nowrap' }}>
      <StatusBadge kind="ask" status={ask}>
        {text('ui.choices.level', { level: ask })}
      </StatusBadge>
    </Box>,
    <StatusBadge kind="risk" status={risk}>
      {text('ui.choices.risk', { risk })}
    </StatusBadge>,
    choice,
    reason,
    url === null ? null : <Anchor href={url}>{text('ui.choices.link')}</Anchor>,
    <MarkButtons marks={marks} item={made} lists />,
  ] as const;
};

// The choices with the owner's marks, each approved, seen or restored here.
const MarkedChoices = ({
  client,
  choices,
  marks,
}: {
  client: Api;
  choices: readonly ChoiceMade[];
  marks: AttentionMarks['marks'] | null;
}): ReactNode => (
  <Rows
    choices={choices}
    marks={useEntryMarks(client, marks, {
      entryOf: choiceEntry,
      nameOf: ({ task, choice }) => `${task} ${choice}`,
      approves: true,
    })}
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
  const { since = '7d', risk, level } = useSearch({ from: '/kaizen' });
  const navigate = useNavigate();
  const choose = (next: ChoicesSearch): void =>
    void navigate({
      to: '/kaizen',
      search: (prev: ScopeSearch & ChoicesSearch) => ({ ...prev, ...next }),
      replace: true,
    });
  return (
    <Stack gap="xl">
      <Filters since={since} risk={risk} level={level} choose={choose} />
      <Shown {...useChoices(client, since)}>
        {({ choices }) => (
          <WithMarks client={client}>
            {(marked) => (
              <Scoped refs={choices.map(({ task }) => task)}>
                {(keep) => (
                  <MarkedChoices client={client} choices={keptChoices(choices, { risk, level }, keep)} marks={marked} />
                )}
              </Scoped>
            )}
          </WithMarks>
        )}
      </Shown>
    </Stack>
  );
};
