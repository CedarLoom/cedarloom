import './bench.css';
import {
  type BenchRunPicks,
  type BenchRunSummary,
  type BenchSuites,
  type BenchToday,
  ChoiceRisk,
} from '@cedarloom/core';
import { Anchor, Button, Checkbox, Group, NumberInput, SimpleGrid, Stack, Text, Title } from '@mantine/core';
import { useQueryClient } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { type ReactNode, useEffect, useState } from 'react';
import { SentAnswer } from './action.tsx';
import type { Api } from './api.ts';
import { Facts, Path } from './bench-facts.tsx';
import { EVERY_MS, setupText } from './bench-format.ts';
import { type SetupRow, SetupRows } from './bench-setups.tsx';
import { SuggestedTasks } from './bench-suggested.tsx';
import { Choice } from './choice.tsx';
import { FeatureGate } from './feature-notice.tsx';
import { WithFindings } from './findings.tsx';
import { dataOf, focusedInPlace, Shown, useAnswer, useFailureOf } from './load.tsx';
import { text } from './message.ts';
import type { components } from './openapi.d.ts';
import { accepted, useRequest } from './request.ts';
import { Section } from './section.tsx';
import { costText, durationText, timeText, tokensText } from './task-format.ts';
import type { WatchedRepos } from './watched-repos.ts';

type Picks = components['schemas']['BenchRunPicks'];
type Plan = components['schemas']['BenchPlan'];
type Suite = BenchSuites['suites'][number];
type Task = Suite['tasks'][number];

// The suites bench run runs by name: a project suite before the user's of the same name.
const runnable = (suites: readonly Suite[]): Suite[] =>
  suites.filter(
    ({ name, scope }) =>
      scope === 'project' || !suites.some((other) => other.name === name && other.scope === 'project'),
  );

// A title the command would take for a flag, one starting with a dash or space, cannot be picked by name.
const pickable = (tasks: readonly Task[]): Task[] => tasks.filter(({ title }) => /^[^-\s]/.test(title));

// How long Start waits after a start for the run's state to show, as a refused start writes none.
const LAUNCH_MS = 60_000;
// How long a pick rests before the runs are planned anew, so typing a model's name asks once.
const REST_MS = 400;

// The value once it has not changed for REST_MS.
const useRested = (value: string): string => {
  const [rested, setRested] = useState(value);
  useEffect(() => {
    const timer = setTimeout(() => setRested(value), REST_MS);
    return () => clearTimeout(timer);
  }, [value]);
  return rested;
};

// The tasks of one risk class, with one box for all of them.
const RiskClass = ({
  risk,
  tasks,
  left,
  change,
}: {
  risk: ChoiceRisk | null;
  tasks: readonly Task[];
  left: ReadonlySet<string>;
  change: (titles: string[], run: boolean) => void;
}): ReactNode => {
  const picked = tasks.filter(({ title }) => !left.has(title)).length;
  const name = text('ui.bench.risk', { risk: risk ?? 'none' });
  return (
    <Stack gap="xs" role="group" aria-label={name}>
      <Checkbox
        label={text('ui.bench.start.class', { risk: name, picked, tasks: tasks.length })}
        fw={600}
        checked={picked === tasks.length}
        indeterminate={picked > 0 && picked < tasks.length}
        onChange={() =>
          change(
            tasks.map(({ title }) => title),
            picked < tasks.length,
          )
        }
      />
      <Stack gap={6} pl="md">
        {tasks.map(({ title, heading, size }) => (
          <Checkbox
            key={title}
            size="sm"
            label={heading ?? title}
            description={[...(heading === null ? [] : [title]), ...(size === null ? [] : [size])].join(', ')}
            checked={!left.has(title)}
            onChange={({ currentTarget: { checked } }) => change([title], checked)}
          />
        ))}
      </Stack>
    </Stack>
  );
};

