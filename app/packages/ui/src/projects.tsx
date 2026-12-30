import { offProjects } from '@cedarloom/core';
import { Anchor, Title } from '@mantine/core';
import { Link } from '@tanstack/react-router';
import type { ReactNode } from 'react';
import type { Api } from './api.ts';
import { StatusBadge } from './badge.tsx';
import { configKey } from './config-clone.ts';
import { WithFindings } from './findings.tsx';
import { FoldSection } from './fold-section.tsx';
import { ownerOf, shortRepoOf } from './github-page.ts';
import { Listing } from './listing.tsx';
import { type Answered, dataOf, FailedAnswer, Pending, type Renewed, Shown, useAnswer } from './load.tsx';
import { text } from './message.ts';
import { NoProject } from './no-project.tsx';
import type { components } from './openapi.d.ts';
import { OwnerSections } from './owner-list.tsx';
import { useProjectReads } from './project-reads.ts';
import { type ProjectState, stateOf, type WorkReads, workOf } from './project-work.ts';
import { Scoped } from './repo-scope.tsx';
import { jobStatusText } from './starts.tsx';
import type { WatchedRepos } from './watched-repos.ts';
import { type ModeChange, useWorkModes, WorkModeControl } from './work-mode.tsx';

type Schemas = components['schemas'];
type Watched = Schemas['WatchedRepos']['repos'][number];

const COLUMNS = ['repo', 'work_mode', 'state', 'open_pulls'] as const;

// The state in a few words; a set-aside job's reason is its status.
const wordsOf = (state: ProjectState): string => {
  if (state.state === 'needs')
    return text('ui.project.needs', { count: state.count, questions: String(state.questions) });
  if (state.state === 'working') return text('ui.project.working', { count: state.count });
  if (state.state === 'waiting')
    return text('ui.project.waiting', { count: state.count, reason: jobStatusText(state.reason) });
  return text('ui.project.state', { state: state.state });
};

// A project's row: its name, which opens its page, its work mode, its one state and its open pull requests.
const rowOf = (
  { repo, workMode }: Watched,
  { states, ...reads }: WorkReads & { states: Schemas['ProjectStates'] | null },
  modes: { client: Api; done: (change: ModeChange) => void },
): readonly [string, ...ReactNode[]] => {
  const work = workOf(repo, reads);
  const state = stateOf(work, states?.projects.find((one) => one.repo === repo)?.checks);
  const params = { owner: ownerOf(repo), repo: shortRepoOf(repo) };
  return [
    repo,
    <Anchor key="repo" fw={600} renderRoot={(props) => <Link to="/projects/$owner/$repo" params={params} {...props} />}>
      {shortRepoOf(repo)}
    </Anchor>,
    <WorkModeControl key="mode" {...modes} repo={repo} mode={workMode} />,
    <StatusBadge key="state" kind="project" status={state.state}>
      {wordsOf(state)}
    </StatusBadge>,
    reads.overview === null ? null : String(work.pulls.length),
  ];
};

// The watch list's answer with the age of the oldest answer the tables show; one whose newer read failed goes first.
const withOldest = <T,>(watched: Answered<T>, read: readonly Renewed<unknown>[]): Answered<T> => {
  if (watched === null || watched === 'unreachable') return watched;
  const kept = [watched, ...read.map(({ answered }) => answered)]
    .flatMap((one) => (one === null || one === 'unreachable' || one.kept === null ? [] : [one.kept]))
    .toSorted((a, b) => Number(b.failure !== null) - Number(a.failure !== null) || a.at - b.at);
  return { ...watched, kept: kept[0] ?? null };
};

