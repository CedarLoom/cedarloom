import { Anchor, Button, Code, List, Stack, Text, Title } from '@mantine/core';
import type { Api } from './api.ts';
import { useQueryClient } from '@tanstack/react-query';
import { Link, useLocation, useRouter } from '@tanstack/react-router';
import type { ReactNode } from 'react';
import { text } from './message.ts';
import { Empty, Listing } from './listing.tsx';
import { Scoped } from './repo-scope.tsx';
import { changesKey } from './changes-scope.ts';
import { type Answered, dataOf, focused, Load, Pending, refusalText, Shown, useAnswer } from './load.tsx';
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

// The watched repositories whose clone Changes can show, each a link, after why the one asked for shows none.
const Clones = ({ watched, why }: { watched: WatchedRepos; why?: string }): ReactNode => (
  <Stack align="flex-start">
    {why !== undefined && <Text>{why}</Text>}
    <Title order={2}>{text('ui.changes.clones')}</Title>
    <Shown {...watched} reads="repos">
      {({ repos }) => {
        const clones = repos.filter(({ clone }) => clone !== null);
        return clones.length === 0 ? (
          <Empty>{text('ui.changes.no-clones')}</Empty>
        ) : (
          <List>
            {clones.map(({ repo }) => (
              <List.Item key={repo}>
                <Anchor
                  renderRoot={(props) => (
                    <Link to="/changes" search={(prev: ChangesSearch) => ({ ...prev, clone: repo })} {...props} />
                  )}
                >
                  {repo}
                </Anchor>
              </List.Item>
            ))}
          </List>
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
  if (refusal?.code === 'project.clone-unknown') return <Clones watched={watched} why={refusalText(refusal)} />;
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
  clone === undefined ? <Clones watched={watched} /> : <CloneChanges client={client} watched={watched} clone={clone} />;
