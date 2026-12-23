import { appendFileSync, existsSync, mkdirSync, readFileSync, statSync } from 'node:fs';
import { dirname } from 'node:path';
import { writeFileAtomic } from '@cedarloom/use-cases';
import { z } from 'zod';

/** What the app measures of itself: its startup, each route's latency and, from the page, each view's render time and each
 *  client error. Nothing leaves the machine; `cedarloom health` reads the file. */
export type Measure =
  | { kind: 'startup'; ms: number }
  | { kind: 'route'; route: string; status: number; ms: number }
  | { kind: 'render'; view: string; ms: number }
  | { kind: 'error'; message: string };

export interface Metrics {
  record: (measure: Measure) => void;
}

// The newest lines kept per kind, so the many routes never push out the rare startup or error.
const KEPT: Readonly<Record<Measure['kind'], number>> = { startup: 20, route: 2000, render: 500, error: 200 };
// The file is cut back after this many appends, so it holds at most the kept lines and this many more.
const TRIM_EVERY = 1000;

const Line = z.looseObject({ kind: z.enum(['startup', 'route', 'render', 'error']) });
const kindOf = (line: string): Measure['kind'] | undefined => {
  try {
    return Line.parse(JSON.parse(line)).kind;
  } catch {
    return undefined;
  }
};

// The newest KEPT lines of each kind, in order; a line of no known kind goes.
const newest = (text: string): string[] => {
  const left: Record<string, number> = { ...KEPT };
  const kept: string[] = [];
  for (const line of text.split('\n').toReversed()) {
    const kind = kindOf(line);
    if (kind !== undefined && (left[kind] ?? 0) > 0) {
      left[kind] = (left[kind] ?? 0) - 1;
      kept.push(line);
    }
  }
  return kept.toReversed();
};

// The metrics file grew while it was trimmed.
class Grew extends Error {}

/** Appends one JSON line per measure to `file`, which keeps a bounded number of lines. A write that fails is no reason to
 *  fail the request or the start that measured it: the first failure goes to `fail`, the rest are dropped. */
export const metricsFile = (file: string, now: () => Date, fail: (error: unknown) => void): Metrics => {
  let failed = false;
  let appended = 0;
  const failing = (error: unknown): void => {
    if (!failed) fail(error);
    failed = true;
  };
  // shortcut: a line another app process appends between the size check and the rename is lost; lock the file once two apps share one.
  const trim = (): void => {
    appended = 0;
    const text = readFileSync(file, 'utf8');
    // Another app process that appended since the read leaves its line to the next trim, not to this rename.
    const beforeRename = (): void => {
      if (statSync(file).size !== Buffer.byteLength(text)) throw new Grew();
    };
    try {
      writeFileAtomic(file, `${newest(text).join('\n')}\n`, { beforeRename });
    } catch (error) {
      if (!(error instanceof Grew)) throw error;
    }
  };
  // Cut back at the start too, so an app that restarts before it appends TRIM_EVERY lines does not let the file grow.
  try {
    mkdirSync(dirname(file), { recursive: true, mode: 0o700 });
    if (existsSync(file)) trim();
  } catch (error) {
    failing(error);
  }
  return {
    record: (measure) => {
      try {
        appendFileSync(file, `${JSON.stringify({ at: now().toISOString(), ...measure })}\n`, { mode: 0o600 });
        if (++appended < TRIM_EVERY) return;
        trim();
        failed = false;
      } catch (error) {
        failing(error);
      }
    },
  };
};
