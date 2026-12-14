import type { ReactNode } from 'react';
import type { Api } from './api.ts';
import { Listing } from './listing.tsx';
import { Load } from './load.tsx';
import { StatusBadge } from './badge.tsx';
import { text } from './message.ts';
import type { components } from './openapi.d.ts';

type Check = components['schemas']['SetupChecks']['checks'][number];

/** A check of `cedarloom doctor` as a row: its key, its id, its status and what it found. */
export const checkRow = ({ id, status, text: detail }: Check): [string, ...ReactNode[]] => [
  id,
  id,
  <StatusBadge kind="doctor" status={status}>
    {text('ui.doctor.status', { status })}
  </StatusBadge>,
  detail,
];

/** The checks of `cedarloom doctor`: the plugin, gh, the accounts, disk, the config, the rulesets and the watcher. */
export const Setup = ({ client }: { client: Api }): ReactNode => (
  <Load request={() => client.GET('/api/setup')}>
    {({ checks }) => (
      <Listing columns={['check', 'status', 'detail']} empty={text('ui.empty')} rows={checks.map(checkRow)} />
    )}
  </Load>
);
