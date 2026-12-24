import { Anchor, Stack, Text, VisuallyHidden } from '@mantine/core';
import { Link } from '@tanstack/react-router';
import type { ReactNode } from 'react';
import type { Api } from './api.ts';
import { StatusBadge } from './badge.tsx';
import { Empty, Listing, None } from './listing.tsx';
import { WithFindings } from './findings.tsx';
import { type Answered, dataOf, Failed, failureOf, Pending, type Renewed, Shown, useAnswer } from './load.tsx';
import { text } from './message.ts';
import type { components } from './openapi.d.ts';
import { OwnerSections } from './owner-list.tsx';
import { Scoped } from './repo-scope.tsx';
import { pullFix } from './row-actions.ts';
import { tokensText } from './task-format.ts';
import type { WatchedRepos } from './watched-repos.ts';
import { When } from './when.tsx';
import { WorkModeControl } from './work-mode.tsx';

type Schemas = components['schemas'];
type Watched = Schemas['WatchedRepos']['repos'][number];

const REFRESH_MS = 60_000;
const COST = { since: '7d', by: 'day' } as const;
const COLUMNS = [
  'repo',
  'workers',
  'open_pulls',
  'owner_pulls',
  'ready_pulls',
  'open_issues',
  'ready_issues',
  'latest_merged',
  'main',
  'release',
  'tokens_7d',
  'clone',
  'links',
] as const;
const NUMBERS = [
  'workers',
  'open_pulls',
  'owner_pulls',
  'ready_pulls',
  'open_issues',
  'ready_issues',
  'tokens_7d',
] as const;

// What the views already read, each null until it answers.
interface Reads {
  overview: Schemas['WatcherOverview'] | null;
  states: Schemas['ProjectStates'] | null;
  cost: Schemas['CostReport'] | null;
}

// Settings acts on the clone, so a project without one links only Settings for the user config.
const Links = ({ repo, clone }: Watched): ReactNode => (
  <Stack gap={6}>
    <Link to="/history" search={{ repo }} aria-label={text('ui.projects.link', { view: 'history', repo })}>
      {text('ui.view', { view: 'history' })}
    </Link>
    <Link to="/board" search={{ repo }} aria-label={text('ui.projects.link', { view: 'board', repo })}>
      {text('ui.view', { view: 'board' })}
    </Link>
    <Link to="/pulls" search={{ repo }} aria-label={text('ui.projects.link', { view: 'pulls', repo })}>
      {text('ui.view', { view: 'pulls' })}
    </Link>
    <Link to="/tasks" search={{ repo }} aria-label={text('ui.projects.link', { view: 'tasks', repo })}>
      {text('ui.view', { view: 'tasks' })}
    </Link>
    <Link
      to="/settings"
      search={clone === null ? {} : { clone: repo }}
      aria-label={text('ui.projects.link', { view: 'settings', repo })}
    >
      {text('ui.view', { view: 'settings' })}
    </Link>
  </Stack>
);

// GitHub's rolled-up state of main's checks as the checks badge names it; one GitHub still expects counts as pending.
const MainChecks = ({ checks }: { checks: Schemas['ProjectStates']['projects'][number]['checks'] }): ReactNode => {
  if (checks === null) return <None />;
  const status = checks === 'EXPECTED' ? 'pending' : checks.toLowerCase();
  return (
    <StatusBadge kind="checks" status={status}>
      {text('ui.checks', { checks: status })}
    </StatusBadge>
  );
};

type Pulls = Schemas['WatcherOverview']['pullRequests'];
type State = Schemas['ProjectStates']['projects'][number];

// A cell of a read not answered yet, or of a repository it holds nothing of: a dash.
const shownOr = <T,>(value: T | undefined, cell: (value: T) => ReactNode): ReactNode =>
  value === undefined ? <None /> : cell(value);

// The open pull requests, those for the owner and those ready to merge, as Home counts them.
const pullCells = (pulls: Pulls | undefined): ReactNode[] =>
  [
    () => true,
    (pull: Pulls[number]) => pull.needsOwner !== null,
    (pull: Pulls[number]) => {
      const fix = pullFix(pull);
      return fix?.kind === 'owner' && fix.label === 'merge';
    },
  ].map((counted) => shownOr(pulls, (own) => String(own.filter(counted).length)));

