import { language, text } from './message.ts';

const compact = new Intl.NumberFormat(language, { notation: 'compact', maximumFractionDigits: 1 });
const percent = new Intl.NumberFormat(language, { style: 'percent', maximumFractionDigits: 0 });
const decimal = new Intl.NumberFormat(language, { maximumFractionDigits: 1 });
const dollars = new Intl.NumberFormat(language, { style: 'currency', currency: 'USD' });
const date = new Intl.DateTimeFormat(language, { dateStyle: 'medium', timeStyle: 'short' });
const clock = new Intl.DateTimeFormat(language, { timeStyle: 'short' });
const dayClock = new Intl.DateTimeFormat(language, { weekday: 'short', hour: 'numeric', minute: '2-digit' });
export const HOUR_MS = 3_600_000;
export const DAY_MS = 24 * HOUR_MS;

// A day, or an hour of one, of the records is UTC and written so, so no time zone moves it.
const utc = (options: Intl.DateTimeFormatOptions): Intl.DateTimeFormat =>
  new Intl.DateTimeFormat(language, { ...options, timeZone: 'UTC' });
const HOUR = { hour: 'numeric', minute: '2-digit' } as const;
const SHORT = { month: 'short', day: 'numeric' } as const;
const days = { day: utc({ dateStyle: 'medium' }), hour: utc({ dateStyle: 'medium', timeStyle: 'short' }) };
const shortDays = { day: utc(SHORT), hour: utc({ ...SHORT, ...HOUR }) };
const writtenBy = ({ day, hour }: typeof days, value: string): string => {
  const [on = '', time] = value.split(' ');
  const at = Date.parse(time === undefined ? on : `${on}T${time}Z`);
  return Number.isNaN(at) ? value : (time === undefined ? day : hour).format(at);
};

/** A day as `2026-12-07`, or an hour as `2026-12-07 09:00`, in the page's language. */
export const dayText = (value: string): string => writtenBy(days, value);

/** The same without its year, for an axis. */
export const shortDayText = (value: string): string => writtenBy(shortDays, value);

/** A count or a share in the page's language, or "none" for a measure the records hold no data for. */
export const tokensText = (tokens: number | null): string =>
  tokens === null ? text('ui.tasks.none') : compact.format(tokens);
export const percentText = (share: number | null): string =>
  share === null ? text('ui.tasks.none') : percent.format(share);
export const numberText = (value: number | null): string =>
  value === null ? text('ui.tasks.none') : decimal.format(value);

/** A cost in US dollars, or "none" without a price; one that would round to zero reads as under a cent. */
export const costText = (usd: number | null): string => {
  if (usd === null) return text('ui.tasks.none');
  return usd > 0 && usd < 0.01
    ? text('ui.cost-groups.under-cent', { cent: dollars.format(0.01) })
    : dollars.format(usd);
};

/** The dollars of a sum's parts: a part nobody knows is named, never counted as zero. */
export const costSumText = (parts: readonly (number | null)[]): string => {
  const known = parts.filter((part) => part !== null);
  if (parts.length === 0) return text('ui.tasks.none');
  if (known.length === 0) return text('ui.tasks.cost', { kind: 'unknown', known: '' });
  const usd = costText(known.reduce((sum, part) => sum + part, 0));
  return known.length === parts.length ? usd : text('ui.tasks.cost', { kind: 'partial', known: usd });
};

/** A time span in minutes below an hour, else in hours. */
export const durationText = (ms: number | null): string => {
  if (ms === null) return text('ui.tasks.none');
  const minutes = ms / 60_000;
  return Math.round(minutes) < 60
    ? text('ui.tasks.duration', { unit: 'minutes', amount: decimal.format(Math.round(minutes)) })
    : text('ui.tasks.duration', { unit: 'hours', amount: decimal.format(minutes / 60) });
};

/** A time in the page's language and the browser's time zone. */
export const timeText = (time: string): string => date.format(Date.parse(time));

/** A time as its clock time within the day after `now`, else with its weekday; `now` in milliseconds. */
export const clockText = (time: string, now: number): string => {
  const at = Date.parse(time);
  return (at - now < DAY_MS ? clock : dayClock).format(at);
};
