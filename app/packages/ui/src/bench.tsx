import { Stack } from '@mantine/core';
import { type ReactNode, useState } from 'react';
import type { Api } from './api.ts';
import { BenchComparePanel } from './bench-compare.tsx';
import { EVERY_MS } from './bench-format.ts';
import { BenchPromotePanel } from './bench-promote.tsx';
import { BenchRunPanel } from './bench-run.tsx';
import { RunsList } from './bench-runs.tsx';
import { FeatureGate } from './feature-notice.tsx';
import { dataOf, Pending, Shown, useAnswer } from './load.tsx';
import { Scoped } from './repo-scope.tsx';
import type { WatchedRepos } from './watched-repos.ts';

// The runs, then what compares runs and files, what starts one and what compares a suite's held-out runs. Those three wait for the first
// answer, so the list pushes nothing down when it arrives, and then stay, so Try again keeps what was picked.
const BenchPage = ({ client, watched }: { client: Api; watched: WatchedRepos }): ReactNode => {
  const read = useAnswer(['bench', 'runs'], () => client.GET('/api/bench/runs'), EVERY_MS);
  const [ready, setReady] = useState(false);
  if (read.answered !== null && !ready) setReady(true);
  if (!ready) return <Pending reads={undefined} />;
  const runs = dataOf(read.answered)?.runs ?? [];
  const latest = runs[0] ?? null;
  const clones = (dataOf(watched.answered)?.repos ?? []).filter(({ clone }) => clone !== null).map(({ repo }) => repo);
  return (
    <Stack gap="xl">
      <Shown {...read}>
        {() =>
          runs.length === 0 ? (
            <RunsList runs={runs} />
          ) : (
            <Scoped refs={runs.map(({ repo }) => repo)}>
              {(keep) => <RunsList runs={runs.filter(({ repo }) => keep(repo))} />}
            </Scoped>
          )
        }
      </Shown>
      <BenchComparePanel client={client} runs={runs} />
      <BenchRunPanel client={client} clones={clones} latest={latest} />
      <BenchPromotePanel client={client} clones={clones} />
    </Stack>
  );
};

/**
 * The bench runs of `cedarloom bench runs --json` under the filter by each run's repository, read again while the page shows, then the
 * panel that starts one; only a notice while the feature is off.
 */
export const Bench = ({ client, watched }: { client: Api; watched: WatchedRepos }): ReactNode => (
  <FeatureGate client={client} feature="bench">
    <BenchPage client={client} watched={watched} />
  </FeatureGate>
);
