import './bench-matrix.css';
import { ActionIcon, Drawer, Group, Stack, Text, Tooltip, VisuallyHidden } from '@mantine/core';
import { Info } from 'lucide-react';
import { type ReactNode, useState } from 'react';
import { StatusBadge } from './badge.tsx';
import { type BenchRun, type Cell, headingsOf, matrixOf, type Progress, type Total } from './bench-measures.ts';
import { Listing } from './listing.tsx';
import { text } from './message.ts';
import { Section } from './section.tsx';
import { FOCUS_TOO } from './usage-lines.tsx';
import { ItemLink } from './starts.tsx';
import { durationText, timeText, tokensText } from './task-format.ts';

type Result = 'solved' | 'unsolved' | 'capped' | 'timed_out' | 'error' | 'missing';

// A recorded run's result: an error first, as it counts in no cell, then the cap and the time limit that stopped it unsolved.
const resultOf = (run: BenchRun): Result => {
  if (run.error !== null) return 'error';
  if (run.solved) return 'solved';
  if (run.capped) return 'capped';
  return run.timedOut ? 'timed_out' : 'unsolved';
};

const resultText = (result: Result): string => text('ui.bench.result', { result });

const ResultBadge = ({ result }: { result: Result }): ReactNode => (
  <StatusBadge kind="bench" status={result === 'missing' ? 'incomplete' : result.replace('_', ' ')}>
    {resultText(result)}
  </StatusBadge>
);

const tokensOf = ({ tokens }: BenchRun): number =>
  tokens.input_tokens + tokens.output_tokens + tokens.cache_creation_input_tokens;

// A dot per run in the order they ran, then one per run not recorded; the text beside them says the same for screen readers.
const Dots = ({ cell }: { cell: Cell }): ReactNode => (
  <span className="bench-dots" aria-hidden>
    {cell.runs.map((run) => (
      <span key={`${run.at} ${String(run.run)}`} className="bench-dot" data-result={resultOf(run)} />
    ))}
    {Array.from({ length: cell.missing }, (_, index) => (
      <span key={`missing ${String(index)}`} className="bench-dot" data-result="missing" />
    ))}
  </span>
);

// A cell's second line: pass@k and pass^k; without a run that counts, the runs not recorded, or why it is
// empty: no run at all (a run that ended in an error has its badge above).
const secondText = (cell: Cell, errors: number): string => {
  if (cell.k > 0)
    return text('ui.bench.cell', { part: 'pass', k: cell.k, passAtK: cell.passAtK, passHatK: cell.passHatK });
  if (cell.missing > 0) return text('ui.bench.cell', { part: 'missing', count: cell.missing });
  return errors > 0 ? '' : text('ui.bench.cell', { part: 'none' });
};

// A cell's state: its solved runs among those that count, then a badge for runs that ended in an error and one for runs the
// latest suite run has not recorded; pass@k and pass^k (explained by the help beside the legend), then the time and tokens of a run.
const CellState = ({ cell }: { cell: Cell }): ReactNode => {
  const errors = cell.runs.filter(({ error }) => error !== null).length;
  return (
    <>
      <span className="bench-cell-line">
        <Dots cell={cell} />
        <Text span fw={600} size="sm">
          {cell.k > 0 ? text('ui.bench.cell', { part: 'solved', solved: cell.solved, k: cell.k }) : '–'}
        </Text>
        {errors > 0 && (
          <StatusBadge kind="bench" status="error">
            {text('ui.bench.cell', { part: 'errors', count: errors })}
          </StatusBadge>
        )}
        {cell.missing > 0 && (
          <StatusBadge kind="bench" status="incomplete">
            {text('ui.bench.cell', { part: 'incomplete' })}
          </StatusBadge>
        )}
      </span>
      <Text span size="xs" c="dimmed" className="bench-cell-line">
        {secondText(cell, errors)}
      </Text>
      <Text span size="xs" c="dimmed" className="bench-cell-line">
        {cell.k > 0 &&
          text('ui.bench.cell', {
            part: 'cost',
            time: durationText(cell.wallMs),
            tokens: tokensText(cell.tokensPerRun),
          })}
      </Text>
    </>
  );
};

// The runs of one cell, one row each, the runs not recorded last.
const Runs = ({ cell }: { cell: Cell }): ReactNode => (
  <Listing
    columns={['run', 'time', 'outcome', 'checks', 'tokens', 'duration']}
    numbers={['tokens', 'duration']}
    rows={[
      ...cell.runs.map((run) => {
        const result = resultOf(run);
        return [
          `${run.at} ${String(run.run)}`,
          String(run.run),
          timeText(run.at),
          <Stack gap={2} key="outcome">
            <ResultBadge result={result} />
            {run.error !== null && (
              <Text size="xs" style={{ overflowWrap: 'anywhere' }}>
                {run.error}
              </Text>
            )}
          </Stack>,
          run.checks.length === 0
            ? ''
            : text('ui.bench.cell', {
                part: 'checks',
                passed: run.checks.filter((status) => status === 0).length,
                count: run.checks.length,
              }),
          tokensText(tokensOf(run)),
          durationText(run.wallMs),
        ] as const;
      }),
      ...Array.from(
        { length: cell.missing },
        (_, index) =>
          [`missing ${String(index)}`, '', '', <ResultBadge key="missing" result="missing" />, '', '', ''] as const,
      ),
    ]}
  />
);

