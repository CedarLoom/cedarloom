import './bench.css';
import {
  type BenchConfiguration,
  type BenchRunSummary,
  type BenchSuggested,
  type BenchToday,
  ChoiceRisk,
} from '@cedarloom/core';
import { Button, Group, NativeSelect, Radio, Stack, Switch, Text, TextInput } from '@mantine/core';
import { useQueryClient } from '@tanstack/react-query';
import { useRouter } from '@tanstack/react-router';
import { type ReactNode, useState } from 'react';
import { SentAnswer } from './action.tsx';
import type { Api } from './api.ts';
import type { BenchPicks } from './bench-aside.tsx';
import { Facts } from './bench-facts.tsx';
import { setupText } from './bench-format.ts';
import { MAX_SETUPS, PriceTables } from './bench-grid.tsx';
import { factsOf, Foot, noteOf, pickable, runnable, RunColumn, type Suite, useStart } from './bench-plan.tsx';
import { Choice } from './choice.tsx';
import { dataOf, Shown, useAnswer } from './load.tsx';
import { text } from './message.ts';
import type { components } from './openapi.d.ts';
import { accepted } from './request.ts';
import { Section } from './section.tsx';
import { costText } from './task-format.ts';

type Plan = components['schemas']['BenchPlan'];

// A finished task to pick, of a suite or suggested.
type Finished = {
  task: string;
  title: string;
  risk: ChoiceRisk | null;
  size: string | null;
  reason: string | null;
  ran: BenchConfiguration | null;
};

// Whether a task can run in the repository's clone: not where its name is an issue of another one.
const isOf = (repo: string, title: string): boolean =>
  !title.includes('#') || title.toLowerCase().startsWith(`${repo.toLowerCase()}#`);

// The tasks of the suites, then those suggested that none of them holds.
const finishedOf = (repo: string, suites: readonly Suite[], suggested: BenchSuggested): Finished[] => {
  const held = suites.flatMap(({ tasks }) =>
    pickable(tasks.filter(({ title }) => isOf(repo, title))).map(({ title, heading, risk, size, ran }) => ({
      task: title,
      title: heading ?? title,
      risk,
      size,
      reason: null,
      ran,
    })),
  );
  return [...new Map([...suggested, ...held].map((one) => [one.task, one])).values()];
};

// The suite a run of the task takes: the one that holds it, else one of its repository to add it to, the default before others.
const suiteFor = (suites: readonly Suite[], task: string): { name: string; scope: Suite['scope']; holds: boolean } => {
  const holder = suites.find(({ tasks }) => tasks.some(({ title }) => title === task));
  if (holder !== undefined) return { ...holder, holds: true };
  const repo = task.slice(0, task.indexOf('#') + 1).toLowerCase();
  const takes = ({ tasks }: Suite): boolean => tasks.every(({ title }) => title.toLowerCase().startsWith(repo));
  const standard = suites.find(({ name }) => name === 'default');
  if (standard === undefined) return { name: 'default', scope: 'user', holds: false };
  const found = takes(standard) ? standard : suites.find(takes);
  const own = repo
    .slice(repo.indexOf('/') + 1, -1)
    .replaceAll(/[^A-Za-z0-9_-]/g, '-')
    .replace(/^[-_]+/, '');
  return found === undefined ? { name: own || 'tasks', scope: 'user', holds: false } : { ...found, holds: false };
};

const aboutOf = ({ task, size, risk, reason, ran }: Finished): string =>
  [
    task,
    ...(size === null ? [] : [text('ui.bench.one.size', { size })]),
    text('ui.bench.risk', { risk: risk ?? 'none' }),
    ...(reason === null ? [] : [reason]),
    ran === null ? text('ui.bench.one.unrecorded') : text('ui.bench.one.ran', { setup: setupText(ran) }),
  ].join(', ');

type Filters = { search: string; risk: string; size: string };

