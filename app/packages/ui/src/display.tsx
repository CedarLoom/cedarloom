import { Box, Stack, Text } from '@mantine/core';
import type { ReactNode } from 'react';
import { text } from './message.ts';
import { KeysSwitch } from './frame.tsx';
import { Section } from './section.tsx';
import { ThemeSwitch } from './theme-switch.tsx';
import { UsageSwitch } from './usage-shows.tsx';

/** The Display tab of Settings: the theme and how usage shows, both kept in this browser. */
export const Display = (): ReactNode => (
  <Stack gap="lg">
    <Text>{text('ui.display.about')}</Text>
    <Section title={text('ui.display.theme')}>
      <ThemeSwitch />
    </Section>
    <Section title={text('ui.usage.switch')}>
      <Box maw={320}>
        <UsageSwitch />
      </Box>
    </Section>
    <Section title={text('ui.keys')}>
      <KeysSwitch />
    </Section>
  </Stack>
);
