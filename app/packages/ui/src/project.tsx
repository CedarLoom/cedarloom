import { Anchor, Group, Stack, Title } from '@mantine/core';
import { Link } from '@tanstack/react-router';
import type { ReactNode } from 'react';
import type { Api } from './api.ts';
import { ExtensionSlotSection } from './extension-slot.tsx';
import { useLinks } from './github-page.ts';
import { GuardRules } from './guards.tsx';
import { Empty } from './listing.tsx';
import { focused, Shown } from './load.tsx';
import { text } from './message.ts';
import { FirstStepsLink } from './no-project.tsx';
import type { components } from './openapi.d.ts';
import { ProjectOverview } from './project-overview.tsx';
import { ProjectSettingsTab } from './project-settings.tsx';
import type { GuardsSearch, ProjectTab } from './view-search.ts';
import { ViewTabs } from './view-tabs.tsx';
import type { WatchedRepos } from './watched-repos.ts';
import { type ModeChange, useWorkModes, WorkModeControl } from './work-mode.tsx';

/** The way back to the list of projects, which takes the focus as the page opens. */
export const BackToProjects = (): ReactNode => (
  <Anchor ref={focused} size="sm" w="fit-content" renderRoot={(props) => <Link to="/projects" {...props} />}>
    {text('ui.project.back')}
  </Anchor>
);

interface PageProps {
  client: Api;
  watched: WatchedRepos;
  tab: ProjectTab;
  /** The settings key the Settings tab is searched for. */
  field: string | undefined;
  guards: GuardsSearch;
}

// The project's page on its host, where known.
const HostLink = ({ repo }: { repo: string }): ReactNode => {
  const page = useLinks().page(repo, null);
  return page === null ? null : (
    <Anchor href={page} target="_blank" rel="noreferrer" size="sm">
      GitHub
    </Anchor>
  );
};

// The project's name, work mode and link to its host over its tabs.
const Project = ({
  client,
  watched,
  tab,
  field,
  guards,
  done,
  project: { repo, clone, workMode },
}: PageProps & {
  done: (change: ModeChange) => void;
  project: components['schemas']['WatchedRepos']['repos'][number];
}): ReactNode => (
  <Stack>
    <Group gap="md">
      <Title order={2}>{repo}</Title>
      <WorkModeControl client={client} repo={repo} mode={workMode} done={done} />
      <HostLink repo={repo} />
    </Group>
    <ViewTabs
      tabs={['overview', 'settings', 'guards']}
      tab={tab}
      name={(one) => text('ui.project.tab', { tab: one })}
      panels={{
        overview: <ProjectOverview client={client} repo={repo} path={clone} />,
        settings: (
          <Stack gap="xl">
            <ProjectSettingsTab
              key={field}
              client={client}
              repo={repo}
              cloned={clone !== null}
              field={field}
              changed={watched.refresh}
            />
            <ExtensionSlotSection client={client} slot="settings.section" contexts={[{ repo }]} />
          </Stack>
        ),
        guards: (
          <GuardRules
            client={client}
            watched={watched}
            search={guards}
            place={clone === null ? { repo } : { clone: repo }}
          />
        ),
      }}
    />
  </Stack>
);

/** The page of the watched repository `repo`, as owner/repo: its work mode, then what happens in it and everything set for it. */
export const ProjectPage = ({ repo, ...page }: PageProps & { repo: string }): ReactNode => {
  const { done, said } = useWorkModes(page.client, page.watched);
  return (
    <Stack>
      <BackToProjects />
      {said}
      <Shown {...page.watched} reads="repos">
        {({ repos }) => {
          // GitHub names repositories without case, so an address in another case finds its project.
          const project = repos.find((one) => one.repo.toLowerCase() === repo.toLowerCase());
          return project === undefined ? (
            // The list holds no project that is Off, so an empty one is also the state after turning the last one off.
            <Empty below={repos.length === 0 ? <FirstStepsLink /> : undefined}>
              {text('ui.project.unwatched', { repo })}
            </Empty>
          ) : (
            <Project {...page} done={done} project={project} />
          );
        }}
      </Shown>
    </Stack>
  );
};
