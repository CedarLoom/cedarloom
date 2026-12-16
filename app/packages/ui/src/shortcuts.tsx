import { Anchor, Button, Code, Group, List, Stack, Text } from '@mantine/core';
import type { QueryKey } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import type { ReactNode } from 'react';
import { Action } from './action.tsx';
import type { Api } from './api.ts';
import { StatusBadge } from './badge.tsx';
import { WithFindings } from './findings.tsx';
import { Empty, Listing } from './listing.tsx';
import { type Answer, Load, type Reads, Shown } from './load.tsx';
import { Section } from './section.tsx';
import { ItemLink } from './starts.tsx';
import { text } from './message.ts';
import type { WatchedRepos } from './watched-repos.ts';

// What a cedarloom read printed, loaded on its own so a slow or failing read hides no other.
const Printed = (read: {
  queryKey: QueryKey;
  request: () => Promise<Answer<{ output: string }>>;
  reads: Reads;
}): ReactNode => (
  <Load {...read}>
    {({ output }) => (
      <Code block style={{ whiteSpace: 'pre-wrap' }}>
        {output}
      </Code>
    )}
  </Load>
);

// The open pull requests labeled needs-owner in the repositories of these owners, searched again when they change; gh
// reads them apart from the watcher.
const Pulls = ({ client, owners }: { client: Api; owners: string[] }): ReactNode =>
  owners.length === 0 ? (
    <Empty>{text('ui.shortcuts.none')}</Empty>
  ) : (
    <Load
      key={owners.join(' ')}
      queryKey={['needs-owner', owners]}
      request={() => client.GET('/api/needs-owner', { params: { query: { owner: owners } } })}
      reads="owner"
    >
      {({ pullRequests }) =>
        pullRequests.length === 0 ? (
          <Empty>{text('ui.shortcuts.none')}</Empty>
        ) : (
          <List>
            {pullRequests.map(({ repo, number, title, url }) => (
              <List.Item key={url}>
                <Anchor href={url}>{`${repo}#${number}`}</Anchor> {title}
              </List.Item>
            ))}
          </List>
        )
      }
    </Load>
  );

// Whether the read after the list failed, as a pause's read anew can: the list may hold the state before the pause.
const unsure = ({ answered }: WatchedRepos): boolean =>
  answered !== null && answered !== 'unreachable' && answered.kept !== null && answered.kept.failure !== null;

// Per repository the watcher polls, whether it is paused and the button that changes it, with the inverse button too while
// the list is unsure, and their needs-owner pull requests; the shell's read of the repositories, which the filter shares,
// reads them anew after a change.
const Repos = ({ client, watched }: { client: Api; watched: WatchedRepos }): ReactNode => (
  <Shown {...watched} reads="repos">
    {({ repos, findings }) => (
      <Stack>
        <Section title={text('ui.shortcuts.repos')}>
          <WithFindings findings={findings}>
            <Listing
              columns={['repo', 'state', 'action']}
              rows={repos.map(({ repo, paused }) => {
                const action = (command: 'pause' | 'resume', key: string): ReactNode => (
                  <Action
                    key={key}
                    label={text('ui.shortcuts.command', { command })}
                    name={text('ui.shortcuts.command-repo', { command, repo })}
                    request={() => client.POST(`/api/watcher/${command}`, { body: { repo } })}
                    shown={({ output }) => output}
                    done={watched.refresh}
                  />
                );
                return [
                  repo,
                  <ItemLink key="repo" item={repo} />,
                  <StatusBadge key="state" kind="watch" status={paused ? 'paused' : 'active'}>
                    {text('ui.shortcuts.state', { paused: String(paused) })}
                  </StatusBadge>,
                  <Group key="action" align="flex-start">
                    {action(paused ? 'resume' : 'pause', 'toggle')}
                    {unsure(watched) && action(paused ? 'pause' : 'resume', 'inverse')}
                  </Group>,
                ];
              })}
              empty={text('ui.shortcuts.none')}
            />
          </WithFindings>
        </Section>
        <Section title={text('ui.shortcuts.needs-owner')}>
          {/* shortcut: more than 10 owners show the first 10; page the search when a machine watches more. */}
          <Pulls
            client={client}
            owners={[...new Set(repos.map(({ repo }) => repo.split('/')[0] ?? ''))].slice(0, 10)}
          />
        </Section>
      </Stack>
    )}
  </Shown>
);

/**
 * A link to the usage report, the watcher's status, its last log lines, its workers and the open needs-owner pull requests, and
 * the buttons that poll now and pause or resume a repository.
 */
export const Shortcuts = ({ client, watched }: { client: Api; watched: WatchedRepos }): ReactNode => (
  <Stack>
    <Text>{text('ui.shortcuts.local')}</Text>
    <Section title={text('ui.shortcuts.report')}>
      <Group>
        <Button variant="default" renderRoot={(props) => <Link to="/cost" search={{ tab: 'usage' }} {...props} />}>
          {text('ui.shortcuts.open-report')}
        </Button>
      </Group>
    </Section>
    <Section title={text('ui.shortcuts.watcher')}>
      <Printed queryKey={['watcher', 'status']} request={() => client.GET('/api/watcher')} reads="status" />
      <Action
        label={text('ui.shortcuts.command', { command: 'poll' })}
        request={() => client.POST('/api/watcher/poll')}
        shown={({ output }) => output}
      />
    </Section>
    <Section title={text('ui.shortcuts.logs')}>
      <Printed queryKey={['watcher', 'logs']} request={() => client.GET('/api/watcher/logs')} reads="logs" />
    </Section>
    <Section title={text('ui.shortcuts.list')}>
      <Printed queryKey={['watcher', 'list']} request={() => client.GET('/api/watcher/list')} reads="list" />
    </Section>
    <Repos client={client} watched={watched} />
  </Stack>
);
