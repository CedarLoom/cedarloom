import { useSearch } from '@tanstack/react-router';
import type { ReactNode } from 'react';
import type { Api } from './api.ts';
import { Cost } from './cost.tsx';
import { CostGroupsView } from './cost-groups.tsx';
import { UsageView } from './usage.tsx';

/** What `/cost` shows by the tab its address names: what a merged pull request costs, the usage report, or tokens and cost per group. */
export const CostTabs = ({ client }: { client: Api }): ReactNode => {
  const tab = useSearch({ from: '/cost', select: (search) => search.tab });
  if (tab === 'usage') return <UsageView client={client} />;
  return tab === 'groups' ? <CostGroupsView client={client} /> : <Cost client={client} />;
};
