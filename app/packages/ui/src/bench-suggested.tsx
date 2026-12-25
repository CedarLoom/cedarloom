import type { BenchScope, BenchSuggested } from '@cedarloom/core';
import { Button, Checkbox, Stack, Text } from '@mantine/core';
import { useQueryClient } from '@tanstack/react-query';
import { type ReactNode, useState } from 'react';
import { SentAnswer } from './action.tsx';
import type { Api } from './api.ts';
import { refusalText, Shown, useAnswer } from './load.tsx';
import { text } from './message.ts';
import { useRequest } from './request.ts';
import { Section } from './section.tsx';

type Task = BenchSuggested[number];

const aboutOf = ({ task, size, risk, reason }: Task): string =>
  [task, ...(size === null ? [] : [size]), text('ui.bench.risk', { risk: risk ?? 'none' }), reason].join(', ');

// The suggested tasks to tick, and Add to bench for those ticked.
const Picker = ({
  tasks,
  sending,
  add,
}: {
  tasks: BenchSuggested;
  sending: boolean;
  add: (issues: string[]) => void;
}): ReactNode => {
  const [ticked, setTicked] = useState<readonly string[]>([]);
  const picked = tasks.map(({ task }) => task).filter((task) => ticked.includes(task));
  if (tasks.length === 0) return <Text>{text('ui.bench.suggested.none')}</Text>;
  return (
    <Stack gap="sm" align="flex-start">
      {tasks.map((task) => (
        <Checkbox
          key={task.task}
          label={task.title}
          description={aboutOf(task)}
          checked={ticked.includes(task.task)}
          disabled={sending}
          onChange={({ currentTarget: { checked } }) =>
            setTicked(checked ? [...ticked, task.task] : ticked.filter((one) => one !== task.task))
          }
        />
      ))}
      <Button variant="default" loading={sending} disabled={picked.length === 0} onClick={() => add(picked)}>
        {text('ui.bench.add')}
      </Button>
    </Stack>
  );
};

type Suite = { client: Api; repo: string; suite: string; scope: BenchScope };

// Adds tasks to a suite, and says which it added and why it refused the others.
const useAdding = ({ client, suite, scope }: Suite) =>
  useRequest(async (issues: string[]) => {
    const added: string[] = [];
    const refused: string[] = [];
    for (const issue of issues) {
      // oxlint-disable-next-line no-await-in-loop -- each writes the suite's file, so one after another
      const { response, error } = await client.POST('/api/bench/add', { body: { issue, suite, scope } });
      if (response.ok) added.push(issue);
      else refused.push(`${issue}: ${refusalText(error)}`);
    }
    return { added, refused };
  });

/** Finished tasks that would fill a suite, a mix of sizes and risk classes, each added to it with `cedarloom bench add`; one it refuses says why. */
export const SuggestedTasks = (place: Suite): ReactNode => {
  const { client, repo, suite } = place;
  const queries = useQueryClient();
  const suggested = useAnswer(['bench-suggested', repo], () =>
    client.GET('/api/bench/suggested', { params: { query: { repo } } }),
  );
  const adding = useAdding(place);
  const add = async (issues: string[]): Promise<void> => {
    await adding.send(issues);
    await queries.invalidateQueries({ queryKey: ['bench-suites'] });
    await queries.invalidateQueries({ queryKey: ['bench-suggested'] });
  };
  const { added = [], refused = [] } = adding.data ?? {};
  return (
    <Section title={text('ui.bench.start.part', { part: 'suggested' })}>
      <Text size="sm" c="dimmed">
        {text('ui.bench.suggested.about', { suite })}
      </Text>
      <Shown {...suggested}>
        {(tasks) => (
          <Picker
            // The next read takes those just added off the list too.
            tasks={tasks.filter(({ task }) => !added.includes(task))}
            sending={adding.sending}
            add={(issues) => void add(issues)}
          />
        )}
      </Shown>
      {added.length > 0 && (
        <Text aria-live="polite">{text('ui.bench.suggested.added', { count: added.length, suite })}</Text>
      )}
      <SentAnswer failed={refused.length > 0 ? refused.join('\n') : adding.error} />
    </Section>
  );
};
