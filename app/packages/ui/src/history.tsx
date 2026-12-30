import { HistoryQuery, revertable } from '@cedarloom/core';
import './inbox.css';
import './pulls.css';
import { Anchor, Box, Button, Code, Group, Stack, Text } from '@mantine/core';
import { Link, useNavigate, useSearch } from '@tanstack/react-router';
import { diffLines } from 'diff';
import { type ReactNode, useState } from 'react';
import { SentAnswer } from './action.tsx';
import type { Api } from './api.ts';
import { StatusBadge } from './badge.tsx';
import { Choice, WindowChoice } from './choice.tsx';
import { FilterChips } from './filter-chips.tsx';
import { SidePane } from './frame.tsx';
import { entriesOf, type HistoryEntry } from './history-kept.ts';
import { Listing, ListingSkeleton, None } from './listing.tsx';
import { dataOf, focusedInPlace, Shown, useAnswer } from './load.tsx';
import { text } from './message.ts';
import { Scoped } from './repo-scope.tsx';
import { ShowMore } from './show-more.tsx';
import type { HistorySearch } from './view-search.ts';
import { When } from './when.tsx';
import { accepted, useRequest } from './request.ts';

// The rows a long list shows before Show more: each one more takes time to draw.
const FIRST = 100;

const COLUMNS = ['time', 'actor', 'what', 'outcome'] as const;
const WINDOWS = HistoryQuery.shape.since.options;
const ALL = 'all';
const ACTORS = ['cli', 'app', 'telegram', 'discord', 'slack', 'agent', 'watcher', 'owner'] as const;
const KINDS = ['action', 'task', 'choice', 'refusal', 'decision'] as const;

// The watcher writes while the view shows; a minute keeps it current.
const REFRESH_MS = 60_000;

// A value as the config file holds it, one key to a line, so a change shows line by line.
const shown = (value: unknown): string => `${JSON.stringify(value, null, 2) ?? 'null'}\n`;

type Part = { added?: boolean; removed?: boolean };
const signOf = ({ added, removed }: Part): string => {
  if (added) return '+';
  return removed ? '-' : ' ';
};
const tint = ({ added, removed }: Part): { c?: string } => {
  if (added) return { c: 'var(--cl-success)' };
  return removed ? { c: 'var(--cl-danger-text)' } : {};
};

// The lines a config write changed: removed ones with a minus, added ones with a plus, the others as they are.
const Changed = ({ before, after }: { before: unknown; after: unknown }): ReactNode => (
  <Code block tabIndex={0} style={{ whiteSpace: 'pre-wrap' }}>
    {diffLines(shown(before), shown(after)).flatMap((part, at) =>
      part.value
        .split('\n')
        .slice(0, -1)
        .map((line, index) => (
          <Box component="span" display="block" key={`${String(at)}.${String(index)}`} {...tint(part)}>
            {`${signOf(part)} ${line}`}
          </Box>
        )),
    )}
  </Code>
);

// An entry, the entries it is listed among, and what follows its revert.
interface RowProps {
  client: Api;
  entry: HistoryEntry;
  entries: readonly HistoryEntry[];
  done: () => void;
}

// What a config write changed, a secret as not shown.
const Config = ({ config }: { config: NonNullable<HistoryEntry['config']> }): ReactNode =>
  config.redacted ? (
    <Text>{text('ui.history.redacted')}</Text>
  ) : (
    <Changed before={config.before} after={config.after} />
  );

// Puts the earlier value of a config write back.
const Revert = ({ client, entry, done }: Pick<RowProps, 'client' | 'entry' | 'done'>): ReactNode => {
  const revert = useRequest(async () => {
    accepted(await client.POST('/api/history/revert', { body: { at: entry.at, target: entry.target } }));
    return text('ui.history.reverted');
  });
  return (
    <>
      <SentAnswer shown={revert.data} failed={revert.error} />
      <Button
        size="xs"
        variant="default"
        loading={revert.sending}
        onClick={() =>
          void revert.send().then((answered) => {
            if (answered) done();
          })
        }
      >
        {text('ui.history.revert')}
      </Button>
    </>
  );
};

