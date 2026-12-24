import { Tabs } from '@mantine/core';
import { useNavigate, useSearch } from '@tanstack/react-router';
import type { ReactNode } from 'react';

/**
 * A view's tabs, the one of `tab` open, else the first: each named by `name`, its content in `panels`. Only the open tab
 * mounts, so only its reads run. A picked tab goes into the address as `?tab=`, the first as none; the `key` the tab before
 * was searched for goes.
 */
export const ViewTabs = <T extends string>({
  tabs,
  tab,
  name,
  panels,
}: {
  tabs: readonly [T, ...T[]];
  tab: T | undefined;
  name: (tab: T) => string;
  panels: Record<T, ReactNode>;
}): ReactNode => {
  const navigate = useNavigate();
  const search = useSearch({ strict: false });
  return (
    <Tabs
      value={tab ?? tabs[0]}
      keepMounted={false}
      onChange={(value) => {
        const picked = tabs.find((one) => one === value);
        void navigate({
          to: '.',
          // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- the view's own tabs are among the router's, and its route validates `tab`
          search: { ...search, key: undefined, tab: (picked === tabs[0] ? undefined : picked) as typeof search.tab },
        });
      }}
    >
      <Tabs.List mb="lg">
        {tabs.map((one) => (
          <Tabs.Tab key={one} value={one}>
            {name(one)}
          </Tabs.Tab>
        ))}
      </Tabs.List>
      {tabs.map((one) => (
        <Tabs.Panel key={one} value={one}>
          {panels[one]}
        </Tabs.Panel>
      ))}
    </Tabs>
  );
};
