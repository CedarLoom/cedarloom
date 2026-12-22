import { Button, Code, Stack } from '@mantine/core';
import type { ReactNode } from 'react';
import { type Answer, Failed, focused, refusalText } from './load.tsx';
import { accepted, useRequest } from './request.ts';

/** What a request answered as `shown` makes it, or its refusal. */
export type Outcome = { shown: string } | { failed: string };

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

/**
 * What the last request answered, or its refusal; nothing before an answer. With `focus`, the answer takes the focus when
 * it shows, as where the control that sent it is gone.
 */
export const SentAnswer = ({
  shown,
  failed = null,
  focus = false,
}: {
  shown?: string | undefined;
  failed?: string | null | undefined;
  focus?: boolean;
}): ReactNode => {
  if (failed !== null) return <Failed message={failed} focus={focus} />;
  if (shown === undefined) return null;
  return (
    <Code block style={{ whiteSpace: 'pre-wrap' }} tabIndex={focus ? -1 : undefined} ref={focus ? focused : undefined}>
      {shown}
    </Code>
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
  const action = useRequest(async () => shown(accepted(await request())));
  return (
    <Stack gap="xs" align="flex-start">
      <Button
        variant="default"
        aria-label={name}
        loading={action.sending}
        onClick={() => void action.send().then((answered) => answered && done?.())}
      >
        {label}
      </Button>
      <SentAnswer shown={action.data} failed={action.error} />
    </Stack>
  );
};
