import { type FloatingPosition, Kbd, Tooltip } from '@mantine/core';
import { Link, type LinkProps } from '@tanstack/react-router';
import type { ReactElement, ReactNode } from 'react';

/** The tone a chip repeats its status in. */
export type Tone = 'ok' | 'warn' | 'bad' | 'neutral';

// Tooltips show on keyboard focus as on hover.
const FOCUS_TOO = { hover: true, focus: true, touch: false };

/** The tooltip of a button of the top bar: its name, and its key where it has one. */
export const KeyTip = ({
  name,
  keys,
  children,
}: {
  name: string;
  keys: string | null;
  children: ReactElement;
}): ReactNode => (
  <Tooltip
    label={
      <>
        {name}
        {keys !== null && (
          <>
            {' '}
            <Kbd size="xs">{keys}</Kbd>
          </>
        )}
      </>
    }
    events={FOCUS_TOO}
  >
    {children}
  </Tooltip>
);

/**
 * A status chip of the top bar, one height, padding, radius and gap for each: its mark and label carry the status, its
 * tone repeats it, its tooltip explains it; `children` add what screen readers hear beyond the label.
 */
export const TopChip = ({
  tone,
  mark,
  label,
  tip,
  link,
  tipWidth = 320,
  position = 'bottom-start',
  tipClass,
  interactive = false,
  className = '',
  children,
}: {
  tone: Tone;
  mark?: ReactNode;
  label: ReactNode;
  tip: ReactNode;
  link: LinkProps;
  tipWidth?: number;
  position?: FloatingPosition;
  tipClass?: string;
  /** Whether the tip stays open under the pointer, so it can scroll. */
  interactive?: boolean;
  className?: string;
  children?: ReactNode;
}): ReactNode => (
  <Tooltip
    label={tip}
    multiline
    w={tipWidth}
    position={position}
    events={FOCUS_TOO}
    interactive={interactive}
    {...(tipClass !== undefined && { classNames: { tooltip: tipClass } })}
  >
    <Link {...link} className={`top-chip ${className}`.trim()} data-tone={tone}>
      {mark}
      <span className="top-label">{label}</span>
      {children}
    </Link>
  </Tooltip>
);
