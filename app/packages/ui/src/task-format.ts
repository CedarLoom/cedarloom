import { language, text } from './message.ts';

const compact = new Intl.NumberFormat(language, { notation: 'compact', maximumFractionDigits: 1 });
const percent = new Intl.NumberFormat(language, { style: 'percent', maximumFractionDigits: 0 });
const decimal = new Intl.NumberFormat(language, { maximumFractionDigits: 1 });
const date = new Intl.DateTimeFormat(language, { dateStyle: 'medium', timeStyle: 'short' });

/** A count or a share in the page's language, or "none" for a measure the records hold no data for. */
export const tokensText = (tokens: number | null): string =>
  tokens === null ? text('ui.tasks.none') : compact.format(tokens);
export const percentText = (share: number | null): string =>
  share === null ? text('ui.tasks.none') : percent.format(share);
export const numberText = (value: number | null): string =>
  value === null ? text('ui.tasks.none') : decimal.format(value);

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
