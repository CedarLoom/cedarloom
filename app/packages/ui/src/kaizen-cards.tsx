import { entryState, type MeasureWindow, proposalEntry } from '@cedarloom/core';
import { Button, Checkbox, Group, NativeSelect, Paper, SimpleGrid, Stack, Table, Text, Title } from '@mantine/core';
import { Link } from '@tanstack/react-router';
import { type ReactNode, useId, useState } from 'react';
import type { Api } from './api.ts';
import { WithMarks } from './attention-marks.tsx';
import { FeatureGate } from './feature-notice.tsx';
import { type Asked, PaidRun } from './kaizen-run.tsx';
import { Load, Shown } from './load.tsx';
import { text } from './message.ts';
import type { components } from './openapi.d.ts';
import { OwnerScoreMenu, scoredRef, useRecentScores } from './owner-score.tsx';
import { useInScope } from './repo-scope.tsx';
import { Unreadable } from './score-task.tsx';
import { Section } from './section.tsx';
import { ShowMore } from './show-more.tsx';
import { tokensText } from './task-format.ts';
import type { Task } from './task-measures.ts';
import { useNow } from './when.tsx';

type Unscored = components['schemas']['ScoreUnscored']['tasks'][number];
type Project = components['schemas']['CausesPlan']['projects'][number];
type CardName = 'score' | 'own' | 'causes' | 'decide';

const DAY_MS = 86_400_000;
// The most tasks one request grades, as the server takes them.
const MOST = 50;
// The rows of a card's list before Show all.
const FIRST = 10;
// What a run changes once it ends.
const SCORED = ['scores', 'score-unscored', 'causes-plan'];
const FOUND = ['improvements', 'proposals', 'causes-plan'];

const Card = ({ card, children }: { card: CardName; children: ReactNode }): ReactNode => {
  const title = useId();
  return (
    <Paper component="section" aria-labelledby={title} withBorder radius="md" p="md">
      <Stack gap="xs" align="flex-start">
        <Title id={title} order={3} size="h5">
          {text('ui.kaizen.card', { card })}
        </Title>
        {children}
      </Stack>
    </Paper>
  );
};

// How many wait, then what the card's action costs: its estimated tokens, or null where no model runs.
const Waiting = ({ card, count, tokens }: { card: CardName; count: number; tokens: number | null }): ReactNode => (
  <div>
    <Text size="sm">{text('ui.kaizen.waiting', { card, count })}</Text>
    {(tokens === null || tokens > 0) && (
      <Text size="sm" c="dimmed">
        {text('ui.kaizen.cost', { paid: tokens === null ? 'no' : 'yes', tokens: tokensText(tokens) })}
      </Text>
    )}
  </div>
);

const due = ({ jobs }: Unscored): boolean => (jobs?.length ?? 0) > 0;

// The unscored tasks behind a line, each with its tokens, or why it cannot be graded, and a box to pick it.
const Pick = ({
  tasks,
  picked,
  setPicked,
}: {
  tasks: readonly Unscored[];
  picked: ReadonlySet<string>;
  setPicked: (picked: ReadonlySet<string>) => void;
}): ReactNode => (
  <details>
    <Text component="summary" size="sm">
      {text('ui.kaizen.tasks', { card: 'score' })}
    </Text>
    <Table>
      <Table.Tbody>
        {tasks.map((one) => (
          <Table.Tr key={one.task}>
            <Table.Td>
              <Checkbox
                aria-label={text('ui.kaizen.pick', { task: one.task })}
                disabled={!due(one) || (!picked.has(one.task) && picked.size >= MOST)}
                checked={picked.has(one.task)}
                onChange={(event) => {
                  const next = new Set(picked);
                  if (event.currentTarget.checked) next.add(one.task);
                  else next.delete(one.task);
                  setPicked(next);
                }}
              />
            </Table.Td>
            <Table.Td>
              {one.task}
              <Unreadable jobs={one.unreadable} />
            </Table.Td>
            <Table.Td ta="right">{one.error ?? tokensText(one.tokens ?? 0)}</Table.Td>
          </Table.Tr>
        ))}
      </Table.Tbody>
    </Table>
  </details>
);

