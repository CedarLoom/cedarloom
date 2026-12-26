import { Anchor, Group, Paper, SimpleGrid, Stack, Text } from '@mantine/core';
import { Link } from '@tanstack/react-router';
import { type ReactNode, useState } from 'react';
import type { Api } from './api.ts';
import { WithFindings } from './findings.tsx';
import { Listing } from './listing.tsx';
import { dataOf, Failed, failureOf, Pending, type Renewed } from './load.tsx';
import { text } from './message.ts';
import { InProgress, PullRequests } from './open-work.tsx';
import { StepList } from './owner-steps.tsx';
import { ProjectFacts } from './project-facts.tsx';
import { useProjectReads } from './project-reads.ts';
import { type ProjectWork, workOf } from './project-work.ts';
import { Section } from './section.tsx';
import { START_COLUMNS, startCells } from './starts.tsx';

const PARTS = ['needs', 'running', 'queued', 'pulls'] as const;
type Part = (typeof PARTS)[number];

const countsOf = ({ steps, waiting, running, queued, pulls }: ProjectWork): Record<Part, number> => ({
  needs: steps.length + waiting.length,
  running: running.length,
  queued: queued.length,
  pulls: pulls.length,
});

// The counts, each a button that opens its list below.
const Counts = ({
  counts,
  open,
  pick,
}: {
  counts: Record<Part, number>;
  open: Part;
  pick: (part: Part) => void;
}): ReactNode => (
  <SimpleGrid cols={{ base: 2, sm: 4 }}>
    {PARTS.map((part) => (
      <Paper
        key={part}
        component="button"
        type="button"
        withBorder
        radius="lg"
        p="md"
        ta="left"
        style={{ cursor: 'pointer', borderColor: part === open ? 'var(--cl-accent)' : undefined }}
        aria-expanded={part === open}
        aria-controls="project-work"
        onClick={() => pick(part)}
      >
        <Text fz={32} fw={500} lh={1.2} style={{ fontVariantNumeric: 'tabular-nums' }}>
          {String(counts[part])}
        </Text>
        <Text size="sm" c="dimmed">
          {text('ui.project.part', { part })}
        </Text>
      </Paper>
    ))}
  </SimpleGrid>
);

const List = ({
  client,
  repo,
  part,
  work,
}: {
  client: Api;
  repo: string;
  part: Part;
  work: ProjectWork;
}): ReactNode => {
  if (part === 'running') return <InProgress jobs={work.running} />;
  if (part === 'pulls') return <PullRequests pulls={work.pulls} client={client} />;
  if (part === 'needs')
    return (
      <Section title={text('ui.project.part', { part })}>
        <StepList client={client} repo={repo} steps={work.steps} />
        {work.waiting.length > 0 && <PullRequests pulls={work.waiting} client={client} />}
      </Section>
    );
  return (
    <Section title={text('ui.project.part', { part })}>
      <Listing
        cards
        columns={START_COLUMNS}
        numbers={['position']}
        empty={text('ui.empty')}
        rows={work.queued.map((start, index) => [String(index), ...startCells(start, index)])}
      />
    </Section>
  );
};

/** What happens in the watched repository `repo`: counts that open their lists, its main branch, release and local copy at `path`, and its History and Cost. */
export const ProjectOverview = ({
  client,
  repo,
  path,
}: {
  client: Api;
  repo: string;
  path: string | null;
}): ReactNode => {
  const { overview, states, steps, queue } = useProjectReads(client);
  const [picked, setPicked] = useState<Part | null>(null);
  const read: Renewed<unknown>[] = [overview, states, steps, queue];
  // One loader until every read answered, so nothing moves as they arrive.
  if (read.some(({ answered }) => answered === null)) return <Pending reads="repos" />;
  const shown = dataOf(overview.answered);
  const listed = dataOf(states.answered);
  const work = workOf(repo, { overview: shown, steps: dataOf(steps.answered), queue: dataOf(queue.answered) });
  const counts = countsOf(work);
  const state = listed?.projects.find((one) => one.repo.toLowerCase() === repo.toLowerCase());
  const part = picked ?? PARTS.find((one) => counts[one] > 0) ?? 'needs';
  return (
    <WithFindings findings={[...(shown?.findings ?? []), ...(listed?.findings ?? [])]}>
      <Stack gap="lg">
        {read.map(({ answered, again }, index) => {
          const message = failureOf(answered);
          return message === null ? null : <Failed key={String(index)} message={message} focus={false} again={again} />;
        })}
        {state !== undefined && <ProjectFacts state={state} path={path} />}
        <Group gap="md">
          <Anchor renderRoot={(props) => <Link to="/history" search={{ repo }} {...props} />}>
            {text('ui.view', { view: 'history' })}
          </Anchor>
          <Anchor renderRoot={(props) => <Link to="/cost" search={{ repo }} {...props} />}>
            {text('ui.view', { view: 'cost' })}
          </Anchor>
        </Group>
        <Counts counts={counts} open={part} pick={setPicked} />
        <div id="project-work">
          <List client={client} repo={repo} part={part} work={work} />
        </div>
      </Stack>
    </WithFindings>
  );
};
