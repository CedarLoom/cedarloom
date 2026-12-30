import {
  actionTitle,
  type AttentionMarks,
  autonomyLevel,
  ChoiceLevel,
  ChoiceQuery,
  ChoiceRisk,
  choiceEntry,
} from '@cedarloom/core';
import { Anchor, Box, Button, Group, Stack, Text } from '@mantine/core';
import { useQueryClient } from '@tanstack/react-query';
import { Link, useNavigate, useSearch } from '@tanstack/react-router';
import { type ReactNode, useState } from 'react';
import { SentAnswer } from './action.tsx';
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
import { Choice, WindowChoice } from './choice.tsx';
import { type ChoiceMade, keptChoices, nextTime } from './choices-kept.ts';
import { QuestionBox } from './question.tsx';
import { SidePane } from './frame.tsx';
import { Listing } from './listing.tsx';
import { dataOf, focused, Shown, useAnswer } from './load.tsx';
import { text } from './message.ts';
import { Scoped } from './repo-scope.tsx';
import { useRequest } from './request.ts';
import { shownName } from './schema-text.ts';
import { saveSetting } from './setting-change.tsx';
import { ItemLink } from './starts.tsx';
import type { ChoicesSearch } from './view-search.ts';
import { When } from './when.tsx';
import { settingAt } from './settings-topics.ts';

const WINDOWS = ChoiceQuery.shape.since.options;
const ALL = 'all';

// The watcher takes defaults while the view shows; a minute keeps it current.
const REFRESH_MS = 60_000;

/** The defaults taken in a window, asked again every minute; Home's last day shares the 24-hour answer. */
export const useChoices = (client: Api, since: ChoiceQuery['since']) =>
  useAnswer(['choices', { since }], () => client.GET('/api/choices', { params: { query: { since } } }), REFRESH_MS);

// Sets the user's level to the loosest one that still asks about this choice, after the question in the foot.
const useAskNext = (client: Api, made: ChoiceMade) => {
  const queries = useQueryClient();
  const settings = useAnswer(['autonomy-level'], () => client.GET('/api/settings'));
  const user = dataOf(settings.answered)?.values.user;
  const level = user === undefined ? null : autonomyLevel(user);
  const next = user === undefined ? null : nextTime(user, made);
  const request = useRequest(async () => {
    const refused = await saveSetting(client, queries, {
      path: ['autonomy', 'level'],
      value: made.asks,
      scope: 'user',
    });
    if (refused !== null) throw new Error(refused);
    await queries.invalidateQueries({ queryKey: ['autonomy-level'] });
  });
  return { level, next, request };
};

const levelName = (name: string): string => text('ui.autonomy.level', { level: name });

// That the user's own answer for merges lets a merge through, so no level would ask, with the way there.
const RowDecides = (): ReactNode => (
  <Text size="sm">
    {text('ui.choices.row-decides', { action: shownName(actionTitle('merge')) })}{' '}
    <Anchor size="sm" renderRoot={(props) => <Link {...settingAt('autonomy.actions')} {...props} />}>
      {text('ui.view', { view: 'settings' })}
    </Anchor>
  </Text>
);

// Takes a choice as it is, or asks to be asked next time and then sets the stricter level.
const ChoiceFoot = ({
  client,
  made,
  marks,
}: {
  client: Api;
  made: ChoiceMade;
  marks: Marks<ChoiceMade>;
}): ReactNode => {
  const { level, next, request } = useAskNext(client, made);
  const [asking, setAsking] = useState(false);
  const [refused, setRefused] = useState<string | null>(null);
  if (asking && level !== null) {
    return (
      <QuestionBox
        label={text('ui.choices.ask-next')}
        prompt={text('ui.choices.ask-next-question', { from: levelName(level), to: levelName(made.asks) })}
        sending={request.sending}
        confirmLabel={text('ui.choices.ask-next-confirm')}
        onConfirm={() => void request.send().then(() => setAsking(false))}
        onCancel={() => setAsking(false)}
      >
        {null}
      </QuestionBox>
    );
  }
  return (
    <Stack gap="xs">
      {next === 'asks' && <Text size="sm">{text('ui.choices.asks-already')}</Text>}
      {next === 'row' && <RowDecides />}
      <Group gap="xs">
        <Button
          size="xs"
          disabled={marks.stateOf(made) === 'resolved'}
          onClick={() => void marks.mark([made], 'resolve').then(setRefused)}
        >
          {text('ui.choices.fine')}
        </Button>
        <Button size="xs" variant="default" disabled={next !== 'level'} onClick={() => setAsking(true)}>
          {text('ui.choices.ask-next')}
        </Button>
      </Group>
      <SentAnswer failed={refused ?? request.error} />
    </Stack>
  );
};