type Opened = { task: string; label: string; cell: Cell };

// A cell as the button that opens its runs.
const CellButton = ({
  task,
  label,
  cell,
  open,
}: {
  task: string;
  label: string;
  cell: Cell | undefined;
  open: (opened: Opened) => void;
}): ReactNode =>
  cell !== undefined && (
    <button type="button" className="bench-cell" onClick={() => open({ task, label, cell })}>
      <VisuallyHidden>{text('ui.bench.cell', { part: 'open', task, configuration: label })}</VisuallyHidden>
      <CellState cell={cell} />
    </button>
  );

// A task's row header: the task, and below it the title of its issue where its runs record one.
const TaskName = ({ task, heading }: { task: string; heading: string | undefined }): ReactNode => (
  <>
    <ItemLink item={task} />
    {heading !== undefined && (
      <Text span size="xs" c="dimmed" fw={400} display="block">
        {heading}
      </Text>
    )}
  </>
);

// The table: a header cell per configuration with its solved runs, a row per task, a button per cell.
const MatrixTable = ({
  runs,
  totals,
  progress,
  open,
}: {
  runs: readonly BenchRun[];
  totals: readonly Total[];
  progress: Progress | null;
  open: (opened: Opened) => void;
}): ReactNode => {
  const headings = headingsOf(runs);
  return (
    <div className="bench-matrix">
      {/* The task column and 10rem a configuration: the frame scrolls only past what fits. */}
      <table style={{ minWidth: `${String(11 + 10 * totals.length)}rem` }}>
        <thead>
          <tr>
            <th scope="col">{text('ui.column', { column: 'task' })}</th>
            {totals.map(({ key, label, solved, k }) => (
              <th key={key} scope="col">
                <span className="bench-config">{label}</span>
                <Text span size="xs" c="dimmed" fw={400}>
                  {text('ui.bench.cell', { part: 'solved', solved, k })}
                </Text>
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {[...matrixOf(runs, progress)].map(([task, cells]) => (
            <tr key={task}>
              <th scope="row">
                <TaskName task={task} heading={headings.get(task)} />
              </th>
              {totals.map(({ key, label }) => (
                <td key={key}>
                  <CellButton task={task} label={label} cell={cells.get(key)} open={open} />
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
};

// Why the latest suite run is incomplete: its start, its recorded and planned runs, and the error it stopped on.
const ProgressLine = ({ progress }: { progress: Progress }): ReactNode => (
  <Text size="sm">
    {text('ui.bench.progress', {
      started: timeText(progress.started),
      recorded: progress.recorded,
      planned: progress.planned,
      stopped: String(progress.stopped !== null),
      error: progress.stopped ?? '',
    })}
  </Text>
);

/**
 * The tasks by the configurations: a cell per task and configuration that opens its runs in a drawer. The first column and
 * the header stay in view, and the table scrolls inside its frame only when its configurations do not fit.
 */
export const Matrix = ({
  runs,
  totals,
  progress,
}: {
  runs: readonly BenchRun[];
  totals: readonly Total[];
  progress: Progress | null;
}): ReactNode => {
  // The last opened cell stays in the drawer while it slides out.
  const [opened, setOpened] = useState<Opened | null>(null);
  const [open, setOpen] = useState(false);
  return (
    <Section title={text('ui.bench.section', { section: 'matrix' })}>
      {progress !== null && <ProgressLine progress={progress} />}
      <Group gap={6} wrap="nowrap">
        <Text size="sm" c="dimmed">
          {text('ui.bench.cell', { part: 'legend' })}
        </Text>
        <Tooltip label={text('ui.bench.cell', { part: 'help' })} multiline w={300} withArrow events={FOCUS_TOO}>
          <ActionIcon variant="subtle" size="sm" aria-label={text('ui.bench.cell', { part: 'help' })}>
            <Info size={14} aria-hidden />
          </ActionIcon>
        </Tooltip>
      </Group>
      <MatrixTable
        runs={runs}
        totals={totals}
        progress={progress}
        open={(cell) => {
          setOpened(cell);
          setOpen(true);
        }}
      />
      <Drawer
        opened={open}
        onClose={() => setOpen(false)}
        position="right"
        size="xl"
        closeButtonProps={{ 'aria-label': text('ui.bench.cell', { part: 'close' }) }}
        title={
          opened === null ? '' : text('ui.bench.cell', { part: 'open', task: opened.task, configuration: opened.label })
        }
      >
        {opened !== null && <Runs cell={opened.cell} />}
      </Drawer>
    </Section>
  );
};
