/** The color of the series at `index` among a chart's series; past the palette's six colors they repeat. */
export const chartColor = (index: number): string => `var(--cl-chart-${String((index % 6) + 1)})`;
