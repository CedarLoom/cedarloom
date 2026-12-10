import type { ConfigCompare } from '@cedarloom/core';
import { Group, Stack, Text, Title } from '@mantine/core';
import { Check, CircleX, TriangleAlert } from 'lucide-react';
import type { ReactNode } from 'react';
import type { Api } from './api.ts';
import { CopyLine } from './copy-line.tsx';
import { Listing } from './listing.tsx';
import { Load } from './load.tsx';
import { text } from './message.ts';

type Row = ConfigCompare['rows'][number];

const MARKS = {
  match: <Check size={16} color="var(--mantine-color-green-filled)" aria-hidden />,
  differs: <TriangleAlert size={16} color="var(--mantine-color-yellow-filled)" aria-hidden />,
  missing: <CircleX size={16} color="var(--mantine-color-red-filled)" aria-hidden />,
};

const shown = (value: Row['actual']): string => {
  if (value === undefined) return '';
  return typeof value === 'string' ? value : JSON.stringify(value);
};

/** The rows of `cedarloom config compare` per host, each marked by its state, with the fix of each row that differs. */
export const Config = ({ client }: { client: Api }): ReactNode => (
  <Load request={() => client.GET('/api/config')}>
    {({ rows }) => (
      <Stack>
        <Text>{text('ui.config.intro')}</Text>
        {[...new Set(rows.map(({ host }) => host))].map((host) => (
          <Stack key={host} gap="xs">
            <Title order={2} size="h4">
              {host}
            </Title>
            <Listing
              columns={['setting', 'suggested', 'actual', 'state', 'fix']}
              rows={rows
                .filter((row) => row.host === host)
                .map(({ key, suggested, actual, state, fix }) => [
                  key,
                  key,
                  shown(suggested),
                  shown(actual),
                  <Group key="state" gap={4} wrap="nowrap">
                    {MARKS[state]}
                    {text('ui.config.state', { state })}
                  </Group>,
                  fix === undefined ? '' : <CopyLine line={fix} />,
                ])}
            />
          </Stack>
        ))}
      </Stack>
    )}
  </Load>
);
