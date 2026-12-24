import { Stack, Title } from '@mantine/core';
import type { ReactNode } from 'react';
import type { Api } from './api.ts';
import { ownerOf } from './github-page.ts';
import { Empty } from './listing.tsx';
import { Shown } from './load.tsx';
import { text } from './message.ts';
import { BackToProjects } from './project.tsx';
import { OwnerSettings } from './project-settings.tsx';
import type { WatchedRepos } from './watched-repos.ts';

/** The page of an organization or user, `owner`: everything set for all its watched repositories. */
export const OrganizationPage = ({
  client,
  watched,
  owner,
  field,
}: {
  client: Api;
  watched: WatchedRepos;
  owner: string;
  /** The settings key the page is searched for. */
  field: string | undefined;
}): ReactNode => (
  <Stack>
    <BackToProjects />
    <Shown {...watched} reads="repos">
      {({ repos }) => {
        const own = repos.filter(({ repo }) => ownerOf(repo).toLowerCase() === owner.toLowerCase());
        const [first] = own;
        if (first === undefined) return <Empty>{text('ui.project.unwatched', { repo: owner })}</Empty>;
        return (
          <Stack>
            <Title order={2}>{ownerOf(first.repo)}</Title>
            <OwnerSettings
              key={field}
              client={client}
              owner={ownerOf(first.repo)}
              clone={own.find(({ clone }) => clone !== null)?.repo}
              field={field}
              changed={watched.refresh}
            />
          </Stack>
        );
      }}
    </Shown>
  </Stack>
);
