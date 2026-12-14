import './cap-bar.css';
import type { ReactNode } from 'react';

/** A count against its cap as a meter, filled up to the cap: `label` names it, `value` says the count and cap in words. */
export const CapBar = ({
  used,
  cap,
  label,
  value,
}: {
  used: number;
  cap: number;
  label: string;
  value: string;
}): ReactNode => (
  <div
    className="cap-bar"
    role="meter"
    aria-label={label}
    aria-valuemin={0}
    aria-valuemax={cap}
    aria-valuenow={Math.min(used, cap)}
    aria-valuetext={value}
    data-full={used >= cap}
  >
    <div className="cap-bar-fill" style={{ width: `${String(cap > 0 ? Math.min(used / cap, 1) * 100 : 100)}%` }} />
  </div>
);
