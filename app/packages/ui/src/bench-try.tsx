import './bench.css';
import type { BenchShowTry } from '@cedarloom/core';
import { Anchor, Code, Group, Stack, Text, Title } from '@mantine/core';
import { Link, useSearch } from '@tanstack/react-router';
import type { ReactNode } from 'react';
import type { Api } from './api.ts';
import { StatusBadge } from './badge.tsx';
import { Facts, Path } from './bench-facts.tsx';
import { EVERY_MS, ofText, scoreText, setupText } from './bench-format.ts';
import { TryState } from './bench-tries.tsx';
import { Empty, Listing } from './listing.tsx';
import { dataOf, failureOf, Load, useAnswer } from './load.tsx';
import { text } from './message.ts';
import { Section } from './section.tsx';
import { costText, durationText, numberText, timeText, tokensText } from './task-format.ts';
import { ViewTabs } from './view-tabs.tsx';

type Try = BenchShowTry['try'];

const count = (value: number | null): string => numberText(value);

const fact = (name: string, value: string) => ({ name: text('ui.bench.fact', { fact: name }), value });
const factsOf = (one: Try) => [
  fact('score', scoreText(one.score?.value ?? null)),
  fact('checks', one.checks === null ? text('ui.tasks.none') : ofText(one.checks.passed, one.checks.total)),
  fact('time', durationText(one.ms)),
  fact('tokens', tokensText(one.tokens)),
  fact('cost', costText(one.usd)),
  fact('files', count(one.files)),
];

// Text a run printed, in a box that scrolls; cut says that it holds only a part of it.
const Printed = ({
  label,
  printed,
  cut,
  folder,
}: {
  label: string;
  printed: string;
  cut: boolean;
  folder: string | null;
}): ReactNode => (
  <Stack gap={4}>
    {cut && (
      <Text size="sm" c="dimmed">
        {text('ui.bench.cut', { folder: folder ?? '' })}
      </Text>
    )}
    <Code block className="bench-printed" tabIndex={0} role="region" aria-label={label}>
      {printed}
    </Code>
  </Stack>
);

// A file of the try, or why there is none.
const Kept = ({ one, file }: { one: Try; file: 'output' | 'changes' | 'log' }): ReactNode => {
  const printed = one[file];
  if (one.kept !== 'kept') return <Empty>{text('ui.bench.kept', { kept: one.kept })}</Empty>;
  if (printed === null || printed === '') return <Empty>{text('ui.bench.kept', { kept: 'empty' })}</Empty>;
  return (
    <Printed
      label={text('ui.bench.try-tab', { tab: file })}
      printed={printed}
      cut={one.cut.includes(file)}
      folder={one.folder}
    />
  );
};

const Checks = ({ one }: { one: Try }): ReactNode => (
  <Stack>
    {one.statuses.length > 0 && (
      <Listing
        columns={['check', 'outcome']}
        rows={one.statuses.map((status, index) => [
          String(index),
          text('ui.bench.check', { part: 'name', number: index + 1 }),
          <StatusBadge kind="checks" status={status === 0 ? 'success' : 'failure'}>
            {text('ui.bench.check', { part: checkPart(status), number: status ?? 0 })}
          </StatusBadge>,
        ])}
      />
    )}
    <Kept one={one} file="output" />
  </Stack>
);
const checkPart = (status: number | null): string => {
  if (status === null) return 'timeout';
  return status === 0 ? 'passed' : 'failed';
};

const Findings = ({ defects }: Pick<Try, 'defects'>): ReactNode => (
  <Listing
    columns={['level', 'what']}
    empty={text('ui.bench.no-findings', { read: defects === null ? 'no' : 'yes' })}
    rows={(defects ?? []).map(({ severity, text: found }, index) => [
      String(index),
      text('ui.bench.severity', { severity }),
      <Text key="found" size="sm" style={{ overflowWrap: 'anywhere' }}>
        {found}
      </Text>,
    ])}
  />
);

