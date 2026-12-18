import type { ReactNode } from 'react';
import { text } from './message.ts';

// cedarloom-icon.svg of @cedarloom/brand; the accent tokens hold the colors of the light and dark logos.
const LINES = [
  [128, 56, 92, 108],
  [128, 56, 164, 108],
  [92, 108, 56, 160],
  [92, 108, 128, 160],
  [164, 108, 128, 160],
  [164, 108, 200, 160],
  [128, 160, 128, 214],
] as const;
const NODES = [
  [128, 56, true],
  [92, 108, false],
  [164, 108, false],
  [56, 160, false],
  [128, 160, false],
  [200, 160, false],
  [128, 214, true],
] as const;

/** The CedarLoom mark in a fixed box at the brand name's height. */
export const BrandMark = (): ReactNode => (
  <svg className="brand-mark" viewBox="0 0 256 256" role="img" aria-label={text('ui.title')}>
    <g stroke="var(--cl-accent)" strokeWidth="9" strokeLinecap="round">
      {LINES.map(([x1, y1, x2, y2]) => (
        <line key={`${String(x1)} ${String(y1)} ${String(x2)} ${String(y2)}`} x1={x1} y1={y1} x2={x2} y2={y2} />
      ))}
    </g>
    {NODES.map(([cx, cy, end]) => (
      <circle
        key={`${String(cx)} ${String(cy)}`}
        cx={cx}
        cy={cy}
        r="15"
        fill={end ? 'var(--cl-accent-node)' : 'var(--cl-accent)'}
      />
    ))}
  </svg>
);
