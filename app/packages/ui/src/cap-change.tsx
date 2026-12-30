import './stop-agent.css';
import {
  ActionIcon,
  Anchor,
  Button,
  Group,
  Modal,
  NumberInput,
  type NumberInputHandlers,
  Stack,
  Text,
} from '@mantine/core';
import { Minus, Plus } from 'lucide-react';
import { type ReactNode, useId, useRef, useState } from 'react';
import { SentAnswer } from './action.tsx';
import type { Api } from './api.ts';
import type { MatrixTask } from './project-matrix.ts';
import { focused } from './load.tsx';
import { language, text } from './message.ts';
import { accepted, useRequest } from './request.ts';
import { tokensText } from './task-format.ts';
import { lowestLimit, tokensOfMillions } from './token-limit.ts';
import type { Usage } from './work-board.ts';

type CapValue = number | 'x2' | 'unlimited';

const MILLION = 1_000_000;
// The largest limit cedarloom cap takes, in whole millions.
const MOST = 999_999;

// What a limit means for the job: after how many more tokens it stops, or why the limit is none.
const limitText = (used: number | null, limit: number | null): string =>
  limit === null
    ? text('ui.cap.limit-low', { used: used === null ? null : tokensText(used), lowest: tokensText(lowestLimit(used)) })
    : text('ui.cap.limit-means', {
        used: used === null ? null : tokensText(used),
        limit: tokensText(limit),
        more: tokensText(limit - (used ?? 0)),
      });

// A step of the limit; without `take` it stays focusable, so the last step down keeps the focus.
const Step = ({ step, take }: { step: 'less' | 'more'; take: (() => void) | null }): ReactNode => (
  <ActionIcon
    size="input-sm"
    variant="default"
    aria-label={text('ui.cap.step', { step })}
    aria-disabled={take === null}
    {...(take === null ? { 'data-disabled': true } : { onClick: take })}
  >
    {step === 'less' ? <Minus size={16} aria-hidden /> : <Plus size={16} aria-hidden />}
  </ActionIcon>
);

// The limit in millions as typed or stepped by half a million, from `lowest` on.
const Millions = ({
  value,
  lowest,
  change,
}: {
  value: number | string;
  lowest: number;
  change: (value: number | string) => void;
}): ReactNode => {
  const steps = useRef<NumberInputHandlers>(null);
  const atLowest = value !== '' && Number(value) <= lowest;
  return (
    <>
      <Step step="less" take={atLowest ? null : () => steps.current?.decrement()} />
      <NumberInput
        flex={1}
        miw={0}
        label={text('ui.cap.tokens')}
        hideControls
        selectAllOnFocus
        handlersRef={steps}
        min={lowest}
        max={MOST}
        step={0.5}
        startValue={lowest}
        // A typed limit under the lowest step stays as typed: no other number is set than the one shown.
        clampBehavior="none"
        allowNegative={false}
        decimalScale={6}
        decimalSeparator={language === 'de' ? ',' : '.'}
        value={value}
        onChange={(next) => change(typeof next === 'bigint' ? Number(next) : next)}
        data-autofocus
      />
      <Step step="more" take={() => steps.current?.increment()} />
    </>
  );
};

// A tokens cap above what the job used, and what it means for the job.
const TokensCap = ({
  busy,
  tokens: { used, cap: now },
  cap,
}: {
  busy: boolean;
  tokens: Usage;
  cap: (value: CapValue) => void;
}): ReactNode => {
  const [millions, setMillions] = useState<number | string>(now === null ? '' : now / MILLION);
  const limit = tokensOfMillions(millions, used);
  return (
    <form
      onSubmit={(event) => {
        event.preventDefault();
        if (limit !== null && !busy) cap(limit);
      }}
    >
      <Stack gap="xs">
        <Group gap={6} align="flex-end" wrap="nowrap">
          <Millions value={millions} lowest={lowestLimit(used) / MILLION} change={setMillions} />
          <Button type="submit" size="sm" variant="default" disabled={busy || limit === null}>
            {text('ui.cap.choice', { choice: 'set' })}
          </Button>
        </Group>
        {/* As high as its longest text on a phone, so typing moves nothing. */}
        <Text size="sm" mih="4.5rem" aria-live="polite">
          {limitText(used, limit)}
        </Text>
      </Stack>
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
const Choices = ({
  client,
  task,
  double,
  tokens,
}: {
  client: Api;
  task: string;
  double: boolean;
  tokens: Usage;
}): ReactNode => {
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
    <Stack gap="sm">
      <TokensCap busy={busy} tokens={tokens} cap={cap} />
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
    </Stack>
  );
};

const UNREAD: Usage = { used: null, cap: null };

/**
 * Changes the usage caps of a task's jobs with `cedarloom cap` in a dialog: sets a tokens cap above what the job used, doubles
 * the caps where the double lies above it too, or lifts them after a confirmation, and shows what the command printed or why it
 * refused. A capped pull request reads as an approval of more usage; nothing for a task without a job to cap.
 */
export const CapChange = ({ client, task }: { client: Api; task: MatrixTask }): ReactNode => {
  const [open, setOpen] = useState(false);
  if (task.capTask === null) return null;
  const action = task.capped ? 'approve' : 'change';
  const tokens = task.tokens ?? UNREAD;
  const name = text('ui.cap.open-task', { action, task: task.capTask });
  return (
    <>
      <Anchor
        component="button"
        type="button"
        size="xs"
        w="fit-content"
        aria-haspopup="dialog"
        aria-label={name}
        onClick={() => setOpen(true)}
      >
        {text('ui.cap.open', { action })}
      </Anchor>
      <Modal
        opened={open}
        onClose={() => setOpen(false)}
        className="agent-dialog"
        title={name}
        closeButtonProps={{ 'aria-label': text('ui.proposals.close-dialog') }}
      >
        <Choices
          client={client}
          task={task.capTask}
          double={tokens.cap === null ? task.capped : tokens.cap * 2 > (tokens.used ?? 0)}
          tokens={tokens}
        />
      </Modal>
    </>
  );
};