// What narrows the tasks: words of its name, its risk class and its size.
const FilterFields = ({ filters, set }: { filters: Filters; set: (filters: Filters) => void }): ReactNode => (
  <Group gap="xs">
    <TextInput
      type="search"
      aria-label={text('ui.bench.one.search')}
      placeholder={text('ui.bench.one.search')}
      value={filters.search}
      onChange={({ currentTarget: { value } }) => set({ ...filters, search: value })}
    />
    <NativeSelect
      aria-label={text('ui.bench.one.filter', { part: 'risk' })}
      value={filters.risk}
      data={[
        { value: '', label: text('ui.bench.one.filter', { part: 'every_risk' }) },
        ...ChoiceRisk.options.map((value) => ({ value, label: text('ui.bench.risk', { risk: value }) })),
      ]}
      onChange={({ currentTarget: { value } }) => set({ ...filters, risk: value })}
    />
    <NativeSelect
      aria-label={text('ui.bench.one.filter', { part: 'size' })}
      value={filters.size}
      data={[
        { value: '', label: text('ui.bench.one.filter', { part: 'every_size' }) },
        ...['XS', 'S', 'M', 'L'].map((value) => ({ value, label: text('ui.bench.one.size', { size: value }) })),
      ]}
      onChange={({ currentTarget: { value } }) => set({ ...filters, size: value })}
    />
  </Group>
);

// The finished tasks to pick one of, searched and filtered by risk and size.
const TaskList = ({
  tasks,
  picked,
  pick,
}: {
  tasks: readonly Finished[];
  picked: string;
  pick: (task: string) => void;
}): ReactNode => {
  const [filters, set] = useState<Filters>({ search: '', risk: '', size: '' });
  const shown = tasks.filter(
    (one) =>
      `${one.task} ${one.title}`.toLowerCase().includes(filters.search.toLowerCase()) &&
      (filters.risk === '' || one.risk === filters.risk) &&
      (filters.size === '' || one.size === filters.size),
  );
  return (
    <Stack gap="xs">
      <FilterFields filters={filters} set={set} />
      {shown.length === 0 ? (
        <Text>{tasks.length === 0 ? text('ui.bench.suggested.none') : text('ui.bench.one.none')}</Text>
      ) : (
        <Radio.Group aria-label={text('ui.bench.one.pick')} value={picked} onChange={pick}>
          <Stack gap="xs" className="bench-finished">
            {shown.map((one) => (
              <Radio key={one.task} value={one.task} label={one.title} description={aboutOf(one)} />
            ))}
          </Stack>
        </Radio.Group>
      )}
    </Stack>
  );
};

type Setups = {
  ran: BenchConfiguration | null;
  setups: readonly BenchConfiguration[];
  change: (setups: BenchConfiguration[]) => void;
};

// Whether a card's setup, named `key`, is in the run, or why it cannot be added.
const cardState = (key: string, { ran, setups }: Pick<Setups, 'ran' | 'setups'>): 'same' | 'in' | 'full' | 'add' => {
  if (ran !== null && key === setupText(ran)) return 'same';
  if (setups.some((one) => setupText(one) === key)) return 'in';
  return setups.length + (ran === null ? 0 : 1) >= MAX_SETUPS ? 'full' : 'add';
};

// The setup your settings give one risk level, which a click adds or takes out.
const RiskCard = ({
  risk,
  configuration,
  ran,
  setups,
  change,
}: Setups & { risk: ChoiceRisk; configuration: BenchConfiguration }): ReactNode => {
  const key = setupText(configuration);
  const state = cardState(key, { ran, setups });
  const on = state === 'in';
  return (
    <Button
      variant={on ? 'filled' : 'default'}
      className="bench-card"
      aria-pressed={on}
      disabled={state === 'same' || state === 'full'}
      onClick={() => change(on ? setups.filter((one) => setupText(one) !== key) : [...setups, configuration])}
    >
      <strong>{text('ui.bench.one.as', { risk })}</strong>
      <span>{key}</span>
      <span>{text('ui.bench.one.card', { state })}</span>
    </Button>
  );
};

