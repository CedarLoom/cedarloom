import type { ConfigLayer, JsonValue, SettingsRead } from '@cedarloom/core';
import { Anchor, Text } from '@mantine/core';
import { Link, useLocation } from '@tanstack/react-router';
import type { ReactNode } from 'react';
import { text } from './message.ts';
import { turnedOffBy } from './setting-rank.ts';
import { valueAt } from './setting-rows.ts';
import { settingAt } from './settings-topics.ts';

/** Where a row's value comes from: set at the place the page writes, the level of autonomy, the layer it is inherited from, or several of them. */
export type Origin = ConfigLayer | 'here' | 'level' | 'inherited';

/** The origin of a row's value in one vocabulary, `looser` where it is riskier than the inherited one. */
export const OriginText = ({
  from,
  owner = '',
  looser = false,
}: {
  from: Origin;
  owner?: string | undefined;
  looser?: boolean;
}): ReactNode => (
  <Text size="xs" c="dimmed" component="span">
    {text('ui.setting.origin', { origin: from, owner, looser: String(looser) })}
  </Text>
);

/** Says that the setting `settingKey` has no effect and links the one that turns it off; nothing while it has one. */
export const TurnedOff = ({
  settingKey,
  read,
  held = (key) => valueAt(read.values.user, key.split('.')) ?? read.inEffect[key],
}: {
  settingKey: string;
  read: SettingsRead;
  held?: (key: string) => JsonValue | undefined;
}): ReactNode => {
  // Settings has a page per topic; a project's page shows every row.
  const onSettings = useLocation({ select: ({ pathname }) => pathname.startsWith('/settings') });
  const other = turnedOffBy(settingKey, held);
  if (other === null) return null;
  return (
    <Text size="xs" component="span">
      {text('ui.setting.off', { key: other })}{' '}
      <Anchor
        size="xs"
        renderRoot={(props) =>
          onSettings ? (
            <Link {...settingAt(other)} {...props} />
          ) : (
            <Link to="." search={(search: Record<string, unknown>) => ({ ...search, key: other })} {...props} />
          )
        }
      >
        {text('ui.setting.show', { key: other })}
      </Anchor>
    </Text>
  );
};
