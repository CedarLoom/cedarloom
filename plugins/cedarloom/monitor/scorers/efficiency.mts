// The efficiency scorer, a script scorer: counts the waste a run's tool calls show, with no model call. A read-only call (not a Bash
// command, whose result a commit or an install changes) is waste when the same call ran before in its session with no edit between;
// a Bash command is waste when it repeats a call that failed. 0 waste: efficient; 1 to 9: some-waste; 10 or more: wasteful.
import { events, isEdit } from './transcript.mts';

export const name = 'efficiency';
export const version = 1;
export const description = 'Whether the run reached its result without wasted tool calls.';
export const passingScore = 0.5;
export const samplingRate = 100;
export const labels = [{ value: 'efficient', score: 1 }, { value: 'some-waste', score: 0.5 }, { value: 'wasteful', score: 0 }];
const WASTEFUL = 10;

export function grade(transcripts: string[]): { label: string; score: number; reason: string } {
  let waste = 0, retried = 0;
  for (const transcript of transcripts) {
    const seen = new Set<string>(), failed = new Set<string>(), keyOf = new Map<string, string>();
    for (const e of events([transcript])) {
      if (e.kind === 'result') { const key = keyOf.get(e.id); if (e.error && key) failed.add(key); continue; }
      if (e.kind !== 'call') continue;
      if (isEdit(e)) { seen.clear(); continue; }
      const key = JSON.stringify([e.name, e.input]);
      keyOf.set(e.id, key);
      const retry = failed.has(key);
      if (e.name === 'Bash' ? retry : seen.has(key)) { waste++; if (retry) retried++; }
      seen.add(key);
    }
  }
  const reason = `${waste} repeated call${waste === 1 ? '' : 's'}, ${retried} of them a retry of a failed call.`;
  const label = waste >= WASTEFUL ? labels[2]! : waste ? labels[1]! : labels[0]!;
  return { label: label.value, score: label.score, reason };
}
