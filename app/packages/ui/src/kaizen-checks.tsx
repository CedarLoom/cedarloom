import { Anchor, Box, Group, Stack, Text } from '@mantine/core';
import { ChevronDown, ChevronRight } from 'lucide-react';
import { type ReactNode, useState } from 'react';
import type { Api } from './api.ts';
import { FoldSection } from './fold-section.tsx';
import { useLinks } from './github-page.ts';
import { failureGroups, type FailedRun, type Timeline } from './kaizen-measures.ts';
import { Listing } from './listing.tsx';
import { language, text } from './message.ts';
import { judgeWrong } from './owner-score.tsx';
import { PageLink } from './page-link.tsx';
import { percentText, timeText } from './task-format.ts';

const signed = new Intl.NumberFormat(language, { signDisplay: 'exceptZero' });

/** A check in plain words; one CedarLoom does not ship goes by its scorer's name. */
export const scorerName = (scorer: string): string =>
  text('ui.kaizen.check', { key: scorer.replaceAll('-', '_'), id: scorer });

// A run's issue, else its pull request, linked on its host; its repository alone without either, a local session without one.
const RunPlace = ({ repo, issue, pr }: Pick<FailedRun, 'repo' | 'issue' | 'pr'>): ReactNode => {
  const links = useLinks();
  if (repo === null) return text('ui.kaizen.local');
  const number = issue ?? pr;
  const name = number === null ? repo : `${repo}#${String(number)}`;
  return <PageLink href={links.page(repo, number, issue === null ? 'pullRequest' : 'issue')}>{name}</PageLink>;
};

// A check's failed runs, one folded line per reason with its count; a run shows its own reason where they differ.
const Failures = ({
  client,
  id,
  failed,
  script,
}: {
  client: Api;
  id: string;
  failed: readonly FailedRun[];
  script: boolean;
}): ReactNode => (
  // Adds nothing to the column widths, so opening a row rewraps none above it.
  <Box style={{ contain: 'inline-size' }}>
    <Stack gap="xs">
      {failureGroups(failed, script).map(({ reason, mixed, runs }, index) => (
        <FoldSection
          key={reason}
          id={`${id}-${String(index)}`}
          // From no width, so a long reason breaks beside its chevron, not below it.
          title={
            <Text size="sm" miw={0} style={{ flex: '1 1 0' }}>
              {reason}
            </Text>
          }
          note={text('ui.kaizen.times', { count: runs.length })}
          startOpen={false}
          forceOpen={false}
        >
          <Listing
            dense
            columns={['time', 'task', 'label', ...(mixed ? (['reason'] as const) : []), 'action']}
            rows={runs.map((run, at) => [
              String(at),
              timeText(run.at),
              <RunPlace repo={run.repo} issue={run.issue} pr={run.pr} />,
              run.label,
              ...(mixed ? [run.reason] : []),
              judgeWrong(client, run),
            ])}
          />
        </FoldSection>
      ))}
    </Stack>
  </Box>
);

// The check's name, which opens its failures where it has any, over what it looks at and who grades it.
const CheckCell = ({
  timeline: { scorer, description, script },
  opens,
  open,
  toggle,
}: {
  timeline: Timeline;
  opens: boolean;
  open: boolean;
  toggle: () => void;
}): ReactNode => (
  <Stack gap={2} align="flex-start">
    {opens ? (
      <Anchor component="button" type="button" data-opens aria-expanded={open} ta="left" fw={600} onClick={toggle}>
        <Group component="span" gap={4} wrap="nowrap">
          {open ? <ChevronDown size={16} aria-hidden /> : <ChevronRight size={16} aria-hidden />}
          {scorerName(scorer)}
        </Group>
      </Anchor>
    ) : (
      <Text fw={600}>{scorerName(scorer)}</Text>
    )}
    {description !== null && <Text size="sm">{description}</Text>}
    <Text size="xs" c="dimmed">
      {text('ui.kaizen.check-kind', { script: script ? 'yes' : 'no' })}
    </Text>
  </Stack>
);

/**
 * One row per check of the window: its shares of passed, partly passed and failed runs, the change of the passed share in
 * points to the window before, and the tasks it graded. A row with failures opens them under it; several stay open, so
 * opening one moves nothing above it.
 */
export const Checks = ({
  client,
  timelines,
  failed,
}: {
  client: Api;
  timelines: readonly Timeline[];
  failed: readonly FailedRun[];
}): ReactNode => {
  const [open, setOpen] = useState<ReadonlySet<string>>(new Set());
  const rows = timelines.map((timeline, index) => ({
    timeline,
    id: `check-${String(index)}`,
    failures: failed.filter((run) => run.scorer === timeline.scorer),
  }));
  return (
    <Listing
      columns={['check', 'passed', 'partly', 'failed', 'change', 'tasks']}
      numbers={['passed', 'partly', 'failed', 'change', 'tasks']}
      empty={text('ui.kaizen.empty', { section: 'rates' })}
      open={rows
        .filter(({ timeline }) => open.has(timeline.scorer))
        .map(({ timeline, id, failures }) => ({
          key: timeline.scorer,
          detail: <Failures client={client} id={id} failed={failures} script={timeline.script} />,
        }))}
      rows={rows.map(({ timeline, failures }) => {
        const { scorer, graded, passed, partly, before, tasks } = timeline;
        return [
          scorer,
          <CheckCell
            timeline={timeline}
            opens={failures.length > 0}
            open={open.has(scorer)}
            toggle={() => setOpen((now) => now.symmetricDifference(new Set([scorer])))}
          />,
          percentText(passed / graded),
          percentText(partly / graded),
          percentText((graded - passed - partly) / graded),
          before === null ? null : (
            <Text span inherit style={{ whiteSpace: 'nowrap' }}>
              {text('ui.kaizen.points', { points: signed.format(Math.round((passed / graded - before) * 100)) })}
            </Text>
          ),
          String(tasks),
        ];
      })}
    />
  );
};
