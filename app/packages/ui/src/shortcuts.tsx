import { Anchor, Code, Group, List, Stack, Text, Title } from '@mantine/core';
import type { ReactNode } from 'react';
import { Action } from './action.tsx';
import type { Api } from './api.ts';
import { Listing } from './listing.tsx';
import { Load } from './load.tsx';
import { text } from './message.ts';

const Section = ({ title, children }: { title: string; children: ReactNode }): ReactNode => (
  <Stack gap="xs">
    <Title order={2} size="h4">
      {title}
    </Title>
    {children}
  </Stack>
);

const Printed = ({ output }: { output: string }): ReactNode => (
  <Code block style={{ whiteSpace: 'pre-wrap' }}>
    {output}
  </Code>
);

// The open pull requests labeled needs-owner in the repositories of these owners; gh reads them apart from the watcher.
const Pulls = ({ client, owners }: { client: Api; owners: string[] }): ReactNode =>
  owners.length === 0 ? (
    <Text>{text('ui.shortcuts.none')}</Text>
  ) : (
    <Load request={() => client.GET('/api/needs-owner', { params: { query: { owner: owners } } })}>
      {({ pullRequests }) =>
        pullRequests.length === 0 ? (
          <Text>{text('ui.shortcuts.none')}</Text>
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

// Pause and resume per repository the machine config names, and their needs-owner pull requests; doctor reads the
// repositories, which takes a while, so they load apart.
const Repos = ({ client }: { client: Api }): ReactNode => (
  <Load request={() => client.GET('/api/watcher/repos')}>
    {({ repos }) => (
      <Stack>
        <Section title={text('ui.shortcuts.repos')}>
          <Listing
            columns={['repo', 'action']}
            rows={repos.map((repo) => [
              repo,
              repo,
              <Group key="actions" align="flex-start">
                {(['pause', 'resume'] as const).map((command) => (
                  <Action
                    key={command}
                    label={text('ui.shortcuts.command', { command })}
                    name={text('ui.shortcuts.command-repo', { command, repo })}
                    request={() => client.POST(`/api/watcher/${command}`, { body: { repo } })}
                    shown={({ output }) => output}
                  />
                ))}
              </Group>,
            ])}
            empty={text('ui.shortcuts.none')}
          />
        </Section>
        <Section title={text('ui.shortcuts.needs-owner')}>
          {/* shortcut: more than 10 owners show the first 10; page the search when a machine watches more. */}
          <Pulls client={client} owners={[...new Set(repos.map((repo) => repo.split('/')[0] ?? ''))].slice(0, 10)} />
        </Section>
      </Stack>
    )}
  </Load>
);

/**
 * The usage report, the watcher's status, its last log lines, its workers and the open needs-owner pull requests, and
 * the buttons that poll now and pause or resume a repository.
 */
export const Shortcuts = ({ client }: { client: Api }): ReactNode => (
  <Stack>
    <Text>{text('ui.shortcuts.local')}</Text>
    <Section title={text('ui.shortcuts.report')}>
      <Action
        label={text('ui.shortcuts.open-report')}
        request={() => client.POST('/api/report')}
        shown={({ path }) => text('ui.shortcuts.opened', { path })}
      />
    </Section>
    <Load request={() => client.GET('/api/watcher')}>
      {({ status, logs, list }) => (
        <Stack>
          <Section title={text('ui.shortcuts.watcher')}>
            <Printed output={status} />
            <Action
              label={text('ui.shortcuts.command', { command: 'poll' })}
              request={() => client.POST('/api/watcher/poll')}
              shown={({ output }) => output}
            />
          </Section>
          <Section title={text('ui.shortcuts.logs')}>
            <Printed output={logs} />
          </Section>
          <Section title={text('ui.shortcuts.list')}>
            <Printed output={list} />
          </Section>
        </Stack>
      )}
    </Load>
    <Repos client={client} />
  </Stack>
);
