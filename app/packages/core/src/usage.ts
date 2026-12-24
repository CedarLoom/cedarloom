import type { AccountsReport, UsageReading } from './capacity.ts';

const DAY_MS = 24 * 60 * 60 * 1000;

/** Which share of a window the app shows: the part used, or the part left. */
export type UsageShows = 'used' | 'left';

/** A used percent as `shows` gives it, rounded to `digits` decimals; the part left is never below 0. */
export const shownPct = (used: number, shows: UsageShows, digits = 0): number => {
  const unit = 10 ** digits;
  const rounded = Math.round(used * unit);
  return (shows === 'left' ? Math.max(0, 100 * unit - rounded) : rounded) / unit;
};

/** An account's use of a window against its usage line, in percent; near once it is within the near points of the line. */
export interface UsageMeter {
  pct: number;
  line: number;
  resetsAt: string | null;
  near: boolean;
}

/** A usage window by its length: `fiveHour`, `sevenDay`, or its length as text, such as `30d`. */
export interface WindowUse extends UsageMeter {
  window: string;
  /** Whether it is shorter than a day, which the 5-hour line holds; the weekly line holds the others. */
  short: boolean;
}

/**
 * An account of an agent, by its number, with its windows against their lines; one of a model group's quota names the
 * group. Without windows it pays per use (`api-key`) or gave no reading, which `status` explains.
 */
export interface AccountUsage {
  agent: string;
  account: number;
  group: string | null;
  disabled: boolean;
  kind: 'subscription' | 'api-key';
  status: string;
  windows: WindowUse[];
}

/**
 * A window's use against its line; near within `nearPoints` of the line or past it. A window whose reset passed by `now`
 * holds no use, as a reading taken before it may be the last one while the watcher is down. `now` in milliseconds.
 */
export const usageMeter = (
  { pct, resetsAt }: { pct: number; resetsAt: string | null },
  line: number,
  nearPoints: number,
  now: number,
): UsageMeter => {
  const reset = resetsAt !== null && Date.parse(resetsAt) <= now;
  const use = reset ? 0 : pct;
  return { pct: use, line, resetsAt: reset ? null : resetsAt, near: use >= line - nearPoints };
};

type Account = AccountsReport['agents'][number]['accounts'][number];
type Windows = Pick<Account, 'fiveHour' | 'sevenDay' | 'others'>;

const DAY_MINUTES = 24 * 60;

const lengthOf = (minutes: number): string => {
  if (minutes % DAY_MINUTES === 0) return `${String(minutes / DAY_MINUTES)}d`;
  return minutes % 60 === 0 ? `${String(minutes / 60)}h` : `${String(minutes)}m`;
};

/** Each window an account or a model has, with the line that holds it. */
export const windowsOf = (
  { fiveHour, sevenDay, others }: Windows,
  lines: Account['lines'],
): { window: string; short: boolean; pct: number; resetsAt: string | null; line: number }[] => [
  ...(fiveHour === null ? [] : [{ ...fiveHour, window: 'fiveHour', short: true, line: lines.fiveHour }]),
  ...(sevenDay === null ? [] : [{ ...sevenDay, window: 'sevenDay', short: false, line: lines.weekly }]),
  ...others.map(({ minutes, pct, resetsAt }) => {
    const short = minutes < DAY_MINUTES;
    return { window: lengthOf(minutes), short, pct, resetsAt, line: short ? lines.fiveHour : lines.weekly };
  }),
];

// An account by its number where its provider numbers them, else by its place, as another id can name a person.
const numberOf = (id: string, index: number): number => (/^\d+$/.test(id) ? Number(id) : index + 1);

// The quotas of an account: its own windows, then those of each model group; its own alone where it has none.
const quotasOf = (account: Account): { group: string | null; windows: Windows }[] => {
  const groups = new Map(
    Object.values(account.models).flatMap((model) => (model.group === null ? [] : [[model.group, model] as const])),
  );
  const own = windowsOf(account, account.lines).length > 0 || groups.size === 0;
  return [
    ...(own ? [{ group: null, windows: account }] : []),
    ...[...groups].map(([group, windows]) => ({ group, windows })),
  ];
};

/**
 * Each account of the agents the user config lists, in the report's order, with its windows against their lines, as
 * `usageMeter` gives them; an account whose models share quotas by group has a row per group.
 */
export const usageMeters = ({ agents }: AccountsReport, nearPoints: number, now: number): AccountUsage[] =>
  agents
    .filter(({ listed }) => listed)
    .flatMap(({ agent, accounts }) =>
      accounts.flatMap((account, index) =>
        quotasOf(account).map(({ group, windows }) => ({
          agent,
          account: numberOf(account.id, index),
          group,
          disabled: account.disabled,
          kind: account.kind,
          status: account.status,
          windows: windowsOf(windows, account.lines).map(({ window, short, line, ...use }) =>
            Object.assign(usageMeter(use, line, nearPoints, now), { window, short }),
          ),
        })),
      ),
    );

/**
 * `past` with each agent's reading of `report` added once, by the time of its newest account, keeping the readings of the 24 hours before each
 * agent's last one, oldest first.
 */
export const usagePast = (past: readonly UsageReading[], { agents }: AccountsReport): UsageReading[] => {
  const known = new Set(past.map(({ agent, at }) => `${agent} ${at}`));
  const added = agents.flatMap(({ agent, accounts }) => {
    const at = accounts
      .flatMap(({ readAt }) => readAt ?? [])
      .toSorted()
      .at(-1);
    return at === undefined || known.has(`${agent} ${at}`)
      ? []
      : [
          {
            agent,
            at,
            fiveHour: accounts.flatMap(({ id, fiveHour }, index) =>
              fiveHour === null ? [] : [{ account: numberOf(id, index), pct: fiveHour.pct }],
            ),
          },
        ];
  });
  const all = [...past, ...added];
  const last = new Map<string, number>();
  for (const { agent, at } of all) last.set(agent, Math.max(last.get(agent) ?? -Infinity, Date.parse(at)));
  return all
    .filter(({ agent, at }) => Date.parse(at) >= (last.get(agent) ?? 0) - DAY_MS)
    .toSorted((a, b) => Date.parse(a.at) - Date.parse(b.at));
};
