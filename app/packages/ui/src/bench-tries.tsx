import './bench.css';
import type { BenchShow } from '@cedarloom/core';
import { Anchor, Group, Stack, Table, Text } from '@mantine/core';
import { Link } from '@tanstack/react-router';
import type { ReactNode } from 'react';
import { StatusBadge } from './badge.tsx';
import { Delta, deltaOf, scoreBefore } from './bench-against.tsx';
import { ofText, scoreText, setupText } from './bench-format.ts';
import { Listing } from './listing.tsx';
import { text } from './message.ts';
import { SetupMarks } from './bench-table.tsx';
import { costText, durationText, tokensText } from './task-format.ts';

type Shared = { show: BenchShow; nameOf: (setup: string) => string };
type Try = BenchShow['tries'][number];
type Cell = BenchShow['tasks'][number]['cells'][number];

/** How a try ended, and beside it that it counts for no setup. */
export const TryState = ({ state, uncounted }: Pick<Try, 'state' | 'uncounted'>): ReactNode => (
  <span className="bench-marks">
    <StatusBadge kind="bench" status={state}>
      {text('ui.bench.result', { result: state.replaceAll(' ', '_') })}
    </StatusBadge>
    {uncounted === 'contaminated' && (
      <StatusBadge kind="bench" status="limit">
        {text('ui.bench.uncounted')}
      </StatusBadge>
    )}
  </span>
);

// The color a score reads as: usable after changes from half, close to mergeable from three quarters.
const toneOf = (score: number | null): string => {
  if (score === null) return 'none';
  if (score >= 0.75) return 'high';
  return score >= 0.5 ? 'middle' : 'low';
};

const cellText = ({ planned, tries, counted, solved }: Cell): string => {
  if (tries.length < planned) return text('ui.bench.cell', { part: 'open', a: tries.length, b: planned });
  if (tries.length > counted) return text('ui.bench.cell', { part: 'uncounted', a: solved, b: counted });
  return text('ui.bench.cell', { part: 'solved', a: solved, b: counted });
};

// A task at a setup: its score as number and color above its solved tries, as a link to its one try or to the list of them.
const GridCell = ({
  run,
  task,
  title,
  cell,
  name,
  was,
}: {
  run: string;
  task: string;
  title: string;
  cell: Cell;
  name: string;
  was: number | null | undefined;
}): ReactNode => {
  const inside = (
    <>
      <strong>{scoreText(cell.score)}</strong> <small>{cellText(cell)}</small>{' '}
      {/* The line stays while the run to read against loads. */}
      <Delta value={cell.score} was={was} better="high" unit="score" />
    </>
  );
  const [only, more] = cell.tries;
  const props = { className: 'bench-cell', 'data-tone': toneOf(cell.score) };
  if (only === undefined) return <div {...props}>{inside}</div>;
  const label = text('ui.bench.open-cell', {
    task: title,
    setup: name,
    score: scoreText(cell.score),
    solved: cellText(cell),
  });
  // The name holds every text the cell shows.
  const delta = deltaOf({ value: cell.score, was, better: 'high', unit: 'score' });
  const link = { 'aria-label': delta === null ? label : `${label}, ${delta.said}`, ...props };
  return more === undefined ? (
    <Link
      from="/bench/$run"
      to="/bench/$run/$try"
      params={{ run, try: String(only) }}
      search={(prev) => prev}
      resetScroll={false}
      {...link}
    >
      {inside}
    </Link>
  ) : (
    <Link to="/bench/$run" params={{ run }} search={{ tab: 'tries', task, setup: cell.setup }} {...link}>
      {inside}
    </Link>
  );
};

// The name of a task, and below it its title, risk and size.
const TaskHead = ({ task, heading, risk, size }: BenchShow['tasks'][number]): ReactNode => (
  <Table.Th role="rowheader" scope="row" className="bench-value bench-task">
    <span title={heading ?? task}>{heading ?? task}</span>
    {/* The line stays before the first try names the task's title, risk and size. */}
    <small>
      {[
        ...(heading === null ? [] : [task]),
        ...(risk === null ? [] : [text('ui.agents.risk', { risk })]),
        ...(size === null ? [] : [text('ui.board.size', { size })]),
      ].join(' · ')}
    </small>
  </Table.Th>
);

