import { VisuallyHidden } from '@mantine/core';
import { createContext, type ReactNode, use, useEffect, useState } from 'react';
import { language } from './message.ts';
import { timeText } from './task-format.ts';

const relative = new Intl.RelativeTimeFormat(language, { numeric: 'auto' });

/** How long before `now` `at` was: now below 45 seconds, then minutes below an hour, hours below a day, else days. */
export const relativeText = (at: number, now: number): string => {
  const ms = at - now;
  if (Math.abs(ms) < 45_000) return relative.format(0, 'second');
  const minutes = Math.round(ms / 60_000);
  if (Math.abs(minutes) < 60) return relative.format(minutes, 'minute');
  const hours = Math.round(minutes / 60);
  if (Math.abs(hours) < 24) return relative.format(hours, 'hour');
  return relative.format(Math.round(hours / 24), 'day');
};

const Now = createContext<number | null>(null);

/** The time `now` reads, again every minute, for each `When` inside it. */
export const Clock = ({ now, children }: { now: () => number; children: ReactNode }): ReactNode => {
  const [time, setTime] = useState(now);
  useEffect(() => {
    const timer = setInterval(() => setTime(now()), 60_000);
    return () => clearInterval(timer);
  }, [now]);
  return <Now value={time}>{children}</Now>;
};

/** The time the Clock around it read last, up to a minute ago. */
export const useNow = (): number => {
  const now = use(Now);
  if (now === null) throw new Error('A time shows only inside a Clock.');
  return now;
};

/** A time as how long ago it was, with the time itself on hover and for screen readers; one that does not parse shows as itself. */
export const When = ({ time }: { time: string }): ReactNode => {
  // The clock reads up to a minute late, so a time after its last reading shows as now.
  const now = useNow();
  const at = Date.parse(time);
  if (Number.isNaN(at)) return time;
  const absolute = timeText(time);
  return (
    <time dateTime={time} title={absolute}>
      {relativeText(Math.min(at, now), now)}
      <VisuallyHidden>{` (${absolute})`}</VisuallyHidden>
    </time>
  );
};