// One card per risk level that has a setup.
const RiskCards = ({ levels, ...shown }: Setups & { levels: BenchToday['levels'] }): ReactNode => (
  <div className="bench-cards">
    {ChoiceRisk.options.map((risk) => {
      const configuration = levels[risk];
      return configuration && <RiskCard {...shown} key={risk} risk={risk} configuration={configuration} />;
    })}
  </div>
);

type Price = (configuration: BenchConfiguration) => BenchToday['prices'][number] | undefined;

// What a try of a setup took before on a task of the picked one's size, medium before one is picked.
const priceIn =
  (prices: BenchToday['prices'], size: string): Price =>
  ({ agent, model, effort }) =>
    prices.find((one) => one.agent === agent && one.model === model && one.effort === effort && one.size === size);

// What the tries of some setups take by their prices, naming those without one.
const estimateOf = (configurations: readonly BenchConfiguration[], k: number, price: Price): Plan['estimate'] => {
  const all: Plan['estimate'] = { tokens: 0, usd: 0, ms: 0, unestimated: [] };
  for (const one of configurations) {
    const found = price(one);
    if (found === undefined) all.unestimated.push(setupText(one));
    else {
      all.tokens += found.tokens * k;
      all.ms += found.ms * k;
      all.usd = all.usd === null || found.usd === null ? null : all.usd + found.usd * k;
    }
  }
  return all;
};

// How many go on to their other tries after one try each, as `cedarloom bench run --best` takes it.
const BEST = 3;
// From how many setups on one try each first is offered.
const OFFERED = 6;

type Planned = {
  suite: string;
  tasks: string[];
  all: readonly BenchConfiguration[];
  k: number;
  best: boolean;
};

// The runs a start would make, as `cedarloom bench run --dry-run` counts them: all k times, or each once and then the costliest BEST.
const planOf = ({ suite, tasks, all, k, best }: Planned, price: Price): Plan => {
  const base = { suite, tasks, configurations: all.map(setupText), k };
  if (!best) return { ...base, runs: all.length * k, estimate: estimateOf(all, k, price) };
  const costliest = all
    .filter((one) => price(one) !== undefined)
    .toSorted((a, b) => (price(b)?.tokens ?? 0) - (price(a)?.tokens ?? 0))
    .slice(0, BEST);
  const once = estimateOf(all, 1, price);
  const again = estimateOf(costliest, k - 1, price);
  return {
    ...base,
    runs: all.length + Math.min(BEST, all.length) * (k - 1),
    estimate: {
      tokens: once.tokens + again.tokens,
      usd: once.usd === null || again.usd === null ? null : once.usd + again.usd,
      ms: once.ms + again.ms,
      unestimated: once.unestimated,
    },
  };
};

// Every setup of the run with its price a try, as it ran first and always.
const RunRows = ({ ran, setups, price, change }: Setups & { price: Price }): ReactNode => (
  <ol className="bench-run-rows" aria-label={text('ui.bench.start.part', { part: 'setups' })}>
    <li>
      <div>
        <Text size="sm" fw={600}>
          {text('ui.bench.one.as-ran')}
        </Text>
        <Text size="sm" c="dimmed">
          {ran === null ? text('ui.bench.one.unrecorded') : setupText(ran)}
        </Text>
      </div>
      {ran !== null && <Text size="sm">{costText(price(ran)?.usd ?? null)}</Text>}
    </li>
    {setups.map((one) => (
      <li key={setupText(one)}>
        <Text size="sm">{setupText(one)}</Text>
        <Group gap="xs" wrap="nowrap">
          <Text size="sm">{costText(price(one)?.usd ?? null)}</Text>
          <Button
            size="compact-sm"
            variant="default"
            aria-label={`${text('ui.agents.remove-agent')}: ${setupText(one)}`}
            onClick={() => change(setups.filter((other) => other !== one))}
          >
            ×
          </Button>
        </Group>
      </li>
    ))}
  </ol>
);

