import { Anchor, Stack } from '@mantine/core';
import { Link } from '@tanstack/react-router';
import type { ReactNode } from 'react';
import type { Api } from './api.ts';
import { type MishapRow, mishapRanking, withNamesOf } from './kaizen-measures.ts';
import { Listing } from './listing.tsx';
import { dataOf, Load } from './load.tsx';
import { text } from './message.ts';
import type { components } from './openapi.d.ts';
import { Scoped } from './repo-scope.tsx';
import { Section } from './section.tsx';
import { ShowAll } from './show-all.tsx';
import { Sparkline } from './spark-line.tsx';
import { numberText } from './task-format.ts';
import { Tiles } from './tiles.tsx';
import type { WatchedRepos } from './watched-repos.ts';
import { useNow } from './when.tsx';

type Causes = components['schemas']['MishapLog']['causes'];

// The causes a long log shows before Show all.
const SHOWN = 20;

const rowOf = ({ slug, kind, status, date, week, fortnight, total, days, before, after }: MishapRow) =>
  [
    slug,
    <Anchor renderRoot={(props) => <Link to="/kaizen/mishaps/$slug" params={{ slug }} {...props} />}>{slug}</Anchor>,
    text('ui.kaizen.kind', { kind: kind.replaceAll(' ', '_') }),
    date === null ? text('ui.kaizen.status', { status }) : text('ui.kaizen.dated', { status, date }),
    String(week),
    String(fortnight),
    String(total),
    <Sparkline days={days} color="var(--cl-chart-1)" />,
    numberText(before),
    numberText(after),
  ] as const;

// The Seen lines of the last 7 and 14 days, then each cause with one, most in the last 14 days first.
const Ranked = ({
  causes,
  keep,
  filtered,
  today,
}: {
  causes: Causes;
  keep: (repo: string) => boolean;
  filtered: boolean;
  today: string;
}) => {
  const { week, fortnight, rows } = mishapRanking(causes, (repo) => (repo === null ? !filtered : keep(repo)), today);
  return (
    <Stack gap="xl">
      <Tiles
        tiles={[
          { name: text('ui.kaizen.tile', { tile: 'week' }), value: String(week) },
          { name: text('ui.kaizen.tile', { tile: 'fortnight' }), value: String(fortnight) },
        ]}
      />
      <Section title={text('ui.kaizen.section', { section: 'mishaps' })}>
        <ShowAll items={rows} count={SHOWN}>
          {(shown) => (
            <Listing
              columns={['cause', 'kind', 'status', 'days_7', 'days_14', 'seen', 'trend', 'before', 'after']}
              numbers={['days_7', 'days_14', 'seen', 'before', 'after']}
              empty={filtered ? text('ui.empty') : text('ui.kaizen.empty', { section: 'mishaps' })}
              rows={shown.map(rowOf)}
            />
          )}
        </ShowAll>
      </Section>
    </Stack>
  );
};

/**
 * The causes of `cedarloom mishaps` by the Seen lines of the filter's repositories, each named as the watcher names it,
 * a line without one counted only while no filter is on: the Seen lines of the last 7 and 14 days, and per cause its
 * kind, status, counts, a line per day of the last 14, and for an accepted or done cause its Seen lines per week before
 * and after its status date.
 */
export const Mishaps = ({ client, watched }: { client: Api; watched: WatchedRepos }): ReactNode => {
  const today = new Date(useNow()).toISOString().slice(0, 10);
  const names = dataOf(watched.answered)?.repos.map(({ repo }) => repo) ?? [];
  return (
    <Load queryKey={['mishaps']} request={() => client.GET('/api/mishaps')}>
      {(log) => {
        const causes = withNamesOf(log.causes, names);
        return (
          <Scoped refs={causes.flatMap(({ places }) => places.map(({ repo }) => repo))}>
            {(keep, filtered) => <Ranked causes={causes} keep={keep} filtered={filtered} today={today} />}
          </Scoped>
        );
      }}
    </Load>
  );
};
