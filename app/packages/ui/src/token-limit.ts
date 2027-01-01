export const MILLION = 1_000_000;
const STEP = MILLION / 2;

/** The lowest token limit on offer: the first half million above what the job used, as `cedarloom cap` refuses one at or under it. */
export const lowestLimit = (used: number | null): number => (Math.floor((used ?? 0) / STEP) + 1) * STEP;

/** The token limit of a number typed in millions, or null for none `cedarloom cap` would take: empty, too large, or not above `used`. */
export const tokensOfMillions = (millions: number | string, used: number | null): number | null => {
  const tokens = millions === '' ? Number.NaN : Math.round(Number(millions) * MILLION);
  return tokens > (used ?? 0) && tokens < MILLION * MILLION ? tokens : null;
};