/** The tasks by the setups: each cell its score, its solved tries and the way to them. */
export const TaskGrid = ({ show, nameOf, before }: Shared & { before: BenchShow | null }): ReactNode => (
  <Stack gap="xs">
    <div className="listing-scroll">
      <Table role="table" className="bench-table">
        <Table.Thead role="rowgroup">
          <Table.Tr role="row">
            <Table.Th role="columnheader" w="14rem" className="bench-head-only">
              {text('ui.column', { column: 'task' })}
            </Table.Th>
            {show.setups.map((setup) => (
              <Table.Th role="columnheader" key={setup.setup}>
                {nameOf(setup.setup)}
                <SetupMarks setup={setup} advice={show.advice} />
              </Table.Th>
            ))}
          </Table.Tr>
        </Table.Thead>
        <Table.Tbody role="rowgroup">
          {show.tasks.map((row) => {
            const { task, heading, cells } = row;
            return (
              <Table.Tr role="row" key={task}>
                <TaskHead {...row} />
                {cells.map((cell) => (
                  <Table.Td role="cell" key={cell.setup} data-label={nameOf(cell.setup)}>
                    <GridCell
                      run={show.run.run}
                      task={task}
                      title={heading ?? task}
                      cell={cell}
                      name={nameOf(cell.setup)}
                      was={scoreBefore(before, show, task, cell.setup)}
                    />
                  </Table.Td>
                ))}
              </Table.Tr>
            );
          })}
        </Table.Tbody>
      </Table>
    </div>
    <Text size="sm" c="dimmed">
      {text('ui.bench.grid-note')}
    </Text>
  </Stack>
);

const findingsOf = ({ findings }: Try): string =>
  findings === null ? text('ui.tasks.none') : String(findings.blocking + findings.important + findings.minor);

/** A try by its number, which opens it beside the page. */
export const TryLink = ({ run, number }: { run: string; number: number }): ReactNode => (
  <Anchor
    inherit
    renderRoot={(props) => (
      <Link
        from="/bench/$run"
        to="/bench/$run/$try"
        params={{ run, try: String(number) }}
        search={(prev) => prev}
        resetScroll={false}
        {...props}
      />
    )}
  >
    {text('ui.bench.try', { number })}
  </Anchor>
);

const rowOf = (run: string, one: Try, setup: string): [string, ...ReactNode[]] => [
  String(one.try),
  <TryLink run={run} number={one.try} />,
  one.heading ?? one.task,
  setup,
  <TryState state={one.state} uncounted={one.uncounted} />,
  scoreText(one.score?.value ?? null),
  one.checks === null ? '' : ofText(one.checks.passed, one.checks.total),
  findingsOf(one),
  durationText(one.ms),
  tokensText(one.tokens),
  costText(one.usd),
];

/** The tries of a run in the order they ran, those of one task and setup where the address names them. */
export const TriesList = ({
  show,
  nameOf,
  task,
  setup,
}: Shared & { task: string | undefined; setup: string | undefined }): ReactNode => {
  const picked = task !== undefined && setup !== undefined;
  const tries = picked ? show.tries.filter((one) => one.task === task && one.setup === setup) : show.tries;
  return (
    <Stack gap="xs">
      <Group gap="sm" mih="1.5rem">
        {picked && (
          <>
            <Text size="sm">{text('ui.bench.picked', { task: tries[0]?.heading ?? task, setup: nameOf(setup) })}</Text>
            <Anchor
              size="sm"
              renderRoot={(props) => (
                <Link to="/bench/$run" params={{ run: show.run.run }} search={{ tab: 'tries' }} {...props} />
              )}
            >
              {text('ui.bench.all-tries')}
            </Anchor>
          </>
        )}
      </Group>
      <Listing
        dense
        columns={['try', 'task', 'setup', 'outcome', 'score', 'checks', 'findings', 'time', 'tokens', 'cost']}
        numbers={['score', 'checks', 'findings', 'time', 'tokens', 'cost']}
        empty={text('ui.bench.no-try')}
        rows={tries.map((one) => rowOf(show.run.run, one, nameOf(one.setup)))}
      />
    </Stack>
  );
};

/** What each setup of a run was: its models as they ran, its reviewer and the versions around it. */
export const SetupList = ({ show }: Pick<Shared, 'show'>): ReactNode => (
  <Stack gap="xs">
    <Listing
      columns={['setup', 'model', 'reviewer', 'version', 'agent']}
      rows={show.setups.map(({ setup, configuration, models, reviewModels, cedarloom, agentVersions }) => [
        setup,
        setupText(configuration),
        models.join(', '),
        reviewModels.join(', '),
        cedarloom,
        [configuration.agent, ...agentVersions].join(' '),
      ])}
    />
    <Text size="sm" c="dimmed">
      {text('ui.bench.run-in', { repo: show.run.repo ?? text('ui.tasks.none'), run: show.run.run })}
    </Text>
  </Stack>
);
