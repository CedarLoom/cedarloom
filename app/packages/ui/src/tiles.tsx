import { Paper, SimpleGrid, Text } from '@mantine/core';
import type { ReactNode } from 'react';
import { text } from './message.ts';

/** A key number: its name, its value and, if given, a line on what it holds and what acts on it. */
export type Tile = { name: string; value: ReactNode; detail?: string; actions?: ReactNode };

// A row takes as many of the `count` tiles as its own box has room for: all, half of them, two or one.
const colsOf = (count: number): Record<string, number> => {
  const half = Math.ceil(count / 2);
  return {
    base: 1,
    '22rem': Math.min(2, count),
    ...(half > 2 && { [`${String(half * 8)}rem`]: half }),
    [`${String(Math.max(count * 8, 23))}rem`]: count,
  };
};

/** Key numbers side by side, all in one row where the page has room, as a list. */
export const Tiles = ({ tiles }: { tiles: readonly Tile[] }): ReactNode => (
  <SimpleGrid type="container" role="list" aria-label={text('ui.tiles')} cols={colsOf(tiles.length)}>
    {tiles.map(({ name, value, detail, actions }, index) => (
      <Paper key={index} role="listitem" withBorder radius="md" p="md">
        <Text size="sm" c="dimmed" style={{ overflowWrap: 'break-word', hyphens: 'auto', hyphenateLimitChars: '12' }}>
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
        {actions}
      </Paper>
    ))}
  </SimpleGrid>
);
