import { Anchor, Box, Button, Group, Stack, Text, Title } from '@mantine/core';
import type { ReactNode } from 'react';
import { StatusBadge } from './badge.tsx';
import { Listing } from './listing.tsx';
import { focused } from './load.tsx';
import { text } from './message.ts';
import { Section } from './section.tsx';
import { itemOf } from './starts.tsx';
import { durationText, numberText, percentText, tokensText } from './task-format.ts';
import { durationOf, hoursToMerge, phaseTokens, roundsOf, type Task, tokensOf } from './task-measures.ts';

/** A task's outcome, or Running while it has none. */
export const outcomeText = (outcome: string | null): string =>
  text('ui.tasks.outcome', { key: (outcome ?? 'running').replaceAll(' ', '_'), outcome: outcome ?? '' });

// The phases in cedarloom's order of their share, then the time in none of them.
const PHASES = ['queued', 'claimed', 'build', 'push', 'ci', 'review', 'fix', 'owner', 'merge', 'wait'] as const;
type Phase = (typeof PHASES)[number];

const spansOf = (task: Task, phase: Phase): { start: string; end: string | null }[] =>
  phase === 'wait'
    ? []
    : ([] as ({ start: string; end: string | null } | null)[])
        .concat(task.phases[phase])
        .filter((span) => span !== null);

// A phase's spans on the task's time from its start to its end, or to `now` while it runs; the table holds their times.
const Timeline = ({ task, phase, now }: { task: Task; phase: Phase; now: number }): ReactNode => {
  const start = Date.parse(task.start);
  const whole = Math.max(durationOf(task, now), 1);
  const end = task.end ?? new Date(now).toISOString();
  // A span without an end lasts to the task's end; one that reaches past its start or end shows up to it.
  const at = (time: string | null): number => Math.min(1, Math.max(0, (Date.parse(time ?? end) - start) / whole));
  return (
    <Box
      pos="relative"
      h={12}
      miw={160}
      style={{ overflow: 'hidden' }}
      bg="var(--mantine-color-default-border)"
      aria-hidden
    >
      {spansOf(task, phase).map((span, index) => (
        <Box
          // Two reviews after one CI round share their start.
          key={index}
          pos="absolute"
          top={0}
          h={12}
          bg="var(--cl-chart-1)"
          style={{
            left: `${String(at(span.start) * 100)}%`,
            width: `max(2px, ${String((at(span.end) - at(span.start)) * 100)}%)`,
          }}
        />
      ))}
    </Box>
  );
};

// Each phase the task spent time in: its time, share of time, tokens and spans.
const Phases = ({ task, now }: { task: Task; now: number }): ReactNode => {
  const tokens = phaseTokens(task);
  const whole = durationOf(task, now);
  const shown = PHASES.filter((phase) => (task.shares.time[phase] ?? 0) > 0 || spansOf(task, phase).length > 0);
  return (
    <Box w="100%">
      <Section title={text('ui.tasks.section', { section: 'timeline' })}>
        <Listing
          columns={['phase', 'time', 'share', 'tokens', 'timeline']}
          rows={shown.map((phase) => {
            const share = task.shares.time[phase] ?? 0;
            const spent = phase === 'build' || phase === 'fix' ? tokens[phase] : undefined;
            return [
              phase,
              text('ui.tasks.phase', { phase }),
              durationText(share * whole),
              percentText(share),
              spent === undefined ? '' : tokensText(spent),
              <Timeline task={task} phase={phase} now={now} />,
            ];
          })}
        />
      </Section>
    </Box>
  );
};

/** A task's links, outcome and measures, then its phases; `back` returns to the list. */
export const TaskDetail = ({ task, now, back }: { task: Task; now: number; back: () => void }): ReactNode => {
  const hours = hoursToMerge(task);
  return (
    <Stack align="flex-start">
      {/* The button that opened the task is gone: focus moves into the task. */}
      <Button variant="subtle" onClick={back} ref={focused}>
        {text('ui.tasks.back')}
      </Button>
      <Title order={2}>{itemOf({ repo: task.repo, number: task.issue ?? task.pr })}</Title>
      <Group>
        {task.issue !== null && (
          <Anchor href={`https://github.com/${task.repo}/issues/${String(task.issue)}`}>
            {text('ui.tasks.link', { kind: 'issue', item: itemOf({ repo: task.repo, number: task.issue }) })}
          </Anchor>
        )}
        {task.pr !== null && (
          <Anchor href={`https://github.com/${task.repo}/pull/${String(task.pr)}`}>
            {text('ui.tasks.link', { kind: 'pr', item: itemOf({ repo: task.repo, number: task.pr }) })}
          </Anchor>
        )}
      </Group>
      <StatusBadge kind="outcome" status={task.outcome ?? 'running'}>
        {outcomeText(task.outcome)}
      </StatusBadge>
      <Text>
        {text('ui.tasks.summary', {
          score: numberText(task.score),
          toMerge: durationText(hours === null ? null : hours * 3_600_000),
          rounds: String(roundsOf(task)),
          tokens: tokensText(tokensOf(task)),
        })}
      </Text>
      <Phases task={task} now={now} />
    </Stack>
  );
};
