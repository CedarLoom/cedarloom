import { Anchor, Button, Group, Stack, Text, TextInput } from '@mantine/core';
import { type ReactNode, useId, useRef, useState } from 'react';
import { SentAnswer } from './action.tsx';
import type { Api } from './api.ts';
import { focused } from './load.tsx';
import { text } from './message.ts';
import { accepted, useRequest } from './request.ts';

type CapValue = number | 'x2' | 'unlimited';

// A tokens cap as cedarloom cap takes it.
const TOKENS = /^[1-9]\d{0,11}$/;

// A tokens cap typed in and set.
const TokensCap = ({ busy, cap }: { busy: boolean; cap: (value: CapValue) => void }): ReactNode => {
  const [tokens, setTokens] = useState('');
  return (
    <form
      onSubmit={(event) => {
        event.preventDefault();
        if (TOKENS.test(tokens)) cap(Number(tokens));
      }}
    >
      <Group gap={6} align="flex-end" wrap="nowrap">
        <TextInput
          size="xs"
          label={text('ui.cap.tokens')}
          inputMode="numeric"
          value={tokens}
          onChange={(event) => setTokens(event.currentTarget.value.trim())}
        />
        <Button type="submit" size="compact-sm" variant="default" disabled={busy || !TOKENS.test(tokens)}>
          {text('ui.cap.choice', { choice: 'set' })}
        </Button>
      </Group>
    </form>
  );
};

// The question before a lift, which takes the focus when it shows.
const LiftQuestion = ({ task, lift, keep }: { task: string; lift: () => void; keep: () => void }): ReactNode => {
  const question = useId();
  return (
    <Stack gap={6} role="group" aria-labelledby={question}>
      <Text size="xs" id={question} tabIndex={-1} ref={focused}>
        {text('ui.cap.lift-ask', { task })}
      </Text>
      <Group gap={6}>
        <Button size="compact-sm" onClick={lift}>
          {text('ui.cap.lift-confirm', { confirm: true })}
        </Button>
        <Button size="compact-sm" variant="default" onClick={keep}>
          {text('ui.cap.lift-confirm', { confirm: false })}
        </Button>
      </Group>
    </Stack>
  );
};

// The choices of a new cap, the lift's question, and what the last choice answered, which takes the focus: the question
// that had it is gone. Keeping the cap returns the focus to Lift.
const Choices = ({ client, task, double }: { client: Api; task: string; double: boolean }): ReactNode => {
  const [lifting, setLifting] = useState(false);
  const lift = useRef<HTMLButtonElement>(null);
  const capping = useRequest(
    async (value: CapValue) => accepted(await client.POST('/api/watcher/cap', { body: { task, value } })).output,
  );
  const busy = capping.sending;
  const cap = (value: CapValue): void => {
    setLifting(false);
    void capping.send(value);
  };
  return (
    <>
      <Group gap={6}>
        {double && (
          <Button size="compact-sm" variant="default" disabled={busy} onClick={() => cap('x2')}>
            {text('ui.cap.choice', { choice: 'double' })}
          </Button>
        )}
        <Button ref={lift} size="compact-sm" variant="default" disabled={busy} onClick={() => setLifting(true)}>
          {text('ui.cap.choice', { choice: 'lift' })}
        </Button>
      </Group>
      <TokensCap busy={busy} cap={cap} />
      {lifting && (
        <LiftQuestion
          task={task}
          lift={() => cap('unlimited')}
          keep={() => {
            setLifting(false);
            lift.current?.focus();
          }}
        />
      )}
      <SentAnswer key={capping.submittedAt} shown={capping.data} failed={capping.error} focus />
    </>
  );
};

/**
 * Changes the usage caps of a task's jobs with `cedarloom cap`: doubles them (with `double`), sets a tokens cap, or lifts
 * them after a confirmation, and shows what the command printed or why it refused. `approve` names it for a capped pull
 * request.
 */
export const CapChange = ({
  client,
  task,
  approve = false,
  double = true,
}: {
  client: Api;
  task: string;
  approve?: boolean;
  double?: boolean;
}): ReactNode => {
  const [open, setOpen] = useState(false);
  const action = approve ? 'approve' : 'change';
  return (
    <Stack gap={6} align="flex-start">
      <Anchor
        component="button"
        type="button"
        size="xs"
        aria-expanded={open}
        aria-label={text('ui.cap.open-task', { action, task })}
        onClick={() => setOpen(!open)}
      >
        {text('ui.cap.open', { action })}
      </Anchor>
      {open && <Choices client={client} task={task} double={double} />}
    </Stack>
  );
};
