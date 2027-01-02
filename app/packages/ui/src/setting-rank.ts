import {
  actionRows,
  isComment,
  type JsonValue,
  type Loosened,
  loosenedCells,
  sameSaved,
  type SettingField,
} from '@cedarloom/core';
import { isInEntry } from './setting-rows.ts';
import { isObject } from '@cedarloom/core';

/** What a looser change lets happen, as the question before it names it. */
type Why =
  | 'level'
  | 'answers'
  | 'work'
  | 'others'
  | 'watched'
  | 'trusted'
  | 'bots'
  | 'sensitive'
  | 'held'
  | 'unheld'
  | 'workflows'
  | 'branch'
  | 'resume'
  | 'stacks'
  | 'alerts'
  | 'away'
  | 'findings'
  | 'issues'
  | 'review'
  | 'fixes'
  | 'recheck'
  | 'spec'
  | 'plans'
  | 'security'
  | 'followUps'
  | 'growth'
  | 'checks'
  | 'commands'
  | 'container'
  | 'guard'
  | 'rule'
  | 'tools'
  | 'rules'
  | 'cap'
  | 'usage'
  | 'limit'
  | 'hours'
  | 'spends'
  | 'starts'
  | 'deletes'
  | 'permissions'
  | 'sandbox'
  | 'network'
  | 'token'
  | 'other';

/** A change that lets CedarLoom do more by itself or weakens a protection. */
export interface Loosening {
  why: Why;
  /** Whether critical work is included. */
  critical: boolean;
  /** The answers that get looser, for a change of autonomy. */
  cells?: readonly Loosened[];
}

// Whether a setting is looser with `after` than with `before`; null stands for no value.
type Direction = (before: JsonValue, after: JsonValue) => boolean;

const changes: Direction = (before, after) => !sameSaved(before, after);
const itemsOf = (value: JsonValue): JsonValue[] => (Array.isArray(value) ? value : []);
const entriesOf = (value: JsonValue): Record<string, JsonValue> => (isObject<JsonValue>(value) ? value : {});
const notIn = (others: readonly JsonValue[], items: readonly JsonValue[]): JsonValue[] =>
  items.filter((item) => !others.some((other) => sameSaved(item, other)));
const hasNew = (from: readonly JsonValue[], to: readonly JsonValue[]): boolean => notIn(from, to).length > 0;

// The values from the strictest to the loosest, those of a list alike. One it does not name makes the change looser.
const rankIn = (values: readonly (JsonValue | JsonValue[])[], value: JsonValue): number =>
  values.findIndex((one) => (Array.isArray(one) ? one.includes(value) : one === value));
const order =
  (...values: readonly (JsonValue | JsonValue[])[]): Direction =>
  (before, after) => {
    const rank = rankIn(values, after);
    return changes(before, after) && (rank === -1 || rank > rankIn(values, before));
  };
const SET = order(false, true);
const UNSET = order(true, false);
const higher: Direction = (before, after) => Number(after) > Number(before);
const lower: Direction = (before, after) => Number(after) < Number(before);
const adds: Direction = (before, after) => hasNew(itemsOf(before), itemsOf(after));
const removes: Direction = (before, after) => hasNew(itemsOf(after), itemsOf(before));
// A list of the only things allowed, which allows everything where it is not set.
const only: Direction = (before, after) => before !== null && (after === null || adds(before, after));
// A limit that goes; a higher one is no question.
const lifts: Direction = (before, after) => typeof before === 'number' && typeof after !== 'number';
// A protection of any one value, which another value may not give.
const leaves: Direction = (before, after) => before !== null && changes(before, after);

const DAY = 24 * 60;
const windowOf = (value: JsonValue): { start: number; length: number } | null => {
  if (typeof value !== 'string') return null;
  const [start = 0, end = 0] = value.split('-').map((time) => {
    const [hours, minutes] = time.split(':');
    return Number(hours) * 60 + Number(minutes);
  });
  return { start, length: (end - start + DAY) % DAY };
};
// Hours of the day outside those before; no window is the whole day.
const widens: Direction = (before, after) => {
  const [from, to] = [windowOf(before), windowOf(after)];
  if (from === null) return false;
  return to === null || ((to.start - from.start + DAY) % DAY) + to.length > from.length;
};

