// Line coverage of the lines a change adds or edits, from vitest's lcov report and a zero-context git diff.
import { execFileSync } from 'node:child_process';
import { readFile } from 'node:fs/promises';

/** Floor for the changed lines in percent, fixed by the handbook's Testing rules. */
const FLOOR = 80;

/** The hit count of each measured line, per file. */
function lineHits(lcov: string): Map<string, Map<number, number>> {
  const hits = new Map<string, Map<number, number>>();
  let lines = new Map<number, number>();
  for (const row of lcov.split(/\r?\n/)) {
    if (row.startsWith('SF:')) hits.set(row.slice(3).replaceAll('\\', '/'), (lines = new Map()));
    const da = /^DA:(\d+),(\d+)/.exec(row);
    if (da) lines.set(Number(da[1]), Number(da[2]));
  }
  if (hits.size === 0) throw new Error('coverage/lcov.info names no file: run pnpm run test first');
  return hits;
}

/** The line numbers each file of a zero-context diff adds or edits. */
function changedLines(diff: string): Map<string, number[]> {
  const files = new Map<string, number[]>();
  let lines: number[] = [];
  let header = false;
  for (const row of diff.split('\n')) {
    // An added line can start with "+++" too: a file name comes only between "diff --git" and the first hunk.
    if (row.startsWith('diff --git ')) [header, lines] = [true, []];
    // Git ends a name that holds a space with a tab.
    else if (header && row.startsWith('+++ b/')) files.set(row.slice(6).replace(/\t$/, ''), lines);
    const hunk = /^@@ -\S+ \+(\d+)(?:,(\d+))? @@/.exec(row);
    if (!hunk) continue;
    header = false;
    const start = Number(hunk[1]);
    for (let line = start; line < start + Number(hunk[2] ?? 1); line++) lines.push(line);
  }
  return files;
}

/** Counts the changed lines that lcov measures and those of them a test ran. */
export function changedLineCoverage(lcov: string, diff: string): { covered: number; total: number } {
  const hits = lineHits(lcov);
  const counts = [...changedLines(diff)].flatMap(([path, lines]) => lines.map((line) => hits.get(path)?.get(line)));
  const measured = counts.filter((count) => count !== undefined);
  return { covered: measured.filter((count) => count > 0).length, total: measured.length };
}

if (import.meta.main) {
  const base = process.env['COVERAGE_BASE'] ?? 'origin/main';
  const diff = execFileSync(
    'git',
    [
      '-c',
      'core.quotePath=false',
      'diff',
      '--unified=0',
      '--inter-hunk-context=0',
      '--no-color',
      '--no-ext-diff',
      '--src-prefix=a/',
      '--dst-prefix=b/',
      // Paths relative to this folder, as lcov names them, and only the files below it.
      '--relative',
      '--merge-base',
      base,
    ],
    {
      encoding: 'utf8',
      maxBuffer: 64 * 1024 * 1024,
    },
  );
  const { covered, total } = changedLineCoverage(await readFile('coverage/lcov.info', 'utf8'), diff);
  const percent = total === 0 ? 100 : (100 * covered) / total;
  console.log(
    `Changed lines against ${base}: ${covered} of ${total} covered (${percent.toFixed(2)}%, floor ${FLOOR}%).`,
  );
  if (percent < FLOOR) process.exit(1);
}