// Each remaining measure of the try, a dash for one that was not read.
const Measures = ({ one }: { one: Try }): ReactNode => {
  const rows: [string, string][] = [
    ['working', durationText(one.workingMs)],
    ['waiting', durationText(one.waitingMs)],
    ['olderBroken', count(one.olderBroken)],
    ['questions', count(one.questions)],
    ['fixRounds', count(one.fixRounds)],
    ['repeats', count(one.repeats)],
    ['refused', count(one.refused)],
    ['added', count(one.added)],
    ['removed', count(one.removed)],
  ];
  return (
    <Stack>
      <Listing
        columns={['what', 'count']}
        numbers={['count']}
        rows={rows.map(([key, value]) => [key, text('ui.bench.measure', { key }), value])}
      />
      {one.spend !== null && (
        <Section title={text('ui.bench.section', { section: 'spend' })}>
          <Listing
            columns={['agent', 'model', 'cost']}
            numbers={['cost']}
            rows={one.spend.map(({ agent, model, usd }) => [`${agent} ${model}`, agent, model, costText(usd)])}
          />
        </Section>
      )}
    </Stack>
  );
};

// The tries beside this one: those of its task and setup, and those of its task in the other setups. One line that scrolls, so it
// keeps its height while the run loads and as further tries end.
const Beside = ({ client, run, one }: { client: Api; run: string; one: Try }): ReactNode => {
  const read = useAnswer(
    ['bench', 'run', run],
    () => client.GET('/api/bench/runs/{run}', { params: { path: { run } } }),
    EVERY_MS,
  );
  const failure = failureOf(read.answered);
  const show = dataOf(read.answered);
  const others = (show?.tries ?? []).filter((other) => other.task === one.task && other.try !== one.try);
  return (
    <div className="bench-beside">
      {failure !== null && (
        <Text size="sm" c="dimmed">
          {failure}
        </Text>
      )}
      {others.map((other) => (
        <Anchor
          key={other.try}
          size="sm"
          renderRoot={(props) => <Link to="/bench/$run/$try" params={{ run, try: String(other.try) }} {...props} />}
        >
          {text('ui.bench.beside', {
            part: other.setup === one.setup ? 'same' : 'other',
            number: other.try,
            setup: setupText(
              show?.setups.find(({ setup }) => setup === other.setup)?.configuration ?? one.configuration,
            ),
          })}
        </Anchor>
      ))}
    </div>
  );
};

const whyText = (one: Try): string => {
  if (one.uncounted !== null)
    return text('ui.bench.why-uncounted', { uncounted: one.uncounted, error: one.error ?? '' });
  if (one.error !== null) return text('ui.bench.why', { by: 'error', reason: one.error });
  if (one.score === null) return text('ui.bench.why', { by: 'none', reason: '' });
  if (one.score.by === 'checks') return text('ui.bench.why', { by: 'checks', reason: '' });
  return text('ui.bench.why', { by: one.score.by, reason: one.score.reason ?? '' });
};

/** One try of a bench run, from `cedarloom bench show <run> <try> --json`: how it ended and why, then its checks, findings, changes, measures and log. */
export const BenchTryPage = ({ client, run, number }: { client: Api; run: string; number: string }): ReactNode => {
  const { tab } = useSearch({ from: '/bench/$run/$try' });
  return (
    <Load
      queryKey={['bench', 'run', run, number]}
      request={() => client.GET('/api/bench/runs/{run}/tries/{try}', { params: { path: { run, try: number } } })}
      every={EVERY_MS * 4}
    >
      {({ run: summary, try: one }) => (
        <Stack gap="lg">
          <Path
            run={{
              id: run,
              name: text('ui.bench.run-name', { bench: summary.suite, started: timeText(summary.started) }),
            }}
            here={text('ui.bench.try', { number: one.try })}
          />
          <Stack gap="xs">
            <Title order={2}>{one.heading ?? one.task}</Title>
            <Group gap="sm">
              <TryState state={one.state} uncounted={one.uncounted} />
              <Text>{setupText(one.configuration)}</Text>
            </Group>
            <Beside client={client} run={run} one={one} />
          </Stack>
          <Facts facts={factsOf(one)} />
          <Text style={{ overflowWrap: 'anywhere' }}>{whyText(one)}</Text>
          <ViewTabs
            tabs={['checks', 'findings', 'changes', 'measures', 'log']}
            tab={tab}
            name={(name) => text('ui.bench.try-tab', { tab: name })}
            panels={{
              checks: <Checks one={one} />,
              findings: <Findings defects={one.defects} />,
              changes: <Kept one={one} file="changes" />,
              measures: <Measures one={one} />,
              log: <Kept one={one} file="log" />,
            }}
          />
        </Stack>
      )}
    </Load>
  );
};
