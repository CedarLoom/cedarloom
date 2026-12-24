// The readings of the last 24 hours the watcher keeps, a JSON line each with its time: what CedarLoom used (resources.jsonl) and each
// agent's usage (usage.jsonl).
import { readFileSync } from 'node:fs';
import { writeFileAtomic } from '@cedarloom/shared/atomic-write';

type Timed = { at: string };
const HISTORY_MS = 24 * 3_600_000, HISTORY_BYTES = 2 ** 20;
const historyLines = (file: string) => {
  try { return readFileSync(file, 'utf8').split('\n').filter(Boolean); } catch (e) { if ((e as NodeJS.ErrnoException).code === 'ENOENT') return []; throw e; }
};
// NaN for a line that is not a reading (cut off by a crash, edited), so the filters drop it and the next write repairs the file.
const atOf = (line: string) => { try { return Date.parse((JSON.parse(line) as Timed).at); } catch { return NaN; } };

// Appends reading to file, without the lines older than 24 hours before its time, then without the oldest until the file holds less
// than 1 MiB. Written to a file beside it and renamed, so a reader never sees half a line.
export function keepReading(file: string, reading: Timed) {
  const from = Date.parse(reading.at) - HISTORY_MS;
  const lines = [...historyLines(file).filter((line) => atOf(line) >= from), JSON.stringify(reading)];
  let bytes = lines.reduce((sum, line) => sum + Buffer.byteLength(line) + 1, 0);
  while (bytes >= HISTORY_BYTES && lines.length) bytes -= Buffer.byteLength(lines.shift() ?? '') + 1;
  writeFileAtomic(file, lines.map((line) => `${line}\n`).join(''));
}

// The readings of file at or after since (an ISO time), oldest first.
export const pastReadings = <T extends Timed,>(file: string, since: string): T[] => historyLines(file).filter((line) => atOf(line) >= Date.parse(since)).map((line) => JSON.parse(line) as T);
