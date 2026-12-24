/** The tabs of Plugins, the first one by default. */
export const PLUGINS_TABS = ['installed', 'inventory', 'url'] as const;

/** A tab of Plugins as its address names it, `?tab=inventory` or `?tab=url`; Installed has none. */
export type PluginsTab = Exclude<(typeof PLUGINS_TABS)[number], 'installed'> | undefined;

/** Whether a search value names a tab of Plugins other than the first. */
export const isPluginsTab = (tab: unknown): tab is Exclude<PluginsTab, undefined> =>
  tab === 'inventory' || tab === 'url';
