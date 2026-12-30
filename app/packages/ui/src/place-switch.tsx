import { Select } from '@mantine/core';
import { useNavigate } from '@tanstack/react-router';
import type { ReactNode } from 'react';
import { ownerOf } from './github-page.ts';
import { dataOf } from './load.tsx';
import { text } from './message.ts';
import type { WatchedRepos } from './watched-repos.ts';

// The value of all projects, which no organization or project can be named.
const ALL = '/';

// The organizations of the watched repositories `repos`, each once.
const ownersOf = (repos: readonly string[]): string[] => [
  ...new Map(repos.map((repo) => [ownerOf(repo).toLowerCase(), ownerOf(repo)])).values(),
];

/** The place the settings show: all projects, an organization or a project, in a list with search. */
export const PlaceSwitch = ({ watched, place }: { watched: WatchedRepos; place: string | undefined }): ReactNode => {
  const navigate = useNavigate();
  const repos = dataOf(watched.answered)?.repos.map(({ repo }) => repo) ?? [];
  const owners = ownersOf(repos);
  const named = [...owners, ...repos].find((one) => one.toLowerCase() === place?.toLowerCase());
  const groups = [
    { group: text('ui.settings.places', { kind: 'organization' }), items: owners },
    { group: text('ui.settings.places', { kind: 'project' }), items: repos },
  ].filter(({ items }) => items.length > 0);
  return (
    <Select
      label={text('ui.settings.place')}
      searchable
      allowDeselect={false}
      nothingFoundMessage={text('ui.settings.no-place')}
      w="100%"
      maw={320}
      value={named ?? place ?? ALL}
      data={[
        { value: ALL, label: text('ui.settings.all-projects') },
        // The place of the address shows before the projects are read.
        ...(place !== undefined && named === undefined ? [{ value: place, label: place }] : []),
        ...groups,
      ]}
      onChange={(value) => {
        if (value !== null) void navigate({ to: '.', search: { place: value === ALL ? undefined : value } });
      }}
    />
  );
};
