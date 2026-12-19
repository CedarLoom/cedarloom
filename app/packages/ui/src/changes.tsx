import { Anchor, Button, Code, Group, Stack, Text, Title } from '@mantine/core';
import type { Api } from './api.ts';
import { useQueries, useQueryClient } from '@tanstack/react-query';
import { RefreshCw } from 'lucide-react';
import { Link, useLocation, useRouter } from '@tanstack/react-router';
import type { ReactNode } from 'react';
import { text } from './message.ts';
import { Empty, Listing } from './listing.tsx';
import { Scoped } from './repo-scope.tsx';
import { changesKey } from './changes-scope.ts';
import {
  type Answered,
  dataOf,
  failureOf,
  focused,
  Load,
  Pending,
  received,
  refusalText,
  Shown,
  useAnswer,
} from './load.tsx';
import { OwnerHeader, useClosedOwners } from './owner-list.tsx';
import type { components } from './openapi.d.ts';
import type { ChangesSearch } from './view-search.ts';
import { Undo } from './undo.tsx';
import { StatusBadge } from './badge.tsx';
import type { WatchedRepos } from './watched-repos.ts';
import { When } from './when.tsx';

type Schemas = components['schemas'];

const DOCS = 'https://cedarloom.github.io/cedarloom/app/web-ui#changes';

declare module '@tanstack/react-router' {
  interface HistoryState {
    /** On a list's entry, the change it was left for: its link takes the focus back when the list returns. */
    change?: string;
  }
}

// Each step's diff, or why it shows none; a long line scrolls, so the block takes the focus to scroll by keyboard.
const Diffs = ({ client, id, clone }: { client: Api; id: string; clone: string }): ReactNode => (
  <Stack align="stretch" w="100%">
    <Title order={3}>{text('ui.diff')}</Title>
    <Load
      queryKey={changesKey(clone, id, 'diff')}
      request={() => client.GET('/api/changes/{id}/diff', { params: { path: { id }, query: { clone } } })}
    >
      {({ steps }) =>
        steps.length === 0 ? (
          <Text>{text('ui.change.empty')}</Text>
        ) : (
          steps.map((step, index) => (
            // A change may hold more than one operation on a path.
            <Stack key={String(index)} gap="xs">
              <Title order={4}>{step.path}</Title>
              {'diff' in step ? (
                <Code block tabIndex={0}>
                  {step.diff}
                </Code>
              ) : (
                <Text>{text('ui.diff.withheld', { reason: step.withheld })}</Text>
              )}
            </Stack>
          ))
        )
      }
    </Load>
  </Stack>
);

// A change's id and status, which its row of the list holds too.
const Head = ({ change: { id, status } }: { change: Pick<Schemas['Change'], 'id' | 'status'> }): ReactNode => (
  <>
    <Title order={2}>{id}</Title>
    <StatusBadge kind="change" status={status}>
      {text('ui.change.status', { status })}
    </StatusBadge>
  </>
);

/** A change's operations and its undo, with a link back to the list; its row of the list read before shows at once. */
export const Change = ({ client, id, clone }: { client: Api; id: string; clone: string }): ReactNode => {
  const listed = useQueryClient().getQueryData<Answered<Schemas['ChangeList']>>(changesKey(clone)) ?? null;
  const row = dataOf(listed)?.changes.find((change) => change.id === id);
  return (
    <Stack align="flex-start">
      {/* The link that opened the change is gone: focus moves into the change. */}
      <Button variant="subtle" component={Link} to="/changes" search state={{ change: id }} ref={focused}>
        {text('ui.changes.back')}
      </Button>
      {/* A change that is gone answers with an alert, which takes the focus from the button. */}
      <Load
        queryKey={changesKey(clone, id)}
        request={() => client.GET('/api/changes/{id}', { params: { path: { id }, query: { clone } } })}
        focus
        {...(row !== undefined && {
          pending: (
            <>
              <Head change={row} />
              <Pending reads={undefined} />
            </>
          ),
        })}
      >
        {(change) => (
          <>
            <Head change={change} />
            <Listing
              columns={['operation', 'path', 'status']}
              rows={change.operations.map(({ kind, path, status }, index) => [
                // A change may hold more than one operation on a path.
                String(index),
                text('ui.operation.kind', { kind }),
                path,
                <StatusBadge kind="operation" status={status}>
                  {text('ui.operation.status', { status })}
                </StatusBadge>,
              ])}
              empty={text('ui.change.empty')}
            />
            <Diffs client={client} id={id} clone={clone} />
            <Undo client={client} id={id} clone={clone} />
          </>
        )}
      </Load>
    </Stack>
  );
};

