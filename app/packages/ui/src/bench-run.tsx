import { BenchGrade, type BenchState } from '@cedarloom/core';
import { Box, Button, Group, MultiSelect, NumberInput, Paper, SimpleGrid, Stack, TagsInput, Text } from '@mantine/core';
import { useQueryClient } from '@tanstack/react-query';
import { type ReactNode, useState } from 'react';
import { SentAnswer, useSent } from './action.tsx';
import type { Api } from './api.ts';
import { Choice } from './choice.tsx';
import { WithFindings } from './findings.tsx';
import { dataOf, Shown, useAnswer } from './load.tsx';
import { text } from './message.ts';
import type { components } from './openapi.d.ts';
import { Section } from './section.tsx';
import { timeText } from './task-format.ts';
import type { WatchedRepos } from './watched-repos.ts';

type Picks = components['schemas']['BenchRunPicks'];
type Suites = components['schemas']['BenchSuites']['suites'];

// Where the configurations of a run come from: the suite file, a grade of models.grades, or the ones picked here.
const SOURCES = ['suite', 'grade', 'pick'] as const;
type Source = (typeof SOURCES)[number];
// The efforts bench run takes, and none to keep each configuration's.
const EFFORTS = ['', 'low', 'medium', 'high', 'xhigh', 'max'] as const;
// A configuration as bench run --config takes it.
const CONFIG = /^[a-z]+:[^:\s]+(:[a-z]+)?$/;

// A suite's configurations as --config takes them, to offer as picks.
const configsOf = (suites: Suites, name: string): string[] =>
  (suites.find((suite) => suite.name === name)?.configurations ?? []).map(({ agent, model, effort }) =>
    [agent, model, ...(effort === undefined ? [] : [effort])].join(':'),
  );

type Form = { client: Api; repo: string; suites: Suites; state: BenchState | null };

// The picks of a run in one suite: its tasks, configurations, effort and k, the runs they plan, and Start.
const RunForm = ({ client, repo, suites, state }: Form): ReactNode => {
  const queries = useQueryClient();
  const [suite, setSuite] = useState(suites[0]?.name ?? 'default');
  const [tasks, setTasks] = useState<string[]>([]);
  const [source, setSource] = useState<Source>('suite');
  const [grade, setGrade] = useState<Picks['grade'] & string>('standard');
  const [configs, setConfigs] = useState<string[]>([]);
  const [effort, setEffort] = useState<(typeof EFFORTS)[number]>('');
  const [k, setK] = useState<number | null>(null);
  const { sent, send } = useSent();
  const picks: Picks = {
    repo,
    suite,
    tasks,
    configs: source === 'pick' ? configs : [],
    grade: source === 'grade' ? grade : null,
    effort: effort === '' ? null : effort,
    k,
  };
  const complete = source !== 'pick' || (configs.length > 0 && configs.every((config) => CONFIG.test(config)));
  const plan = useAnswer(
    ['bench-plan', picks],
    complete ? () => client.POST('/api/bench/plan', { body: picks }) : null,
  );
  const planned = dataOf(plan.answered);
  const start = async (): Promise<void> => {
    await send(
      () => client.POST('/api/bench/run', { body: picks }),
      () => text('ui.bench.run.started'),
    );
    await queries.invalidateQueries({ queryKey: ['bench'], exact: true });
  };
  const titles = suites.find((listed) => listed.name === suite)?.tasks ?? [];
  return (
    <Stack gap="md">
      <SimpleGrid cols={{ base: 1, md: 3 }}>
        <Choice
          name={text('ui.bench.suite')}
          value={suite}
          values={suites.map(({ name }) => name)}
          label={(name) => name}
          choose={(name) => {
            setSuite(name);
            setTasks([]);
          }}
        />
        <MultiSelect
          label={text('ui.bench.run.tasks')}
          placeholder={tasks.length === 0 ? text('ui.bench.run.all-tasks') : undefined}
          data={titles}
          value={tasks}
          onChange={setTasks}
          searchable
          clearable
        />
        <Choice
          name={text('ui.bench.run.source')}
          value={source}
          values={SOURCES}
          label={(value) => text('ui.bench.run.source-option', { source: value })}
          choose={setSource}
        />
        {/* The slot after the source always holds its detail, so switching it moves no other field. */}
        {source === 'suite' && (
          <Stack gap={4}>
            <Text size="sm" fw={500}>
              {text('ui.bench.run.suite-configs')}
            </Text>
            <Text size="sm">{configsOf(suites, suite).join(', ') || text('ui.tasks.none')}</Text>
          </Stack>
        )}
        {source === 'grade' && (
          <Choice
            name={text('ui.bench.run.grade')}
            value={grade}
            values={BenchGrade.options}
            label={(value) => text('ui.bench.run.grade-option', { grade: value })}
            choose={setGrade}
          />
        )}
        {source === 'pick' && (
          <TagsInput
            label={text('ui.bench.run.configs')}
            description={text('ui.bench.run.configs-hint')}
            data={configsOf(suites, suite)}
            value={configs}
            onChange={setConfigs}
            error={complete ? undefined : text('ui.bench.run.configs-rule')}
          />
        )}
        <Choice
          name={text('ui.bench.run.effort')}
          value={effort}
          values={EFFORTS}
          label={(value) => (value === '' ? text('ui.bench.run.effort-kept') : value)}
          choose={setEffort}
        />
        <NumberInput
          label={text('ui.bench.run.k')}
          placeholder={text('ui.bench.run.k-default')}
          min={1}
          max={99}
          allowDecimal={false}
          value={k ?? ''}
          onChange={(value) => setK(typeof value === 'number' && value >= 1 && value <= 99 ? value : null)}
        />
      </SimpleGrid>
      {/* The plan line keeps its height while the plan loads, so Start does not move. */}
      <Group justify="space-between" align="center" mih="2.5rem" wrap="nowrap">
        <Box>
          {complete && (
            <Shown {...plan} pending={<Text c="dimmed">{text('ui.bench.run.planning')}</Text>}>
              {({ runs, tasks: planTasks, configurations, k: each }) => (
                <Text>
                  {text('ui.bench.run.plan', {
                    runs,
                    tasks: planTasks.length,
                    configurations: configurations.length,
                    k: each,
                  })}
                </Text>
              )}
            </Shown>
          )}
        </Box>
        <Button
          loading={sent === 'sending'}
          disabled={state?.running === true || planned === null || planned.runs === 0}
          onClick={() => void start()}
        >
          {text('ui.bench.run.start')}
        </Button>
      </Group>
      <SentAnswer sent={sent} />
    </Stack>
  );
};

