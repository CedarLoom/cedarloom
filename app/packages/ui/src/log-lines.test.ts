import { LogRead } from '@cedarloom/core';
import { describe, expect, it } from 'vitest';
import recorded from './fixtures/log-lines.json' with { type: 'json' };
import { foldedLines, hourlyCounts, latestLines, searched } from './log-lines.ts';

// The warning and error lines of 2026-12-14 from 11:05 to 14:20 UTC, oldest first.
const { lines } = LogRead.parse(recorded);

// A row as its time, level, reference, count and its text up to the first colon.
const shown = (rows: ReturnType<typeof foldedLines>) =>
  rows.map(({ line: { time, level, ref, text }, count }) => [time, level, ref, count, text.split(':')[0]]);

// The newest four rows, of 14:20 back to 14:05.
const NEWEST = [
  ['2026-12-14T14:20:30.849Z', 'error', 'acme/notes#7', 1, 'acme/notes#7'],
  ['2026-12-14T14:16:16.422Z', 'warn', null, 2, 'machine check'],
  ['2026-12-14T14:05:13.470Z', 'warn', 'acme/site', 3, 'acme/site secret-scanning alerts'],
  ['2026-12-14T14:05:13.050Z', 'warn', 'acme/site', 3, 'acme/site code-scanning alerts'],
];

describe('logs view', () => {
  it('logs view rows: newest first, each repeat of a level, reference and text folded into the row of its newest', () => {
    expect(shown(foldedLines(lines))).toEqual([
      ...NEWEST,
      ['2026-12-14T13:40:05.224Z', 'warn', 'acme/notes', 1, 'acme/notes'],
      ['2026-12-14T13:31:29.822Z', 'error', 'acme/app#12', 1, 'acme/app#12'],
      ['2026-12-14T13:02:11.435Z', 'error', null, 1, 'started'],
      ['2026-12-14T11:22:41.310Z', 'error', 'acme/app#14', 2, 'acme/app#14'],
    ]);
  });

  it('logs view search keeps the lines whose reference or text holds it, whatever its case', () => {
    expect(shown(foldedLines(searched(lines, ' ACME/NOTES ')))).toEqual([
      ['2026-12-14T14:20:30.849Z', 'error', 'acme/notes#7', 1, 'acme/notes#7'],
      ['2026-12-14T13:40:05.224Z', 'warn', 'acme/notes', 1, 'acme/notes'],
    ]);
    expect(searched(lines, '  ')).toHaveLength(14);
  });

  it('logs view hourly counts: each level per UTC hour, an hour without lines at 0, most severe level first', () => {
    expect(hourlyCounts(lines)).toEqual({
      hours: ['2026-12-14 11:00', '2026-12-14 12:00', '2026-12-14 13:00', '2026-12-14 14:00'],
      levels: [
        { level: 'error', counts: [2, 0, 2, 1] },
        { level: 'warn', counts: [3, 0, 3, 3] },
      ],
    });
    expect(hourlyCounts([])).toEqual({ hours: [], levels: [] });
  });
});

it('home log lines: the newest four rows of the warnings and errors, repeats folded', () => {
  expect(shown(latestLines(lines))).toEqual(NEWEST);
});