// A rule of the branch: off is the loosest, as the host sets it the next, and one of two set by `among`.
const branchRank = (value: JsonValue): number => (value === null ? 1 : Number(value === false) * 2);
const branch =
  (among: Direction): Direction =>
  (before, after) => {
    const [from, to] = [branchRank(before), branchRank(after)];
    return to > from || (from + to === 0 && among(before, after));
  };
const never: Direction = () => false;
// Paths and extensions no commit changes and the longest path and largest file, each no rule where it is not set.
const unlimits: Direction = (before, after) =>
  after === null ? before !== null : before !== null && higher(before, after);
const partOf = (value: JsonValue, key: string): JsonValue => entriesOf(value)[key] ?? null;
const pathLimits: Direction = (before, after) =>
  ['paths', 'extensions'].some((key) => removes(partOf(before, key), partOf(after, key))) ||
  ['maxPathLength', 'maxFileSize'].some((key) => unlimits(partOf(before, key), partOf(after, key)));

const REVIEWED = 'builtin/implement-review';
const PLAIN = 'builtin/implement';
const flowOrder = order(REVIEWED, PLAIN);
const flowsOf = (rules: readonly JsonValue[]): JsonValue[] => rules.map((rule) => partOf(rule, 'template'));
// Rules that pick a flow, of which only one that adds or keeps the review is known to be stricter.
const selects: Direction = (before, after) => {
  const [from, to] = [itemsOf(before), itemsOf(after)];
  if (sameSaved(from, to)) return false;
  if (!flowsOf([...from, ...to]).every((flow) => flow === REVIEWED || flow === PLAIN)) return true;
  const [gone, added] = [notIn(to, from), notIn(from, to)];
  // The same rules in another order may pick another flow.
  if (gone.length + added.length === 0) return true;
  return flowsOf(gone).includes(REVIEWED) || flowsOf(added).includes(PLAIN);
};
// The flow of a batch, one for all or by risk.
const batchFlow: Direction = (before, after) =>
  ['low', 'medium', 'high'].some((risk) => {
    const at = (value: JsonValue): JsonValue => (typeof value === 'string' ? value : (entriesOf(value)[risk] ?? PLAIN));
    return at(before) !== PLAIN && flowOrder(at(before), at(after));
  });

const keysOf = (value: JsonValue): string[] => Object.keys(entriesOf(value)).filter((key) => !isComment(key));
// Watched places: a new one is worked on, and one that goes takes along what it alone set.
const watches: Direction = (before, after) => {
  const [from, to] = [keysOf(before), keysOf(after)];
  return (
    hasNew(from, to) ||
    from.some((key) => !to.includes(key) && keysOf(entriesOf(before)[key] ?? null).some((set) => set !== 'path'))
  );
};
// What a tool does: one the guard checks passes where its entry goes or changes, and any one named as only reading.
const tools: Direction = (before, after) => {
  const [from, to] = [entriesOf(before), entriesOf(after)];
  const reads = (entry: JsonValue | undefined): boolean => entriesOf(entry ?? null)['reads'] === true;
  return [...new Set([...keysOf(before), ...keysOf(after)])].some(
    (name) => !sameSaved(from[name], to[name]) && (reads(to[name]) || (from[name] !== undefined && !reads(from[name]))),
  );
};
const actionOrder = order('refuse', 'ask', 'allow');
// What a guard rule does with a call; without an action it does what it ships with, which this page does not know.
const ruleAction: Direction = (before, after) =>
  after === null ? before !== 'allow' && before !== null : actionOrder(before ?? 'refuse', after);
// A credential a worker gets, or an app that may approve with it.
const approves = (value: JsonValue): boolean => partOf(partOf(value, 'app'), 'approve') === true;
const gives: Direction = (before, after) =>
  after !== null && (before === null || (approves(after) && !approves(before)));

interface Rule {
  why: Why;
  looser: Direction;
  /** Whether the change includes critical work. */
  critical?: (after: JsonValue) => boolean;
  /** Whether the row says that its own value is looser than the inherited one. */
  marked?: boolean;
}
const always = (): boolean => true;
// The risk a gate starts from, which every higher one has too: only without one does critical work lose it.
const startsLater = order('low', 'medium', 'high', 'critical', 'never');
const isNever = (after: JsonValue): boolean => after === 'never';

