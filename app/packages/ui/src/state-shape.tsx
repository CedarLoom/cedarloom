import type { ReactNode } from 'react';

// The shapes of the states, as the design draws them; `--cl-page` cuts the lines out of a filled shape.
const PATHS = {
  ready: <circle cx="8" cy="8" r="5.3" fill="none" stroke="currentColor" strokeWidth="1.6" strokeDasharray="2.6 2" />,
  held: <path d="M5.5 3.5v9M10.5 3.5v9" stroke="currentColor" strokeWidth="2.6" />,
  working: <path d="M4.5 2.8v10.4L13 8z" fill="currentColor" />,
  review: (
    <>
      <circle cx="8" cy="8" r="5.3" fill="none" stroke="currentColor" strokeWidth="1.6" />
      <path d="M8 2.7a5.3 5.3 0 0 1 0 10.6z" fill="currentColor" />
    </>
  ),
  needs: <path d="M8 1.2 14.8 8 8 14.8 1.2 8z" fill="currentColor" />,
  stuck: (
    <>
      <path d="M8 1.6 15 14H1z" fill="currentColor" />
      <path d="M8 6v3.6M8 11.3v1" stroke="var(--cl-page)" strokeWidth="1.6" />
    </>
  ),
  merged: (
    <>
      <circle cx="8" cy="8" r="6.3" fill="currentColor" />
      <path d="m5 8.2 2.1 2.1L11 6.2" fill="none" stroke="var(--cl-page)" strokeWidth="1.6" />
    </>
  ),
  failed: (
    <>
      <rect x="2" y="2" width="12" height="12" rx="1.5" fill="currentColor" />
      <path d="m5.3 5.3 5.4 5.4M10.7 5.3l-5.4 5.4" stroke="var(--cl-page)" strokeWidth="1.6" />
    </>
  ),
  ok: <path d="m2.8 8.4 3.4 3.4 7-7.4" fill="none" stroke="currentColor" strokeWidth="1.9" />,
  off: <path d="M3.5 8h9" stroke="currentColor" strokeWidth="2" />,
};

export type Shape = keyof typeof PATHS;

/** The shape of a state, in the text color of what holds it. */
export const StateShape = ({ shape, size = 14 }: { shape: Shape; size?: number }): ReactNode => (
  <svg width={size} height={size} viewBox="0 0 16 16" data-shape={shape} aria-hidden="true">
    {PATHS[shape]}
  </svg>
);
