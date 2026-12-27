import { Paper, SimpleGrid, Text } from '@mantine/core';
import type { ReactNode } from 'react';
import { text } from './message.ts';

/** A key number: its name, its value and, if given, a line on what it holds. */
export type Tile = { name: string; value: ReactNode; detail?: string };

/** Key numbers side by side, one per column from a medium width on, as a list. */
export const Tiles = ({ tiles }: { tiles: readonly Tile[] }): ReactNode => (
  <SimpleGrid role="list" aria-label={text('ui.tiles')} cols={{ base: 1, xs: 2, md: tiles.length }}>
    {tiles.map(({ name, value, detail }, index) => (
      <Paper key={index} role="listitem" withBorder radius="md" p="md">
        <Text size="sm" c="dimmed" style={{ overflowWrap: 'break-word', hyphens: 'auto' }}>
          {name}
        </Text>
        <Text component="div" size="xl" fw={600} style={{ fontVariantNumeric: 'tabular-nums' }}>
          {value}
        </Text>
        {detail !== undefined && (
          <Text size="sm" c="dimmed">
            {detail}
          </Text>
        )}
      </Paper>
    ))}
  </SimpleGrid>
);
