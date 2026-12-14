import { Tabs } from '@mantine/core';
import { useNavigate } from '@tanstack/react-router';
import type { ReactNode } from 'react';
import type { Api } from './api.ts';
import { Health } from './health.tsx';
import { Logs } from './logs.tsx';
import { text } from './message.ts';
import type { ScopeSearch } from './repo-filter.ts';
import { useUsage } from './usage-lines.tsx';

const TABS = ['overview', 'logs'] as const;

/** A tab of Health as its address names it, `?tab=logs`; the overview has none. */
export type HealthTab = 'logs' | undefined;

/** Health's tabs, the one of `tab` open: the overview of the watcher and its checks, and the watcher's log lines. */
export const HealthTabs = ({ client, tab }: { client: Api; tab: HealthTab }): ReactNode => {
  const navigate = useNavigate({ from: '/health' });
  // The server keeps the usage readings it is asked for, so the chart's day has no gap while Logs is open.
  useUsage(client);
  return (
    <Tabs
      value={tab ?? 'overview'}
      keepMounted={false}
      onChange={(value) =>
        void navigate({
          search: (prev: ScopeSearch & { tab?: HealthTab }) => ({
            ...prev,
            tab: value === 'logs' ? 'logs' : undefined,
          }),
        })
      }
    >
      <Tabs.List mb="lg">
        {TABS.map((name) => (
          <Tabs.Tab key={name} value={name}>
            {text('ui.health.tab', { tab: name })}
          </Tabs.Tab>
        ))}
      </Tabs.List>
      <Tabs.Panel value="overview">
        <Health client={client} />
      </Tabs.Panel>
      <Tabs.Panel value="logs">
        <Logs client={client} />
      </Tabs.Panel>
    </Tabs>
  );
};
