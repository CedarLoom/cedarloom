import { useSearch } from '@tanstack/react-router';
import type { ReactNode } from 'react';
import type { Api } from './api.ts';
import { Cost } from './cost.tsx';
import { text } from './message.ts';
import { UsageView } from './usage.tsx';
import { ViewTabs } from './view-tabs.tsx';

/** Cost's tabs, the one the address names open: tokens per merged change, and the usage report. */
export const CostTabs = ({ client }: { client: Api }): ReactNode => (
  <ViewTabs
    tabs={['cost', 'usage']}
    tab={useSearch({ from: '/cost', select: ({ tab }) => tab })}
    name={(view) => text('ui.view', { view })}
    panels={{ cost: <Cost client={client} />, usage: <UsageView client={client} /> }}
  />
);
