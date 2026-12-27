import './bench.css';
import type { BenchPart, BenchShow } from '@cedarloom/core';
import { Table, Text } from '@mantine/core';
import { ChevronDown, ChevronRight } from 'lucide-react';
import { type ReactNode, useState } from 'react';
import { StatusBadge } from './badge.tsx';
import { type Measure, measureText, rangeText, valueText } from './bench-format.ts';
import { text } from './message.ts';
import { Section } from './section.tsx';
import { costText, durationText } from './task-format.ts';

type Setup = BenchShow['setups'][number];

/** The marks of a setup: the one used today, and the one the numbers recommend. */
export const SetupMarks = ({ setup, advice }: { setup: Setup; advice: BenchShow['advice'] }): ReactNode => (
  <span className="bench-marks">
    {setup.today && (
      <StatusBadge kind="setup" status="today">
        {text('ui.bench.mark', { mark: 'today' })}
      </StatusBadge>
    )}
    {advice.reason !== null && advice.setup === setup.setup && (
      <StatusBadge kind="setup" status="recommended">
        {text('ui.bench.mark', { mark: 'recommended' })}
      </StatusBadge>
    )}
  </span>
);

// What a clear answer would take, where more tries can give one.
const moreText = ({ verdict, best, more }: Measure): string => {
  if (verdict !== 'close') return '';
  if (best === null) return text('ui.bench.more', { part: 'none', tries: 0, cost: '', time: '' });
  if (more === null) return text('ui.bench.more', { part: 'unknown', tries: 0, cost: '', time: '' });
  const part = more.usd === null ? 'unpriced' : 'priced';
  return text('ui.bench.more', { part, tries: more.tries, cost: costText(more.usd), time: durationText(more.ms) });
};

// The value of each setup with its likely range, the best one marked, and whether that is clear. Each cell keeps its second line, so
// a range that appears moves nothing.
const Values = ({ measure, setups, nameOf }: { measure: Measure } & Pick<Heads, 'setups' | 'nameOf'>): ReactNode => (
  <>
    {setups.map((setup) => {
      const found = measure.setups.find((one) => one.setup === setup);
      const best = measure.best === setup;
      return (
        <Table.Td role="cell" key={setup} className="bench-value" data-best={best} data-label={nameOf(setup)}>
          <span>
            {valueText(found?.value ?? null, measure.unit)}
            {best && <span className="bench-best">{text('ui.bench.mark', { mark: 'best' })}</span>}
          </span>
          <small>{found === undefined ? '' : rangeText(found, measure.unit)}</small>
        </Table.Td>
      );
    })}
    <Table.Td
      role="cell"
      className="bench-value bench-verdict"
      data-label={text('ui.bench.head', { column: 'verdict' })}
    >
      <span>{text('ui.bench.verdict', { verdict: measure.verdict ?? 'none' })}</span>
      <small>{moreText(measure)}</small>
    </Table.Td>
  </>
);

// A group's row, its name a button that opens the group's other measures below it.
const GroupRows = ({
  group,
  main,
  others,
  setups,
  nameOf,
}: {
  group: string;
  main: Measure;
  others: readonly Measure[];
} & Pick<Heads, 'setups' | 'nameOf'>): ReactNode => {
  const [open, setOpen] = useState(false);
  const Chevron = open ? ChevronDown : ChevronRight;
  return (
    <>
      <Table.Tr role="row">
        <Table.Th role="rowheader" scope="row" className="bench-value">
          <button type="button" className="bench-group" aria-expanded={open} onClick={() => setOpen(!open)}>
            <Chevron size={14} aria-hidden />
            {text('ui.bench.group', { group })}
          </button>
          <small>{measureText(main.key)}</small>
        </Table.Th>
        <Values measure={main} setups={setups} nameOf={nameOf} />
      </Table.Tr>
      {open &&
        others.map((measure) => (
          <Table.Tr role="row" key={measure.key} className="bench-detail">
            <Table.Th role="rowheader" scope="row">
              {measureText(measure.key)}
            </Table.Th>
            <Values measure={measure} setups={setups} nameOf={nameOf} />
          </Table.Tr>
        ))}
    </>
  );
};

interface Heads {
  setups: readonly string[];
  nameOf: (setup: string) => string;
  marks?: ((setup: string) => ReactNode) | undefined;
}

const Head = ({ setups, nameOf, marks }: Heads): ReactNode => (
  <Table.Thead role="rowgroup">
    <Table.Tr role="row">
      <Table.Th role="columnheader" w="10rem" className="bench-head-only">
        {text('ui.bench.head', { column: 'measure' })}
      </Table.Th>
      {setups.map((setup) => (
        <Table.Th role="columnheader" key={setup}>
          {nameOf(setup)}
          {marks?.(setup)}
        </Table.Th>
      ))}
      <Table.Th role="columnheader" w="14rem" className="bench-head-only">
        {text('ui.bench.head', { column: 'verdict' })}
      </Table.Th>
    </Table.Tr>
  </Table.Thead>
);

/** The setups by quality, reliability, stability, time, cost, independence and scope, the best of each row marked. */
export const MeasureTable = ({
  title,
  part,
  setups,
  nameOf,
  marks,
}: Heads & { title: string; part: BenchPart | undefined }): ReactNode => {
  const { groups = [], measures = [] } = part ?? {};
  return (
    <Section title={title}>
      <div className="listing-scroll">
        <Table role="table" className="bench-table">
          <Head setups={setups} nameOf={nameOf} marks={marks} />
          <Table.Tbody role="rowgroup">
            {groups.map(({ group, key }) => {
              const own = measures.filter((measure) => measure.group === group);
              const main = own.find((measure) => measure.key === key);
              return (
                main !== undefined && (
                  <GroupRows
                    key={group}
                    group={group}
                    main={main}
                    others={own.filter((measure) => measure !== main)}
                    setups={setups}
                    nameOf={nameOf}
                  />
                )
              );
            })}
          </Table.Tbody>
        </Table>
      </div>
      <Text size="sm" c="dimmed">
        {text('ui.bench.table-note')}
      </Text>
    </Section>
  );
};
