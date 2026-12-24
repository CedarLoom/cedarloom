import type { BenchRunList } from '@cedarloom/core';
import { Anchor, Stack, Text } from '@mantine/core';
import { Link } from '@tanstack/react-router';
import type { ReactNode } from 'react';
import type { Api } from './api.ts';
import { EVERY_MS } from './bench-format.ts';
import { RunsList } from './bench-runs.tsx';
import { FeatureGate } from './feature-notice.tsx';
import { Load } from './load.tsx';
import { language, text } from './message.ts';
import { Scoped } from './repo-scope.tsx';

// What changed since the last run, so its result may no longer hold, in a line that keeps its height.
const Changed = ({ changed }: Pick<BenchRunList, 'changed'>): ReactNode => (
  <Text size="sm" mih="1.5rem">
    {changed !== null && (
      <>
        {text('ui.bench.changed', {
          list: new Intl.ListFormat(language).format([
            ...changed.models.map((model) => text('ui.bench.changed.part', { part: 'model', model })),
            ...changed.parts.map((part) => text('ui.bench.changed.part', { part, model: '' })),
          ]),
        })}{' '}
        <Anchor inherit renderRoot={(props) => <Link to="/bench/start" {...props} />}>
          {text('ui.bench.start')}
        </Anchor>
      </>
    )}
  </Text>
);

/**
 * The bench runs of `cedarloom bench runs --json` under the filter by each run's repository, read again while the page shows, below what
 * changed since the last one; only a notice while the feature is off.
 */
export const Bench = ({ client }: { client: Api }): ReactNode => (
  <FeatureGate client={client} feature="bench">
    <Load queryKey={['bench', 'runs']} request={() => client.GET('/api/bench/runs')} every={EVERY_MS} reads="list">
      {({ runs, changed }) =>
        runs.length === 0 ? (
          <RunsList runs={runs} />
        ) : (
          <Stack gap="xs">
            <Changed changed={changed} />
            <Scoped refs={runs.map(({ repo }) => repo)}>
              {(keep) => <RunsList runs={runs.filter(({ repo }) => keep(repo))} />}
            </Scoped>
          </Stack>
        )
      }
    </Load>
  </FeatureGate>
);
