import {
  COST_PARTS,
  COST_SIZES,
  COST_UNITS,
  type CostFigures,
  type CostSize,
  type CostUnit,
  type MergeCosts,
} from '@cedarloom/core';
import { Anchor, Group, SegmentedControl, Stack, Text } from '@mantine/core';
import { Link, useNavigate, useSearch } from '@tanstack/react-router';
import type { ReactNode } from 'react';
import type { Api } from './api.ts';
import { chartColor } from './chart-color.ts';
import { ChartFrame, type Place, type Tip } from './chart-frame.tsx';
import { fitting, type Label } from './chart-labels.ts';
import { ticks } from './chart-ticks.ts';
import { InCalm } from './frame.tsx';
import { Empty } from './listing.tsx';
import { Load } from './load.tsx';
import { text } from './message.ts';
import { ServerScoped, useMeasureQuery } from './repo-scope.tsx';
import { Section } from './section.tsx';
import { costText, dayText, numberText, shortDayText, tokensText } from './task-format.ts';
import type { CostSearch } from './view-search.ts';

type Change = MergeCosts['weeks'][number]['changes'][number];
// A week as the chart draws it: its figures in the size and unit shown.
type Bar = { day: string; changes: readonly Change[]; figures: CostFigures };

// The widest a week's bar gets, and the share of the plot kept free above the bars.
const WIDEST = 48;
const HEADROOM = 1.25;

const keys = () =>
  COST_PARTS.map((part, index) => ({ part, name: text('ui.cost.part', { part }), color: chartColor(index) }));
const NO_SWATCH = <span style={{ width: 10, flex: 'none' }} />;

const plain = (name: string, value: string): Tip['values'][number] => ({ name, value, color: '', swatch: NO_SWATCH });
const factName = (fact: 'median' | 'merges' | 'tenth' | 'unmerged' | 'unknown' | 'setting' | 'version'): string =>
  text('ui.cost.fact', { fact });

// The changes of a kind in a week: the name of a single one, else how many different ones.
const changesOf = (changes: readonly Change[], kind: Change['kind']): Tip['values'] => {
  const names = [...new Set(changes.filter((change) => change.kind === kind).map(({ name }) => name))];
  const [only] = names;
  if (only === undefined) return [];
  return [plain(factName(kind), names.length === 1 ? only : String(names.length))];
};

const tipOf = ({ day, changes, figures }: Bar, x: number, valueText: (value: number | null) => string): Tip => ({
  title: text('ui.chart.week', { week: dayText(day) }),
  x,
  y: figures.median ?? 0,
  values: [
    ...keys().map(({ part, name, color }) => ({ name, color, value: valueText(figures.parts[part]) })),
    plain(factName('median'), valueText(figures.median)),
    plain(factName('merges'), numberText(figures.merges)),
    plain(factName('tenth'), valueText(figures.tenth)),
    plain(factName('unmerged'), valueText(figures.unmerged)),
    ...(figures.unknown > 0 ? [plain(factName('unknown'), numberText(figures.unknown))] : []),
    ...changesOf(changes, 'setting'),
    ...changesOf(changes, 'version'),
  ],
});

// A week's parts stacked.
const Stacked = ({ bar, at, place }: { bar: Bar; at: number; place: Place }): ReactNode => {
  const { xOf, yOf, band } = place;
  const width = Math.min(band * 0.6, WIDEST);
  // The top of the parts stacked so far.
  let below = 0;
  return (
    <g>
      {keys().map(({ part, color }) => {
        const from = below;
        below += bar.figures.parts[part];
        return (
          <rect
            key={part}
            x={xOf(at) - width / 2}
            y={yOf(below)}
            width={width}
            height={yOf(from) - yOf(below)}
            fill={color}
          />
        );
      })}
    </g>
  );
};

// Each week's median above its bar, the newest first.
const mediansOf = (bars: readonly Bar[], { xOf, yOf }: Place, valueText: (value: number) => string): Label[] =>
  bars
    .flatMap(({ figures: { median } }, at) =>
      median === null ? [] : [{ x: xOf(at), y: yOf(median) - 6, text: valueText(median) }],
    )
    .toReversed();

// The name of each week's changes beside its line, by a single change, else by how many; left out where it would reach the
// next line.
const changeNamesOf = (bars: readonly Bar[], { xOf, band, width, top, em, widthOf }: Place): Label[] => {
  const marked = bars.flatMap(({ changes }, at) => (changes.length > 0 ? [{ changes, x: xOf(at) - band / 2 }] : []));
  return marked
    .flatMap(({ changes, x }, index) => {
      const names = new Set(
        changes.map(({ kind, name }) => (kind === 'setting' ? name.slice(name.lastIndexOf('.') + 1) : name)),
      );
      const [only = ''] = names;
      const shown = names.size === 1 ? only : text('ui.cost.changes', { count: names.size });
      const wide = widthOf(shown);
      const room = (marked[index + 1]?.x ?? width) - x - 8;
      return wide > room ? [] : [{ x: x + 4 + wide / 2, y: top + em, text: shown }];
    })
    .toReversed();
};