/**
 * Starts a bench run: the repository whose clone it runs in, a suite of it or of the user, the tasks (none for the suite's dev
 * split), the configurations (the suite's, a grade's or picked), one effort and k, and the runs they plan, from `cedarloom bench
 * run --dry-run --json`. Start runs `cedarloom bench run` on its own; while the latest suite run runs, it says so and waits.
 */
export const BenchRunPanel = ({
  client,
  watched,
  state,
}: {
  client: Api;
  watched: WatchedRepos;
  state: BenchState | null;
}): ReactNode => {
  const clones = (dataOf(watched.answered)?.repos ?? []).filter(({ clone }) => clone !== null).map(({ repo }) => repo);
  const [picked, setPicked] = useState<string | null>(null);
  const repo = picked ?? clones[0] ?? null;
  const suites = useAnswer(
    ['bench-suites', repo],
    repo === null ? null : () => client.GET('/api/bench/suites', { params: { query: { repo } } }),
  );
  return (
    <Section title={text('ui.bench.section', { section: 'run' })}>
      <Paper withBorder radius="md" p="md">
        <Stack gap="md">
          <Text size="sm" c="dimmed" mih="1.5rem">
            {state?.running === true
              ? text('ui.bench.run.running', { suite: state.suite, started: timeText(state.started) })
              : text('ui.bench.run.about')}
          </Text>
          {repo === null ? (
            <Text>{text('ui.bench.run.no-clone')}</Text>
          ) : (
            <>
              <Box maw={360}>
                <Choice
                  name={text('ui.bench.run.repo')}
                  value={repo}
                  values={clones}
                  label={(name) => name}
                  choose={setPicked}
                />
              </Box>
              <Shown {...suites}>
                {(listed) => (
                  <WithFindings findings={listed.findings}>
                    {listed.suites.length === 0 ? (
                      <Text>{text('ui.bench.run.no-suite')}</Text>
                    ) : (
                      <RunForm key={repo} client={client} repo={repo} suites={listed.suites} state={state} />
                    )}
                  </WithFindings>
                )}
              </Shown>
            </>
          )}
        </Stack>
      </Paper>
    </Section>
  );
};
