import { Button, Code, Stack } from '@mantine/core';
import { type ReactNode, useState } from 'react';
import { type Answer, Failed, refusalText } from './load.tsx';

type Sent = 'sending' | { shown: string } | { failed: string } | null;

/** A button that sends `request`, then shows `shown` of its answer, or its refusal, below it. */
export const Action = <T,>({
  label,
  name = label,
  request,
  shown,
}: {
  label: string;
  /** The button's accessible name, which holds `label`. */
  name?: string;
  request: () => Promise<Answer<T>>;
  shown: (data: T) => string;
}): ReactNode => {
  const [sent, setSent] = useState<Sent>(null);
  const send = async (): Promise<void> => {
    setSent('sending');
    try {
      const answer = await request();
      if (answer.response.ok && answer.data !== undefined) setSent({ shown: shown(answer.data) });
      else setSent({ failed: refusalText(answer.error) });
    } catch (error) {
      setSent({ failed: refusalText(undefined) });
      throw error;
    }
  };
  return (
    <Stack gap="xs" align="flex-start">
      <Button variant="default" aria-label={name} loading={sent === 'sending'} onClick={() => void send()}>
        {label}
      </Button>
      {sent !== null && sent !== 'sending' && 'shown' in sent && (
        <Code block style={{ whiteSpace: 'pre-wrap' }}>
          {sent.shown}
        </Code>
      )}
      {sent !== null && sent !== 'sending' && 'failed' in sent && <Failed message={sent.failed} focus={false} />}
    </Stack>
  );
};
