import { Button, Checkbox, Group, Stack, Table, Text } from '@mantine/core';
import { useQueryClient } from '@tanstack/react-query';
import { type ReactNode, useState } from 'react';
import { SentAnswer, useSent } from './action.tsx';
import type { Api } from './api.ts';
import { Empty } from './listing.tsx';
import { Load } from './load.tsx';
import { text } from './message.ts';
import type { components } from './openapi.d.ts';
import { useMeasureQuery } from './repo-scope.tsx';
import { tokensText } from './task-format.ts';

type Unscored = components['schemas']['ScoreUnscored']['tasks'][number];
type State = 'scoring' | 'scored' | 'failed';
// The most tasks one request grades, as the server takes them.
const MOST = 50;

// A task's live state after a run: its lines of the command's output, each starting with the task, show a grade or a refusal.
const stateAfter = (task: string, output: string, only: boolean): State => {
  const lines = output.split('\n').filter((line) => line !== '' && (only || line.startsWith(`${task}: `)));
  return lines.length > 0 && lines.every((line) => !/^\S+: (?:refused|nothing graded)/.test(line))
    ? 'scored'
    : 'failed';
};

const TaskRows = ({
  tasks,
  picked,
  setPicked,
  states,
  busy,
}: {
  tasks: Unscored[];
  picked: ReadonlySet<string>;
  setPicked: (picked: ReadonlySet<string>) => void;
  states: Readonly<Record<string, State>>;
  busy: boolean;
}): ReactNode => (
  <Table>
    <Table.Tbody>
      {tasks.map(({ task, jobs, tokens, error }) => (
        <Table.Tr key={task}>
          <Table.Td>
            <Checkbox
              aria-label={text('ui.score.many.pick', { task })}
              disabled={busy || (jobs?.length ?? 0) === 0 || (!picked.has(task) && picked.size >= MOST)}
              checked={picked.has(task)}
              onChange={(event) => {
                const next = new Set(picked);
                if (event.currentTarget.checked) next.add(task);
                else next.delete(task);
                setPicked(next);
              }}
            />
          </Table.Td>
          <Table.Td>{task}</Table.Td>
          <Table.Td ta="right">{error === undefined ? tokensText(tokens ?? 0) : error}</Table.Td>
          <Table.Td>
            {states[task] === undefined ? null : text('ui.score.many.state', { state: states[task] })}
          </Table.Td>
        </Table.Tr>
      ))}
    </Table.Tbody>
  </Table>
);

const tokensOf = (due: Unscored[], names: readonly string[]): number =>
  due.filter(({ task }) => names.includes(task)).reduce((sum, { tokens }) => sum + (tokens ?? 0), 0);

const RunButtons = ({
  due,
  names,
  busy,
  run,
}: {
  due: Unscored[];
  names: string[];
  busy: boolean;
  run: (names: string[]) => Promise<void>;
}): ReactNode => {
  const all = due.slice(0, MOST).map(({ task }) => task);
  return (
    <Group gap="xs">
      <Button variant="default" disabled={busy || names.length === 0} onClick={() => void run(names)}>
        {text('ui.score.many.picked', { count: names.length, tokens: tokensText(tokensOf(due, names)) })}
      </Button>
      <Button variant="default" disabled={busy || all.length === 0} onClick={() => void run(all)}>
        {text('ui.score.many.all', { count: all.length, tokens: tokensText(tokensOf(due, all)) })}
      </Button>
    </Group>
  );
};

const Picker = ({ client, tasks }: { client: Api; tasks: Unscored[] }): ReactNode => {
  const queries = useQueryClient();
  const { sent, send } = useSent();
  const [picked, setPicked] = useState<ReadonlySet<string>>(new Set());
  const [states, setStates] = useState<Readonly<Record<string, State>>>({});
  const due = tasks.filter(({ jobs }) => (jobs?.length ?? 0) > 0);
  const run = async (names: string[]): Promise<void> => {
    if (names.length === 0) return;
    setStates((current) => ({ ...current, ...Object.fromEntries(names.map((name) => [name, 'scoring' as const])) }));
    let output = '';
    try {
      await send(
        () => client.POST('/api/score', { body: { tasks: names } }),
        (answer) => {
          output = answer.output;
          return answer.output;
        },
      );
    } finally {
      setStates((current) => ({
        ...current,
        ...Object.fromEntries(names.map((name) => [name, stateAfter(name, output, names.length === 1)])),
      }));
      setPicked(new Set());
      void queries.invalidateQueries({ queryKey: ['scores'] });
      void queries.invalidateQueries({ queryKey: ['score-unscored'] });
    }
  };
  const busy = Object.values(states).includes('scoring');
  const names = [...picked];
  return (
    <Stack gap="xs">
      <TaskRows tasks={tasks} picked={picked} setPicked={setPicked} states={states} busy={busy} />
      <RunButtons due={due} names={names} busy={busy} run={run} />
      <SentAnswer sent={sent} />
    </Stack>
  );
};

/**
 * The finished tasks without a score row, from `cedarloom score --unscored --dry-run`, in the filter's scope, each with its
 * estimated input tokens. Pick rows, or score every task shown: one `cedarloom score` call grades them, each row showing
 * whether it is scoring, scored or refused. Nothing is graded until a button is pressed.
 */
export const ScoreMany = ({ client }: { client: Api }): ReactNode => {
  const { repo = [], owner = [] } = useMeasureQuery();
  const inScope = (task: string): boolean => {
    const name = task.split('#')[0]?.toLowerCase() ?? '';
    return (
      (repo.length === 0 && owner.length === 0) ||
      repo.some((r) => r.toLowerCase() === name) ||
      owner.some((o) => o.toLowerCase() === name.split('/')[0])
    );
  };
  return (
    <Load queryKey={['score-unscored']} request={() => client.GET('/api/score/unscored')}>
      {({ tasks }) => {
        const shown = tasks.filter(({ task }) => inScope(task));
        return shown.length === 0 ? (
          <Empty>{text('ui.score.many.none')}</Empty>
        ) : (
          <Stack gap="xs">
            <Text size="sm">{text('ui.score.many.intro', { count: shown.length })}</Text>
            <Picker client={client} tasks={shown} />
          </Stack>
        );
      }}
    </Load>
  );
};