// The finished tasks no one scored, from `cedarloom score --unscored --dry-run`: one run grades the picked ones, else all of them, up to
// what one run takes.
const ScoreTasks = ({
  client,
  tasks,
  picked,
  setPicked,
  ask,
}: {
  client: Api;
  tasks: readonly Unscored[];
  picked: ReadonlySet<string>;
  setPicked: (picked: ReadonlySet<string>) => void;
  ask: (asked: Asked) => ReactNode;
}): ReactNode => {
  const waiting = tasks.filter(due);
  // A task scored since it was picked is no longer among them.
  const chosen = waiting.filter(({ task }) => picked.has(task));
  const graded = (chosen.length > 0 ? chosen : waiting).slice(0, MOST);
  const tokens = graded.reduce((sum, one) => sum + (one.tokens ?? 0), 0);
  const count = graded.length;
  return (
    <>
      <Waiting card="score" count={waiting.length} tokens={tokens} />
      {tasks.length > 0 && <Pick tasks={tasks} picked={picked} setPicked={setPicked} />}
      {ask({
        label: text('ui.kaizen.start', { kind: 'score', count }),
        question: text('ui.kaizen.ask', { kind: 'score', count, repo: '', tokens: tokensText(tokens) }),
        disabled: count === 0,
        start: () => client.POST('/api/kaizen-runs/score', { body: { tasks: graded.map(({ task }) => task) } }),
      })}
    </>
  );
};

// The finished tasks without the owner's score, each with its score menu. The list stays as it opened, so scoring a task moves nothing.
const OwnScores = ({
  client,
  tasks,
  scored,
  scores,
}: {
  client: Api;
  tasks: readonly string[];
  scored: ReadonlySet<string>;
  scores: ReturnType<typeof useRecentScores>;
}): ReactNode => {
  const open = tasks.filter((task) => !scored.has(task.toLowerCase()));
  const [kept] = useState(new Set(open));
  const shown = tasks.filter((task) => kept.has(task) || open.includes(task));
  return (
    <>
      <Waiting card="own" count={open.length} tokens={null} />
      {shown.length > 0 && (
        <details>
          <Text component="summary" size="sm">
            {text('ui.kaizen.tasks', { card: 'own' })}
          </Text>
          <ShowMore items={shown} count={FIRST}>
            {(rows) => (
              <Stack gap="xs" mt="xs">
                {rows.map((task) => (
                  <Group key={task} gap="xs">
                    <OwnerScoreMenu client={client} task={task} scores={scores} size="xs" />
                    <Text size="sm">{task}</Text>
                  </Group>
                ))}
              </Stack>
            )}
          </ShowMore>
        </details>
      )}
    </>
  );
};

// The finished tasks that ended within the window, newest first, each named once.
const finishedIn = (tasks: readonly Task[], since: MeasureWindow, now: number): string[] => {
  const from = now - Number.parseInt(since, 10) * DAY_MS;
  const ended = tasks.filter(({ end }) => end !== null && Date.parse(end) >= from);
  const newest = ended.toSorted((a, b) => Date.parse(b.end ?? '') - Date.parse(a.end ?? ''));
  return [...new Set(newest.map(scoredRef).filter((ref) => ref !== null))];
};

const OwnCard = ({ client, since }: { client: Api; since: MeasureWindow }): ReactNode => {
  const scores = useRecentScores(client);
  const keep = useInScope();
  const now = useNow();
  return (
    <Card card="own">
      <Load queryKey={['tasks']} request={() => client.GET('/api/tasks')}>
        {({ tasks }) => (
          <Shown {...scores}>
            {({ mine }) => (
              <OwnScores
                key={since}
                client={client}
                tasks={finishedIn(tasks, since, now).filter(keep)}
                scored={new Set(mine.map(({ task }) => task.toLowerCase()))}
                scores={scores}
              />
            )}
          </Shown>
        )}
      </Load>
    </Card>
  );
};

// Which project to find causes in, and why the picked one cannot run.
const ProjectPick = ({
  projects,
  picked,
  pick,
}: {
  projects: readonly Project[];
  picked: Project | undefined;
  pick: (repo: string) => void;
}): ReactNode =>
  picked === undefined ? (
    <Text size="sm">{text('ui.kaizen.no-failures')}</Text>
  ) : (
    <>
      <NativeSelect
        label={text('ui.kaizen.project')}
        value={picked.repo}
        data={projects.map((one) => ({
          value: one.repo,
          label: text('ui.kaizen.project-new', { repo: one.repo, count: one.waiting }),
        }))}
        onChange={(event) => pick(event.currentTarget.value)}
      />
      {picked.error !== undefined && <Text size="sm">{picked.error}</Text>}
    </>
  );