type Run = {
  client: Api;
  repo: string;
  suites: readonly Suite[];
  task: Finished | undefined;
  today: BenchToday;
  latest: BenchRunSummary | null;
  setups: readonly BenchConfiguration[];
  change: (setups: BenchConfiguration[]) => void;
  // The tries of each setup a next step of a run asks for, else today's.
  tries: number | null;
};

// What the run takes of the picks: the setups beside the one the task ran in, then all with that one first.
const setupsOf = (task: Finished | undefined, setups: readonly BenchConfiguration[]) => {
  const ran = task?.ran ?? null;
  const others = setups.filter((one) => ran === null || setupText(one) !== setupText(ran));
  return { ran, others, all: ran === null ? others : [ran, ...others] };
};

// What Start still waits for.
const missingOf = (task: Finished | undefined, others: number, all: number): string | null => {
  if (task === undefined) return 'task';
  // Setups picked before the task can leave no room for the one it ran in.
  if (all > MAX_SETUPS) return 'many';
  return others === 0 ? 'setup' : null;
};

// The best three run again, which takes two tries at least.
const kOf = (best: boolean, k: number): number => (best ? Math.max(2, k) : k);

// The run the picks make, its plan, and its start, which first adds the task to the suite where it is not there yet.
const useRun = ({ client, repo, suites, task, today, latest, setups, tries }: Run) => {
  const queries = useQueryClient();
  const [quick, setQuick] = useState(false);
  const { ran, others, all } = setupsOf(task, setups);
  const offered = all.length >= OFFERED;
  const best = quick && offered;
  const k = kOf(best, tries ?? today.k);
  const price = priceIn(today.prices, task?.size ?? 'M');
  const suite = suiteFor(suites, task?.task ?? '');
  const missing = missingOf(task, others.length, all.length);
  const tasks = task === undefined ? [] : [task.task];
  const plan = missing === null ? planOf({ suite: suite.name, tasks, all, k, best }, price) : null;
  // As the request holds them, without what is undefined.
  const now = JSON.stringify({
    repo,
    suite: suite.name,
    tasks,
    configs: all,
    k,
    ...(best ? { best: BEST } : {}),
  });
  const body: components['schemas']['BenchRunPicksInput'] = JSON.parse(now);
  const add = async (): Promise<void> => {
    if (task === undefined || suite.holds) return;
    const added = { issue: task.task, suite: suite.name, scope: suite.scope };
    accepted(await client.POST('/api/bench/add', { body: added }));
    await queries.invalidateQueries({ queryKey: ['bench-suites'] });
  };
  const started = useStart(client, body, latest, add);
  return { ran, others, all, offered, quick, setQuick, price, missing, plan, now, started };
};

// "This run": the setups with their sums, and Start.
const ThisRun = (run: Run): ReactNode => {
  const { ran, others, all, offered, quick, setQuick, price, missing, plan, now, started } = useRun(run);
  return (
    <RunColumn about={text('ui.bench.one.in-run', { count: all.length, max: MAX_SETUPS })}>
      <div className="side-pane-body">
        <Stack>
          <Text size="sm" fw={600}>
            {run.task?.title ?? text('ui.bench.one.no-task')}
          </Text>
          <RunRows ran={ran} setups={others} price={price} change={run.change} />
          {offered && (
            <Switch
              label={text('ui.bench.one.quick')}
              description={text('ui.bench.one.quick-about')}
              checked={quick}
              onChange={({ currentTarget: { checked } }) => setQuick(checked)}
            />
          )}
          <Facts
            facts={[{ name: text('ui.bench.fact', { fact: 'setups' }), value: String(all.length) }, ...factsOf(plan)]}
          />
          <Text size="sm" c="dimmed" mih="3rem" aria-live="polite">
            {(started.waits ? started.starting.data : undefined) ?? noteOf(plan, missing, null)}
          </Text>
          <SentAnswer failed={started.starting.error} />
        </Stack>
      </div>
      <Foot {...started} plan={plan} now={now} />
    </RunColumn>
  );
};

