import { Button } from '@mantine/core';
import type { ReactNode } from 'react';

/** A button that stays focusable while it does nothing, so a move to either end or the last add keeps the focus. */
export const SoftButton = ({
  off,
  name,
  label,
  onClick,
}: {
  off: boolean;
  name?: string;
  label: string;
  onClick: () => void;
}): ReactNode => (
  <Button
    size="xs"
    variant="default"
    aria-label={name}
    aria-disabled={off}
    {...(off ? { 'data-disabled': true } : { onClick })}
  >
    {label}
  </Button>
);