type Watched = Schemas['WatchedRepos']['repos'][number];

const COLUMNS = ['repo', 'latest', 'status', 'started', 'changes', 'state'] as const;

// A clone's row: its repository, which opens its changes, its newest change, which opens that change, how many it
// holds and whether the watcher pauses it; a clone whose read failed says why in place of its newest change.
const rowOf = (
  { repo, paused }: Watched,
  answered: Answered<Schemas['ChangeList']>,
): readonly [string, ...ReactNode[]] => {
  const changes = dataOf(answered)?.changes;
  const [latest] = changes ?? [];
  return [
    repo,
    <Anchor
      key="repo"
      fw={600}
      renderRoot={(props) => (
        <Link to="/changes" search={(prev: ChangesSearch) => ({ ...prev, clone: repo })} {...props} />
      )}
    >
      {repo}
    </Anchor>,
    changes === undefined ? (
      <Text key="latest" size="sm" c="dimmed">
        {failureOf(answered)}
      </Text>
    ) : (
      latest !== undefined && (
        <Stack key="latest" gap={0}>
          <Anchor
            renderRoot={(props) => (
              <Link to="/changes/$id" params={{ id: latest.id }} search={{ clone: repo }} {...props} />
            )}
          >
            {latest.subject ?? latest.action}
          </Anchor>
          {latest.subject !== null && (
            <Text span size="xs" c="dimmed">
              {latest.action}
            </Text>
          )}
        </Stack>
      )
    ),
    latest !== undefined && (
      <StatusBadge kind="change" status={latest.status}>
        {text('ui.change.status', { status: latest.status })}
      </StatusBadge>
    ),
    latest !== undefined && <When time={latest.startedAt} />,
    changes !== undefined && String(changes.length),
    <StatusBadge key="state" kind="watch" status={paused ? 'paused' : 'active'}>
      {text('ui.shortcuts.state', { paused: String(paused) })}
    </StatusBadge>,
  ];
};

// Newest change first; clones without one after them, by name.
const latestOf = (answered: Answered<Schemas['ChangeList']>): string => dataOf(answered)?.changes[0]?.startedAt ?? '';
const byLatest =
  (reads: ReadonlyMap<string, Answered<Schemas['ChangeList']>>) =>
  (a: Watched, b: Watched): number =>
    latestOf(reads.get(b.repo) ?? null).localeCompare(latestOf(reads.get(a.repo) ?? null)) ||
    a.repo.localeCompare(b.repo);

// The clones as one table, or under each organization's header, which folds them away, when there are several.
const CloneTable = ({
  clones,
  reads,
}: {
  clones: readonly Watched[];
  reads: ReadonlyMap<string, Answered<Schemas['ChangeList']>>;
}): ReactNode => {
  const { closed, toggle } = useClosedOwners();
  const table = (own: readonly Watched[]): ReactNode => (
    <Listing
      columns={COLUMNS}
      numbers={['changes']}
      cards
      rows={own.toSorted(byLatest(reads)).map((clone) => rowOf(clone, reads.get(clone.repo) ?? null))}
    />
  );
  const owners = [...new Set(clones.map(({ repo }) => repo.slice(0, repo.indexOf('/'))))].toSorted();
  if (owners.length < 2) return table(clones);
  return owners.map((owner) => {
    const own = clones.filter(({ repo }) => repo.startsWith(`${owner}/`));
    const open = !closed.has(owner);
    return (
      <section key={owner} aria-label={owner}>
        <OwnerHeader owner={owner} count={own.length} open={open} onToggle={() => toggle(owner)} />
        {open && table(own)}
      </section>
    );
  });
};

// Each clone's changes, read as its own list reads them, under the same key, so opening one shows them at once.
const useCloneReads = (
  client: Api,
  clones: readonly Watched[],
): { reads: ReadonlyMap<string, Answered<Schemas['ChangeList']>>; fetching: boolean; refresh: () => void } => {
  const queries = useQueries({
    queries: clones.map(({ repo }) => ({
      queryKey: changesKey(repo),
      queryFn: async () => received(await client.GET('/api/changes', { params: { query: { clone: repo } } })),
    })),
  });
  return {
    reads: new Map(
      clones.map(({ repo }, index) => {
        const { status, data } = queries[index] ?? {};
        return [repo, status === 'error' ? 'unreachable' : (data ?? null)];
      }),
    ),
    fetching: queries.some(({ isFetching }) => isFetching),
    refresh: () => {
      for (const { refetch } of queries) void refetch();
    },
  };
};

