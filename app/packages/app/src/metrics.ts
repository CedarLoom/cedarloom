import { appendFileSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';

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

// The file keeps its newest KEPT lines; it is cut back once it holds twice that, so a write seldom rewrites it.
const KEPT = 2000;

/** Appends one JSON line per measure to `file`, which keeps a bounded number of lines. A write that fails is no reason to
 *  fail the request or the start that measured it. */
export const metricsFile = (file: string, now: () => Date, fail: (error: unknown) => void): Metrics => {
  mkdirSync(dirname(file), { recursive: true });
  let lines = readFileSync(file, { encoding: 'utf8', flag: 'a+' }).split('\n').length - 1;
  return {
    record: (measure) => {
      try {
        appendFileSync(file, `${JSON.stringify({ at: now().toISOString(), ...measure })}\n`);
        if (++lines <= 2 * KEPT) return;
        const kept = readFileSync(file, 'utf8').split('\n').filter(Boolean).slice(-KEPT);
        writeFileSync(file, `${kept.join('\n')}\n`);
        lines = kept.length;
      } catch (error) {
        fail(error);
      }
    },
  };
};
