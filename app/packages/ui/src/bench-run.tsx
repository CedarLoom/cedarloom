import { BenchGrade, type BenchRunSummary, EFFORT_LEVELS } from '@cedarloom/core';
import {
  Box,
  Button,
  Checkbox,
  Group,
  MultiSelect,
  NumberInput,
  Paper,
  SimpleGrid,
  Stack,
  TagsInput,
  Text,
  TextInput,
} from '@mantine/core';
import { useQueryClient } from '@tanstack/react-query';
import { type ReactNode, useState } from 'react';
import { SentAnswer } from './action.tsx';
import type { Api } from './api.ts';
import { setupText } from './bench-format.ts';
import { Choice } from './choice.tsx';
import { WithFindings } from './findings.tsx';
import { dataOf, Shown, useAnswer } from './load.tsx';
import { text } from './message.ts';
import type { components } from './openapi.d.ts';
import { Section } from './section.tsx';
import { timeText, tokensText } from './task-format.ts';
import { accepted, useRequest } from './request.ts';

type Picks = components['schemas']['BenchRunPicks'];
type Suites = components['schemas']['BenchSuites']['suites'];

// Where the configurations of a run come from: the suite file, a grade of grades, or the ones picked here.
const SOURCES = ['suite', 'grade', 'pick'] as const;
// How each configuration runs: as the suite sets it, as one session, or as a flow run of a flow.
const MODES = ['suite', 'replay', 'flow'] as const;
const DEFAULT_FLOW = 'builtin/implement-review';
// A configuration as bench run --config takes it, and a reviewer as --review does.
// oxlint-disable-next-line no-control-regex -- the range refuses those characters on purpose
const CONFIG = /^[a-z]+:[^:\s\u0000-\u001f\u007f-\u009f]+(:[\w.-]+)?$/;

/** What the form holds: the suite, its picked tasks, where the configurations come from and their picks, the efforts, k, the mode and the reviewer. */
type Form = {
  suite: string;
  tasks: string[];
  source: (typeof SOURCES)[number];
  grade: NonNullable<Picks['grade']>;
  configs: string[];
  efforts: Picks['efforts'];
  k: number | null;
  mode: (typeof MODES)[number];
  flow: string;
  review: string;
};
type Change = (patch: Partial<Form>) => void;

// The picks a form sends: the configurations or the grade only where its source names them.
const picksOf = (repo: string, form: Form): Picks => ({
  repo,
  suite: form.suite,
  tasks: form.tasks,
  configs: form.source === 'pick' ? form.configs : [],
  grade: form.source === 'grade' ? form.grade : null,
  efforts: form.efforts,
  k: form.k,
  mode: form.mode === 'suite' ? null : form.mode,
  flow: form.mode === 'flow' ? form.flow : null,
  review: form.review === '' ? null : form.review,
});

// Whether picked configurations are given and each reads as agent:model[:effort].
const configured = ({ source, configs }: Form): boolean =>
  source !== 'pick' || (configs.length > 0 && configs.every((config) => CONFIG.test(config)));
const reviewerReads = ({ review }: Form): boolean => review === '' || CONFIG.test(review);

// A suite's configurations as --config takes them, each once: variants of one model read the same.
const configsOf = (suites: Suites, name: string): string[] => [
  ...new Set(
    (suites.find((suite) => suite.name === name)?.configurations ?? []).map(({ agent, model, effort }) =>
      [agent, model, ...(effort === undefined ? [] : [effort])].join(':'),
    ),
  ),
];

// The suites bench run runs by name: a project suite before the user's of the same name.
const runnable = (suites: Suites): Suites =>
  suites.filter(
    ({ name, scope }) =>
      scope === 'project' || !suites.some((other) => other.name === name && other.scope === 'project'),
  );

// How long Start waits after a start for the run's state to show, as a refused start writes none.
const LAUNCH_MS = 60_000;

type Part = { suites: Suites; form: Form; change: Change };

