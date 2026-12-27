import type { Api } from './api.ts';
import type { Attention } from './attention.tsx';
import { asksOf, rowsOfSteps } from './inbox-asks.ts';
import type { useInboxJournal } from './inbox-gates.tsx';
import type { InboxRow } from './inbox-rows.ts';
import { dataOf, useRowsFirst } from './load.tsx';
import { useOverview } from './overview-read.ts';

// What waits for the owner's answer among the attention rows and the open gates, the dismissed steps apart, and what todo
// could not read; `read` once the journal, the marks, the steps and the pull requests are, of the last two the rows this
// machine's files give.
export const useAsks = (
  client: Api,
  {
    attention,
    listed,
    dismissed,
  }: { attention: Attention; listed: readonly InboxRow[]; dismissed: readonly InboxRow[] },
  journal: ReturnType<typeof useInboxJournal>,
) => {
  const overviewRead = useOverview(client);
  const todoRead = useRowsFirst(['todo'], {
    request: () => client.GET('/api/todo'),
    rows: () => client.GET('/api/todo/rows'),
    some: ({ steps }) => steps.length > 0,
  });
  const todo = dataOf(todoRead.answered);
  const overview = dataOf(overviewRead.answered);
  // Until GitHub is read the attention list holds no step, so this machine's rows stand in for it.
  const early =
    attention.reads.steps === null && todo !== null
      ? Map.groupBy(rowsOfSteps(todo, { ...attention.reads, overview, steps: todo }), ({ item }) =>
          attention.stateOf(item) === 'resolved' ? 'dismissed' : 'listed',
        )
      : new Map<string, InboxRow[]>();
  const source = { steps: todo?.steps ?? [], overview };
  return {
    read: [journal, attention.answers.marks, overviewRead, todoRead].every(({ answered }) => answered !== null),
    findings: todo?.findings ?? [],
    listed: asksOf(journal.gates, [...listed, ...(early.get('listed') ?? [])], source),
    dismissed: asksOf([], [...dismissed, ...(early.get('dismissed') ?? [])], source),
  };
};
