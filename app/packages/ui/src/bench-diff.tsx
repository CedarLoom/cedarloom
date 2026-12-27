import './bench.css';
import type { BenchDiff as Diff, BenchRunSummary } from '@cedarloom/core';
import { Stack, Table, Text } from '@mantine/core';
import type { ReactNode } from 'react';
import type { Api } from './api.ts';
import { EVERY_MS } from './bench-format.ts';
import { language, text } from './message.ts';
import { Shown, useAnswer } from './load.tsx';
import { Section } from './section.tsx';

const say = (what: string, more: Record<string, string> = {}): string =>
  text('ui.bench.diff', { what, before: '', after: '', list: '', ...more });

type Measure = Diff['setups'][number]['measures'][number];

const shown = (value: number, unit: Measure['unit']): string => {
  if (unit === 'share') return new Intl.NumberFormat(language, { style: 'percent' }).format(value);
  if (unit === 'usd') return new Intl.NumberFormat(language, { style: 'currency', currency: 'USD' }).format(value);
  if (unit === 'tokens') return new Intl.NumberFormat(language, { maximumFractionDigits: 0 }).format(value);
  return new Intl.NumberFormat(language, { style: 'unit', unit: 'minute', maximumFractionDigits: 1 }).format(
    value / 60_000,
  );
};

const Rows = ({ head, rows }: { head: readonly string[]; rows: readonly (readonly string[])[] }): ReactNode => (
  <div className="listing-scroll">
    <Table role="table" className="bench-table">
      <Table.Thead role="rowgroup">
        <Table.Tr role="row">
          {head.map((name) => (
            <Table.Th role="columnheader" className="bench-head-only" key={name}>
              {say(name)}
            </Table.Th>
          ))}
        </Table.Tr>
      </Table.Thead>
      <Table.Tbody role="rowgroup">
        {rows.map((row, index) => (
          // Rows keep their order, and two may read the same.
          <Table.Tr role="row" key={index}>
            {head.map((name, at) => (
              <Table.Td role="cell" key={name} data-label={say(name)}>
                {row[at]}
              </Table.Td>
            ))}
          </Table.Tr>
        ))}
      </Table.Tbody>
    </Table>
  </div>
);

const Setup = ({ setup, changes, settingsRead, measures }: Diff['setups'][number]): ReactNode => (
  <Stack gap="xs">
    <Text fw={600}>{setup}</Text>
    {!settingsRead && <Text size="sm">{say('unread')}</Text>}
    {changes.length === 0 ? (
      settingsRead && <Text size="sm">{say('same')}</Text>
    ) : (
      <Rows
        head={['change', 'name', 'old', 'new']}
        rows={changes.map(({ kind, name, before, after }) => [say(kind), name, before ?? '-', after ?? '-'])}
      />
    )}
    {measures.length === 0 ? (
      <Text size="sm">{say('few')}</Text>
    ) : (
      <Rows
        head={['measure', 'old', 'new', 'difference']}
        rows={measures.map(({ key, unit, before, after, difference, low, high, separable }) => [
          say(key),
          shown(before, unit),
          shown(after, unit),
          `${shown(difference, unit)} (${shown(low, unit)} – ${shown(high, unit)})${separable ? '' : `, ${say('unclear')}`}`,
        ])}
      />
    )}
  </Stack>
);

const Between = ({ client, before, after }: { client: Api; before: string; after: string }): ReactNode => {
  // Read again as the run list is: a rescore changes a run's results, not its id.
  const read = useAnswer(
    ['bench', 'diff', before, after],
    () => client.GET('/api/bench/diff', { params: { query: { before, after } } }),
    EVERY_MS,
  );
  return (
    <Section id="bench-diff" title={text('ui.bench.section', { section: 'diff' })}>
      <Shown {...read}>
        {({ added, removed, setups }) => (
          <Stack>
            <Text size="sm" c="dimmed">
              {say('about', { before, after })}
            </Text>
            {added.length > 0 && <Text size="sm">{say('added', { list: added.join(', ') })}</Text>}
            {removed.length > 0 && <Text size="sm">{say('removed', { list: removed.join(', ') })}</Text>}
            {setups.map((setup) => (
              <Setup key={setup.setup} {...setup} />
            ))}
          </Stack>
        )}
      </Shown>
    </Section>
  );
};

/**
 * What changed between the runs `before` and `after`, as a regression in the Inbox names them, else between the newest ended run and the
 * one before it of its suite and repository; nothing without such a pair.
 */
export const BenchDiff = ({
  client,
  runs,
  before,
  after,
}: {
  client: Api;
  runs: readonly BenchRunSummary[];
  before: string | undefined;
  after: string | undefined;
}): ReactNode => {
  if (before !== undefined && after !== undefined) return <Between client={client} before={before} after={after} />;
  // The list is the newest first.
  const ended = runs.filter(({ state, tries }) => state !== 'running' && tries > 0);
  const [newest] = ended;
  const previous = ended.slice(1).find(({ suite, repo }) => suite === newest?.suite && repo === newest.repo);
  return newest === undefined || previous === undefined ? null : (
    <Between client={client} before={previous.run} after={newest.run} />
  );
};
