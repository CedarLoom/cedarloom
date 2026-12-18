import { Button, Code, Stack } from '@mantine/core';
import { type ReactNode, useState } from 'react';
import { type Answer, Failed, focused, refusalText } from './load.tsx';

/** What a request answered as `shown` makes it, or its refusal. */
export type Outcome = { shown: string } | { failed: string };

export type Sent = 'sending' | Outcome | null;

/** Sends `request` and gives `shown` of its answer, or its refusal. */
export const outcomeOf = async <T,>(
  request: () => Promise<Answer<T>>,
  shown: (data: T) => string,
): Promise<Outcome> => {
  const answer = await request();
  return answer.response.ok && answer.data !== undefined
    ? { shown: shown(answer.data) }
    : { failed: refusalText(answer.error) };
};

/** The last request a control sent: `send` sends `request`, then keeps `shown` of its answer, or its refusal, and says whether it answered. */
export const useSent = (): {
  sent: Sent;
  send: <T>(request: () => Promise<Answer<T>>, shown: (data: T) => string) => Promise<boolean>;
} => {
  const [sent, setSent] = useState<Sent>(null);
  const send = async <T,>(request: () => Promise<Answer<T>>, shown: (data: T) => string): Promise<boolean> => {
    setSent('sending');
    try {
      const outcome = await outcomeOf(request, shown);
      setSent(outcome);
      return 'shown' in outcome;
    } catch (error) {
      setSent({ failed: refusalText(undefined) });
      throw error;
    }
  };
  return { sent, send };
};

/**
 * What the last request answered, or its refusal; nothing before an answer. With `focus`, the answer takes the focus when
 * it shows, as where the control that sent it is gone.
 */
export const SentAnswer = ({ sent, focus = false }: { sent: Sent; focus?: boolean }): ReactNode => {
  if (sent === null || sent === 'sending') return null;
  return 'shown' in sent ? (
    <Code block style={{ whiteSpace: 'pre-wrap' }} tabIndex={focus ? -1 : undefined} ref={focus ? focused : undefined}>
      {sent.shown}
    </Code>
  ) : (
    <Failed message={sent.failed} focus={focus} />
  );
};

/** A button that sends `request`, then shows `shown` of its answer, or its refusal, below it, and calls `done` after an answer it shows. */
export const Action = <T,>({
  label,
  name = label,
  request,
  shown,
  done,
}: {
  label: string;
  /** The button's accessible name, which holds `label`. */
  name?: string;
  request: () => Promise<Answer<T>>;
  shown: (data: T) => string;
  done?: () => void;
}): ReactNode => {
  const { sent, send } = useSent();
  return (
    <Stack gap="xs" align="flex-start">
      <Button
        variant="default"
        aria-label={name}
        loading={sent === 'sending'}
        onClick={() => void send(request, shown).then((answered) => answered && done?.())}
      >
        {label}
      </Button>
      <SentAnswer sent={sent} />
    </Stack>
  );
};
