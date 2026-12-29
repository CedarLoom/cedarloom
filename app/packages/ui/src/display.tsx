import { Stack, Text, useMantineColorScheme } from '@mantine/core';
import type { ReactNode } from 'react';
import { BackLink } from './back-link.tsx';
import { KeysSwitch } from './frame.tsx';
import { text } from './message.ts';
import { SettingLine, SettingLines, SettingParts } from './setting-line.tsx';
import { SettingName } from './setting-name.tsx';
import { OriginText } from './setting-origin.tsx';
import { setSingleKeys, useSingleKeys } from './single-keys.ts';
import { ThemeSwitch } from './theme-switch.tsx';
import { chooseUsageShows, UsageSwitch, useUsageShows } from './usage-shows.tsx';

// One choice of this browser; `reset` takes it back to `value`, null where it is the default.
const Row = ({
  id,
  title,
  about,
  value,
  reset,
  children,
}: {
  id: string;
  title: string;
  about: string;
  value: string;
  reset: (() => void) | null;
  children: ReactNode;
}) => (
  <SettingLine headedBy={`${id}-title`}>
    <SettingParts
      name={<SettingName id={id} title={title} settingKey={null} />}
      about={about}
      state={<OriginText from={reset === null ? 'default' : 'here'} />}
      back={
        reset !== null && <BackLink name={title} back={{ origin: 'default', value }} disabled={false} onClick={reset} />
      }
    >
      {children}
    </SettingParts>
  </SettingLine>
);

/** The Display tab of Settings: the theme, how usage shows and the keys of one character, all kept in this browser. */
export const Display = (): ReactNode => {
  const { colorScheme, setColorScheme } = useMantineColorScheme();
  const shows = useUsageShows();
  const keys = useSingleKeys();
  return (
    <Stack gap="lg">
      <Text>{text('ui.display.about')}</Text>
      <SettingLines>
        <Row
          id="display-theme"
          title={text('ui.display.theme')}
          about={text('ui.display.row', { row: 'theme' })}
          value=""
          reset={colorScheme === 'auto' ? null : () => setColorScheme('auto')}
        >
          <ThemeSwitch />
        </Row>
        <Row
          id="display-usage"
          title={text('ui.usage.switch')}
          about={text('ui.display.row', { row: 'usage' })}
          value={text('ui.usage.shows', { shows: 'used' })}
          reset={shows === 'used' ? null : () => chooseUsageShows('used')}
        >
          <UsageSwitch />
        </Row>
        <Row
          id="display-keys"
          title={text('ui.keys')}
          about={text('ui.display.row', { row: 'keys' })}
          value={text('ui.project.switch', { on: 'true' })}
          reset={keys ? null : () => setSingleKeys(true)}
        >
          <KeysSwitch />
        </Row>
      </SettingLines>
    </Stack>
  );
};
