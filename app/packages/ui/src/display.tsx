import { Stack, Text, useMantineColorScheme } from '@mantine/core';
import type { ReactNode } from 'react';
import { BackLink } from './back-link.tsx';
import { KeysSwitch } from './frame.tsx';
import { text } from './message.ts';
import { SettingLine, SettingLines, SettingParts } from './setting-line.tsx';
import { SettingName } from './setting-name.tsx';
import { OriginText } from './setting-origin.tsx';
import { setSingleKeys, useSingleKeys } from './single-keys.ts';
import { ThemeSelect, useThemeChoice } from './theme-switch.tsx';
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
  id: 'display-theme' | 'display-usage' | 'display-keys';
  title: string;
  about: string;
  value: string;
  reset: (() => void) | null;
  children: ReactNode;
}) => (
  <SettingLine headedBy={`${id}-title`}>
    <SettingParts
      name={<SettingName id={id} title={title} settingKey={null} jumpKey={id.replace('-', '.')} />}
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

/** The keys the search and the address name the settings of this browser by. */
export const DISPLAY_KEYS = ['display.theme', 'display.usage', 'display.keys'] as const;

/** The keys of the settings of this browser that are not their default. */
export const useChangedDisplay = (): string[] => {
  const { colorScheme } = useMantineColorScheme();
  const changed = [colorScheme !== 'auto', useUsageShows() !== 'used', !useSingleKeys()];
  return DISPLAY_KEYS.filter((_, at) => changed[at]);
};

/** The settings this browser keeps: the theme, how usage shows and the keys of one character; `only` names those to show. */
export const Display = ({ only = DISPLAY_KEYS }: { only?: readonly string[] }): ReactNode => {
  const [theme, chooseTheme] = useThemeChoice();
  const shows = useUsageShows();
  const keys = useSingleKeys();
  return (
    <Stack gap="lg">
      <Text>{text('ui.display.about')}</Text>
      <SettingLines>
        {only.includes('display.theme') && (
          <Row
            id="display-theme"
            title={text('ui.display.theme')}
            about={text('ui.display.row', { row: 'theme' })}
            value={text('ui.theme.name', { theme: 'auto' })}
            reset={theme === 'auto' ? null : () => chooseTheme('auto')}
          >
            <ThemeSelect />
          </Row>
        )}
        {only.includes('display.usage') && (
          <Row
            id="display-usage"
            title={text('ui.usage.switch')}
            about={text('ui.display.row', { row: 'usage' })}
            value={text('ui.usage.shows', { shows: 'used' })}
            reset={shows === 'used' ? null : () => chooseUsageShows('used')}
          >
            <UsageSwitch />
          </Row>
        )}
        {only.includes('display.keys') && (
          <Row
            id="display-keys"
            title={text('ui.keys')}
            about={text('ui.display.row', { row: 'keys' })}
            value={text('ui.project.switch', { on: 'true' })}
            reset={keys ? null : () => setSingleKeys(true)}
          >
            <KeysSwitch />
          </Row>
        )}
      </SettingLines>
    </Stack>
  );
};