// What is looser for each setting, by its key without the owners or repos entry it may stand in. The first that fits counts.
const RULES: readonly [RegExp, Rule][] = [
  [/^workMode$/, { why: 'work', looser: order('off', ['maintain', null], 'active'), marked: true }],
  [/^watched$/, { why: 'watched', looser: order(false, [true, null]) }],
  [/^whoseWork$/, { why: 'others', looser: order('mine', 'mine-and-shared', ['all', null]), marked: true }],
  [/^(owners|repos)$/, { why: 'watched', looser: watches }],
  // The path of a clone alone has the watcher work on its repository.
  [/^path$/, { why: 'watched', looser: (before, after) => before === null && after !== null }],
  [/^try$/, { why: 'commands', looser: adds }],
  [/^autonomy\.(actions|levels)$/, { why: 'answers', looser: changes, critical: always }],
  [/^trustedAuthors$/, { why: 'trusted', looser: adds }],
  [/^reviewBots\.logins$/, { why: 'bots', looser: adds }],
  [/^sensitivePaths$/, { why: 'sensitive', looser: removes, critical: always }],
  [/^ownerPaths\.\w+\.block$/, { why: 'held', looser: removes }],
  [/^ownerPaths\.\w+\.allow$/, { why: 'unheld', looser: adds }],
  [/^dispatchWorkflows$/, { why: 'workflows', looser: adds }],
  [/^branchRules\.approvals$/, { why: 'branch', looser: branch(lower), marked: true }],
  [/^branchRules\.mergeMethods$/, { why: 'branch', looser: branch(adds), marked: true }],
  [/^branchRules\.pathLimits$/, { why: 'branch', looser: branch(pathLimits), marked: true }],
  [/^branchRules\.pathLimits\.(paths|extensions)$/, { why: 'branch', looser: removes }],
  [/^branchRules\.pathLimits\.max\w+$/, { why: 'branch', looser: unlimits }],
  [/^branchRules\.(requiredChecks|\w+Pattern)$/, { why: 'branch', looser: branch(removes), marked: true }],
  [/^branchRules\.\w+$/, { why: 'branch', looser: branch(never), marked: true }],
  [/^resumeOnReply$/, { why: 'resume', looser: SET, marked: true }],
  [/^stacks$/, { why: 'stacks', looser: SET, marked: true }],
  [/^alerts\.enabled$/, { why: 'alerts', looser: SET, marked: true }],
  [/^mode$/, { why: 'away', looser: order('here', 'away'), marked: true }],
  [/^reviewFindings$/, { why: 'findings', looser: order('summary', null, 'full'), marked: true }],
  [/^monitor\.issues$/, { why: 'issues', looser: SET, marked: true }],
  [/^flow\.default$/, { why: 'review', looser: flowOrder, critical: always, marked: true }],
  [
    /^flow\.reviews$/,
    {
      why: 'review',
      looser: order('low', 'medium', 'high', 'critical', 'never'),
      critical: (after) => after === 'never',
    },
  ],
  [/^flow\.select$/, { why: 'review', looser: selects, critical: always }],
  [/^flow\.batch\.flow$/, { why: 'review', looser: batchFlow }],
  [/^flow\.gates\.review$/, { why: 'review', looser: startsLater, critical: isNever, marked: true }],
  [/^flow\.gates\.recheck\.from$/, { why: 'recheck', looser: startsLater, critical: isNever, marked: true }],
  [/^flow\.gates\.recheck\.below$/, { why: 'recheck', looser: order('blocking', 'never'), marked: true }],
  [/^flow\.gates\.spec$/, { why: 'spec', looser: startsLater, critical: isNever, marked: true }],
  [/^autonomy\.approvePlans$/, { why: 'plans', looser: startsLater, critical: isNever, marked: true }],
  [/^flow\.gates\.securityReview$/, { why: 'security', looser: startsLater, critical: isNever, marked: true }],
  [/^flow\.gates\.criticalFixRounds$/, { why: 'fixes', looser: lower, critical: always, marked: true }],
  [/^flow\.followUps$/, { why: 'followUps', looser: higher, marked: true }],
  [/^flow\.recheckShare$/, { why: 'recheck', looser: higher, marked: true }],
  [/^flow\.growth\.\w+$/, { why: 'growth', looser: higher, marked: true }],
  [/^flow\.points\.followUp\.(redCiFix|conflictFix|conflict\.steps)$/, { why: 'commands', looser: adds }],
  [/^flow\.points\.followUp\.conflict\.gate\.container$/, { why: 'container', looser: leaves }],
  [/^flow\.points\./, { why: 'checks', looser: removes }],
  [/^flow\.triggers\.[^.]+\.enabled$/, { why: 'starts', looser: SET }],
  [/^flow\.triggers$/, { why: 'starts', looser: changes }],
  [/^features\.guard$/, { why: 'guard', looser: UNSET, critical: always, marked: true }],
  [/^guard\.rules$/, { why: 'rule', looser: changes, critical: always }],
  [
    /^guard\.rules\.[^.]+\.enabled$/,
    { why: 'rule', looser: order([true, null], false), critical: always, marked: true },
  ],
  [/^guard\.rules\.[^.]+\.action$/, { why: 'rule', looser: ruleAction, critical: always }],
  [/^guard\.tools$/, { why: 'tools', looser: tools }],
  [/^guard\.tools\..+\.reads$/, { why: 'tools', looser: SET }],
  [/^guard\.tools\./, { why: 'tools', looser: changes }],
  [/^features\.rules$/, { why: 'rules', looser: UNSET, marked: true }],
  [/^features\.(judge|kaizen)$/, { why: 'spends', looser: SET }],
  [/^kaizen\.auto\.tokensPerWeek$/, { why: 'spends', looser: (before, after) => before === null && after !== null }],
  [/^kaizen\.auto\.actions$/, { why: 'spends', looser: adds }],
  [/^kaizen\.auto\.repos$/, { why: 'spends', looser: only }],
  [/^kaizen\.auto\.hours$/, { why: 'hours', looser: widens }],
  [/^mergeHours$/, { why: 'hours', looser: widens }],
  [/^maxTokensPerWeek$/, { why: 'limit', looser: lifts }],
  [/^caps\.(tokens|outputTokens|minutes|progress)$/, { why: 'cap', looser: UNSET, marked: true }],
  [/^usage\.enabled$/, { why: 'usage', looser: order('auto', false), marked: true }],
  [/^(daysKept|watch\.logDays|bench\.retainTrials)$/, { why: 'deletes', looser: lower }],
  [
    /^workerPermissionMode$/,
    {
      why: 'permissions',
      looser: order('dontAsk', 'default', 'acceptEdits', 'auto', 'bypassPermissions'),
      critical: (after) => after === 'bypassPermissions',
      marked: true,
    },
  ],
  [
    /^sandbox$/,
    {
      why: 'sandbox',
      looser: order(['podman', 'docker'], 'srt', 'none'),
      critical: (after) => after === 'none',
      marked: true,
    },
  ],
  [/^sandboxDomains$/, { why: 'network', looser: only }],
  [/^sandboxNetwork$/, { why: 'network', looser: (before, after) => before === 'none' && after !== 'none' }],
  [/^sandboxRuntime$/, { why: 'container', looser: leaves }],
  [/^workers\./, { why: 'token', looser: gives }],
  [/^hooks\.sources/, { why: 'other', looser: changes }],
  [/^chat\./, { why: 'other', looser: changes }],
];

