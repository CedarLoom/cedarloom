import { Anchor, Stack, Text } from '@mantine/core';
import { Link } from '@tanstack/react-router';
import type { ReactNode } from 'react';
import type { Api } from './api.ts';
import { StatusBadge } from './badge.tsx';
import { Empty, Listing, None } from './listing.tsx';
import { WithFindings } from './findings.tsx';
import { dataOf, Failed, failureOf, Pending, type Renewed, Shown, useAnswer } from './load.tsx';
import { text } from './message.ts';
import type { components } from './openapi.d.ts';
import { OwnerHeader, useClosedOwners } from './owner-list.tsx';
import { Scoped } from './repo-scope.tsx';
import { pullFix } from './row-actions.ts';
import { tokensText } from './task-format.ts';
import type { WatchedRepos } from './watched-repos.ts';
import { When } from './when.tsx';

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
  'main',
  'release',
  'tokens_7d',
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

// Changes and Settings act on the clone, so a project without one links only Settings for the user config.
const Links = ({ repo, clone }: Watched): ReactNode => (
  <Stack gap={6}>
    {clone !== null && (
      <Link to="/changes" search={{ clone: repo }} aria-label={text('ui.projects.link', { view: 'changes', repo })}>
        {text('ui.view', { view: 'changes' })}
      </Link>
    )}
    <Link to="/board" search={{ repo }} aria-label={text('ui.projects.link', { view: 'board', repo })}>
      {text('ui.view', { view: 'board' })}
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

// The latest release's tag, linked, and when it was published.
const Release = ({ release }: { release: State['release'] }): ReactNode =>
  release === null ? (
    <None />
  ) : (
    <Stack gap={0}>
      <Anchor href={release.url} target="_blank" rel="noreferrer">
        {release.tag}
      </Anchor>
      {release.published !== null && <When time={release.published} />}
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

// A project's row: what the watch list, the overview, GitHub's read and the cost report say of it, a dash until read.
const rowOf = (project: Watched, { overview, states, cost }: Reads): readonly [string, ...ReactNode[]] => {
  const { repo, clone } = project;
  const state = states?.projects.find((one) => one.repo === repo);
  const issues = issuesOf(state, overview, repo);
  return [
    repo,
    <Stack key="repo" gap={0}>
      <Text span fw={600}>
        {repo.slice(repo.indexOf('/') + 1)}
      </Text>
      {clone === null ? (
        <None />
      ) : (
        <Text span size="xs" c="dimmed" ff="monospace" style={{ whiteSpace: 'nowrap' }}>
          {clone}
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
    shownOr(state, ({ checks }) => <MainChecks checks={checks} />),
    shownOr(state, ({ release }) => <Release release={release} />),
    shownOr(cost?.rows, (rows) =>
      tokensText(rows.filter((row) => row.repo === repo).reduce((sum, row) => sum + (row.tokens ?? 0), 0)),
    ),
    <Links key="links" {...project} />,
  ];
};

// The projects of each organization under its header, which folds them away.
const Owners = ({ projects, reads }: { projects: readonly Watched[]; reads: Reads }): ReactNode => {
  const { closed, toggle } = useClosedOwners();
  const owners = [...new Set(projects.map(({ repo }) => repo.slice(0, repo.indexOf('/'))))].toSorted();
  return owners.map((owner) => {
    const own = projects
      .filter(({ repo }) => repo.startsWith(`${owner}/`))
      .toSorted((a, b) => a.repo.localeCompare(b.repo));
    const open = !closed.has(owner);
    return (
      <section key={owner} aria-label={owner}>
        <OwnerHeader owner={owner} count={own.length} open={open} onToggle={() => toggle(owner)} />
        {open && <Listing columns={COLUMNS} numbers={NUMBERS} rows={own.map((one) => rowOf(one, reads))} />}
      </section>
    );
  });
};

/**
 * Every watched repository under its organization: its clone, running workers, open pull requests (those for the owner
 * and those ready to merge), open and ready issues, main's checks, last release and the tokens of the last 7 days, with
 * links to its Changes, Board and Settings. Each figure shows once its read answers; a read that fails says so below.
 */
export const Projects = ({ client, watched }: { client: Api; watched: WatchedRepos }): ReactNode => {
  const overview = useAnswer(['overview'], () => client.GET('/api/overview'), REFRESH_MS);
  const states = useAnswer(['projects'], () => client.GET('/api/projects'), REFRESH_MS);
  const cost = useAnswer(['cost', COST], () => client.GET('/api/cost', { params: { query: COST } }));
  const read: Renewed<unknown>[] = [overview, states, cost];
  const reads = { overview: dataOf(overview.answered), states: dataOf(states.answered), cost: dataOf(cost.answered) };
  // The tables wait for every read, so no figure arriving later widens a column.
  if (read.some(({ answered }) => answered === null)) return <Pending reads="repos" />;
  return (
    <Stack>
      <Shown {...watched} reads="repos">
        {({ repos }) =>
          repos.length === 0 ? (
            <Empty>{text('ui.projects.empty')}</Empty>
          ) : (
            <WithFindings findings={[...(reads.overview?.findings ?? []), ...(reads.states?.findings ?? [])]}>
              <Scoped refs={repos.map(({ repo }) => repo)}>
                {(keep) => <Owners projects={repos.filter(({ repo }) => keep(repo))} reads={reads} />}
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
