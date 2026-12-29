import { type JsonValue, MERGE_CHOICES } from '@cedarloom/core';

// The settings of an order, the strictest value first.
const ORDERS: readonly [RegExp, readonly JsonValue[]][] = [
  [/^autonomy\.level$/, MERGE_CHOICES],
  [/^flow\.gates\.\w+\.recheck$/, ['always', 'blocking', 'never']],
  [/^flow\.gates\.\w+\.(review|fixRounds|spec|securityReview)$/, [true, 3, 2, 1, false, 0]],
  [/^(features\.(guard|rules|away|scores)|branchRules\.\w+)$/, [true, false]],
  [/^sandbox$/, ['srt', 'none']],
];
// The review limits, which a higher number loosens.
const LIMITS = /^flow\.(followUps|recheckShare|growth\.\w+)$/;

/** Whether `own` is riskier than `inherited` for the setting `key`; false for a setting of no order. */
export const isLooser = (key: string, inherited: JsonValue | undefined, own: JsonValue | undefined): boolean => {
  if (inherited === undefined) return false;
  if (LIMITS.test(key)) return Number(own) > Number(inherited);
  const order = ORDERS.find(([pattern]) => pattern.test(key))?.[1];
  if (order === undefined) return false;
  // No own value is in no order, so it is never looser.
  const at = order.indexOf(inherited);
  return at >= 0 && order.indexOf(own ?? null) > at;
};

// The settings another one turns off: the keys, that other setting, and whether its value in force does.
const OFF: readonly [RegExp, (key: string) => string, (value: JsonValue | undefined) => boolean][] = [
  [/^flow\.batch\.(?!enabled$)/, () => 'flow.batch.enabled', (value) => value === false],
  [/^flow\.gates\.\w+\.(fixRounds|recheck)$/, (key) => key.replace(/\w+$/, 'review'), (value) => value === 0],
  [/^kaizen\./, () => 'features.kaizen', (value) => value === false],
  [/^bench\./, () => 'features.bench', (value) => value === false],
  [/^scoring\./, () => 'features.scores', (value) => value === false],
  [/^models\.judge$/, () => 'features.judge', (value) => value === false],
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
