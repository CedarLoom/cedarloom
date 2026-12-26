import './feedback-line.css';
import { Text } from '@mantine/core';
import type { ReactNode } from 'react';

/** What a call came to: done, failed, or neither; null before one. */
export type Feedback = { tone: 'ok' | 'bad' | 'info'; message: string } | null;

/** The status line that says what a call came to, as high without one. */
export const FeedbackLine = ({ feedback }: { feedback: Feedback }): ReactNode => (
  <div className="feedback-line" role="status">
    {feedback !== null && (
      <Text size="xs" c={feedback.tone === 'bad' ? 'var(--cl-danger-text)' : 'dimmed'}>
        {feedback.message}
      </Text>
    )}
  </div>
);
