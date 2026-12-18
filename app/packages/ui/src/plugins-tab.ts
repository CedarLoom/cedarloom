/** The tabs of Plugins, the first one by default. */
export const PLUGINS_TABS = ['installed', 'approved', 'inventory', 'url'] as const;

/** A tab of Plugins as its address names it, `?tab=approved`, `?tab=inventory` or `?tab=url`; Installed has none. */
export type PluginsTab = Exclude<(typeof PLUGINS_TABS)[number], 'installed'> | undefined;

/** Whether a search value names a tab of Plugins other than the first. */
export const isPluginsTab = (tab: unknown): tab is Exclude<PluginsTab, undefined> =>
  tab === 'approved' || tab === 'inventory' || tab === 'url';