const Outcome = ({ outcome }: { outcome: string }): ReactNode => (
  <StatusBadge kind="history" status={outcome}>
    {text('ui.history.outcome', { outcome: outcome.replace(' ', '_') })}
  </StatusBadge>
);

// A choice has one command, which its kind already says.
const actionOf = ({ kind, command }: HistoryEntry): string =>
  kind === 'choice' ? text('ui.history.kind', { kind }) : `${text('ui.history.kind', { kind })}: ${command}`;

// An entry beside the list: when, who, what and its result, its reason and, for a config write, what it changed.
const Details = ({ client, entry, entries, done, close }: RowProps & { close: () => void }): ReactNode => {
  const facts = [
    ['time', <When time={entry.at} />],
    ['actor', text('ui.history.actor', { actor: entry.actor })],
    ...(entry.agent === null ? [] : [['agent', entry.agent] as const]),
    ['what', actionOf(entry)],
    ['outcome', entry.outcome === null ? <None inherit /> : <Outcome outcome={entry.outcome} />],
    ...(entry.note === undefined
      ? []
      : [['note', <span style={{ whiteSpace: 'pre-wrap' }}>{entry.note}</span>] as const]),
  ] as const;
  return (
    <SidePane
      title={text('ui.history.pane')}
      onClose={close}
      foot={revertable(entry, entries) ? <Revert client={client} entry={entry} done={done} /> : undefined}
    >
      <Stack className="pull-text">
        {/* The focus comes beside the list, so Escape closes it and gives the focus back. */}
        <Text fw={600} tabIndex={-1} ref={focusedInPlace}>
          {entry.target}
        </Text>
        <dl className="inbox-facts">
          {facts.map(([column, value]) => (
            <div key={column}>
              <dt>{text('ui.column', { column })}</dt>
              <dd>{value}</dd>
            </div>
          ))}
        </dl>
        {entry.reason !== null && <Text>{entry.reason}</Text>}
        {entry.config !== null && <Config config={entry.config} />}
      </Stack>
    </SidePane>
  );
};

// The whole entry: several can share their time, command and target.
const keyOf = (entry: HistoryEntry): string => JSON.stringify(entry);

// An entry as a row: its time, its actor, its target, which opens it, over what was done and its task's page, and its outcome.
const rowOf = (entry: HistoryEntry, show: (key: string) => void) =>
  [
    keyOf(entry),
    <Box component="span" style={{ whiteSpace: 'nowrap' }}>
      <When time={entry.at} />
    </Box>,
    text('ui.history.actor', { actor: entry.actor }),
    <Stack gap={2} align="flex-start" className="pull-text">
      <Anchor component="button" type="button" data-opens inherit ta="left" onClick={() => show(keyOf(entry))}>
        {entry.target}
      </Anchor>
      <Text size="xs" c="dimmed">
        {actionOf(entry)}
      </Text>
      {/* Only a refusal's target, its command, does not name the task already. */}
      {entry.task !== null && (
        <Anchor
          size="xs"
          aria-label={text('ui.history.open-task', { task: entry.task, named: 'yes' })}
          renderRoot={(props) => <Link to="/tasks/$taskId" params={{ taskId: entry.task }} {...props} />}
        >
          {text('ui.history.open-task', { task: entry.task, named: entry.kind === 'refusal' ? 'yes' : 'no' })}
        </Anchor>
      )}
    </Stack>,
    entry.outcome === null ? null : <Outcome outcome={entry.outcome} />,
  ] as const;