// The projects that are off, folded away: the menu of each switches it on again. Its page would hold nothing, so no name links there.
const OffProjects = ({ repos, modes }: { repos: readonly string[]; modes: Parameters<typeof rowOf>[2] }): ReactNode =>
  repos.length > 0 && (
    <FoldSection
      id="projects-off"
      title={
        <Title order={2} size="h4" id="projects-off">
          {text('ui.work-mode', { mode: 'off' })}
        </Title>
      }
      note={String(repos.length)}
      startOpen={false}
      forceOpen={false}
    >
      <Listing
        columns={['repo', 'work_mode']}
        rows={repos.map((repo) => [repo, repo, <WorkModeControl key="mode" {...modes} repo={repo} mode="off" />])}
      />
    </FoldSection>
  );

// The projects of each organization, whose heading leads to the settings of all of them, then the ones that are off.
const Tables = ({
  repos,
  off,
  ...row
}: {
  repos: readonly Watched[];
  off: readonly string[];
  reads: Parameters<typeof rowOf>[1];
  modes: Parameters<typeof rowOf>[2];
}): ReactNode => (
  <Scoped refs={[...repos.map(({ repo }) => repo), ...off]}>
    {(keep) => (
      <>
        <OwnerSections
          repos={repos.filter(({ repo }) => keep(repo))}
          aside={(owner) => (
            <Anchor
              className="lone-link"
              size="sm"
              renderRoot={(props) => <Link to="/projects/$owner" params={{ owner }} {...props} />}
            >
              {text('ui.organization.link', { owner })}
            </Anchor>
          )}
        >
          {(own) => (
            <Listing
              columns={COLUMNS}
              numbers={['open_pulls']}
              rows={own.toSorted((a, b) => a.repo.localeCompare(b.repo)).map((one) => rowOf(one, row.reads, row.modes))}
            />
          )}
        </OwnerSections>
        <OffProjects repos={off.filter(keep)} modes={row.modes} />
      </>
    )}
  </Scoped>
);

// The watched projects that are on, and the names of those that are off: the list holds one only right after its change, the user config all.
const splitOff = (repos: readonly Watched[], configured: readonly string[]): { on: Watched[]; off: string[] } => {
  const listed = new Set(repos.map(({ repo }) => repo.toLowerCase()));
  return {
    on: repos.filter(({ workMode }) => workMode !== 'off'),
    off: [
      ...repos.flatMap(({ repo, workMode }) => (workMode === 'off' ? [repo] : [])),
      ...configured.filter((repo) => !listed.has(repo.toLowerCase())),
    ].toSorted((a, b) => a.localeCompare(b)),
  };
};

/**
 * Every watched repository under its organization, whose heading leads to the settings of all its projects: its name, which
 * opens its page, its work mode, its one state and how many pull requests are open; then the ones that are off, folded away. A read that fails says so below.
 */
export const Projects = ({ client, watched }: { client: Api; watched: WatchedRepos }): ReactNode => {
  const { overview, states, steps, queue } = useProjectReads(client);
  const settings = useAnswer(configKey('settings', undefined), () => client.GET('/api/settings'));
  const read: Renewed<unknown>[] = [overview, states, steps, queue, settings];
  const { done, said } = useWorkModes(client, watched);
  const configured = offProjects(dataOf(settings.answered)?.values.user ?? {});
  const reads = {
    overview: dataOf(overview.answered),
    states: dataOf(states.answered),
    steps: dataOf(steps.answered),
    queue: dataOf(queue.answered),
  };
  // The tables wait for every read, so no state changes under the reader.
  if (read.some(({ answered }) => answered === null)) return <Pending reads="repos" />;
  return (
    <>
      <Shown {...watched} answered={withOldest(watched.answered, read)} reads="repos">
        {({ repos }) => {
          const { on, off } = splitOff(repos, configured);
          return on.length + off.length === 0 ? (
            <NoProject />
          ) : (
            <WithFindings findings={[...(reads.overview?.findings ?? []), ...(reads.states?.findings ?? [])]}>
              <Tables repos={on} off={off} reads={reads} modes={{ client, done }} />
            </WithFindings>
          );
        }}
      </Shown>
      {said}
      {read.map(({ answered, again }, index) => (
        <FailedAnswer key={String(index)} answered={answered} again={again} />
      ))}
    </>
  );
};
