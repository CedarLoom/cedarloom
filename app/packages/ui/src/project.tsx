import { Anchor, Group, Stack, Title } from '@mantine/core';
import { Link } from '@tanstack/react-router';
import type { ReactNode } from 'react';
import type { Api } from './api.ts';
import { useLinks } from './github-page.ts';
import { Empty } from './listing.tsx';
import { focused, Shown } from './load.tsx';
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

// The project's name, work mode, the way to its settings and the link to its host over what happens in it.
const Project = ({
  client,
  done,
  project: { repo, clone, workMode },
}: {
  client: Api;
  done: (change: ModeChange) => void;
  project: components['schemas']['WatchedRepos']['repos'][number];
}): ReactNode => (
  <Stack>
    <Group gap="md">
      <Title order={2}>{repo}</Title>
      <WorkModeControl client={client} repo={repo} mode={workMode} done={done} />
      <Anchor size="sm" renderRoot={(props) => <Link to="/settings" search={{ place: repo }} {...props} />}>
        {text('ui.view', { view: 'settings' })}
      </Anchor>
      <HostLink repo={repo} />
    </Group>
    <ProjectOverview client={client} repo={repo} path={clone} />
  </Stack>
);

/** The page of the watched repository `repo`, as owner/repo: its work mode, then what happens in it. */
export const ProjectPage = ({
  client,
  watched,
  repo,
}: {
  client: Api;
  watched: WatchedRepos;
  repo: string;
}): ReactNode => {
  const { done, said } = useWorkModes(client, watched);
  return (
    <Stack>
      <BackToProjects />
      {said}
      <Shown {...watched} reads="repos">
        {({ repos }) => {
          // GitHub names repositories without case, so an address in another case finds its project.
          const project = repos.find((one) => one.repo.toLowerCase() === repo.toLowerCase());
          return project === undefined ? (
            // The list holds no project that is Off, so an empty one is also the state after turning the last one off.
            <Empty below={repos.length === 0 ? <FirstStepsLink /> : undefined}>
              {text('ui.project.unwatched', { repo })}
            </Empty>
          ) : (
            <Project client={client} done={done} project={project} />
          );
        }}
      </Shown>
    </Stack>
  );
};
