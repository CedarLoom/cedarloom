import type { SettingOverrides } from '@cedarloom/core';
import { Anchor, Text } from '@mantine/core';
import { Link } from '@tanstack/react-router';
import { createContext, Fragment, type ReactNode, use } from 'react';
import { ownerOf, shortRepoOf } from './github-page.ts';
import { text } from './message.ts';

/** The settings that projects and organizations set themselves, as Settings reads them; none outside of it. */
export const OverridesContext = createContext<SettingOverrides['overrides']>([]);

// Whether one of two dotted keys is the other or holds it.
const covers = (a: string, b: string): boolean => a === b || a.startsWith(`${b}.`) || b.startsWith(`${a}.`);

/** The projects and organizations that set `settingKey` themselves, each a link to it on their page; nothing without one. */
export const Overridden = ({ settingKey }: { settingKey: string }): ReactNode => {
  const overrides = use(OverridesContext);
  const names = new Set(overrides.filter(({ key }) => covers(key, settingKey)).flatMap(({ by }) => by));
  if (names.size === 0) return null;
  return (
    <Text size="xs" c="dimmed">
      {text('ui.settings.overridden')}{' '}
      {[...names].toSorted().map((name, index) => (
        <Fragment key={name}>
          {index > 0 && ', '}
          <Anchor
            size="xs"
            renderRoot={(props) =>
              name.includes('/') ? (
                <Link
                  to="/projects/$owner/$repo"
                  params={{ owner: ownerOf(name), repo: shortRepoOf(name) }}
                  search={{ tab: 'settings', key: settingKey }}
                  {...props}
                />
              ) : (
                <Link to="/projects/$owner" params={{ owner: name }} search={{ key: settingKey }} {...props} />
              )
            }
          >
            {name}
          </Anchor>
        </Fragment>
      ))}
    </Text>
  );
};
