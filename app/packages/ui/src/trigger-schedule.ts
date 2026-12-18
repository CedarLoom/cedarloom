// A schedule trigger's `at` as the form's fields: how often it repeats and the time, weekday or day of the month it comes at.

/** How often a schedule repeats, from the most to the least frequent. */
export const REPEATS = ['hours', 'daily', 'weekdays', 'weekly', 'biweekly', 'monthly'] as const;
export type Repeat = (typeof REPEATS)[number];

/** The hour steps that divide a day, as `every Nh` takes them. */
export const HOUR_STEPS = ['1', '2', '3', '4', '6', '8', '12', '24'] as const;
export const WEEKDAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'] as const;
/** The days of the month a monthly schedule takes, 1 to 28 so each month has it. */
export const MONTH_DAYS = Array.from({ length: 28 }, (_, i) => i + 1);

export interface ScheduleParts {
  repeat: Repeat;
  every: string;
  time: string;
  day: string;
  date: number;
}

const DEFAULTS: ScheduleParts = { repeat: 'weekly', every: '4', time: '04:00', day: 'Mon', date: 1 };

/** The ordinal `at` writes a day of the month as: 1st, 2nd, 3rd, 4th ... 21st, 22nd, 23rd, 24th ... 28th. */
export const ordinal = (n: number): string =>
  `${String(n)}${n >= 11 && n <= 13 ? 'th' : (['th', 'st', 'nd', 'rd'][n % 10] ?? 'th')}`;

// Each form of `at`, and the fields it sets.
const FORMS: readonly (readonly [RegExp, (m: RegExpExecArray) => Partial<ScheduleParts>])[] = [
  [/^every (\d+)h$/, (m) => ({ repeat: 'hours', every: m[1] ?? DEFAULTS.every })],
  [/^(daily|weekdays) (\S+)$/, (m) => ({ repeat: m[1] === 'daily' ? 'daily' : 'weekdays', time: m[2] ?? '' })],
  [/^2w (\S+) (\S+)$/, (m) => ({ repeat: 'biweekly', day: m[1] ?? '', time: m[2] ?? '' })],
  [/^(\d+)(?:st|nd|rd|th) (\S+)$/, (m) => ({ repeat: 'monthly', date: Number(m[1]), time: m[2] ?? '' })],
  [/^(Mon|Tue|Wed|Thu|Fri|Sat|Sun) (\S+)$/, (m) => ({ repeat: 'weekly', day: m[1] ?? '', time: m[2] ?? '' })],
];

/** The fields of time `at`; an empty or unknown one gives the defaults, Mondays at 04:00. */
export const scheduleParts = (at: string): ScheduleParts => {
  for (const [form, read] of FORMS) {
    const m = form.exec(at.trim());
    if (m) return { ...DEFAULTS, ...read(m) };
  }
  return DEFAULTS;
};

const WRITE: Record<Repeat, (p: ScheduleParts) => string> = {
  hours: (p) => `every ${p.every}h`,
  daily: (p) => `daily ${p.time}`,
  weekdays: (p) => `weekdays ${p.time}`,
  weekly: (p) => `${p.day} ${p.time}`,
  biweekly: (p) => `2w ${p.day} ${p.time}`,
  monthly: (p) => `${ordinal(p.date)} ${p.time}`,
};

/** Time `at` of the fields. */
export const scheduleAt = (p: ScheduleParts): string => WRITE[p.repeat](p);
