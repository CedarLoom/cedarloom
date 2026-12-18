// The round steps of an axis, per power of ten.
const STEPS = [1, 2, 2.5, 5, 10];

/**
 * The values of an axis from 0 to `top`: 3 to 5 ticks a round step apart (1, 2, 2.5 or 5 times a power of ten), the last
 * at or above `top`; whole steps only when `whole`, for counts. A top of 0 or less reads as 1.
 */
export const ticks = (top: number, whole = false): number[] => {
  const reach = top > 0 ? top : 1;
  const power = Math.max(whole ? 1 : 0, 10 ** Math.floor(Math.log10(reach / 4)));
  const step =
    STEPS.map((factor) => factor * power).find(
      (candidate) => (!whole || Number.isInteger(candidate)) && Math.ceil(reach / candidate - 1e-9) <= 4,
    ) ?? 10 * power;
  const count = Math.max(2, Math.ceil(reach / step - 1e-9));
  return Array.from({ length: count + 1 }, (_, index) => Number((index * step).toPrecision(12)));
};
