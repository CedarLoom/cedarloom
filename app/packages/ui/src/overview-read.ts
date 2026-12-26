import type { Api } from './api.ts';
import { type RowsFirst, useRowsFirst } from './load.tsx';
import type { components } from './openapi.d.ts';

/** The overview, those of its rows the files of this machine give until GitHub is read. */
export const useOverview = (client: Api): RowsFirst<components['schemas']['WatcherOverview']> =>
  useRowsFirst(['overview'], {
    request: () => client.GET('/api/overview'),
    rows: () => client.GET('/api/overview/rows'),
    some: ({ inProgress, pullRequests, ready }) =>
      inProgress.length + pullRequests.length > 0 || ready.some(({ issues }) => issues.length > 0),
  });