// A choice with why it was taken; its foot takes it as it is or makes CedarLoom ask next time.
const ChoicePane = ({
  client,
  made,
  marks,
  close,
}: {
  client: Api;
  made: ChoiceMade;
  marks: Marks<ChoiceMade>;
  close: () => void;
}): ReactNode => {
  const foot = <ChoiceFoot client={client} made={made} marks={marks} />;
  return (
    <SidePane title={text('ui.kaizen.pane', { kind: 'choice' })} onClose={close} foot={foot}>
      <Stack gap="xs">
        <Text fw={600} tabIndex={-1} ref={focused}>
          {made.choice}
        </Text>
        <Text size="sm">{made.reason}</Text>
        <Group gap="xs">
          <ItemLink item={made.task} />
          <StatusBadge kind="risk" status={made.risk}>
            {text('ui.choices.risk', { risk: made.risk })}
          </StatusBadge>
          <StatusBadge kind="ask" status={made.ask}>
            {text('ui.choices.level', { level: made.ask })}
          </StatusBadge>
          <When time={made.at} />
        </Group>
        {made.url !== null && <Anchor href={made.url}>{text('ui.choices.link')}</Anchor>}
      </Stack>
    </SidePane>
  );
};

// Each choice with its pick and marks; one approved leaves the list until Show resolved asks for it.
const Rows = ({
  client,
  choices,
  marks,
}: {
  client: Api;
  choices: readonly ChoiceMade[];
  marks: Marks<ChoiceMade>;
}): ReactNode => {
  const [open, setOpen] = useState<string | null>(null);
  const opened = choices.find((made) => marks.keyOf(made) === open);
  return (
    <>
      <MarkedList marks={marks} items={choices} approves>
        {(shown, picked) => (
          <Listing
            dense
            columns={['pick', 'choice', 'task', 'risk', 'level', 'time', 'link', 'action']}
            wide={['level', 'link']}
            empty={text('ui.choices.none')}
            rows={shown.map((made) => rowOf(made, marks, picked, setOpen))}
          />
        )}
      </MarkedList>
      {opened !== undefined && (
        <ChoicePane key={open} client={client} made={opened} marks={marks} close={() => setOpen(null)} />
      )}
    </>
  );
};

// A choice as a row: its pick, the choice over its reason, task, risk, level, time, comment and marks.
const rowOf = (made: ChoiceMade, marks: Marks<ChoiceMade>, picked: Picked, open: (key: string) => void) => {
  const { at, task, ask, risk, choice, reason, url } = made;
  return [
    marks.keyOf(made),
    <PickBox marks={marks} item={made} picked={picked} />,
    <div>
      <Anchor component="button" type="button" data-opens ta="left" onClick={() => open(marks.keyOf(made))}>
        {choice}
      </Anchor>
      <Text size="xs" c="dimmed">
        {reason}
      </Text>
    </div>,
    <ItemLink item={task} />,
    <StatusBadge kind="risk" status={risk}>
      {text('ui.choices.risk', { risk })}
    </StatusBadge>,
    <Box component="span" style={{ whiteSpace: 'nowrap' }}>
      <StatusBadge kind="ask" status={ask}>
        {text('ui.choices.level', { level: ask })}
      </StatusBadge>
    </Box>,
    <When time={at} />,
    url === null ? null : <Anchor href={url}>{text('ui.choices.link')}</Anchor>,
    <MarkButtons marks={marks} item={made} />,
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
    client={client}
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
    <WindowChoice
      name={text('ui.choices.filter', { filter: 'since' })}
      since={since}
      windows={WINDOWS}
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
  const search = useSearch({ from: '/kaizen' });
  const { since = '7d', risk, level } = search;
  const navigate = useNavigate();
  const choose = (next: ChoicesSearch): void =>
    void navigate({
      to: '/kaizen',
      search: { ...search, ...next },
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