// The bars, a dashed line before a week with changes, and the medians and change names that fit.
const Marks = ({
  bars,
  place,
  valueText,
}: {
  bars: readonly Bar[];
  place: Place;
  valueText: (value: number) => string;
}): ReactNode => {
  const { xOf, band, base, top, left, width } = place;
  const medians = fitting(mediansOf(bars, place, valueText), place, [left, width]);
  const names = fitting(changeNamesOf(bars, place), place, [left, width], medians);
  return (
    <>
      {bars.map((bar, at) => (
        <g key={bar.day}>
          {bar.changes.length > 0 && (
            <line
              x1={xOf(at) - band / 2}
              x2={xOf(at) - band / 2}
              y1={top}
              y2={base}
              stroke="var(--cl-ink-2)"
              strokeDasharray="4 4"
            />
          )}
          <Stacked bar={bar} at={at} place={place} />
        </g>
      ))}
      {[...medians, ...names].map(({ x, y, text: shown }, at) => (
        <text key={at} x={x} y={y} textAnchor="middle">
          {shown}
        </text>
      ))}
    </>
  );
};

const Chart = ({ bars, unit }: { bars: readonly Bar[]; unit: CostUnit }): ReactNode => {
  const valueText = unit === 'usd' ? costText : tokensText;
  const latest = bars.findLast(({ figures }) => figures.median !== null);
  if (latest === undefined) return <Empty>{text('ui.chart.none')}</Empty>;
  return (
    <ChartFrame
      summary={text('ui.cost.summary', { week: dayText(latest.day), value: valueText(latest.figures.median) })}
      label={text('ui.cost.chart', { unit })}
      legend={keys()}
      legendLabel={text('ui.cost.legend')}
      height={280}
      x={{ bands: bars.map(({ day }) => shortDayText(day)) }}
      y={{ ticks: ticks(HEADROOM * Math.max(0, ...bars.map(({ figures }) => figures.median ?? 0))), text: valueText }}
      tips={bars.map((bar, index) => tipOf(bar, index, valueText))}
      marks={(place) => <Marks bars={bars} place={place} valueText={valueText} />}
    />
  );
};

const Costs = ({ weeks, size, unit }: { weeks: MergeCosts['weeks']; size: CostSize; unit: CostUnit }): ReactNode => {
  const bars = weeks.map(({ since, changes, sizes }) => ({
    day: since.slice(0, 10),
    changes,
    figures: sizes[size][unit],
  }));
  const sum = (of: 'unmerged' | 'unknown'): number => bars.reduce((all, { figures }) => all + figures[of], 0);
  const unknown = sum('unknown');
  const unsized = size === 'all' ? 0 : weeks.reduce((all, week) => all + week.unsized, 0);
  return (
    <Stack gap="xs">
      <Chart bars={bars} unit={unit} />
      <Text>
        {text('ui.cost.unmerged', {
          cost: unit === 'usd' ? costText(sum('unmerged')) : tokensText(sum('unmerged')),
          unit,
        })}
      </Text>
      <Text size="sm" c="dimmed">
        {text('ui.cost.lines')}{' '}
        <Anchor
          inherit
          underline="always"
          renderRoot={(props) => (
            <Link to="/history" search={({ org, repo }) => ({ org, repo, since: '90d', kind: 'action' })} {...props} />
          )}
        >
          {text('ui.cost.history')}
        </Anchor>
      </Text>
      {unsized > 0 && (
        <Text size="sm" c="dimmed">
          {text('ui.cost.unsized', { count: unsized })}
        </Text>
      )}
      {unknown > 0 && (
        <Text size="sm" c="dimmed">
          {text('ui.cost.unknown', { count: unknown, unit })}
        </Text>
      )}
    </Stack>
  );
};

// A choice of a few values shown side by side.
const Switch = <T extends string>({
  name,
  value,
  data,
  choose,
}: {
  name: string;
  value: T;
  data: { value: T; label: string }[];
  choose: (value: T) => void;
}): ReactNode => (
  <SegmentedControl<T>
    aria-label={name}
    className="switch"
    size="xs"
    // A label fading between the two themes' colors is below text contrast on the way.
    transitionDuration={0}
    value={value}
    data={data}
    onChange={choose}
  />
);

/**
 * What a merged pull request cost per week of the last eight, from `cedarloom measures --cost --json`, for the filter's
 * repositories: the median split into its parts, by size and in dollars or tokens, as the address names.
 */
export const Cost = ({ client }: { client: Api }): ReactNode => {
  const search = useSearch({ from: '/cost' });
  const { size = 'all', unit = 'usd' } = search;
  const navigate = useNavigate();
  const choose = (next: CostSearch): void =>
    void navigate({ to: '/cost', search: { ...search, ...next }, replace: true });
  const scope = useMeasureQuery();
  return (
    <Section
      title={text('ui.cost.title')}
      aside={
        <Group gap="xs">
          <Switch
            name={text('ui.cost.switch', { of: 'size' })}
            value={size}
            data={COST_SIZES.map((value) => ({ value, label: text('ui.cost.size', { size: value }) }))}
            choose={(value) => choose({ size: value })}
          />
          <Switch
            name={text('ui.cost.switch', { of: 'unit' })}
            value={unit}
            data={COST_UNITS.map((value) => ({ value, label: text('ui.cost.unit', { unit: value }) }))}
            choose={(value) => choose({ unit: value })}
          />
        </Group>
      }
    >
      <InCalm>
        <Text size="sm">{text('ui.cost.basis', { unit })}</Text>
      </InCalm>
      <Load
        key={JSON.stringify(scope)}
        queryKey={['cost', scope]}
        request={() => client.GET('/api/cost', { params: { query: scope } })}
      >
        {({ weeks, repos }) => (
          <ServerScoped names={repos} refs={null}>
            <Costs weeks={weeks} size={size} unit={unit} />
          </ServerScoped>
        )}
      </Load>
    </Section>
  );
};
