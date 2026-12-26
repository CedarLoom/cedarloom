import type { GuardList } from '@cedarloom/core';
import { Button, Text, Textarea } from '@mantine/core';
import type { ReactNode } from 'react';
import { Choice } from './choice.tsx';
import { text } from './message.ts';

type Action = GuardList['rules'][number]['action'];

/** What the guard does with a call the rule catches, and what that means. */
export const GuardAction = <T extends Action>({
  value,
  values,
  choose,
  disabled = false,
}: {
  value: T;
  values: readonly T[];
  choose: (action: T) => void;
  disabled?: boolean;
}): ReactNode => (
  <div>
    <Choice
      name={text('ui.guards.do')}
      value={value}
      values={values}
      label={(action) => text('ui.guards.action', { action })}
      choose={choose}
      disabled={disabled}
    />
    <Text size="xs" c="dimmed" className="guard-how">
      {text('ui.guards.do.how', { action: value })}
    </Text>
  </div>
);

/** The words a session is told, on one line for the config, which the field shows on several. */
export const GuardReason = ({
  value,
  error,
  type,
}: {
  value: string;
  error: string | undefined;
  type: (reason: string) => void;
}): ReactNode => (
  <Textarea
    className="guard-field"
    label={text('ui.guards.reason')}
    placeholder={text('ui.guards.reason.example')}
    rows={3}
    value={value}
    error={error}
    onChange={({ currentTarget: { value: typed } }) => type(typed.replaceAll(/\s*\n\s*/g, ' '))}
  />
);

/** The button that saves a form; it keeps the focus while it does nothing. */
export const SaveButton = ({ off }: { off: boolean }): ReactNode => (
  <Button type="submit" size="xs" aria-disabled={off} {...(off && { 'data-disabled': true })}>
    {text('ui.settings.save')}
  </Button>
);
