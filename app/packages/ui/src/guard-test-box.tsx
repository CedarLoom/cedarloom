import type { GuardAnswer, GuardTest } from '@cedarloom/core';
import { Group, List, Radio, Stack, Text, Textarea } from '@mantine/core';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { type ReactNode, useEffect, useId, useState } from 'react';
import type { Api } from './api.ts';
import { useConfigClone } from './config-clone.ts';
import { type CallResult, ResultLine } from './said.tsx';
import { keyOf, RuleWords } from './guard-pane.tsx';
import { RuleLink } from './guard-rule.tsx';
import { answeredOf, dataOf, received, useFailureOf } from './load.tsx';
import { text } from './message.ts';
import type { GuardsSearch } from './view-search.ts';

// How long after the last key the guard is asked.
const PAUSE_MS = 300;

const isBlank = ({ text: typed }: GuardTest): boolean => typed.trim() === '';

// What the guard answers for `typed` once it stays for PAUSE_MS: the answer before it until then, as `old`.
const useGuardAnswer = (client: Api, typed: GuardTest) => {
  const { key, query } = useConfigClone('guard-test');
  const [asked, setAsked] = useState(typed);
  useEffect(() => {
    const timer = setTimeout(() => setAsked(typed), PAUSE_MS);
    return () => clearTimeout(timer);
  }, [typed]);
  const answer = useQuery({
    queryKey: [...key, asked],
    // The signal cancels the request once another text is asked for.
    queryFn: async ({ signal }) =>
      received(await client.POST('/api/guard/test', { params: { query }, body: asked, signal })),
    enabled: !isBlank(asked),
    placeholderData: keepPreviousData,
    gcTime: 0,
    refetchOnWindowFocus: false,
  });
  return { answered: answeredOf(answer), old: asked !== typed || answer.isPlaceholderData };
};

const feedbackOf = (typed: GuardTest, failed: string | null, answer: GuardAnswer | null): CallResult => {
  if (isBlank(typed)) return { tone: 'info', message: text('ui.guards.test.empty') };
  if (failed !== null) return { tone: 'bad', message: failed };
  if (answer === null) return { tone: 'info', message: text('ui.loading') };
  if (!answer.on) return { tone: 'info', message: text('ui.guards.test.off') };
  const message = text('ui.guards.test.outcome', { outcome: answer.outcome, otherwise: answer.otherwise ?? '' });
  return { tone: answer.outcome === 'refused' ? 'bad' : 'info', message };
};

// The rule that decides with its reason, what the answer hangs on, and the other rules the call meets.
const Result = ({ answer, search }: { answer: GuardAnswer; search: GuardsSearch }): ReactNode => {
  const decides =
    answer.rules.find(({ id }) => id === answer.rule) ?? (answer.rule !== null && { id: answer.rule, origin: null });
  const others = answer.rules.filter((rule) => rule !== decides);
  return (
    <Stack gap="xs">
      {decides && (
        <div>
          <RuleLink rule={decides} search={search} />
          <RuleWords rule={decides}>{answer.reason}</RuleWords>
        </div>
      )}
      {answer.asks.length > 0 && (
        <List size="sm">
          {answer.asks.map((ask) => (
            <List.Item key={ask}>{ask}</List.Item>
          ))}
        </List>
      )}
      {others.length > 0 && (
        <Group gap="xs">
          <Text size="sm">{text('ui.guards.test.others')}</Text>
          {others.map((rule) => (
            <RuleLink key={keyOf(rule)} rule={rule} search={search} />
          ))}
        </Group>
      )}
    </Stack>
  );
};

/** Asks the guard about a command or a path while it is typed; nothing of it runs. */
export const GuardTestBox = ({ client, search }: { client: Api; search: GuardsSearch }): ReactNode => {
  const note = useId();
  const [typed, setTyped] = useState<GuardTest>({ kind: 'command', text: '' });
  const { answered, old } = useGuardAnswer(client, typed);
  const answer = isBlank(typed) ? null : dataOf(answered);
  const failure = useFailureOf()(answered);
  return (
    <section className="guards-test" aria-label={text('ui.guards.test')}>
      <Radio.Group<GuardTest['kind']>
        label={text('ui.guards.test')}
        value={typed.kind}
        onChange={(kind) => setTyped({ ...typed, kind })}
      >
        <Group gap="md" my={4}>
          {(['command', 'path'] as const).map((kind) => (
            <Radio key={kind} value={kind} label={text('ui.guards.test.kind', { kind })} />
          ))}
        </Group>
      </Radio.Group>
      <Text size="sm" c="dimmed" id={note}>
        {text('ui.guards.test.nothing')}
      </Text>
      <Textarea
        aria-describedby={note}
        aria-label={text('ui.guards.test.kind', { kind: typed.kind })}
        placeholder={typed.kind === 'command' ? 'gh pr merge 5' : '.github/workflows/ci.yml'}
        rows={2}
        spellCheck={false}
        value={typed.text}
        onChange={({ currentTarget: { value } }) => setTyped({ ...typed, text: value })}
      />
      <div className="guards-answer" data-old={(old && !isBlank(typed)) || undefined}>
        <ResultLine result={feedbackOf(typed, failure, answer)} />
        <section className="guards-result" tabIndex={0} aria-label={text('ui.guards.test.result')} aria-busy={old}>
          {answer !== null && <Result answer={answer} search={search} />}
        </section>
      </div>
    </section>
  );
};
