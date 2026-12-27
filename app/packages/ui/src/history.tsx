import { HistoryQuery, revertable } from '@cedarloom/core';
import { Box, Button, Code, Group, Stack, Text, Title } from '@mantine/core';
import { useNavigate, useSearch } from '@tanstack/react-router';
import { diffLines } from 'diff';
import { type ReactNode, useState } from 'react';
import { SentAnswer } from './action.tsx';
import type { Api } from './api.ts';
import { StatusBadge } from './badge.tsx';
import { Choice, WindowChoice } from './choice.tsx';
import { SidePane } from './frame.tsx';
import { entriesOf, type HistoryEntry } from './history-kept.ts';
import { Listing, ListingSkeleton } from './listing.tsx';
import { focusedInPlace, Shown, useAnswer } from './load.tsx';
import { text } from './message.ts';
import { Scoped } from './repo-scope.tsx';
import type { HistorySearch } from './view-search.ts';
import { When } from './when.tsx';
import { accepted, useRequest } from './request.ts';

const COLUMNS = ['time', 'actor', 'kind', 'target', 'outcome', 'detail'] as const;
const WINDOWS = HistoryQuery.shape.since.options;
const ALL = 'all';
const ACTORS = ['cli', 'app', 'watcher'] as const;
const KINDS = ['action', 'task', 'choice'] as const;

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
  if (added) return { c: 'green' };
  return removed ? { c: 'red' } : {};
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

// A config write's key, its scope and what it changed, a secret as not shown, and a button that reverts it where it may.
const Config = ({ client, entry, entries, done }: RowProps): ReactNode => {
  const revert = useRequest(async () => {
    accepted(await client.POST('/api/history/revert', { body: { at: entry.at, target: entry.target } }));
    return text('ui.history.reverted');
  });
  const { config } = entry;
  if (config === null) return null;
  return (
    <Stack gap="xs" align="flex-start">
      <Title order={4}>{`${config.scope} ${config.key}`}</Title>
      {config.redacted ? (
        <Text>{text('ui.history.redacted')}</Text>
      ) : (
        <Changed before={config.before} after={config.after} />
      )}
      {revertable(entry, entries) && (
        <Button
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
      )}
      <SentAnswer shown={revert.data} failed={revert.error} />
    </Stack>
  );
};

// An entry's reason and, for a config write, what it changed, beside the list.
const Details = ({ client, entry, entries, done, close }: RowProps & { close: () => void }): ReactNode => (
  <SidePane title={`${entry.command} ${entry.target}`} onClose={close}>
    <Stack>
      {/* The focus comes beside the list, so Escape closes it and gives the focus back. */}
      <Text c="dimmed" size="sm" tabIndex={-1} ref={focusedInPlace}>
        <When time={entry.at} />
      </Text>
      {entry.reason !== null && <Text>{entry.reason}</Text>}
      <Config client={client} entry={entry} entries={entries} done={done} />
      {entry.reason === null && entry.config === null && <Text>{text('ui.history.no-details')}</Text>}
    </Stack>
  </SidePane>
);

// The whole entry: several can share their time, command and target.
const keyOf = (entry: HistoryEntry): string => JSON.stringify(entry);

// An entry as a row: its time, actor, kind, command and target, outcome and the button of its details.
const rowOf = (entry: HistoryEntry, show: (key: string) => void) => {
  const { at, actor, kind, command, target, outcome } = entry;
  return [
    keyOf(entry),
    <Box component="span" style={{ whiteSpace: 'nowrap' }}>
      <When time={at} />
    </Box>,
    text('ui.history.actor', { actor }),
    text('ui.history.kind', { kind }),
    `${command} ${target}`,
    outcome === null ? null : (
      <StatusBadge kind="history" status={outcome}>
        {text('ui.history.outcome', { outcome: outcome.replace(' ', '_') })}
      </StatusBadge>
    ),
    <Button
      size="compact-sm"
      variant="default"
      data-opens
      aria-label={`${text('ui.history.details')} ${command} ${target} ${at}`}
      onClick={() => show(keyOf(entry))}
    >
      {text('ui.history.details')}
    </Button>,
  ] as const;
};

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
      <Listing columns={COLUMNS} empty={text('ui.history.none')} rows={listed.map((one) => rowOf(one, setOpen))} />
      {entry !== undefined && (
        <Details key={open} client={client} entry={entry} entries={entries} done={done} close={() => setOpen(null)} />
      )}
    </>
  );
};

// The window, actor and kind the view keeps, each changed in the address.
const Filters = ({
  since,
  actor,
  kind,
  choose,
}: {
  since: HistoryQuery['since'];
  actor: HistoryEntry['actor'] | undefined;
  kind: HistoryEntry['kind'] | undefined;
  choose: (next: HistorySearch) => void;
}): ReactNode => (
  <Group align="flex-end">
    <WindowChoice
      name={text('ui.history.filter', { filter: 'since' })}
      since={since}
      windows={WINDOWS}
      choose={(value) => choose({ since: value })}
    />
    <Choice
      name={text('ui.history.filter', { filter: 'actor' })}
      value={actor ?? ALL}
      values={[ALL, ...ACTORS]}
      label={(value) => text('ui.history.actor', { actor: value })}
      choose={(value) => choose({ actor: value === ALL ? undefined : value })}
    />
    <Choice
      name={text('ui.history.filter', { filter: 'kind' })}
      value={kind ?? ALL}
      values={[ALL, ...KINDS]}
      label={(value) => text('ui.history.kind', { kind: value })}
      choose={(value) => choose({ kind: value === ALL ? undefined : value })}
    />
  </Group>
);

/**
 * What was done through the cedarloom command and the app and what the watcher did, from `cedarloom history --json`,
 * newest first: the entries of the window, actor and kind the address names and of the repositories the filter keeps. A
 * config write opens to its key and the values before and after, which Revert puts back.
 */
export const History = ({ client }: { client: Api }): ReactNode => {
  const current = useSearch({ from: '/history' });
  const { since = '7d', actor, kind } = current;
  const navigate = useNavigate();
  const [reverted, setReverted] = useState(false);
  const choose = (next: HistorySearch): void =>
    void navigate({
      to: '/history',
      search: ({ org, repo }) => ({ org, repo, since: current.since, actor, kind, ...next }),
      replace: true,
    });
  const asked = useAnswer(
    ['history', { since }],
    () => client.GET('/api/history', { params: { query: { since } } }),
    REFRESH_MS,
  );
  return (
    <Stack gap="xl">
      <Filters since={since} actor={actor} kind={kind} choose={choose} />
      {reverted && <SentAnswer shown={text('ui.history.reverted')} focus />}
      <Shown {...asked} pending={<ListingSkeleton columns={COLUMNS} lines={1} />}>
        {({ entries }) => (
          <Scoped refs={entries.map(({ repo }) => repo)}>
            {(keep) => (
              <Entries
                client={client}
                shown={entriesOf(entries, { actor, kind }, keep)}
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