// The suite and its tasks; a new suite drops the tasks picked of the last one.
const SuiteFields = ({ suites, form, change }: Part): ReactNode => (
  <>
    <Choice
      name={text('ui.bench.suite')}
      value={form.suite}
      values={suites.map(({ name }) => name)}
      label={(name) => name}
      choose={(suite) => change({ suite, tasks: [] })}
    />
    <MultiSelect
      label={text('ui.bench.run.tasks')}
      placeholder={form.tasks.length === 0 ? text('ui.bench.run.all-tasks') : undefined}
      // A title the command would take for a flag, one starting with a dash or space, is not offered: it cannot be picked by name.
      data={(suites.find(({ name }) => name === form.suite)?.tasks ?? []).filter((title) => /^[^-\s]/.test(title))}
      value={form.tasks}
      onChange={(tasks) => change({ tasks })}
      searchable
      clearable
    />
  </>
);

// The detail of the configurations' source, in one slot whatever the source, so switching it moves no other field.
const SourceDetail = ({ suites, form, change }: Part): ReactNode => {
  if (form.source === 'grade')
    return (
      <Choice
        name={text('ui.bench.run.grade')}
        value={form.grade}
        values={BenchGrade.options}
        label={(grade) => text('ui.bench.run.grade-option', { grade })}
        choose={(grade) => change({ grade })}
      />
    );
  if (form.source === 'pick')
    return (
      <TagsInput
        label={text('ui.bench.run.configs')}
        description={text('ui.bench.run.configs-hint')}
        data={configsOf(suites, form.suite)}
        value={form.configs}
        onChange={(configs) => change({ configs })}
        error={configured(form) ? undefined : text('ui.bench.run.configs-rule')}
      />
    );
  return (
    <Stack gap={4}>
      <Text size="sm" fw={500}>
        {text('ui.bench.run.suite-configs')}
      </Text>
      <Text size="sm" style={{ overflowWrap: 'anywhere' }}>
        {(suites.find(({ name }) => name === form.suite)?.configurations ?? []).map(setupText).join('; ') ||
          text('ui.tasks.none')}
      </Text>
    </Stack>
  );
};

// Where the configurations come from, its detail, the efforts and k.
const ConfigFields = ({ suites, form, change }: Part): ReactNode => (
  <>
    <Choice
      name={text('ui.bench.run.source')}
      value={form.source}
      values={SOURCES}
      label={(source) => text('ui.bench.run.source-option', { source })}
      choose={(source) => change({ source })}
    />
    {/* The detail keeps the height of its tallest form, so switching the source moves nothing below. */}
    <Box mih="6.5rem">
      <SourceDetail suites={suites} form={form} change={change} />
    </Box>
    <Checkbox.Group
      label={text('ui.bench.run.effort')}
      description={text('ui.bench.run.effort-kept')}
      value={form.efforts}
      onChange={(efforts) => change({ efforts: EFFORT_LEVELS.filter((effort) => efforts.includes(effort)) })}
    >
      <Group gap="sm" mt={6}>
        {EFFORT_LEVELS.map((effort) => (
          <Checkbox key={effort} value={effort} label={effort} />
        ))}
      </Group>
    </Checkbox.Group>
    <NumberInput
      label={text('ui.bench.run.k')}
      placeholder={text('ui.bench.run.k-default')}
      min={1}
      max={99}
      allowDecimal={false}
      value={form.k ?? ''}
      onChange={(value) => change({ k: typeof value === 'number' && value >= 1 && value <= 99 ? value : null })}
    />
  </>
);

// The flows of the clone a flow run can name, the default while they load; the plan says why bench run refuses one. A chain is
// none.
const useFlows = (client: Api, repo: string): string[] => {
  const { answered } = useAnswer(['flows', 'list', repo], () =>
    client.GET('/api/flows', { params: { query: { clone: repo } } }),
  );
  return [...new Set([DEFAULT_FLOW, ...(dataOf(answered)?.templates ?? []).map(({ id }) => id)])];
};