// The projects with failures, the one with the most new ones first: one run finds the causes in the picked one.
const FindCauses = ({
  client,
  since,
  projects,
  name,
  setName,
  ask,
}: {
  client: Api;
  since: MeasureWindow;
  projects: readonly Project[];
  name: string | null;
  setName: (name: string) => void;
  ask: (asked: Asked) => ReactNode;
}): ReactNode => {
  const picked = projects.find(({ repo }) => repo === name) ?? projects[0];
  const repo = picked?.repo ?? '';
  const tokens = picked?.tokens ?? 0;
  return (
    <>
      <Waiting card="causes" count={projects.reduce((sum, { waiting }) => sum + waiting, 0)} tokens={tokens} />
      <ProjectPick projects={projects} picked={picked} pick={setName} />
      {ask({
        label: text('ui.kaizen.start', { kind: 'causes', count: 1 }),
        question: text('ui.kaizen.ask', { kind: 'causes', count: 1, repo, tokens: tokensText(tokens) }),
        disabled: picked?.tokens === undefined,
        start: () => client.POST('/api/kaizen-runs/causes', { body: { repo, since } }),
        // A later read may put another project first, which an open question must not take.
        onAsk: () => setName(repo),
      })}
    </>
  );
};

const DecideCard = ({ client }: { client: Api }): ReactNode => {
  const keep = useInScope();
  return (
    <Card card="decide">
      <Load queryKey={['proposals']} request={() => client.GET('/api/proposals')}>
        {({ proposals }) => (
          <WithMarks client={client}>
            {(marked) => (
              <Waiting
                card="decide"
                count={
                  proposals.filter(
                    (one) =>
                      one.status === 'open' && keep(one.repo) && entryState(proposalEntry(one), marked) !== 'resolved',
                  ).length
                }
                tokens={null}
              />
            )}
          </WithMarks>
        )}
      </Load>
      <Button
        size="sm"
        variant="default"
        renderRoot={(props) => <Link to="/kaizen" search={(prev) => ({ ...prev, tab: 'proposals' })} {...props} />}
      >
        {text('ui.kaizen.proposals')}
      </Button>
    </Card>
  );
};

// What is picked is held above the run, so it is still picked once a run fails or is stopped.
const ScoreCard = ({ client }: { client: Api }): ReactNode => {
  const keep = useInScope();
  const [picked, setPicked] = useState<ReadonlySet<string>>(new Set());
  return (
    <Card card="score">
      <PaidRun client={client} kind="score" refresh={SCORED}>
        {(ask) => (
          <Load queryKey={['score-unscored']} request={() => client.GET('/api/score/unscored')}>
            {({ tasks }) => (
              <ScoreTasks
                client={client}
                tasks={tasks.filter(({ task }) => keep(task))}
                picked={picked}
                setPicked={setPicked}
                ask={ask}
              />
            )}
          </Load>
        )}
      </PaidRun>
    </Card>
  );
};

const CausesCard = ({ client, since }: { client: Api; since: MeasureWindow }): ReactNode => {
  const keep = useInScope();
  const [name, setName] = useState<string | null>(null);
  return (
    <Card card="causes">
      <PaidRun client={client} kind="causes" refresh={FOUND}>
        {(ask) => (
          <Load
            queryKey={['causes-plan', { since }]}
            request={() => client.GET('/api/causes/plan', { params: { query: { since } } })}
          >
            {({ projects }) => (
              <FindCauses
                client={client}
                since={since}
                projects={projects.filter(({ repo }) => keep(repo))}
                name={name}
                setName={setName}
                ask={ask}
              />
            )}
          </Load>
        )}
      </PaidRun>
    </Card>
  );
};

/**
 * What the owner can do on Kaizen, a card each with how many wait and what it costs: score the finished tasks with the judge, give
 * their own scores, find the causes of a project's failures, and decide the proposals. The two that call a model ask once, with the
 * estimated tokens, and then show their results as they come; the filter narrows all four.
 */
export const KaizenCards = ({ client, since }: { client: Api; since: MeasureWindow }): ReactNode => {
  return (
    <Section title={text('ui.kaizen.section', { section: 'actions' })}>
      <SimpleGrid cols={{ base: 1, md: 2 }}>
        <ScoreCard client={client} />
        <OwnCard client={client} since={since} />
        <FeatureGate client={client} feature="kaizen">
          <CausesCard key={since} client={client} since={since} />
        </FeatureGate>
        <DecideCard client={client} />
      </SimpleGrid>
    </Section>
  );
};
