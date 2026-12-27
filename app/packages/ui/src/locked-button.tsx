import { Button } from '@mantine/core';
import type { ReactNode } from 'react';
import { useReadOnly } from './client-context.ts';
import { useLost } from './frame.tsx';

/** A row's or the ticked rows' button, `name` what it acts on. While it is off it keeps the focus, so an act that turns it off does not lose it. */
export const LockedButton = ({
  label,
  name,
  off,
  act,
}: {
  label: string;
  name: string | undefined;
  off: boolean;
  act: () => void;
}): ReactNode => {
  const locked = [useLost(), useReadOnly(), off].includes(true);
  return (
    <Button
      size="compact-sm"
      variant="default"
      aria-label={name === undefined ? undefined : `${label}: ${name}`}
      aria-disabled={locked}
      {...(locked && { 'data-disabled': true })}
      onClick={() => {
        if (!locked) act();
      }}
    >
      {label}
    </Button>
  );
};
