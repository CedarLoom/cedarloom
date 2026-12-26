import type { JsonValue } from '@cedarloom/core';
import {
  Button,
  Checkbox,
  Group,
  MultiSelect,
  NumberInput,
  Paper,
  Stack,
  Switch,
  Text,
  TextInput,
} from '@mantine/core';
import { useQueryClient } from '@tanstack/react-query';
import { type ReactNode, useState } from 'react';
import type { Api } from './api.ts';
import type { ConfigWriteTarget } from './config-rows.ts';
import { useConfigWrite } from './config-write.ts';
import { Load } from './load.tsx';
import { text } from './message.ts';
import type { components } from './openapi.d.ts';
import { tokensText } from './task-format.ts';

type State = components['schemas']['KaizenAutoState'];
type Rules = NonNullable<State['auto']>;
type Write = (value: JsonValue) => void;

const ACTIONS = ['score', 'causes'] as const;
const TARGET: ConfigWriteTarget = { kind: 'setting', path: ['kaizen', 'auto'], scope: 'user' };

const TokensField = ({ value, set }: { value: number | null; set: (tokens: number | null) => void }): ReactNode => (
  <NumberInput
    label={text('ui.kaizen.auto-field', { field: 'tokens' })}
    min={1}
    max={Number.MAX_SAFE_INTEGER}
    allowDecimal={false}
    thousandSeparator
    value={value ?? ''}
    onChange={(next) => set(typeof next === 'number' && next >= 1 ? next : null)}
  />
);

// Switching it on asks for the limit and nothing else: the other rules show once it is on.
const SwitchOn = ({ writing, write }: { writing: boolean; write: Write }): ReactNode => {
  const [tokens, setTokens] = useState<number | null>(null);
  return (
    <Group align="flex-end">
      <TokensField value={tokens} set={setTokens} />
      <Button disabled={tokens === null || writing} onClick={() => write({ tokensPerWeek: tokens })}>
        {text('ui.kaizen.auto-save', { on: 'no' })}
      </Button>
    </Group>
  );
};

// Both ends of a window that has a length, or neither.
const hoursValid = (from: string, until: string): boolean =>
  from === '' || until === '' ? from === until : from !== until;

const TimeField = ({
  field,
  value,
  set,
}: {
  field: 'from' | 'until';
  value: string;
  set: (time: string) => void;
}): ReactNode => (
  <TextInput
    type="time"
    label={text('ui.kaizen.auto-field', { field })}
    value={value}
    onChange={(event) => set(event.currentTarget.value)}
  />
);

const ReposField = ({
  repos,
  picked,
  set,
}: {
  repos: readonly string[];
  picked: string[];
  set: (repos: string[]) => void;
}): ReactNode => (
  <MultiSelect
    w="100%"
    label={text('ui.kaizen.auto-field', { field: 'repos' })}
    placeholder={picked.length === 0 ? text('ui.kaizen.auto-field', { field: 'all' }) : undefined}
    data={[...new Set([...repos, ...picked])]}
    value={picked}
    onChange={set}
    searchable
    clearable
  />
);

const RulesForm = ({
  auto,
  repos,
  writing,
  write,
}: {
  auto: Rules;
  repos: readonly string[];
  writing: boolean;
  write: Write;
}): ReactNode => {
  const [tokens, setTokens] = useState<number | null>(auto.tokensPerWeek);
  const [actions, setActions] = useState<string[]>(auto.actions);
  const [picked, setPicked] = useState<string[]>(auto.repos ?? []);
  const [from, setFrom] = useState(auto.hours?.slice(0, 5) ?? '');
  const [until, setUntil] = useState(auto.hours?.slice(6) ?? '');
  const valid = tokens !== null && actions.length > 0 && hoursValid(from, until);
  const save = (): void =>
    write({
      tokensPerWeek: tokens,
      actions: ACTIONS.filter((action) => actions.includes(action)),
      ...(picked.length > 0 && { repos: picked }),
      ...(from !== '' && { hours: `${from}-${until}` }),
    });
  return (
    <>
      <Group align="flex-start">
        <TokensField value={tokens} set={setTokens} />
        <TimeField field="from" value={from} set={setFrom} />
        <TimeField field="until" value={until} set={setUntil} />
      </Group>
      <Checkbox.Group label={text('ui.kaizen.auto-field', { field: 'actions' })} value={actions} onChange={setActions}>
        <Group gap="sm" mt={6}>
          {ACTIONS.map((action) => (
            <Checkbox key={action} value={action} label={text('ui.kaizen.auto-action', { action })} />
          ))}
        </Group>
      </Checkbox.Group>
      <ReposField repos={repos} picked={picked} set={setPicked} />
      <Button disabled={!valid || writing} onClick={save}>
        {text('ui.kaizen.auto-save', { on: 'yes' })}
      </Button>
    </>
  );
};

const Spent = ({ auto, spent, limited }: { auto: Rules; spent: number; limited: boolean }): ReactNode => (
  <div>
    <Text size="sm">
      {text('ui.kaizen.auto-spent', { spent: tokensText(spent), limit: tokensText(auto.tokensPerWeek) })}
    </Text>
    {limited && (
      <Text size="sm" fw={600}>
        {text('ui.kaizen.auto-limited')}
      </Text>
    )}
  </div>
);

const AutoSwitch = ({
  client,
  state: { auto, spent, limited },
  repos,
}: {
  client: Api;
  state: State;
  repos: readonly string[];
}): ReactNode => {
  const queries = useQueryClient();
  const { writing, applyOne } = useConfigWrite(client);
  const [asking, setAsking] = useState(false);
  const [refused, setRefused] = useState<string | null>(null);
  const write: Write = (value) => {
    setRefused(null);
    void applyOne(TARGET, value).then(async (result) => {
      await queries.invalidateQueries({ queryKey: ['kaizen-auto'] });
      if (result.ok) setAsking(false);
      else setRefused(result.message);
    });
  };
  return (
    <Stack gap="sm" align="flex-start">
      <Switch
        label={text('ui.kaizen.auto')}
        description={text('ui.kaizen.auto-about', { on: auto === null ? 'no' : 'yes' })}
        checked={auto !== null || asking}
        disabled={writing}
        onChange={() => (auto === null ? setAsking(!asking) : write(null))}
      />
      {auto === null && asking && <SwitchOn writing={writing} write={write} />}
      {auto !== null && (
        <>
          <Spent auto={auto} spent={spent} limited={limited} />
          <RulesForm key={JSON.stringify(auto)} auto={auto} repos={repos} writing={writing} write={write} />
        </>
      )}
      {refused !== null && (
        <Text size="sm" c="var(--cl-danger-text)" role="alert">
          {refused}
        </Text>
      )}
    </Stack>
  );
};

/**
 * The switch that lets Kaizen score and find causes by itself (`kaizen.auto` of the user config): off, nothing paid runs without a
 * click; on, its rules show, with the tokens it spent of their limit. `repos` are the projects it offers.
 */
export const KaizenAuto = ({ client, repos }: { client: Api; repos: readonly string[] }): ReactNode => (
  <Paper withBorder radius="md" p="md">
    <Load queryKey={['kaizen-auto']} request={() => client.GET('/api/kaizen-auto')}>
      {(state) => <AutoSwitch client={client} state={state} repos={repos} />}
    </Load>
  </Paper>
);