const TaskPicker = ({
  tasks,
  left,
  setLeft,
}: {
  tasks: readonly Task[];
  left: ReadonlySet<string>;
  setLeft: (left: ReadonlySet<string>) => void;
}): ReactNode => (
  <SimpleGrid cols={{ base: 1, md: 2 }}>
    {[...ChoiceRisk.options, null]
      .map((risk) => ({ risk, own: tasks.filter((task) => task.risk === risk) }))
      .filter(({ own }) => own.length > 0)
      .map(({ risk, own }) => (
        <RiskClass
          key={risk}
          risk={risk}
          tasks={own}
          left={left}
          change={(titles, run) =>
            setLeft(run ? new Set([...left].filter((one) => !titles.includes(one))) : new Set([...left, ...titles]))
          }
        />
      ))}
  </SimpleGrid>
);

// The runs of a plan and what they would take, "…" before there is one, unknown without an earlier run of any setup.
const factsOf = (plan: Plan | null): { name: string; value: string }[] => {
  const known = plan !== null && plan.estimate.unestimated.length < plan.configurations.length;
  const about = (value: (estimate: Plan['estimate']) => string): string => {
    if (plan === null) return '…';
    return known ? value(plan.estimate) : text('ui.bench.start.unknown');
  };
  return [
    { name: text('ui.bench.fact', { fact: 'tries' }), value: plan === null ? '…' : String(plan.runs) },
    { name: text('ui.bench.fact', { fact: 'tokens' }), value: about(({ tokens }) => tokensText(tokens)) },
    { name: text('ui.bench.fact', { fact: 'cost' }), value: about(({ usd }) => costText(usd)) },
    { name: text('ui.bench.fact', { fact: 'time' }), value: about(({ ms }) => durationText(ms)) },
  ];
};

// What the sums leave out, or why there are none.
const noteOf = (plan: Plan | null, missing: string | null, failure: string | null): string => {
  if (missing !== null) return text('ui.bench.start.missing', { part: missing });
  if (failure !== null) return failure;
  if (plan === null) return text('ui.bench.start.planning');
  return text('ui.bench.start.estimate', {
    unestimated: plan.estimate.unestimated.length,
    all: String(plan.estimate.unestimated.length === plan.configurations.length),
  });
};

// Start of a run; it waits while one runs, and after a start until that run's state shows, at most LAUNCH_MS.
const useStart = (client: Api, body: Picks, latest: BenchRunSummary | null) => {
  const queries = useQueryClient();
  const starting = useRequest(async () => {
    accepted(await client.POST('/api/bench/run', { body }));
    return text('ui.bench.start.started');
  });
  const { data, submittedAt: at } = starting;
  const launching =
    data !== undefined && Date.now() - at < LAUNCH_MS && (latest === null || Date.parse(latest.started) < at - 1000);
  const start = async (): Promise<void> => {
    await starting.send();
    await queries.invalidateQueries({ queryKey: ['bench', 'runs'] });
  };
  return { starting, waits: launching || latest?.state === 'running', start };
};

type Starting = {
  client: Api;
  picks: BenchRunPicks;
  missing: string | null;
  latest: BenchRunSummary | null;
};

// The runs a plan would start and what they cost, in words.
const sumOf = (plan: Plan | null): { runs: number; known: string; cost: string } => ({
  runs: plan?.runs ?? 0,
  known: plan !== null && plan.estimate.unestimated.length < plan.configurations.length ? 'yes' : 'no',
  cost: costText(plan?.estimate.usd ?? null),
});

// The answers to the question before a start.
const Question = ({ confirm, cancel }: { confirm: () => void; cancel: () => void }): ReactNode => (
  <>
    <Button onClick={confirm}>{text('ui.bench.start.confirm')}</Button>
    {/* The focus starts on Cancel, so a held Enter key starts nothing. */}
    <Button variant="default" ref={focusedInPlace} onClick={cancel}>
      {text('ui.feature.cancel')}
    </Button>
  </>
);

