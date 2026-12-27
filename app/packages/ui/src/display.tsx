import { Stack, Text } from '@mantine/core';
import type { ReactNode } from 'react';
import { KeysSwitch } from './frame.tsx';
import { text } from './message.ts';
import { SettingLine, SettingLines, SettingParts } from './setting-line.tsx';
import { SettingName } from './setting-name.tsx';
import { ThemeSwitch } from './theme-switch.tsx';
import { UsageSwitch } from './usage-shows.tsx';

// One choice of this browser.
const Row = ({ id, title, about, children }: { id: string; title: string; about: string; children: ReactNode }) => (
  <SettingLine headedBy={`${id}-title`}>
    <SettingParts name={<SettingName id={id} title={title} settingKey={null} />} about={about} state={null}>
      {children}
    </SettingParts>
  </SettingLine>
);

/** The Display tab of Settings: the theme, how usage shows and the keys of one character, all kept in this browser. */
export const Display = (): ReactNode => (
  <Stack gap="lg">
    <Text>{text('ui.display.about')}</Text>
    <SettingLines>
      <Row id="display-theme" title={text('ui.display.theme')} about={text('ui.display.row', { row: 'theme' })}>
        <ThemeSwitch />
      </Row>
      <Row id="display-usage" title={text('ui.usage.switch')} about={text('ui.display.row', { row: 'usage' })}>
        <UsageSwitch />
      </Row>
      <Row id="display-keys" title={text('ui.keys')} about={text('ui.display.row', { row: 'keys' })}>
        <KeysSwitch />
      </Row>
    </SettingLines>
  </Stack>
);
