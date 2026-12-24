import { useSearch } from '@tanstack/react-router';
import type { ReactNode } from 'react';
import type { Api } from './api.ts';
import { Health } from './health.tsx';
import { Logs } from './logs.tsx';
import { text } from './message.ts';
import { ResourcesView } from './resources.tsx';
import { useAccounts } from './use-accounts.ts';
import { ViewTabs } from './view-tabs.tsx';

/**
 * Health's tabs, the one the address names open: the overview of the watcher and its checks, what CedarLoom uses on the
 * machine, and the watcher's log lines.
 */
export const HealthTabs = ({ client }: { client: Api }): ReactNode => {
  // The server keeps the usage readings it is asked for, so the chart's day has no gap while Logs is open.
  useAccounts(client);
  return (
    <ViewTabs
      tabs={['overview', 'resources', 'logs']}
      tab={useSearch({ from: '/health', select: ({ tab }) => tab })}
      name={(tab) => text('ui.health.tab', { tab })}
      panels={{
        overview: <Health client={client} />,
        resources: <ResourcesView client={client} />,
        logs: <Logs client={client} />,
      }}
    />
  );
};
