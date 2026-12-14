import type { ConfigCompare } from '@cedarloom/core';
import { Stack, Text, Title } from '@mantine/core';
import type { ReactNode } from 'react';
import type { Api } from './api.ts';
import { StatusBadge } from './badge.tsx';
import { CopyLine } from './copy-line.tsx';
import { Empty, Listing } from './listing.tsx';
import { Load } from './load.tsx';
import { text } from './message.ts';

type Row = ConfigCompare['rows'][number];

// cedarloom config compare writes a fix as a command of one of these programs, else as what to do in words.
const PROGRAMS = new Set(['agy', 'cedarloom', 'claude', 'codex', 'git', 'opencode']);
const isCommand = (fix: string): boolean => PROGRAMS.has(fix.split(' ', 1)[0] ?? '');

const shown = (value: Row['actual']): string => {
  if (value === undefined) return '';
  return typeof value === 'string' ? value : JSON.stringify(value);
};

/** The rows of `cedarloom config compare` per agent, each marked by its state, with the fix of each row that differs. */
export const Config = ({ client }: { client: Api }): ReactNode => (
  <Load queryKey={['config']} request={() => client.GET('/api/config')}>
    {({ rows }) => (
      <Stack>
        <Text>{text('ui.config.intro')}</Text>
        {rows.length === 0 && <Empty>{text('ui.empty')}</Empty>}
        {[...new Set(rows.map(({ agent }) => agent))].map((agent) => (
          <Stack key={agent} gap="xs">
            <Title order={2} size="h4">
              {agent}
            </Title>
            <Listing
              columns={['setting', 'suggested', 'actual', 'state', 'fix']}
              rows={rows
                .filter((row) => row.agent === agent)
                .map(({ key, suggested, actual, state, fix }) => [
                  key,
                  key,
                  shown(suggested),
                  shown(actual),
                  <StatusBadge kind="config" status={state}>
                    {text('ui.config.state', { state })}
                  </StatusBadge>,
                  fix === undefined || !isCommand(fix) ? fix : <CopyLine line={fix} />,
                ])}
            />
          </Stack>
        ))}
      </Stack>
    )}
  </Load>
);