// The settings no value of which is looser than another: what they change is seen and taken back.
const NEUTRAL =
  /^(models|grades|accounts|providers|labels|notify|memory|cpu|load|containers|app|limits|scoring|usage\.lines)\.|^(monitor\.(folder|scripts|mishaps|context|otel)|rules\.extra|kaizen\.unusedFenceDays|reviewSpecs|decisions\.target|bench\.(suites|k|maxTokens|regression)|flow\.gates\.fixRounds|flow\.reviewCommand|guard\.rules\.[^.]+\.reason|flow\.triggers\.[^.]+\.waitHours|flow\.batch\.(enabled|issues|softFiles|hardFiles)|gate\.minutes|agents|generated|pluginAgent|caps\.waits|maxWorkers|maxOpenPullRequests|maxNeedsOwner|session|terminalCommand|worktreesBesideClone|sessionHours|priority|areas|watch\.(cleanupTime|logLevel)|containerEngine|hooks\.port|modelServers|extensions|features\.(away|alerts|scores|bench|monitor|schedules|cswap|ponytail))$/;

// The key of a setting without the owners or repos entry it stands in, as an owner or a repository may have dots in its name.
const plainKey = (path: readonly string[]): string => (isInEntry(path) ? path.slice(2) : path).join('.');

// Any change of a setting that is not known counts as looser.
const UNKNOWN: Rule = { why: 'other', looser: changes };
const ruleOf = (key: string): Rule | undefined => RULES.find(([pattern]) => pattern.test(key))?.[1];

