import { Stack, Text, Title } from '@mantine/core';
import type { ReactNode } from 'react';
import type { Api } from './api.ts';
import { ownerOf } from './github-page.ts';
import { InCalm } from './frame.tsx';
import { GuardRules } from './guards.tsx';
import { Empty } from './listing.tsx';
import { Shown } from './load.tsx';
import { text } from './message.ts';
import { BackToProjects } from './project.tsx';
import { OwnerSettings } from './project-settings.tsx';
import type { GuardsSearch, ProjectTab } from './view-search.ts';
import { ViewTabs } from './view-tabs.tsx';
import type { WatchedRepos } from './watched-repos.ts';

// The owner's name and the line under it.
const Heading = ({ name }: { name: string }): ReactNode => (
  <>
    <Title order={2}>{name}</Title>
    <InCalm>
      <Text size="sm" c="dimmed">
        {text('ui.organization.note')}
      </Text>
    </InCalm>
  </>
);

interface OrganizationProps {
  client: Api;
  watched: WatchedRepos;
  owner: string;
  tab: ProjectTab;
  /** The settings key the page is searched for. */
  field: string | undefined;
  guards: GuardsSearch;
}

/** The page of an organization or user, `owner`: everything set for all its watched repositories, and the guard's rules for them. */
export const OrganizationPage = ({ client, watched, owner, tab, field, guards }: OrganizationProps): ReactNode => (
  <Stack>
    <BackToProjects />
    <Shown {...watched} reads="repos">
      {({ repos }) => {
        const own = repos.filter(({ repo }) => ownerOf(repo).toLowerCase() === owner.toLowerCase());
        const [first] = own;
        if (first === undefined) return <Empty>{text('ui.project.unwatched', { repo: owner })}</Empty>;
        const name = ownerOf(first.repo);
        return (
          <Stack>
            <Heading name={name} />
            <ViewTabs
              tabs={['settings', 'guards']}
              tab={tab}
              name={(one) => text('ui.project.tab', { tab: one })}
              panels={{
                settings: (
                  <OwnerSettings
                    key={field}
                    client={client}
                    owner={name}
                    repos={own.map(({ repo }) => repo)}
                    clone={own.find(({ clone }) => clone !== null)?.repo}
                    field={field}
                    changed={watched.refresh}
                  />
                ),
                guards: <GuardRules client={client} search={guards} place={{ owner: name }} />,
              }}
            />
          </Stack>
        );
      }}
    </Shown>
  </Stack>
);