// The risk cards and price tables to add setups from, then the run they make.
const Setting = (run: Run): ReactNode => {
  const { task, today, setups, change } = run;
  const ran = task?.ran ?? null;
  const size = task?.size ?? 'M';
  const price = priceIn(today.prices, size);
  return (
    <Stack gap="xl">
      <Section title={text('ui.bench.one.add')}>
        <Text size="sm" c="dimmed">
          {text('ui.bench.one.add-about')}
        </Text>
        <RiskCards levels={today.levels} ran={ran} setups={setups} change={change} />
      </Section>
      <Section title={text('ui.bench.one.models')}>
        <Text size="sm" c="dimmed">
          {text('ui.bench.one.prices', { size })}
        </Text>
        <PriceTables
          models={today.models}
          efforts={today.efforts}
          setups={setups}
          ran={ran}
          change={change}
          price={(one) => price(one)?.usd ?? null}
        />
      </Section>
      <ThisRun {...run} />
    </Stack>
  );
};

type ReadsProps = { client: Api; repo: string; latest: BenchRunSummary | null; picks: BenchPicks | undefined };

// The task and the setups picked, at first those a next step of a run filled in.
const usePicks = (picks: BenchPicks | undefined) => {
  const [picked, pick] = useState(picks?.task ?? '');
  const [setups, change] = useState<BenchConfiguration[]>(picks?.setups ?? []);
  return { picked, pick, setups, change, tries: picks?.tries ?? null };
};

const InClone = ({ client, repo, latest, picks }: ReadsProps): ReactNode => {
  const query = { params: { query: { repo } } };
  const listed = useAnswer(['bench-suites', repo], () => client.GET('/api/bench/suites', query));
  const suggested = useAnswer(['bench-suggested', repo], () => client.GET('/api/bench/suggested', query));
  const today = useAnswer(['bench-today', repo], () => client.GET('/api/bench/today', query));
  const { picked, pick, setups, change, tries } = usePicks(picks);
  const suites = runnable(dataOf(listed.answered)?.suites ?? []);
  const tasks = finishedOf(repo, suites, dataOf(suggested.answered) ?? []);
  const task = tasks.find((one) => one.task === picked);
  const run = { client, repo, suites, task, latest, setups, change, tries };
  return (
    <Stack gap="xl">
      <Section title={text('ui.bench.one.pick')}>
        <Shown {...suggested}>{() => <TaskList tasks={tasks} picked={picked} pick={pick} />}</Shown>
      </Section>
      <Shown {...today}>{(read) => <Setting {...run} today={read} />}</Shown>
    </Stack>
  );
};

/**
 * A run from one finished task: pick it, add setups by risk level or from the price tables, and start. The setup it ran in is
 * always compared, and the task goes into a suite when none holds it.
 */
export const OneTask = ({
  client,
  clones,
  latest,
}: {
  client: Api;
  clones: readonly string[];
  latest: BenchRunSummary | null;
}): ReactNode => {
  // What a next step of a run filled this page with, read once.
  const { history } = useRouter();
  const [picks] = useState(() => history.location.state.benchPicks);
  const [repo, choose] = useState(clones.find((one) => one === picks?.repo) ?? clones[0] ?? '');
  return (
    <Stack gap="xl">
      <Group>
        <Choice name={text('ui.bench.start.repo')} value={repo} values={clones} label={(one) => one} choose={choose} />
      </Group>
      <InClone key={repo} client={client} repo={repo} latest={latest} picks={picks} />
    </Stack>
  );
};
