import { Anchor, Group, Stack, Title } from '@mantine/core';
import { Link } from '@tanstack/react-router';
import type { ReactNode } from 'react';
import type { Api } from './api.ts';
import { useLinks } from './github-page.ts';
import { Empty } from './listing.tsx';
import { dataOf, focused, Shown } from './load.tsx';
import { text } from './message.ts';
import { FirstStepsLink } from './no-project.tsx';
import type { components } from './openapi.d.ts';
import { ProjectOverview } from './project-overview.tsx';
import type { WatchedRepos } from './watched-repos.ts';
import { type ModeChange, useWorkModes, WorkModeControl } from './work-mode.tsx';

/** The way back to the list of projects, which takes the focus as the page opens. */
const BackToProjects = (): ReactNode => (
  <Anchor
    className="lone-link"
    ref={focused}
    size="sm"
    w="fit-content"
    renderRoot={(props) => <Link to="/projects" {...props} />}
  >
    {text('ui.project.back')}
  </Anchor>
);

// The project's page on its host, where known.
const HostLink = ({ repo }: { repo: string }): ReactNode => {
  const page = useLinks().page(repo, null);
  return page === null ? null : (
    <Anchor href={page} target="_blank" rel="noreferrer" size="sm">
      GitHub
    </Anchor>
  );
};

// The project's work mode, the way to its settings and the link to its host, beside its name.
const Controls = ({
  client,
  done,
  project: { repo, workMode },
}: {
  client: Api;
  done: (change: ModeChange) => void;
  project: components['schemas']['WatchedRepos']['repos'][number];
}): ReactNode => (
  <>
    <WorkModeControl client={client} repo={repo} mode={workMode} done={done} />
    <Anchor size="sm" renderRoot={(props) => <Link to="/settings" search={{ place: repo }} {...props} />}>
      {text('ui.view', { view: 'settings' })}
    </Anchor>
    <HostLink repo={repo} />
  </>
);

/** The page of the watched repository `repo`, as owner/repo, under its name: its work mode, then what happens in it. */
export const ProjectPage = ({
  client,
  watched,
  repo,
}: {
  client: Api;
  watched: WatchedRepos;
  repo: string;
}): ReactNode => {
  const { done, said } = useWorkModes(client);
  // GitHub names repositories without case, so an address in another case finds its project.
  const named = (one: { repo: string }): boolean => one.repo.toLowerCase() === repo.toLowerCase();
  const found = dataOf(watched.answered)?.repos.find(named);
  return (
    <Stack>
      <BackToProjects />
      <Group gap="md" align="flex-start">
        <Title order={1} size="h2">
          {found?.repo ?? repo}
        </Title>
        {found !== undefined && <Controls client={client} done={done} project={found} />}
      </Group>
      {said}
      <Shown {...watched} reads="repos">
        {({ repos }) => {
          const project = repos.find(named);
          return project === undefined ? (
            // The list holds no project that is Off, so an empty one is also the state after turning the last one off.
            <Empty below={repos.length === 0 ? <FirstStepsLink /> : undefined}>
              {text('ui.project.unwatched', { repo })}
            </Empty>
          ) : (
            <ProjectOverview client={client} repo={project.repo} path={project.clone} />
          );
        }}
      </Shown>
    </Stack>
  );
};
