import { Kbd, Tooltip } from '@mantine/core';
import { Link, type LinkProps } from '@tanstack/react-router';
import type { ReactElement, ReactNode } from 'react';
import { FOCUS_TOO } from './usage-lines.tsx';

/** The tone a chip repeats its status in. */
export type Tone = 'ok' | 'warn' | 'bad' | 'neutral';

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
            <Kbd>{keys}</Kbd>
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
  children,
}: {
  tone: Tone;
  mark?: ReactNode;
  label: ReactNode;
  tip: ReactNode;
  link: LinkProps;
  children?: ReactNode;
}): ReactNode => (
  <Tooltip label={tip} multiline w={320} position="bottom-start" events={FOCUS_TOO}>
    <Link {...link} className="top-chip" data-tone={tone}>
      {mark}
      <span className="top-label">{label}</span>
      {children}
    </Link>
  </Tooltip>
);
