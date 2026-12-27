import type { BenchRunList } from '@cedarloom/core';
import { Anchor, Stack, Text } from '@mantine/core';
import { Link } from '@tanstack/react-router';
import { type ReactNode, useState } from 'react';
import type { Api } from './api.ts';
import { BenchComparePanel } from './bench-compare.tsx';
import { BenchDiff } from './bench-diff.tsx';
import { EVERY_MS } from './bench-format.ts';
import { RunsList } from './bench-runs.tsx';
import { FeatureGate } from './feature-notice.tsx';
import { dataOf, Pending, Shown, useAnswer } from './load.tsx';
import { language, text } from './message.ts';
import { modelName } from './override-names.ts';
import { Scoped } from './repo-scope.tsx';

// A model by its name; one whose id also names an owner keeps the id, as two owners may offer the same model.
const nameOf = (id: string): string => {
  const [vendor = '', ...path] = id.split('/');
  return path.length === 1 ? modelName(vendor, id) : id;
};

// What changed since the last run, so its result may no longer hold, in a line that keeps its height.
const Changed = ({ changed }: Pick<BenchRunList, 'changed'>): ReactNode => (
  <Text size="sm" mih="1.5rem">
    {changed !== null && (
      <>
        {text('ui.bench.changed', {
          list: new Intl.ListFormat(language).format([
            ...changed.models.map((model) => text('ui.bench.changed.part', { part: 'model', model: nameOf(model) })),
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

interface BenchProps {
  client: Api;
  picked: string | undefined;
  before: string | undefined;
  after: string | undefined;
}

// The runs below what changed since the last one, then what compares runs and files. That waits for the first answer, so the list pushes
// nothing down when it arrives, and then stays, so Try again keeps what was picked.
const BenchPage = ({ client, picked, before, after }: BenchProps): ReactNode => {
  const read = useAnswer(['bench', 'runs'], () => client.GET('/api/bench/runs'), EVERY_MS);
  const [ready, setReady] = useState(false);
  if (read.answered !== null && !ready) setReady(true);
  if (!ready) return <Pending reads={undefined} />;
  return (
    <Stack gap="xl">
      <Text size="sm" c="dimmed">
        {text('ui.bench.about')}
      </Text>
      <Shown {...read}>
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
      </Shown>
      <BenchComparePanel client={client} runs={dataOf(read.answered)?.runs ?? []} first={picked} />
      {/* Last, as its answer comes later: above, it would push the panel out of view. */}
      <BenchDiff client={client} runs={dataOf(read.answered)?.runs ?? []} before={before} after={after} />
    </Stack>
  );
};

/**
 * The bench runs of `cedarloom bench runs --json` under the filter by each run's repository, read again while the page shows, below what
 * changed since the last one, then the panel that compares them, with the run `picked` already in it, and the diff of the runs `before` and
 * `after`; only a notice while the feature is off.
 */
export const Bench = (props: BenchProps): ReactNode => (
  <FeatureGate client={props.client} feature="bench">
    <BenchPage {...props} />
  </FeatureGate>
);
