import type { ReactNode } from 'react';
import type { Api } from './api.ts';
import { Listing } from './listing.tsx';
import { Load } from './load.tsx';
import { StatusBadge } from './badge.tsx';
import { text } from './message.ts';

/** The checks of `cedarloom doctor`: the plugin, gh, the accounts, disk, the config, the rulesets and the watcher. */
export const Setup = ({ client }: { client: Api }): ReactNode => (
  <Load request={() => client.GET('/api/setup')}>
    {({ checks }) => (
      <Listing
        columns={['check', 'status', 'detail']}
        empty={text('ui.empty')}
        rows={checks.map(({ id, status, text: detail }) => [
          id,
          id,
          <StatusBadge kind="doctor" status={status}>
            {text('ui.doctor.status', { status })}
          </StatusBadge>,
          detail,
        ])}
      />
    )}
  </Load>
);
