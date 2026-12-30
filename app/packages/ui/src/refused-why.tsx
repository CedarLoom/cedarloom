import type { ReactNode } from 'react';
import type { HeldAnswer } from './held-answers.ts';
import { text } from './message.ts';

/** Why an answer did not count: a failed command as one plain sentence above its folded output, anything else as `said`. */
export const RefusedWhy = ({
  refusal,
  said,
}: {
  refusal?: HeldAnswer['refusal'] | undefined;
  said: string;
}): ReactNode =>
  refusal?.code === 'command.failed' ? (
    <>
      {text('ui.answer.refused')}
      <details className="refused-output">
        <summary>{text('ui.answer.output')}</summary>
        <pre>{said}</pre>
      </details>
    </>
  ) : (
    said
  );