// The latest release's tag, linked, when it was published, and the commits on the default branch since.
const Release = ({ release, unreleased }: { release: State['release']; unreleased: State['unreleased'] }): ReactNode =>
  release === null ? (
    <None />
  ) : (
    <Stack gap={0}>
      <Anchor href={release.url} target="_blank" rel="noreferrer">
        {release.tag}
      </Anchor>
      {release.published !== null && <When time={release.published} />}
      {unreleased !== null && (
        <Text span size="xs" c="dimmed">
          {text('ui.projects.unreleased', { count: unreleased })}
        </Text>
      )}
    </Stack>
  );

// The latest pull request merged into the default branch: its title, linked, then its author and when it merged.
const LatestMerged = ({ merged }: { merged: State['latestMerged'] }): ReactNode =>
  merged === null ? (
    <None />
  ) : (
    <Stack gap={0} maw="7rem">
      <Anchor href={merged.url} target="_blank" rel="noreferrer" title={merged.title} lineClamp={2}>
        {`#${String(merged.number)} ${merged.title}`}
      </Anchor>
      <Text span size="xs" c="dimmed">
        {merged.author !== null && `${merged.author} · `}
        <When time={merged.merged} />
      </Text>
    </Stack>
  );

type Clone = NonNullable<State['clone']>;

// How the clone stands to its upstream: on no branch, no upstream, in step, behind, ahead or both.
const syncOf = ({ branch, behind, ahead }: Clone): 'detached' | 'none' | 'synced' | 'behind' | 'ahead' | 'diverged' => {
  if (branch === null) return 'detached';
  if (behind === null || ahead === null) return 'none';
  if (behind > 0 && ahead > 0) return 'diverged';
  if (behind > 0) return 'behind';
  return ahead > 0 ? 'ahead' : 'synced';
};

// The clone's commits behind and ahead of its upstream, as of its last fetch.
const CloneSync = ({ clone }: { clone: Clone }): ReactNode => {
  const sync = syncOf(clone);
  return (
    <StatusBadge kind="sync" status={sync}>
      {text('ui.projects.sync', { sync, behind: clone.behind ?? 0, ahead: clone.ahead ?? 0 })}
    </StatusBadge>
  );
};

// Whether the clone holds changes not committed.
const Uncommitted = ({ clone }: { clone: Clone }): ReactNode => {
  const tree = clone.dirty ? 'changed' : 'clean';
  return (
    <StatusBadge kind="tree" status={tree}>
      {text('ui.projects.tree', { tree })}
    </StatusBadge>
  );
};

// The clone's sync and uncommitted changes, two badges with their text, and its branch where that is not the default; a dash for a repository without a readable clone.
const cloneCell = (clone: State['clone'], defaultBranch: string | null): ReactNode =>
  clone === null ? (
    <None />
  ) : (
    <Stack gap={4} align="flex-start" title={text('ui.projects.fetched')}>
      <CloneSync clone={clone} />
      <VisuallyHidden>{text('ui.projects.fetched')}</VisuallyHidden>
      <Uncommitted clone={clone} />
      {clone.branch !== null && clone.branch !== defaultBranch && (
        <Text span size="xs" c="dimmed" ff="monospace" maw="7rem" truncate="end" title={clone.branch}>
          <VisuallyHidden>{`${text('ui.projects.clone-branch')} `}</VisuallyHidden>
          {clone.branch}
        </Text>
      )}
    </Stack>
  );

// The open issues GitHub counts and the ready ones the overview holds, once both answered; a repository the overview
// holds no ready read of has none ready.
const issuesOf = (
  state: State | undefined,
  overview: Reads['overview'],
  repo: string,
): { open: number; ready: number } | undefined =>
  state === undefined || overview === null
    ? undefined
    : { open: state.openIssues, ready: overview.ready.find((one) => one.repo === repo)?.issues.length ?? 0 };

// The end of a long clone path, which tells clones apart; the whole path is its title.
const shortPath = (path: string): string => {
  const letters = Array.from(path);
  return letters.length > 18 ? `…${letters.slice(-17).join('')}` : path;
};