// The watched clones with their newest change, once every clone's read answered, so no row arriving later moves the
// table; a refresh keeps them in place while it reads.
const CloneRows = ({
  client,
  clones,
  refreshWatched,
}: {
  client: Api;
  clones: readonly Watched[];
  refreshWatched: () => void;
}): ReactNode => {
  const { reads, fetching, refresh } = useCloneReads(client, clones);
  if ([...reads.values()].some((answered) => answered === null)) return <Pending reads="repos" />;
  return (
    <Stack align="stretch" w="100%">
      <Group justify="space-between" wrap="nowrap" align="flex-start">
        <Text c="dimmed">{text('ui.changes.intro')}</Text>
        <Button
          variant="default"
          size="compact-sm"
          leftSection={<RefreshCw size={14} aria-hidden />}
          loading={fetching}
          onClick={() => {
            refreshWatched();
            refresh();
          }}
        >
          {text('ui.changes.refresh')}
        </Button>
      </Group>
      <Scoped refs={clones.map(({ repo }) => repo)}>
        {(keep) => <CloneTable clones={clones.filter(({ repo }) => keep(repo))} reads={reads} />}
      </Scoped>
    </Stack>
  );
};

// The watched clones Changes can show, after why the one asked for shows none.
const Clones = ({ client, watched, why }: { client: Api; watched: WatchedRepos; why?: string }): ReactNode => (
  <Stack align="stretch">
    {why !== undefined && <Text>{why}</Text>}
    <Title order={2}>{text('ui.changes.clones')}</Title>
    <Shown {...watched} reads="repos">
      {({ repos }) => {
        const clones = repos.filter(({ clone }) => clone !== null);
        return clones.length === 0 ? (
          <Empty below={<Anchor href={DOCS}>{text('ui.changes.docs')}</Anchor>}>{text('ui.changes.no-clones')}</Empty>
        ) : (
          <CloneRows client={client} clones={clones} refreshWatched={watched.refresh} />
        );
      }}
    </Shown>
  </Stack>
);

// The changes under the filter by their repository; `change` is the one a list's entry was left for.
const ChangeRows = ({
  changes,
  repo,
  change,
}: Schemas['ChangeList'] & {
  change: string | undefined;
}): ReactNode => {
  const { history } = useRouter();
  return (
    <Scoped refs={changes.map(() => repo)}>
      {(keep) =>
        keep(repo) && (
          <Listing
            columns={['change', 'action', 'subject', 'status', 'started']}
            rows={changes.map(({ id, action, subject, status, startedAt }) => [
              id,
              <Anchor
                key={id}
                renderRoot={(props) => <Link to="/changes/$id" params={{ id }} search {...props} />}
                // Back to this entry from the change, its link takes the focus; flushed, as the history batches it with the push.
                onClick={() => {
                  history.replace(history.location.href, { change: id });
                  history.flush();
                }}
                ref={id === change ? focused : undefined}
              >
                {id}
              </Anchor>,
              action,
              subject,
              <StatusBadge kind="change" status={status}>
                {text('ui.change.status', { status })}
              </StatusBadge>,
              <When time={startedAt} />,
            ])}
          />
        )
      }
    </Scoped>
  );
};

// The changes of the watched clone `clone`; one that is no longer watched leads back to the ones that are.
const CloneChanges = ({ client, watched, clone }: { client: Api; watched: WatchedRepos; clone: string }): ReactNode => {
  const change = useLocation({ select: ({ state }) => state.change });
  const asked = useAnswer(changesKey(clone), () => client.GET('/api/changes', { params: { query: { clone } } }));
  const { answered } = asked;
  const refusal = answered === null || answered === 'unreachable' ? undefined : answered.answer.error;
  if (refusal?.code === 'project.clone-unknown')
    return <Clones client={client} watched={watched} why={refusalText(refusal)} />;
  return (
    // Back from a change whose link cannot come back, the list's alert takes the focus.
    <Shown {...asked} focus={change !== undefined}>
      {({ changes, repo }) =>
        changes.length === 0 ? (
          <Empty below={<Anchor href={DOCS}>{text('ui.changes.docs')}</Anchor>}>{text('ui.changes.empty')}</Empty>
        ) : (
          <ChangeRows changes={changes} repo={repo} change={change} />
        )
      }
    </Shown>
  );
};

/**
 * The changes of the watched clone `clone`, newest first as the server lists them, under the filter by its repository; a
 * change's id opens its operations. Without a clone, the watched clones to pick from.
 */
export const Changes = ({
  client,
  watched,
  clone,
}: {
  client: Api;
  watched: WatchedRepos;
  clone: string | undefined;
}): ReactNode =>
  clone === undefined ? (
    <Clones client={client} watched={watched} />
  ) : (
    <CloneChanges client={client} watched={watched} clone={clone} />
  );
