import { Button, Code, Stack } from '@mantine/core';
import { type ReactNode, useState } from 'react';
import { type Answer, Failed, focused, refusalText } from './load.tsx';

type Sent = 'sending' | { shown: string } | { failed: string } | null;

/** The last request a control sent: `send` sends `request`, then keeps `shown` of its answer, or its refusal, and says whether it answered. */
export const useSent = (): {
  sent: Sent;
  send: <T>(request: () => Promise<Answer<T>>, shown: (data: T) => string) => Promise<boolean>;
} => {
  const [sent, setSent] = useState<Sent>(null);
  const send = async <T,>(request: () => Promise<Answer<T>>, shown: (data: T) => string): Promise<boolean> => {
    setSent('sending');
    try {
      const answer = await request();
      if (answer.response.ok && answer.data !== undefined) {
        setSent({ shown: shown(answer.data) });
        return true;
      }
      setSent({ failed: refusalText(answer.error) });
      return false;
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
