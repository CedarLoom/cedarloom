/** A label of a chart by its middle and baseline. */
export type Label = { x: number; y: number; text: string };

/** How wide a text of a chart is drawn, and the size of its font, both in pixels. */
export type Type = { em: number; widthOf: (text: string) => number };

// The least room between two labels side by side, and the height of a line by the font's size.
const GAP = 4;
const LINE = 1.2;

/**
 * The labels that can be drawn, in the order given: each moved inside `from` to `to`, and left out where it is wider than
 * that or would lie over one of `taken` or an earlier one.
 */
export const fitting = <L extends Label>(
  labels: readonly L[],
  { em, widthOf }: Type,
  [from, to]: readonly [number, number],
  taken: readonly Label[] = [],
): L[] => {
  const kept: L[] = [];
  const over = (one: Label, other: Label): boolean =>
    Math.abs(one.y - other.y) < LINE * em &&
    Math.abs(one.x - other.x) < (widthOf(one.text) + widthOf(other.text)) / 2 + GAP;
  for (const label of labels) {
    const half = widthOf(label.text) / 2;
    if (2 * half > to - from) continue;
    const moved = { ...label, x: Math.min(Math.max(label.x, from + half), to - half) };
    if (![...taken, ...kept].some((other) => over(moved, other))) kept.push(moved);
  }
  return kept;
};