// How each configuration runs, the flow of a flow run, held in its place in every mode so switching moves nothing, what the mode
// does, and the reviewer.
const ModeFields = ({ flows, form, change }: Omit<Part, 'suites'> & { flows: string[] }): ReactNode => (
  <>
    <Choice
      name={text('ui.bench.run.mode')}
      value={form.mode}
      values={MODES}
      label={(mode) => text('ui.bench.run.mode-option', { mode })}
      choose={(mode) => change({ mode })}
    />
    <Choice
      name={text('ui.bench.run.flow')}
      value={form.flow}
      values={flows}
      label={(flow) => flow}
      choose={(flow) => change({ flow })}
      disabled={form.mode !== 'flow'}
    />
    <Text size="sm" c="dimmed" mih="4.5rem">
      {text('ui.bench.run.mode-about', { mode: form.mode })}
    </Text>
    <TextInput
      label={text('ui.bench.run.review')}
      description={text('ui.bench.run.review-hint')}
      value={form.review}
      onChange={(event) => change({ review: event.currentTarget.value.trim() })}
      error={reviewerReads(form) ? undefined : text('ui.bench.run.review-rule')}
    />
  </>
);

// The tokens a plan would spend by earlier runs; none where no configuration ran the suite before.
const estimateText = ({ configurations, estimate }: components['schemas']['BenchPlan']): string =>
  estimate.unestimated.length === configurations.length
    ? text('ui.bench.run.no-estimate')
    : text('ui.bench.run.estimate', {
        tokens: tokensText(estimate.tokens),
        unestimated: estimate.unestimated.length,
      });

type Plan = { client: Api; picks: Picks; complete: boolean; waits: boolean; sending: boolean; start: () => void };

// The runs the picks plan, in a line that keeps its height while the plan loads so Start does not move, and Start.
const PlanLine = ({ client, picks, complete, waits, sending, start }: Plan): ReactNode => {
  const plan = useAnswer(
    ['bench-plan', picks],
    complete ? () => client.POST('/api/bench/plan', { body: picks }) : null,
  );
  // An incomplete form keeps the last complete plan cached: it starts nothing.
  const runs = complete ? (dataOf(plan.answered)?.runs ?? 0) : 0;
  return (
    <Group justify="space-between" align="center" mih="2.5rem" wrap="nowrap">
      <Box>
        {complete && (
          <Shown {...plan} pending={<Text c="dimmed">{text('ui.bench.run.planning')}</Text>}>
            {(planned) => (
              <Text>
                {text('ui.bench.run.plan', {
                  runs: planned.runs,
                  tasks: planned.tasks.length,
                  configurations: planned.configurations.length,
                  k: planned.k,
                })}{' '}
                {estimateText(planned)}
              </Text>
            )}
          </Shown>
        )}
      </Box>
      <Button loading={sending} disabled={waits || runs === 0} onClick={start}>
        {text('ui.bench.run.start')}
      </Button>
    </Group>
  );
};

// A new form: the first suite as it sets the run.
const firstForm = (suites: Suites): Form => ({
  suite: suites[0]?.name ?? 'default',
  tasks: [],
  source: 'suite',
  grade: 'standard',
  configs: [],
  efforts: [],
  k: null,
  mode: 'suite',
  flow: DEFAULT_FLOW,
  review: '',
});

const useStart = (client: Api) =>
  useRequest(async (body: ReturnType<typeof picksOf>) => {
    accepted(await client.POST('/api/bench/run', { body }));
    return text('ui.bench.run.started');
  });

type Starting = {
  start: ReturnType<typeof useStart>;
  launching: boolean;
  launched: (at: number) => void;
};
type Fields = { client: Api; repo: string; suites: Suites; latest: BenchRunSummary | null; starting: Starting };

