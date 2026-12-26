import type { FactoryTask } from './factory-map.ts';
import { text } from './message.ts';

/** A stuck task's state in words, with the whole minutes its agent is silent; null for a task that is not stuck. */
export const silenceText = ({ stuck, silence }: Pick<FactoryTask, 'stuck' | 'silence'>): string | null =>
  stuck && typeof silence === 'number'
    ? text('ui.factory.stuck', { minutes: String(Math.floor(silence / 60_000)) })
    : null;

/** The line that says a running task's last output is unknown; none for another. */
export const unknownOutput = ({ silence }: Pick<FactoryTask, 'silence'>): string[] =>
  silence === 'unknown' ? [text('ui.factory.output-unknown')] : [];
