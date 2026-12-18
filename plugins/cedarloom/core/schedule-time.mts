// Schedule times: the `at` of a schedule trigger and of a scheduled run, the order a project config may only narrow them in, and when
// a schedule trigger is next due, in an IANA time zone or the watcher machine's local time.

const WEEK = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];

// A scheduled run's time: a weekday (Mon 04:00), every 2 weeks on a weekday (2w Tue 04:00) or a day of the month from 1 to 28 (1st 04:00).
export const AT = /^(?:(2w )?(Mon|Tue|Wed|Thu|Fri|Sat|Sun)|(1st|2nd|3rd|[4-9]th|1\dth|20th|21st|22nd|23rd|2[4-8]th)) ([01]\d|2[0-3]):([0-5]\d)$/;
export const AT_RULE = 'must be a weekday and time as "Mon 04:00", every 2 weeks as "2w Tue 04:00", or a day of the month from 1st to 28th as "1st 04:00", time 00:00 to 23:59';
// A schedule trigger's time: AT's forms, every N hours from midnight (every 4h, N dividing 24), every day (daily 04:00) or every
// weekday, Monday to Friday (weekdays 09:00).
export const SCHEDULE_AT = /^(?:every (?:[1-46]|8|12|24)h|(?:daily|weekdays|(?:2w )?(?:Mon|Tue|Wed|Thu|Fri|Sat|Sun)|1st|2nd|3rd|[4-9]th|1\dth|20th|21st|22nd|23rd|2[4-8]th) (?:[01]\d|2[0-3]):[0-5]\d)$/;
export const SCHEDULE_AT_RULE = 'must be every N hours from midnight as "every 4h" (1, 2, 3, 4, 6, 8, 12 or 24), every day as "daily 04:00", Monday to Friday as "weekdays 09:00", a weekday as "Mon 04:00", every 2 weeks as "2w Tue 04:00", or a day of the month from 1st to 28th as "1st 04:00", time 00:00 to 23:59';

// The forms from the most to the least frequent: what a project config may only move along.
const KINDS = ['hours', 'daily', 'weekdays', 'weekly', 'biweekly', 'monthly'] as const;
type Kind = (typeof KINDS)[number];
// A checked time: its form, its place in its period in minutes (Monday or the 1st first; every N hours: N), and its weekday or date.
type Placed = { kind: Kind; place: number; time: number; day: number };

function placed(at: string): Placed {
  const parts = at.split(' ');
  const head = parts[0] ?? '';
  if (head === 'every') { const every = parseInt(parts[1] ?? '', 10); return { kind: 'hours', place: every, time: 0, day: every }; }
  const [hours = 0, minutes = 0] = (parts.at(-1) ?? '').split(':').map(Number);
  const time = hours * 60 + minutes;
  if (head === 'daily' || head === 'weekdays') return { kind: head, place: time, time, day: 0 };
  if (head !== '2w' && /^\d/.test(head)) { const date = parseInt(head, 10); return { kind: 'monthly', place: date * 1440 + time, time, day: date }; }
  const day = WEEK.indexOf(parts.at(-2) ?? '');
  return { kind: head === '2w' ? 'biweekly' : 'weekly', place: day * 1440 + time, time, day };
}

// Whether time at comes more often than, or earlier in the period than, time than: what a project config may not name.
export function sooner(at: string, than: string): boolean {
  const a = placed(at), b = placed(than);
  return KINDS.indexOf(a.kind) < KINDS.indexOf(b.kind) || (a.kind === b.kind && a.place < b.place);
}

// An IANA time zone name the runtime knows, as Europe/Berlin or UTC.
export function isTimezone(name: unknown): name is string {
  if (typeof name !== 'string' || !/^[A-Za-z][A-Za-z0-9_+\-/]{0,63}$/.test(name)) return false;
  try { return new Intl.DateTimeFormat('en-US', { timeZone: name }).resolvedOptions().timeZone !== ''; } catch { return false; }
}

// The wall clock at instant t in zone, or in the machine's local time without one.
const FORMATS = new Map<string, Intl.DateTimeFormat>();
export function wallClock(t: number, zone?: string): { y: number; mo: number; d: number; h: number; mi: number } {
  let format = FORMATS.get(zone ?? '');
  if (!format) FORMATS.set(zone ?? '', (format = new Intl.DateTimeFormat('en-US', { timeZone: zone, hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric' })));
  const p = Object.fromEntries(format.formatToParts(t).map((x) => [x.type, Number(x.value)]));
  return { y: p['year'] ?? 0, mo: (p['month'] ?? 1) - 1, d: p['day'] ?? 1, h: p['hour'] ?? 0, mi: p['minute'] ?? 0 };
}

// The instant the wall clock in zone shows minutes after midnight of day y-mo-d. A time a daylight saving change skips comes as the
// time it moves to (02:30 as 03:30), and one it repeats as its second occurrence. The offsets a day either side bracket any change.
function instant(y: number, mo: number, d: number, minutes: number, zone?: string): number {
  const target = Date.UTC(y, mo, d, 0, minutes);
  const offset = (t: number) => { const w = wallClock(t, zone); return Date.UTC(w.y, w.mo, w.d, w.h, w.mi) - Math.floor(t / 60_000) * 60_000; };
  const before = target - offset(target - 86_400_000), after = target - offset(target + 86_400_000);
  const shown = [before, after].filter((t) => offset(t) === target - t);
  return shown.length ? Math.max(...shown) : before;
}

const WEEK_MS = 7 * 86_400_000;
// The minutes after midnight of day y-mo-d (weekday from 0, Monday) that time a falls on. Every 2 weeks: the weeks since the Monday of
// 5 January 1970 that are even.
function times(a: Placed, y: number, mo: number, d: number, weekday: number): number[] {
  switch (a.kind) {
    case 'hours': return Array.from({ length: Math.ceil(24 / a.day) }, (_, i) => i * a.day * 60);
    case 'daily': return [a.time];
    case 'weekdays': return weekday < 5 ? [a.time] : [];
    case 'weekly': return weekday === a.day ? [a.time] : [];
    case 'biweekly': return weekday === a.day && Math.floor((Date.UTC(y, mo, d) - Date.UTC(1970, 0, 5)) / WEEK_MS) % 2 === 0 ? [a.time] : [];
    case 'monthly': return d === a.day ? [a.time] : [];
  }
}

// The first instant after after at which schedule time at (SCHEDULE_AT, checked) comes, by the wall clock in zone, else local time.
export function nextDue(at: string, zone: string | undefined, after: number): number {
  const a = placed(at), start = wallClock(after, zone);
  // A monthly time comes within 31 days, every 2 weeks within 14; 62 days leave room for both.
  // From the day before after's: a change at 23:00 moves that day's 23:30 into the next day. A skipped time moves past the times
  // the change skips with it, so the earliest of the first day with one and the day after wins.
  let first = Number.POSITIVE_INFINITY, last = 62;
  for (let k = -1; k <= last; k++) {
    const day = new Date(Date.UTC(start.y, start.mo, start.d + k));
    const y = day.getUTCFullYear(), mo = day.getUTCMonth(), d = day.getUTCDate();
    for (const minutes of times(a, y, mo, d, (day.getUTCDay() + 6) % 7)) {
      const t = instant(y, mo, d, minutes, zone);
      if (t > after && t < first) first = t;
    }
    if (first !== Number.POSITIVE_INFINITY) last = Math.min(last, k + 1);
  }
  if (first === Number.POSITIVE_INFINITY) throw new Error(`no time for ${at} within 62 days of ${new Date(after).toISOString()}`);
  return first;
}
