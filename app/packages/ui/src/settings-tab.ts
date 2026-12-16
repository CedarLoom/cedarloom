/** The tabs of Settings, the first one by default. */
export const SETTINGS_TABS = ['settings', 'features', 'agents', 'config', 'shortcuts', 'extensions'] as const;

/** A tab of Settings as its address names it, `?tab=features`; the settings themselves have none. */
export type SettingsTab = Exclude<(typeof SETTINGS_TABS)[number], 'settings'> | undefined;

/** Whether a search value names a tab of Settings other than the first. */
export const isSettingsTab = (tab: unknown): tab is Exclude<SettingsTab, undefined> =>
  tab === 'features' || tab === 'agents' || tab === 'config' || tab === 'shortcuts' || tab === 'extensions';
