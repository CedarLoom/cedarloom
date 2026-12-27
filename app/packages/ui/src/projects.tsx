import { Anchor } from '@mantine/core';
import { Link } from '@tanstack/react-router';
import type { ReactNode } from 'react';
import type { Api } from './api.ts';
import { StatusBadge } from './badge.tsx';
import { WithFindings } from './findings.tsx';
import { ownerOf, shortRepoOf } from './github-page.ts';
import { Listing } from './listing.tsx';
import { type Answered, dataOf, FailedAnswer, Pending, type Renewed, Shown } from './load.tsx';
import { text } from './message.ts';
import { NoProject } from './no-project.tsx';
import type { components } from './openapi.d.ts';
import { OwnerSections } from './owner-list.tsx';
import { useProjectReads } from './project-reads.ts';
import { type ProjectState, stateOf, type WorkReads, workOf } from './project-work.ts';
import { Scoped } from './repo-scope.tsx';
import { jobStatusText } from './starts.tsx';
import type { WatchedRepos } from './watched-repos.ts';
import { type ModeChange, useModeSaid, WorkModeControl } from './work-mode.tsx';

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

// The projects of each organization, whose heading leads to the settings of all of them.
const Tables = ({
  repos,
  ...row
}: {
  repos: readonly Watched[];
  reads: Parameters<typeof rowOf>[1];
  modes: Parameters<typeof rowOf>[2];
}): ReactNode => (
  <Scoped refs={repos.map(({ repo }) => repo)}>
    {(keep) => (
      <OwnerSections
        repos={repos.filter(({ repo }) => keep(repo))}
        aside={(owner) => (
          <Anchor size="sm" renderRoot={(props) => <Link to="/projects/$owner" params={{ owner }} {...props} />}>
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
    )}
  </Scoped>
);

/**
 * Every watched repository under its organization, whose heading leads to the settings of all its projects: its name, which
 * opens its page, its work mode, its one state and how many pull requests are open. A read that fails says so below.
 */
export const Projects = ({ client, watched }: { client: Api; watched: WatchedRepos }): ReactNode => {
  const { overview, states, steps, queue } = useProjectReads(client);
  const read: Renewed<unknown>[] = [overview, states, steps, queue];
  // Outside the tables: a project set to Off leaves them, and its Undo stays.
  const modeSaid = useModeSaid(
    client,
    {
      name: (repo) => text('ui.work-mode.name', { repo }),
      words: ({ repo, to }) => text('ui.work-mode.said', { repo: shortRepoOf(repo), mode: to }),
    },
    watched.refresh,
  );
  const done = (change: ModeChange): void => {
    watched.refresh();
    if (change.from !== change.to) modeSaid.changed(change);
  };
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
        {({ repos }) =>
          repos.length === 0 ? (
            <NoProject />
          ) : (
            <WithFindings findings={[...(reads.overview?.findings ?? []), ...(reads.states?.findings ?? [])]}>
              <Tables repos={repos} reads={reads} modes={{ client, done }} />
            </WithFindings>
          )
        }
      </Shown>
      {modeSaid.said}
      {read.map(({ answered, again }, index) => (
        <FailedAnswer key={String(index)} answered={answered} again={again} />
      ))}
    </>
  );
};
