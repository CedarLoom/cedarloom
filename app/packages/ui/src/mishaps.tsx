import { type AttentionMarks, mishapEntry } from '@cedarloom/core';
import { Anchor, Stack } from '@mantine/core';
import { type ReactNode, useState } from 'react';
import type { Api } from './api.ts';
import {
  MarkButtons,
  MarkedList,
  type Marks,
  PickBox,
  type Picked,
  useEntryMarks,
  WithMarks,
} from './attention-marks.tsx';
import { type MishapRow, mishapRanking, withNamesOf } from './kaizen-measures.ts';
import { Listing } from './listing.tsx';
import { dataOf, Load } from './load.tsx';
import { text } from './message.ts';
import { MishapPane } from './mishap-detail.tsx';
import type { components } from './openapi.d.ts';
import { Scoped } from './repo-scope.tsx';
import { Section } from './section.tsx';
import { ShowMore } from './show-more.tsx';
import { Sparkline } from './spark-line.tsx';
import { dayText, numberText } from './task-format.ts';
import { Tiles } from './tiles.tsx';
import type { WatchedRepos } from './watched-repos.ts';
import { useNow } from './when.tsx';

type Causes = components['schemas']['MishapLog']['causes'];

const TABLE = {
  dense: true,
  columns: ['pick', 'cause', 'kind', 'status', 'days_7', 'days_14', 'seen', 'trend', 'before', 'after', 'action'],
  numbers: ['days_7', 'days_14', 'seen', 'before', 'after'],
  wide: ['seen', 'trend', 'before', 'after'],
} as const;

// The causes a long log shows before Show all.
const SHOWN = 20;

const rowOf = (row: MishapRow, marks: Marks<MishapRow>, picked: Picked, open: (slug: string) => void) => {
  const { slug, kind, status, date, week, fortnight, total, days, before, after } = row;
  return [
    slug,
    <PickBox marks={marks} item={row} picked={picked} />,
    <Anchor component="button" type="button" data-opens ta="left" onClick={() => open(slug)}>
      {slug}
    </Anchor>,
    text('ui.kaizen.kind', { kind: kind.replaceAll(' ', '_') }),
    date === null ? text('ui.kaizen.status', { status }) : text('ui.kaizen.dated', { status, date: dayText(date) }),
    String(week),
    String(fortnight),
    String(total),
    <Sparkline days={days} color="var(--cl-chart-1)" />,
    numberText(before),
    numberText(after),
    <MarkButtons marks={marks} item={row} />,
  ] as const;
};

// Each ranked cause with its pick and marks, a dismissed one left out until Show resolved asks for it.
const MishapList = ({
  client,
  causes,
  rows,
  marked,
  empty,
}: {
  client: Api;
  causes: Causes;
  rows: readonly MishapRow[];
  marked: AttentionMarks['marks'] | null;
  empty: string;
}): ReactNode => {
  const places = new Map(causes.map(({ slug, places: seen }) => [slug, seen]));
  const marks = useEntryMarks<MishapRow>(client, marked, {
    entryOf: ({ slug }) => mishapEntry({ slug, places: places.get(slug) ?? [] }),
    nameOf: ({ slug }) => slug,
    approves: false,
  });
  const [open, setOpen] = useState<string | null>(null);
  const opened = rows.find(({ slug }) => slug === open);
  return (
    <>
      <MarkedList marks={marks} items={rows} approves={false}>
        {(listed, picked) => (
          <ShowMore items={listed} count={SHOWN}>
            {(shown) => (
              <Listing {...TABLE} empty={empty} rows={shown.map((row) => rowOf(row, marks, picked, setOpen))} />
            )}
          </ShowMore>
        )}
      </MarkedList>
      {opened !== undefined && (
        <MishapPane
          key={opened.slug}
          client={client}
          causes={causes}
          slug={opened.slug}
          foot={<MarkButtons marks={marks} item={opened} />}
          close={() => setOpen(null)}
        />
      )}
    </>
  );
};

// The Seen lines of the last 7 and 14 days, then each cause with one, most in the last 14 days first.
const Ranked = ({
  client,
  causes,
  marked,
  keep,
  filtered,
  today,
}: {
  client: Api;
  causes: Causes;
  marked: AttentionMarks['marks'] | null;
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
        <MishapList
          client={client}
          causes={causes}
          rows={rows}
          marked={marked}
          empty={filtered ? text('ui.empty') : text('ui.kaizen.empty', { section: 'mishaps' })}
        />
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
          <WithMarks client={client}>
            {(marked) => (
              <Scoped refs={causes.flatMap(({ places }) => places.map(({ repo }) => repo))}>
                {(keep, filtered) => (
                  <Ranked
                    client={client}
                    causes={causes}
                    marked={marked}
                    keep={keep}
                    filtered={filtered}
                    today={today}
                  />
                )}
              </Scoped>
            )}
          </WithMarks>
        );
      }}
    </Load>
  );
};