// A project's row: what the watch list, the overview, GitHub's read and the cost report say of it, a dash until read.
const rowOf = (
  project: Watched,
  { overview, states, cost }: Reads,
  modes: { client: Api; done: () => void },
): readonly [string, ...ReactNode[]] => {
  const { repo, clone, workMode } = project;
  const state = states?.projects.find((one) => one.repo === repo);
  const issues = issuesOf(state, overview, repo);
  return [
    repo,
    <Stack key="repo" gap={0}>
      <Text span fw={600}>
        {repo.slice(repo.indexOf('/') + 1)}
      </Text>
      <WorkModeControl {...modes} repo={repo} mode={workMode} />
      {state?.defaultBranch != null && (
        <Text span size="xs" c="dimmed" ff="monospace">
          <VisuallyHidden>{`${text('ui.projects.default-branch')} `}</VisuallyHidden>
          {state.defaultBranch}
        </Text>
      )}
      {clone === null ? (
        <None />
      ) : (
        <Text span size="xs" c="dimmed" ff="monospace" title={clone}>
          {shortPath(clone)}
        </Text>
      )}
    </Stack>,
    // A set-aside job holds no worker slot, as Home counts them.
    shownOr(overview?.inProgress, (jobs) =>
      String(jobs.filter((job) => job.repo === repo && job.status !== 'waited out').length),
    ),
    ...pullCells(overview?.pullRequests.filter((pull) => pull.repo === repo)),
    shownOr(issues, ({ open }) => String(open)),
    shownOr(issues, ({ ready }) => String(ready)),
    shownOr(state, ({ latestMerged }) => <LatestMerged merged={latestMerged} />),
    shownOr(state, ({ checks }) => <MainChecks checks={checks} />),
    shownOr(state, ({ release, unreleased }) => <Release release={release} unreleased={unreleased} />),
    shownOr(cost?.rows, (rows) =>
      tokensText(rows.filter((row) => row.repo === repo).reduce((sum, row) => sum + (row.tokens ?? 0), 0)),
    ),
    shownOr(state, ({ clone: own, defaultBranch }) => cloneCell(own, defaultBranch)),
    <Links key="links" {...project} />,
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

/**
 * Every watched repository under its organization: its work mode, clone and default branch, running workers, open pull requests
 * (those for the owner and those ready to merge), open and ready issues, latest merged pull request, main's checks,
 * last release with the commits since it, the tokens of the last 7 days, and its clone's sync with its upstream and
 * uncommitted changes, with links to its History, Board, Pull requests, Tasks and Settings. Each figure shows once its read answers; a read
 * that fails says so below.
 */
export const Projects = ({ client, watched }: { client: Api; watched: WatchedRepos }): ReactNode => {
  const overview = useAnswer(['overview'], () => client.GET('/api/overview'), REFRESH_MS);
  const states = useAnswer(['projects'], () => client.GET('/api/projects'), REFRESH_MS);
  const cost = useAnswer(['cost', COST], () => client.GET('/api/cost', { params: { query: COST } }));
  const read: Renewed<unknown>[] = [overview, states, cost];
  const reads = { overview: dataOf(overview.answered), states: dataOf(states.answered), cost: dataOf(cost.answered) };
  const modes = { client, done: watched.refresh };
  // The tables wait for every read, so no figure arriving later widens a column.
  if (read.some(({ answered }) => answered === null)) return <Pending reads="repos" />;
  return (
    <Stack>
      <Shown {...watched} answered={withOldest(watched.answered, read)} reads="repos">
        {({ repos }) =>
          repos.length === 0 ? (
            <Empty>{text('ui.projects.empty')}</Empty>
          ) : (
            <WithFindings findings={[...(reads.overview?.findings ?? []), ...(reads.states?.findings ?? [])]}>
              <Scoped refs={repos.map(({ repo }) => repo)}>
                {(keep) => (
                  <OwnerSections repos={repos.filter(({ repo }) => keep(repo))}>
                    {(own) => (
                      <Listing
                        columns={COLUMNS}
                        dense
                        numbers={NUMBERS}
                        rows={own
                          .toSorted((a, b) => a.repo.localeCompare(b.repo))
                          .map((one) => rowOf(one, reads, modes))}
                      />
                    )}
                  </OwnerSections>
                )}
              </Scoped>
            </WithFindings>
          )
        }
      </Shown>
      {read.map(({ answered, again }, index) => {
        const message = failureOf(answered);
        return message === null ? null : <Failed key={String(index)} message={message} focus={false} again={again} />;
      })}
    </Stack>
  );
};