/** Whether the setting at `path` says which of its values are looser, or that none is. */
export const isRated = (path: readonly string[]): boolean => {
  const key = plainKey(path);
  return key === 'autonomy.level' || ruleOf(key) !== undefined || NEUTRAL.test(key);
};

/** What the answers of `after` let happen that those of `before` do not; null for nothing. */
export const looserAnswers = (
  why: 'level' | 'answers',
  ...[before, after]: Parameters<typeof loosenedCells>
): Loosening | null => {
  const cells = loosenedCells(before, after);
  return cells.length === 0 ? null : { why, critical: cells.some(({ risk }) => risk === 'critical'), cells };
};

/** What a setting's row warns of: what its section affects, nothing where no value of it is looser than another. */
export const warningsOf = ({ path, effects }: Pick<SettingField, 'path' | 'effects'>): SettingField['effects'] => {
  const key = plainKey(path);
  return ruleOf(key) === undefined && NEUTRAL.test(key) ? [] : effects;
};

const ruleFor = (path: readonly string[], effects: SettingField['effects']) => {
  const key = plainKey(path);
  const isHarmless = NEUTRAL.test(key) || (effects.length === 0 && !isInEntry(path));
  return ruleOf(key) ?? (isHarmless ? undefined : UNKNOWN);
};

const answersAt = (level: JsonValue, levels: JsonValue) => actionRows({ autonomy: { level, levels } });

/**
 * What a change of the setting at `path` from `before` to `after` loosens, null for a stricter one and for a setting without a
 * direction. `levels` are the user's own levels of autonomy. A setting it does not know, whose section affects security or
 * merging or which stands in an owners or repos entry, counts as looser with any change.
 */
export const loosening = (
  { path, effects }: Pick<SettingField, 'path' | 'effects'>,
  before: JsonValue,
  after: JsonValue,
  levels: JsonValue = {},
): Loosening | null => {
  const key = plainKey(path);
  if (sameSaved(before, after)) return null;
  // Without a level anywhere every action asks.
  if (key === 'autonomy.level')
    return looserAnswers('level', answersAt(before ?? 'none', levels), answersAt(after ?? 'none', levels));
  const rule = ruleFor(path, effects);
  if (rule === undefined || !rule.looser(before, after)) return null;
  return { why: rule.why, critical: rule.critical?.(after) === true };
};

/** Whether the row of the setting at `path` says that its `own` value is looser than the `inherited` one. */
export const isLooser = (
  path: readonly string[],
  inherited: JsonValue | undefined,
  own: JsonValue | undefined,
  levels?: JsonValue,
): boolean => {
  const key = plainKey(path);
  const isMarked = key === 'autonomy.level' || ruleOf(key)?.marked === true;
  if (!isMarked || inherited === undefined || own === undefined) return false;
  return loosening({ path: [...path], effects: [] }, inherited, own, levels) !== null;
};

// The settings another one turns off: the keys, that other setting, and whether its value in force does.
const OFF: readonly [RegExp, (key: string) => string, (value: JsonValue | undefined) => boolean][] = [
  [/^flow\.batch\.(?!enabled$)/, () => 'flow.batch.enabled', (value) => value === false],
  [/^bench\./, () => 'features.bench', (value) => value === false],
  [/^(scoring\.|models\.judge$)/, () => 'features.judge', (value) => value === false],
  [/^sandboxDomains$/, () => 'sandbox', (value) => value !== undefined && value !== 'srt'],
  [
    /^sandbox(Network|Runtime)$/,
    () => 'sandbox',
    (value) => value !== undefined && value !== 'podman' && value !== 'docker',
  ],
];

/** The setting that turns `key` off by what `held` gives of it, null while `key` has its effect. */
export const turnedOffBy = (key: string, held: (key: string) => JsonValue | undefined): string | null => {
  for (const [keys, controller, isOff] of OFF) {
    if (!keys.test(key)) continue;
    const other = controller(key);
    if (isOff(held(other))) return other;
  }
  return null;
};
