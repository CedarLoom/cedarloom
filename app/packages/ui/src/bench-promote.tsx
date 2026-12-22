import { Box, Button, Paper, Stack, Table, Text } from '@mantine/core';
import { useQueryClient } from '@tanstack/react-query';
import { type ReactNode, useState } from 'react';
import { SentAnswer } from './action.tsx';
import type { Api } from './api.ts';
import { Choice } from './choice.tsx';
import { ConfirmBox } from './confirm-box.tsx';
import { CopyLine } from './copy-line.tsx';
import { WithFindings } from './findings.tsx';
import { Shown, useAnswer } from './load.tsx';
import { text } from './message.ts';
import type { components } from './openapi.d.ts';
import { Section } from './section.tsx';
import { numberText, percentText, tokensText } from './task-format.ts';
import { accepted, useRequest } from './request.ts';

type Promote = components['schemas']['BenchPromote'];
type Class = Promote['classes'][number];
type Change = Class['changes'][number];
type Candidate = Change['current'][number];

/** How often the bench page reads its runs and the comparison again, so a running suite's runs show as they end, in milliseconds. */
export const EVERY_MS = 15_000;

const COLUMNS = ['configuration', 'solved', 'rate', 'tokens', 'minutes', 'rounds', 'verdict'] as const;

// A candidate as bench names a configuration: agent, model and the effort where it has one.
const candidateText = ({ agent, model, effort }: Candidate): string =>
  [agent, model, effort].filter((part) => part !== undefined).join(':');

// A list of candidates, or of reviewers, each a candidate list.
const listText = (candidates: Change['value']): string =>
  candidates.length === 0 ? text('ui.tasks.none') : candidates.flat().map(candidateText).join(', ');

// The class's outcome: none solved, the pick, or why it is undecided and what would decide it.
const pickText = ({ pick, decided, undecided, k }: Class): string => {
  if (pick === null) return text('ui.bench.promote.pick', { part: 'none', pick: '', k: 0 });
  if (decided) return text('ui.bench.promote.pick', { part: 'decided', pick, k: 0 });
  if (undecided !== 'cheaper') return text('ui.bench.promote.pick', { part: undecided ?? 'none', pick, k: 0 });
  return text('ui.bench.promote.pick', { part: k === null ? 'more' : 'k', pick, k: k ?? 0 });
};

const ClassTable = ({ configurations }: { configurations: Class['configurations'] }): ReactNode => (
  <Table.ScrollContainer minWidth={640}>
    <Table striped>
      <Table.Thead>
        <Table.Tr>
          {COLUMNS.map((column) => (
            <Table.Th key={column}>{text('ui.bench.promote.column', { column })}</Table.Th>
          ))}
        </Table.Tr>
      </Table.Thead>
      <Table.Tbody>
        {configurations.map((row) => (
          <Table.Tr key={row.configuration}>
            <Table.Td style={{ overflowWrap: 'anywhere' }}>{row.configuration}</Table.Td>
            <Table.Td>
              {text('ui.bench.promote.solved', { solved: row.solved, runs: row.runs, tasks: row.tasks })}
            </Table.Td>
            <Table.Td>
              {row.low === null
                ? percentText(row.rate)
                : text('ui.bench.promote.rate', {
                    rate: percentText(row.rate),
                    low: percentText(row.low),
                    high: percentText(row.high),
                  })}
            </Table.Td>
            <Table.Td>{tokensText(row.tokensPerSolved)}</Table.Td>
            <Table.Td>{row.minutesPerSolved ?? text('ui.tasks.none')}</Table.Td>
            <Table.Td>{numberText(row.roundsPerRun)}</Table.Td>
            <Table.Td>{text('ui.bench.promote.verdict', { verdict: row.verdict, k: row.k ?? 0 })}</Table.Td>
          </Table.Tr>
        ))}
      </Table.Tbody>
    </Table>
  </Table.ScrollContainer>
);

// The models changes the class suggests, each with its command, and Apply, which sets them once confirmed.
const Changes = ({
  entry,
  sending,
  apply,
}: {
  entry: Class;
  sending: boolean;
  apply: (entry: Class) => Promise<boolean>;
}): ReactNode => {
  // The suggestion the owner opened Apply on: a poll may replace entry while the confirmation shows.
  const [asked, setAsked] = useState<Class | null>(null);
  const { changes, risk } = asked ?? entry;
  if (changes.length === 0 || risk === 'unknown') return null;
  const lines = changes.map(({ key, current, value }) =>
    text('ui.bench.promote.change', { key, current: listText(current), suggested: listText(value) }),
  );
  return (
    <Stack gap="xs" align="flex-start">
      {changes.map(({ key, value }, index) => (
        <Stack key={key} gap={4} align="flex-start">
          <Text size="sm" style={{ overflowWrap: 'anywhere' }}>
            {lines[index]}
          </Text>
          <CopyLine line={`cedarloom config set ${key} '${JSON.stringify(value)}'`} />
        </Stack>
      ))}
      {asked ? (
        <ConfirmBox
          label={text('ui.bench.promote.apply', { part: 'label' })}
          prompt={text('ui.bench.promote.apply', { part: 'prompt' })}
          sending={sending}
          confirmLabel={text('ui.bench.promote.apply', { part: 'confirm' })}
          onConfirm={() => void apply(asked).then((done) => done && setAsked(null))}
          onCancel={() => setAsked(null)}
        >
          {lines.map((line) => (
            <Text key={line} size="sm" style={{ overflowWrap: 'anywhere' }}>
              {line}
            </Text>
          ))}
        </ConfirmBox>
      ) : (
        <Button size="xs" variant="default" onClick={() => setAsked(entry)}>
          {text('ui.bench.promote.apply', { part: 'label' })}
        </Button>
      )}
    </Stack>
  );
};

