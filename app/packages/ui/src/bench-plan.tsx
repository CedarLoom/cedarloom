import './bench.css';
import type { BenchRunSummary, BenchSuites } from '@cedarloom/core';
import { Anchor, Button, Text, Title } from '@mantine/core';
import { useQueryClient } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { type ReactNode, useState } from 'react';
import type { Api } from './api.ts';
import { focusedInPlace } from './load.tsx';
import { text } from './message.ts';
import type { components } from './openapi.d.ts';
import { accepted, useRequest } from './request.ts';
import { costText, durationText, timeText, tokensText } from './task-format.ts';

type Picks = components['schemas']['BenchRunPicksInput'];
type Plan = components['schemas']['BenchPlan'];
export type Suite = BenchSuites['suites'][number];
export type Task = Suite['tasks'][number];

// The suites bench run runs by name: a project suite before the user's of the same name.
export const runnable = (suites: readonly Suite[]): Suite[] =>
  suites.filter(
    ({ name, scope }) =>
      scope === 'project' || !suites.some((other) => other.name === name && other.scope === 'project'),
  );

// A title the command would take for a flag, one starting with a dash or space, cannot be picked by name.
export const pickable = (tasks: readonly Task[]): Task[] => tasks.filter(({ title }) => /^[^-\s]/.test(title));

// How long Start waits after a start for the run's state to show, as a refused start writes none.
const LAUNCH_MS = 60_000;
// The runs of a plan and what they would take, "…" before there is one, unknown without an earlier run of any setup.
export const factsOf = (plan: Plan | null): { name: string; value: string }[] => {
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
export const noteOf = (plan: Plan | null, missing: string | null, failure: string | null): string => {
  if (missing !== null) return text('ui.bench.start.missing', { part: missing });
  if (failure !== null) return failure;
  if (plan === null) return text('ui.bench.start.planning');
  return text('ui.bench.start.estimate', {
    unestimated: plan.estimate.unestimated.length,
    all: String(plan.estimate.unestimated.length === plan.configurations.length),
  });
};

// Start of a run; it waits while one runs, and after a start until that run's state shows, at most LAUNCH_MS.
export const useStart = (client: Api, body: Picks, latest: BenchRunSummary | null, before?: () => Promise<void>) => {
  const queries = useQueryClient();
  const starting = useRequest(async () => {
    await before?.();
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
export const Foot = ({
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

// What Start waits for while a run runs, in a line that keeps its height.
export const Running = ({ latest }: { latest: BenchRunSummary | null }): ReactNode => (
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

/** The side column "This run", with `about` under its heading. */
export const RunColumn = ({ about, children }: { about?: string; children: ReactNode }): ReactNode => (
  <aside className="free-column bench-plan" aria-label={text('ui.bench.start.part', { part: 'plan' })}>
    <div className="side-pane-head">
      <Title order={2} size="h4">
        {text('ui.bench.start.part', { part: 'plan' })}
      </Title>
      {about !== undefined && (
        <Text size="sm" c="dimmed">
          {about}
        </Text>
      )}
    </div>
    {children}
  </aside>
);
