import { Navigate } from '@tanstack/react-router';
import type { ReactNode } from 'react';
import { settingAt, type Topic } from './settings-topics.ts';
import type { PluginsTab } from './plugins-tab.ts';
import type { OldSettingsSearch } from './view-search.ts';

// The topic that holds what a tab of Settings showed, before there were topics.
const OF_TAB: Partial<Record<string, Topic>> = {
  features: 'improve',
  agents: 'models',
  guards: 'guards',
  config: 'sessions',
  extensions: 'connect',
  display: 'computer',
};

/** Where an old address of Settings, `?tab=` or `?key=`, leads now; null for the entry page's own. */
export const movedTo = ({ tab, key, ...guards }: OldSettingsSearch) => {
  // The Features tab named a feature by its own name.
  if (key !== undefined) {
    const at = settingAt(tab === 'features' && !key.includes('.') ? `features.${key}` : key);
    if (at.to !== '/settings/$topic' || at.params.topic !== 'guards') return at;
    // The rule the address names wins over the one of its key.
    return { ...at, search: { ...guards, ...at.search, ...(guards.rule !== undefined && { rule: guards.rule }) } };
  }
  const topic = tab === undefined ? undefined : OF_TAB[tab];
  return topic === undefined ? null : ({ to: '/settings/$topic', params: { topic }, search: guards } as const);
};

/** The entry page of Settings, `children`, or the way on from an old address. */
export const Moved = ({ search, children }: { search: OldSettingsSearch; children: ReactNode }): ReactNode => {
  const to = movedTo(search);
  return to === null ? children : <Navigate {...to} replace />;
};

/** The way on from the address the plugins had. */
export const PluginsMoved = ({ tab }: { tab: PluginsTab }): ReactNode => (
  <Navigate to="/settings/$topic" params={{ topic: 'connect' }} search={{ tab }} replace />
);