// The picks of a run, the runs they plan, and Start, which reads the runs again once the run started.
const RunForm = ({ client, repo, suites, latest, starting }: Fields): ReactNode => {
  const { start: request, launching, launched } = starting;
  const queries = useQueryClient();
  const [form, setForm] = useState<Form>(() => firstForm(suites));
  const change: Change = (patch) => setForm((prev) => ({ ...prev, ...patch }));
  const picks = picksOf(repo, form);
  const flows = useFlows(client, repo);
  const start = async (): Promise<void> => {
    const at = Date.now();
    if (await request.send(picks)) launched(at);
    await queries.invalidateQueries({ queryKey: ['bench', 'runs'] });
  };
  return (
    <Stack gap="md">
      <SimpleGrid cols={{ base: 1, md: 3 }}>
        <SuiteFields suites={suites} form={form} change={change} />
        <ConfigFields suites={suites} form={form} change={change} />
        <ModeFields flows={flows} form={form} change={change} />
      </SimpleGrid>
      <PlanLine
        client={client}
        picks={picks}
        complete={configured(form) && reviewerReads(form)}
        waits={latest?.state === 'running' || launching || request.sending}
        sending={request.sending}
        start={() => void start()}
      />
      <SentAnswer shown={request.data} failed={request.error} />
    </Stack>
  );
};

type Panel = { client: Api; clones: string[]; latest: BenchRunSummary | null };

// The repository to run in, and the form over its suites once they are read.
const InRepo = ({ client, clones, latest }: Panel): ReactNode => {
  const [picked, setPicked] = useState<string | null>(null);
  const repo = picked ?? clones[0] ?? '';
  // Kept above the repository-keyed form, so a start of one repository holds Start of another. Start waits until the started
  // run's state shows, at most LAUNCH_MS.
  const start = useStart(client);
  const [at, setAt] = useState<number | null>(null);
  const launching =
    at !== null && Date.now() - at < LAUNCH_MS && (latest === null || Date.parse(latest.started) < at - 1000);
  const starting = { start, launching, launched: setAt };
  const suites = useAnswer(['bench-suites', repo], () =>
    client.GET('/api/bench/suites', { params: { query: { repo } } }),
  );
  return (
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
              <RunForm
                key={repo}
                client={client}
                repo={repo}
                suites={runnable(listed.suites)}
                latest={latest}
                starting={starting}
              />
            )}
          </WithFindings>
        )}
      </Shown>
    </>
  );
};

// The latest suite run as the panel names it: running, stopped early with why, or what Start does.
const stateText = (latest: BenchRunSummary | null): string => {
  if (latest?.state === 'running')
    return text('ui.bench.run.running', { suite: latest.suite, started: timeText(latest.started) });
  if (latest?.stopped != null)
    return text('ui.bench.run.stopped', {
      suite: latest.suite,
      started: timeText(latest.started),
      error: latest.stopped,
    });
  return text('ui.bench.run.about');
};

/**
 * Starts a bench run: the repository whose clone it runs in, a suite of it or of the user, the tasks (none for the suite's dev
 * split), the configurations (the suite's, a grade's or picked), the efforts, k, the mode (replay or a flow run), the reviewer, and the runs they plan, from `cedarloom bench
 * run --dry-run --json`. Start runs `cedarloom bench run` on its own; while the latest suite run runs, it says so and waits.
 */
export const BenchRunPanel = ({ client, clones, latest }: Panel): ReactNode => (
  <Section title={text('ui.bench.section', { section: 'run' })}>
    <Paper withBorder radius="md" p="md">
      <Stack gap="md">
        <Text size="sm" c="dimmed" mih="1.5rem">
          {stateText(latest)}
        </Text>
        {clones.length === 0 ? (
          <Text>{text('ui.bench.run.no-clone')}</Text>
        ) : (
          <InRepo client={client} clones={clones} latest={latest} />
        )}
      </Stack>
    </Paper>
  </Section>
);
