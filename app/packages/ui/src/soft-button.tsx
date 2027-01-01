import { Button, type ButtonProps } from '@mantine/core';
import type { ReactNode } from 'react';
import { useReadOnly } from './client-context.ts';
import { useLost } from './frame.tsx';

/** A button that stays focusable while it does nothing, so a move to either end or the last add keeps the focus. */
export const SoftButton = ({
  off,
  name,
  label,
  onClick,
  size = 'xs',
}: {
  off: boolean;
  name?: string | undefined;
  label: string;
  onClick: () => void;
  size?: ButtonProps['size'];
}): ReactNode => (
  <Button
    size={size}
    variant="default"
    aria-label={name}
    aria-disabled={off}
    {...(off ? { 'data-disabled': true } : { onClick })}
  >
    {label}
  </Button>
);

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
}): ReactNode => (
  <SoftButton
    size="compact-sm"
    off={[useLost(), useReadOnly(), off].includes(true)}
    name={name === undefined ? undefined : `${label}: ${name}`}
    label={label}
    onClick={act}
  />
);
