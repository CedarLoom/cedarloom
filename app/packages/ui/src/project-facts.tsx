import { Anchor, Group, Skeleton, Stack, Text, VisuallyHidden } from '@mantine/core';
import type { ReactNode } from 'react';
import { StatusBadge } from './badge.tsx';
import { None } from './listing.tsx';
import { text } from './message.ts';
import type { components } from './openapi.d.ts';
import { costText } from './task-format.ts';
import { When } from './when.tsx';

type State = components['schemas']['ProjectStates']['projects'][number];

// GitHub's rolled-up state of main's checks as the checks badge names it; one GitHub still expects counts as pending.
const MainChecks = ({ checks }: { checks: State['checks'] }): ReactNode => {
  if (checks === null) return <None />;
  const status = checks === 'EXPECTED' ? 'pending' : checks.toLowerCase();
  return (
    <StatusBadge kind="checks" status={status}>
      {text('ui.checks', { checks: status })}
    </StatusBadge>
  );
};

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

// One fact under its name, over the full width of its text.
const Fact = ({ name, children }: { name: string; children: ReactNode }): ReactNode => (
  <Stack gap={4} align="flex-start">
    <Text size="sm" c="dimmed">
      {name}
    </Text>
    {children}
  </Stack>
);

const Cost = ({ cost }: { cost: number | null | undefined }): ReactNode => {
  if (cost === undefined) return <Skeleton h={16} w={60} />;
  return cost === null ? <None /> : <Text size="sm">{costText(cost)}</Text>;
};

// The clone's state, the branch it is on where that is another, and its folder.
const LocalCopy = ({
  clone,
  defaultBranch,
  path,
}: Pick<State, 'clone' | 'defaultBranch'> & { path: string | null }): ReactNode => (
  <Fact name={text('ui.project.fact', { fact: 'clone' })}>
    {clone === null ? (
      <None />
    ) : (
      <>
        <Group gap="xs" title={text('ui.projects.fetched')}>
          <CloneSync clone={clone} />
          <VisuallyHidden>{text('ui.projects.fetched')}</VisuallyHidden>
          <Uncommitted clone={clone} />
        </Group>
        {clone.branch !== null && clone.branch !== defaultBranch && (
          <Text size="xs" c="dimmed" ff="monospace">
            <VisuallyHidden>{`${text('ui.projects.clone-branch')} `}</VisuallyHidden>
            {clone.branch}
          </Text>
        )}
      </>
    )}
    {path !== null && (
      <Text size="xs" c="dimmed" ff="monospace" style={{ overflowWrap: 'anywhere' }}>
        {path}
      </Text>
    )}
  </Fact>
);

/** What GitHub and the clone at `path` say of a project: its main branch's checks, the last release with the changes since it, and the local copy. */
export const ProjectFacts = ({
  state,
  path,
  cost,
}: {
  state: State;
  path: string | null;
  /** The median cost of a merged pull request, null where none is known, undefined while it is read. */
  cost: number | null | undefined;
}): ReactNode => {
  const { checks, defaultBranch, release, unreleased, clone } = state;
  return (
    <Group gap="xl" align="flex-start">
      <Fact name={text('ui.project.fact', { fact: 'main' })}>
        <MainChecks checks={checks} />
        {defaultBranch !== null && (
          <Text size="xs" c="dimmed" ff="monospace">
            {defaultBranch}
          </Text>
        )}
      </Fact>
      <Fact name={text('ui.project.fact', { fact: 'release' })}>
        <Release release={release} unreleased={unreleased} />
      </Fact>
      <Fact name={text('ui.project.fact', { fact: 'cost' })}>
        <Cost cost={cost} />
      </Fact>
      <LocalCopy clone={clone} defaultBranch={defaultBranch} path={path} />
    </Group>
  );
};