// The tries and their cost, or the question about them; with `focus`, it takes the focus, as the button that had it is gone.
const Sum = ({ plan, asking, focus }: { plan: Plan | null; asking: boolean; focus: boolean }): ReactNode => (
  <Text
    size="sm"
    fw={600}
    className="bench-plan-sum"
    aria-live="polite"
    tabIndex={-1}
    ref={focus ? focusedInPlace : undefined}
  >
    {plan !== null && text(asking ? 'ui.bench.start.ask' : 'ui.bench.start.sum', sumOf(plan))}
  </Text>
);

// Start, which asks first with the runs and their cost, then sends; the question is gone once a pick changes.
const Foot = ({
  plan,
  now,
  starting,
  waits,
  start,
}: ReturnType<typeof useStart> & { plan: Plan | null; now: string }): ReactNode => {
  // The picks the question is about.
  const [asked, setAsked] = useState<string | null>(null);
  // Where the focus goes once the question's buttons are gone: back to Start, or to what says that the run starts.
  const [back, setBack] = useState<'start' | 'sum' | null>(null);
  const ready = plan !== null && plan.runs > 0 && !waits;
  const asking = ready && asked === now;
  const close = (to: 'start' | 'sum'): void => {
    setAsked(null);
    setBack(to);
  };
  return (
    <div className="side-pane-foot bench-plan-foot">
      <Sum plan={plan} asking={asking} focus={back === 'sum'} />
      {asking ? (
        <Question
          confirm={() => {
            close('sum');
            void start();
          }}
          cancel={() => close('start')}
        />
      ) : (
        <Button
          ref={back === 'start' ? focusedInPlace : undefined}
          loading={starting.sending}
          disabled={!ready}
          onClick={() => {
            setBack(null);
            setAsked(now);
          }}
        >
          {text('ui.bench.start.start')}
        </Button>
      )}
    </div>
  );
};

type Started = ReturnType<typeof useStart>;

// What the run would take, each in its fixed place, and what the sums leave out.
const PlanBody = ({
  setups,
  tasks,
  plan,
  note,
  failed,
}: {
  setups: number;
  tasks: number;
  plan: Plan | null;
  note: string;
  failed: Started['starting']['error'];
}): ReactNode => (
  <div className="side-pane-body">
    <Stack>
      <Facts
        facts={[
          { name: text('ui.bench.fact', { fact: 'setups' }), value: String(setups) },
          { name: text('ui.bench.fact', { fact: 'tasks' }), value: String(tasks) },
          ...factsOf(plan),
        ]}
      />
      {/* As high as its longest usual note, so what follows the form stays. */}
      <Text size="sm" c="dimmed" mih="3rem" aria-live="polite">
        {note}
      </Text>
      <SentAnswer failed={failed} />
    </Stack>
  </div>
);

// The side column of the run to start: what the picks plan, each in its fixed place, and Start in its foot.
const PlanAndStart = ({ client, picks, missing, latest, setups }: Starting & { setups: number }): ReactNode => {
  // As the request holds them, without what is undefined.
  const now = JSON.stringify(picks);
  const body: Picks = JSON.parse(now);
  const rested = useRested(now);
  const plan = useAnswer(
    ['bench-plan', rested],
    missing === null && rested === now ? () => client.POST('/api/bench/plan', { body }) : null,
  );
  const planned = missing === null && rested === now ? dataOf(plan.answered) : null;
  const failureIn = useFailureOf();
  const started = useStart(client, body, latest);
  return (
    <aside className="free-column bench-plan" aria-label={text('ui.bench.start.part', { part: 'plan' })}>
      <div className="side-pane-head">
        <Title order={2} size="h4">
          {text('ui.bench.start.part', { part: 'plan' })}
        </Title>
      </div>
      <PlanBody
        setups={setups}
        tasks={picks.tasks.length}
        plan={planned}
        note={
          (started.waits ? started.starting.data : undefined) ??
          noteOf(planned, missing, rested === now ? failureIn(plan.answered) : null)
        }
        failed={started.starting.error}
      />
      <Foot {...started} plan={planned} now={now} />
    </aside>
  );
};

