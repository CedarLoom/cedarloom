import './bench.css';
import type { BenchShow } from '@cedarloom/core';
import { Anchor, Button, CloseButton, Group, Stack, Text, Title } from '@mantine/core';
import { Link, useNavigate } from '@tanstack/react-router';
import { type ReactNode, useEffect, useRef } from 'react';
import type { Api } from './api.ts';
import { Facts } from './bench-facts.tsx';
import { measureOf, measureText, ofText, perSetup, scoreText, valueText } from './bench-format.ts';
import { TryState } from './bench-tries.tsx';
import { UseForBuilds } from './bench-use.tsx';
import { text } from './message.ts';
import { costText, durationText } from './task-format.ts';

/** What the start page is filled with: the task and its repository where one is meant, the setups, and the tries of each. */
export type BenchPicks = {
  repo: string | null;
  task: string | null;
  setups: BenchShow['setups'][number]['configuration'][];
  tries: number | null;
};

declare module '@tanstack/react-router' {
  interface HistoryState {
    benchPicks?: BenchPicks;
  }
}

/** Fills the start page with a next step of a run; nothing runs yet. */
export const useNextRun = (show: BenchShow) => {
  const navigate = useNavigate();
  return (picks: Partial<BenchPicks>): void => {
    const [only, more] = show.tasks;
    const benchPicks: BenchPicks = {
      repo: show.run.repo,
      task: more === undefined ? (only?.task ?? null) : null,
      setups: show.setups.map(({ configuration }) => configuration),
      tries: null,
      ...picks,
    };
    void navigate({ to: '/bench/start', state: { benchPicks } });
  };
};

type Names = { show: BenchShow; nameOf: (setup: string) => string };

const NextSteps = ({ show, nameOf }: Names): ReactNode => {
  const next = useNextRun(show);
  const concluded = show.advice.kind !== 'close';
  const best = show.setups
    .flatMap((setup) => {
      const value = measureOf(show, 'score')?.setups.find((one) => one.setup === setup.setup)?.value;
      return value == null ? [] : [{ ...setup, value }];
    })
    .toSorted((a, b) => b.value - a.value)
    .slice(0, 3);
  const tries = perSetup(show);
  const steps = [
    ...(concluded && show.setups.length > 3 && best.length === 3
      ? [
          {
            step: 'best',
            about: best.map(({ setup }) => nameOf(setup)).join('; '),
            picks: { setups: best.map(({ configuration }) => configuration), tries: Math.max(3, tries) },
          },
        ]
      : []),
    { step: 'task', about: '', picks: { task: null } },
    ...(concluded && tries < 9
      ? [{ step: 'tries', about: '', picks: { tries: Math.min(9, tries * 2) } }]
      : []),
  ];
  return (
    <Stack gap="xs">
      <Title order={3} size="h5">
        {text('ui.bench.next')}
      </Title>
      <Text size="sm" c="dimmed">
        {text('ui.bench.next.about')}
      </Text>
      {steps.map(({ step, about, picks }) => (
        <Button key={step} variant="default" className="bench-next" onClick={() => next(picks)}>
          <strong>{text('ui.bench.next.step', { step })}</strong>
          {about !== '' && <span title={about}>{about}</span>}
        </Button>
      ))}
    </Stack>
  );
};

const Progress = ({ show }: Pick<Names, 'show'>): ReactNode => {
  const at = (state: string): string => String(show.setups.filter((setup) => setup.state === state).length);
  return (
    <Stack gap="xs">
      <Title order={3} size="h5">
        {text('ui.bench.progress')}
      </Title>
      <Facts
        facts={[
          { name: text('ui.bench.fact', { fact: 'tries' }), value: ofText(show.run.tries, show.run.planned) },
          { name: text('ui.bench.fact', { fact: 'cost' }), value: costText(show.run.usd) },
          { name: text('ui.bench.progress.at', { state: 'working' }), value: at('working') },
          { name: text('ui.bench.progress.at', { state: 'waiting' }), value: at('waiting') },
        ]}
      />
    </Stack>
  );
};

// The tries of one setup, with its numbers; focus moves to its heading as it opens.
const SetupTries = ({ show, nameOf, setup, close }: Names & { setup: string; close: () => void }): ReactNode => {
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    heading.current?.focus();
  }, [setup]);
  const tries = show.tries.filter((one) => one.setup === setup);
  return (
    <Stack gap="xs" component="section" aria-label={text('ui.bench.tries-of', { setup: nameOf(setup) })}>
      <Group justify="space-between" wrap="nowrap">
        <Title order={3} size="h5" ref={heading} tabIndex={-1}>
          {nameOf(setup)}
        </Title>
        <CloseButton aria-label={text('ui.bench.tries-close')} onClick={close} />
      </Group>
      <Facts
        facts={['score', 'usdPerSolved', 'time', 'tokensPerSolved'].map((key) => {
          const measure = measureOf(show, key);
          const value = measure?.setups.find((one) => one.setup === setup)?.value ?? null;
          return { name: measureText(key), value: valueText(value, measure?.unit ?? 'count') };
        })}
      />
      {tries.length === 0 && <Text size="sm">{text('ui.bench.no-try')}</Text>}
      <ol className="bench-setup-tries">
        {tries.map((one) => (
          <li key={one.try}>
            <Group gap="xs" justify="space-between">
              <Anchor
                size="sm"
                renderRoot={(props) => (
                  <Link
                    from="/bench/$run"
                    to="/bench/$run/$try"
                    params={{ run: show.run.run, try: String(one.try) }}
                    search={(prev) => prev}
                    resetScroll={false}
                    {...props}
                  />
                )}
              >
                {text('ui.bench.try', { number: one.try })}
              </Anchor>
              <TryState state={one.state} uncounted={one.uncounted} />
            </Group>
            <Text size="sm" c="dimmed">
              {[scoreText(one.score?.value ?? null), costText(one.usd), durationText(one.ms)].join(' · ')}
            </Text>
          </li>
        ))}
      </ol>
    </Stack>
  );
};

/** Beside the result: the tries of the setup opened, else the run's progress, or "Use for builds" and "Learn more first". */
export const Aside = ({
  client,
  show,
  nameOf,
  opened,
  close,
}: Names & { client: Api; opened: string | undefined; close: () => void }): ReactNode => {
  const known = show.setups.some(({ setup }) => setup === opened) ? opened : undefined;
  return (
    <aside className="bench-aside" aria-label={text('ui.bench.aside')}>
      {known !== undefined && <SetupTries show={show} nameOf={nameOf} setup={known} close={close} />}
      {/* Hidden, not gone, beside the tries: "Use for builds" keeps its Undo. */}
      <div hidden={known !== undefined}>
        {show.run.state === 'running' ? (
          <Progress show={show} />
        ) : (
          <Stack gap="lg">
            <Stack gap="xs" align="flex-start">
              <Title order={3} size="h5">
                {text('ui.bench.use')}
              </Title>
              <Text size="sm" c="dimmed">
                {text('ui.bench.use.measured', { tasks: show.tasks.length, tries: perSetup(show) })}
              </Text>
              <UseForBuilds client={client} run={show.run} />
            </Stack>
            <NextSteps show={show} nameOf={nameOf} />
          </Stack>
        )}
      </div>
    </aside>
  );
};
