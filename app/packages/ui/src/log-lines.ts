import { LogQuery } from '@cedarloom/core';
import type { components } from './openapi.d.ts';
import { HOUR_MS } from './task-format.ts';

/** A line of the watcher's log. */
export type LogLine = components['schemas']['LogRead']['lines'][number];
export type LogLevel = LogLine['level'];

/** A line and its repeats in one row: the newest of them, and how many there are. */
export interface Folded {
  key: string;
  line: LogLine;
  count: number;
}

/** The lines that hold `search` in their reference or text, whatever its case; an empty search keeps every line. */
export const searched = (lines: readonly LogLine[], search: string): readonly LogLine[] => {
  const needle = search.trim().toLowerCase();
  return needle === '' ? lines : lines.filter(({ ref, text }) => `${ref ?? ''} ${text}`.toLowerCase().includes(needle));
};

/** The lines, oldest first, as rows newest first: the lines of one level, reference and text fold into the row of the newest. */
const foldedLines = (lines: readonly LogLine[]): Folded[] => {
  const rows = new Map<string, Folded>();
  for (const line of lines) {
    const key = JSON.stringify([line.level, line.ref, line.text]);
    rows.set(key, { key, line, count: (rows.get(key)?.count ?? 0) + 1 });
  }
  return [...rows.values()].toSorted((a, b) => b.line.time.localeCompare(a.line.time));
};

/** The lines, oldest first, as rows newest first: equal lines in a row (level, reference and text) count up in one row, at the time of the newest. */
export const countedLines = (lines: readonly LogLine[]): Folded[] => {
  const rows: Folded[] = [];
  let before = '';
  for (const line of lines) {
    const same = JSON.stringify([line.level, line.ref, line.text]);
    const count = same === before ? (rows.pop()?.count ?? 0) + 1 : 1;
    rows.push({ key: `${String(rows.length)} ${same}`, line, count });
    before = same;
  }
  return rows.toReversed();
};

// An hour as the chart names it, in UTC: 2026-12-14 09:00.
const hourText = (hour: number): string => {
  const iso = new Date(hour * HOUR_MS).toISOString();
  return `${iso.slice(0, 10)} ${iso.slice(11, 16)}`;
};

/**
 * The lines per UTC hour from the hour of the first to that of the last, each level's count per hour, for the levels
 * the lines have, most severe first.
 */
export const hourlyCounts = (
  lines: readonly LogLine[],
): { hours: string[]; levels: { level: LogLevel; counts: number[] }[] } => {
  const hourOf = ({ time }: LogLine): number => Math.floor(Date.parse(time) / HOUR_MS);
  const at = lines.map(hourOf);
  if (at.length === 0) return { hours: [], levels: [] };
  const first = Math.min(...at);
  const hours = Array.from({ length: Math.max(...at) - first + 1 }, (_, index) => hourText(first + index));
  const levels = LogQuery.shape.level.options
    .filter((level) => lines.some((line) => line.level === level))
    .map((level) => {
      const counts = hours.map(() => 0);
      lines.forEach((line, index) => {
        const offset = (at[index] ?? first) - first;
        if (line.level === level) counts[offset] = (counts[offset] ?? 0) + 1;
      });
      return { level, counts };
    });
  return { hours, levels };
};

/** Home's rows of the warning and error lines it reads: the newest four, repeats folded. */
export const latestLines = (lines: readonly LogLine[]): Folded[] => foldedLines(lines).slice(0, 4);
