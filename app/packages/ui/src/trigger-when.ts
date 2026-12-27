import { language, text } from './message.ts';
import type { TriggerRow } from './trigger-draft.ts';

// 2026-01-05 is a Monday.
const DAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
const dayName = (day: string): string =>
  new Intl.DateTimeFormat(language, { weekday: 'long', timeZone: 'UTC' }).format(
    Date.UTC(2026, 0, 5 + DAYS.indexOf(day)),
  );

// The words of a schedule time, one of the forms of SCHEDULE_AT.
const scheduleText = (at: string): string => {
  const parts = at.split(' ');
  const time = parts.at(-1) ?? '';
  const [head = '', second = ''] = parts;
  if (head === 'every') return text('ui.triggers.when.hours', { hours: Number.parseInt(second, 10) });
  if (head === 'daily' || head === 'weekdays') return text('ui.triggers.when.time', { every: head, time });
  const day = parts.at(-2) ?? '';
  if (!DAYS.includes(day)) return text('ui.triggers.when.month', { date: Number.parseInt(head, 10), time });
  return text('ui.triggers.when.week', { weeks: head === '2w' ? 2 : 1, day: dayName(day), time });
};

/** When a trigger starts, in words. */
export const whenText = ({ trigger, at, count }: Pick<TriggerRow, 'trigger' | 'at' | 'count'>): string => {
  if (trigger === 'merges') return text('ui.triggers.when.merges', { count: count ?? 0 });
  if (trigger === 'schedule' && at !== null) return scheduleText(at);
  return text('ui.triggers.when.event', { event: trigger.replaceAll('.', '_').replaceAll('-', '_') });
};