// The flows of the clone a setup can run; the plain one is what a setup without a flow runs.
const useFlows = (client: Api, repo: string): string[] => {
  const { answered } = useAnswer(['flows', 'list', repo], () =>
    client.GET('/api/flows', { params: { query: { clone: repo } } }),
  );
  return (dataOf(answered)?.templates ?? []).map(({ id }) => id).filter((id) => id !== 'builtin/implement');
};

// Today's setup, then the suite's others.
const firstRows = (suite: Suite, today: BenchToday['today']): SetupRow[] => [
  ...(today === null ? [] : [{ id: 0, today: true, configuration: today }]),
  ...suite.configurations
    .filter((one) => today === null || setupText(one) !== setupText(today))
    .map((configuration, index) => ({ id: index + 1, today: false, configuration })),
];

// What a run still needs before it can be planned; null once nothing is missing.
const missingOf = (rows: readonly SetupRow[], tasks: readonly Task[], k: number | null): string | null => {
  if (rows.length === 0) return 'setup';
  if (rows.some(({ configuration: { model } }) => model === '')) return 'model';
  if (new Set(rows.map(({ configuration }) => setupText(configuration))).size < rows.length) return 'twice';
  if (tasks.length === 0) return 'task';
  return k === null ? 'tries' : null;
};

type Fields = {
  client: Api;
  repo: string;
  suite: Suite;
  today: BenchToday;
  latest: BenchRunSummary | null;
};

// The setups, the tasks and the tries of a run, then what it would take.
const RunForm = ({ client, repo, suite, today, latest }: Fields): ReactNode => {
  const [rows, setRows] = useState(() => firstRows(suite, today.today));
  // The tasks left out, so one added to the suite below runs too.
  const [left, setLeft] = useState<ReadonlySet<string>>(new Set());
  const [k, setK] = useState<number | null>(today.k);
  const flows = useFlows(client, repo);
  const tasks = pickable(suite.tasks);
  const picked = tasks.filter(({ title }) => !left.has(title));
  const picks: BenchRunPicks = {
    repo,
    suite: suite.name,
    tasks: picked.map(({ title }) => title),
    configs: rows.map(({ configuration }) => configuration),
    k: k ?? today.k,
  };
  return (
    <Stack gap="xl">
      <Section title={text('ui.bench.start.part', { part: 'setups' })}>
        <SetupRows
          rows={rows}
          today={today.today}
          models={today.models}
          efforts={today.efforts}
          flows={flows}
          change={setRows}
        />
      </Section>
      <Section title={text('ui.bench.start.part', { part: 'tasks' })}>
        <TaskPicker tasks={tasks} left={left} setLeft={setLeft} />
        <NumberInput
          label={text('ui.bench.start.tries')}
          maw={160}
          min={1}
          max={99}
          allowDecimal={false}
          value={k ?? ''}
          onChange={(value) => setK(typeof value === 'number' && value >= 1 && value <= 99 ? value : null)}
        />
      </Section>
      <PlanAndStart
        client={client}
        picks={picks}
        missing={missingOf(rows, picked, k)}
        latest={latest}
        setups={rows.length}
      />
    </Stack>
  );
};

// The form of a suite once today's setup is read, then the tasks to add, last, as they take longest to read.
const InSuite = ({ client, repo, suite, latest }: Omit<Fields, 'today'>): ReactNode => {
  const today = useAnswer(['bench-today', repo, suite.name], () =>
    client.GET('/api/bench/today', { params: { query: { repo, suite: suite.name } } }),
  );
  return (
    <Shown {...today}>
      {(read) => (
        <Stack gap="xl">
          <RunForm client={client} repo={repo} suite={suite} today={read} latest={latest} />
          <SuggestedTasks client={client} repo={repo} suite={suite.name} scope={suite.scope} />
        </Stack>
      )}
    </Shown>
  );
};

type Place = { repo: string; suite: string };