// The entries of one read, and beside them the one whose details are asked for.
const Entries = ({
  client,
  shown: listed,
  entries,
  done,
}: {
  client: Api;
  shown: readonly HistoryEntry[];
  entries: readonly HistoryEntry[];
  done: () => void;
}): ReactNode => {
  const [open, setOpen] = useState<string | null>(null);
  const entry = listed.find((one) => keyOf(one) === open);
  return (
    <>
      <ShowMore items={listed} count={FIRST}>
        {(first) => (
          <Listing
            columns={COLUMNS}
            // A read with entries and none listed is the filters' doing.
            empty={text('ui.history.none', { filtered: entries.length > 0 ? 'yes' : 'no' })}
            rows={first.map((one) => rowOf(one, setOpen))}
          />
        )}
      </ShowMore>
      {entry !== undefined && (
        <Details key={open} client={client} entry={entry} entries={entries} done={done} close={() => setOpen(null)} />
      )}
    </>
  );
};

// The window, actor, kind and task the view keeps, each changed in the address.
const Filters = ({
  since,
  actor,
  kind,
  task,
  tasks,
  choose,
}: {
  since: HistoryQuery['since'];
  actor: HistoryEntry['actor'] | undefined;
  kind: HistoryEntry['kind'] | undefined;
  task: string | undefined;
  tasks: readonly string[];
  choose: (next: HistorySearch) => void;
}): ReactNode => (
  <Group align="flex-end">
    <FilterChips
      name={text('ui.history.filter', { filter: 'actor' })}
      values={[ALL, ...ACTORS]}
      picked={actor ?? ALL}
      label={(value) => text('ui.history.actor', { actor: value })}
      pick={(value) => choose({ actor: value === ALL ? undefined : value })}
    />
    <WindowChoice
      name={text('ui.history.filter', { filter: 'since' })}
      since={since}
      windows={WINDOWS}
      choose={(value) => choose({ since: value })}
    />
    <Choice
      name={text('ui.history.filter', { filter: 'kind' })}
      value={kind ?? ALL}
      values={[ALL, ...KINDS]}
      label={(value) => text('ui.history.kind', { kind: value })}
      choose={(value) => choose({ kind: value === ALL ? undefined : value })}
    />
    <Choice
      name={text('ui.history.filter', { filter: 'task' })}
      value={task ?? ALL}
      // The task of the address stays a choice where the window holds none of its entries.
      values={[ALL, ...new Set([...(task === undefined ? [] : [task]), ...tasks])]}
      label={(value) => (value === ALL ? text('ui.history.all-tasks') : value)}
      choose={(value) => choose({ task: value === ALL ? undefined : value })}
    />
  </Group>
);

/**
 * What was done through the cedarloom command and the app and what the watcher did, from `cedarloom history --json`,
 * newest first: the entries of the window, actor, kind and task the address names and of the repositories the filter keeps. A
 * config write opens to its key and the values before and after, which Revert puts back.
 */
export const History = ({ client }: { client: Api }): ReactNode => {
  const current = useSearch({ from: '/history' });
  const { since = '7d', actor, kind, task } = current;
  const navigate = useNavigate();
  const [reverted, setReverted] = useState(false);
  const choose = (next: HistorySearch): void =>
    void navigate({
      to: '/history',
      search: ({ org, repo }) => ({ org, repo, since: current.since, actor, kind, task, ...next }),
      replace: true,
    });
  const asked = useAnswer(
    ['history', { since }],
    () => client.GET('/api/history', { params: { query: { since } } }),
    REFRESH_MS,
  );
  return (
    <Stack gap="xl">
      <Filters
        since={since}
        actor={actor}
        kind={kind}
        task={task}
        tasks={dataOf(asked.answered)?.entries.flatMap((one) => one.task ?? []) ?? []}
        choose={choose}
      />
      {reverted && <SentAnswer shown={text('ui.history.reverted')} focus />}
      <Shown {...asked} pending={<ListingSkeleton columns={COLUMNS} lines={2} />}>
        {({ entries }) => (
          <Scoped refs={entries.map(({ repo }) => repo)}>
            {(keep) => (
              <Entries
                client={client}
                shown={entriesOf(entries, { actor, kind, task }, keep)}
                entries={entries}
                // The reload takes the entry's details away, so the view says that it worked.
                done={() => {
                  setReverted(true);
                  asked.again();
                }}
              />
            )}
          </Scoped>
        )}
      </Shown>
    </Stack>
  );
};