// One risk class: its table, its pick, why a change is held and the change to apply.
const ClassEntry = ({
  entry,
  sending,
  apply,
}: {
  entry: Class;
  sending: boolean;
  apply: (entry: Class) => Promise<boolean>;
}): ReactNode => (
  <Stack gap="xs">
    <Text fw={600}>{text('ui.bench.promote.risk', { risk: entry.risk })}</Text>
    <ClassTable configurations={entry.configurations} />
    <Text size="sm" style={{ overflowWrap: 'anywhere' }}>
      {pickText(entry)}
    </Text>
    {entry.held.map(({ key, reason }) => (
      <Text key={key} size="sm" c="dimmed" style={{ overflowWrap: 'anywhere' }}>
        {text('ui.bench.promote.held', { key, reason })}
      </Text>
    ))}
    <Changes entry={entry} sending={sending} apply={apply} />
  </Stack>
);

// The comparison of a suite: per risk class the table, the pick and the suggested change.
const Comparison = ({ client, repo, suite }: { client: Api; repo: string; suite: string }): ReactNode => {
  const queries = useQueryClient();
  // Apply sends the changes it showed, which the server sets only while bench promote still suggests them.
  const applying = useRequest(
    async ({ risk, changes }: Pick<Class, 'changes'> & { risk: Exclude<Class['risk'], 'unknown'> }) => {
      const body = { repo, suite, risk, changes: changes.map(({ key, value }) => ({ key, value })) };
      accepted(await client.POST('/api/bench/promote', { body }));
      return text('ui.bench.promote.applied', { risk: text('ui.bench.promote.risk', { risk }) });
    },
  );
  const read = useAnswer(
    ['bench-promote', repo, suite],
    () => client.GET('/api/bench/promote', { params: { query: { repo, suite } } }),
    EVERY_MS,
  );
  // A set change leaves its class without a suggestion, so the answer shows here and not under the class.
  const apply = async ({ risk, changes }: Class): Promise<boolean> => {
    if (risk === 'unknown') return false;
    const done = await applying.send({ risk, changes });
    await queries.invalidateQueries({ queryKey: ['bench-promote', repo, suite], exact: true });
    return done;
  };
  return (
    <Shown {...read}>
      {({ classes, margin }) =>
        classes.length === 0 ? (
          <Text>{text('ui.bench.promote.empty')}</Text>
        ) : (
          <Stack gap="lg">
            <Text size="sm" c="dimmed">
              {text('ui.bench.promote.about', { margin: percentText(margin) })}
            </Text>
            <SentAnswer shown={applying.data} failed={applying.error} />
            {classes.map((entry) => (
              <ClassEntry key={entry.risk} entry={entry} sending={applying.sending} apply={apply} />
            ))}
          </Stack>
        )
      }
    </Shown>
  );
};

// The repository and suite to compare, then their comparison.
const Picked = ({ client, clones }: { client: Api; clones: string[] }): ReactNode => {
  const [repo, setRepo] = useState<string | null>(null);
  const [suite, setSuite] = useState<string | null>(null);
  const shownRepo = repo ?? clones[0] ?? '';
  const suites = useAnswer(['bench-suites', shownRepo], () =>
    client.GET('/api/bench/suites', { params: { query: { repo: shownRepo } } }),
  );
  return (
    <Stack gap="md">
      <Box maw={360}>
        <Choice
          name={text('ui.bench.run.repo')}
          value={shownRepo}
          values={clones}
          label={(name) => name}
          choose={setRepo}
        />
      </Box>
      <Shown {...suites}>
        {(listed) => {
          const names = listed.suites.map(({ name }) => name);
          const shownSuite = suite !== null && names.includes(suite) ? suite : (names[0] ?? null);
          return (
            <WithFindings findings={listed.findings}>
              <Stack gap="md">
                {shownSuite !== null && (
                  <Box maw={360}>
                    <Choice
                      name={text('ui.bench.filter', { filter: 'suite' })}
                      value={shownSuite}
                      values={names}
                      label={(name) => name}
                      choose={setSuite}
                    />
                  </Box>
                )}
                {shownSuite === null ? (
                  <Text>{text('ui.bench.run.no-suite')}</Text>
                ) : (
                  <Comparison key={`${shownRepo}/${shownSuite}`} client={client} repo={shownRepo} suite={shownSuite} />
                )}
              </Stack>
            </WithFindings>
          );
        }}
      </Shown>
    </Stack>
  );
};

/**
 * Compares the configurations of a suite's held-out runs per risk class, from `cedarloom bench promote --json`: the cheapest
 * configuration as good as the best, or what would decide it, and the models changes it suggests, which Apply sets once
 * confirmed.
 */
export const BenchPromotePanel = ({ client, clones }: { client: Api; clones: string[] }): ReactNode => (
  <Section title={text('ui.bench.section', { section: 'compare' })}>
    <Paper withBorder radius="md" p="md">
      {clones.length === 0 ? <Text>{text('ui.bench.run.no-clone')}</Text> : <Picked client={client} clones={clones} />}
    </Paper>
  </Section>
);