// The repository to run in and its suite, none selected before the suites are read or where there is none.
const PlaceFields = ({
  clones,
  names,
  place,
  choose,
}: {
  clones: readonly string[];
  names: readonly string[];
  place: Place;
  choose: (place: Place) => void;
}): ReactNode => (
  <Group>
    <Choice
      name={text('ui.bench.start.repo')}
      value={place.repo}
      values={clones}
      label={(one) => one}
      choose={(repo) => choose({ repo, suite: '' })}
    />
    <Choice
      name={text('ui.bench.suite')}
      value={names.includes(place.suite) ? place.suite : (names[0] ?? '')}
      values={names.length === 0 ? [''] : names}
      label={(one) => (one === '' ? text('ui.tasks.none') : one)}
      choose={(suite) => choose({ ...place, suite })}
      disabled={names.length === 0}
    />
  </Group>
);

const InRepo = ({
  client,
  clones,
  latest,
}: {
  client: Api;
  clones: readonly string[];
  latest: BenchRunSummary | null;
}): ReactNode => {
  const [place, choose] = useState<Place>({ repo: clones[0] ?? '', suite: '' });
  const { repo } = place;
  const read = useAnswer(['bench-suites', repo], () =>
    client.GET('/api/bench/suites', { params: { query: { repo } } }),
  );
  const suites = runnable(dataOf(read.answered)?.suites ?? []);
  const suite = suites.find(({ name }) => name === place.suite) ?? suites[0];
  return (
    <Stack gap="xl">
      <PlaceFields clones={clones} names={suites.map(({ name }) => name)} place={place} choose={choose} />
      <Shown {...read}>
        {({ findings }) => (
          <WithFindings findings={findings}>
            {suite === undefined ? (
              <Stack gap="xl">
                <Text>{text('ui.bench.start.no-suite')}</Text>
                <SuggestedTasks client={client} repo={repo} suite="default" scope="user" />
              </Stack>
            ) : (
              <InSuite key={`${repo}/${suite.name}`} client={client} repo={repo} suite={suite} latest={latest} />
            )}
          </WithFindings>
        )}
      </Shown>
    </Stack>
  );
};

// What Start waits for while a run runs, in a line that keeps its height.
const Running = ({ latest }: { latest: BenchRunSummary | null }): ReactNode => (
  <Text size="sm" c="dimmed" mih="1.5rem" aria-live="polite">
    {latest?.state === 'running' && (
      <>
        {text('ui.bench.start.running', { suite: latest.suite, started: timeText(latest.started) })}{' '}
        <Anchor inherit renderRoot={(props) => <Link to="/bench/$run" params={{ run: latest.run }} {...props} />}>
          {text('ui.bench.start.open')}
        </Anchor>
      </>
    )}
  </Text>
);

/**
 * Starts a bench run in a watched clone: the setups to compare, today's first, the tasks of a suite by risk class and the tries of each,
 * then the runs they plan with their tokens, cost and time, from `cedarloom bench run --dry-run --json`, before Start runs it. Below, finished
 * tasks that would fill the suite.
 */
export const BenchStart = ({ client, watched }: { client: Api; watched: WatchedRepos }): ReactNode => {
  const runs = useAnswer(['bench', 'runs'], () => client.GET('/api/bench/runs'), EVERY_MS);
  const latest = dataOf(runs.answered)?.runs[0] ?? null;
  return (
    <FeatureGate client={client} feature="bench">
      <Stack gap="lg" className="bench-starting">
        <Path here={text('ui.bench.start')} />
        <Stack gap={4}>
          <Title order={2}>{text('ui.bench.start')}</Title>
          <Running latest={latest} />
        </Stack>
        <Shown {...watched}>
          {({ repos }) => {
            const clones = repos.filter(({ clone }) => clone !== null).map(({ repo }) => repo);
            return clones.length === 0 ? (
              <Text>{text('ui.bench.start.no-clone')}</Text>
            ) : (
              <InRepo client={client} clones={clones} latest={latest} />
            );
          }}
        </Shown>
      </Stack>
    </FeatureGate>
  );
};
