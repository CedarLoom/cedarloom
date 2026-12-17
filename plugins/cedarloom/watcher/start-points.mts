// The flow.points steps the watcher runs as it starts a worker (core/flow.mts POINTS, docs/watcher/config.md#flowpoints), each through
// core/point-step.mts in a temporary folder, never in a clone: ready.before before a ready issue's worker starts, where the first step
// that does not pass holds the start; followUp.redCi before a follow-up on red checks starts, where the text of each step that passes goes
// to the follow-up's brief and every step's output, once the worker runs, to its job's run journal as an artifact.
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { recordArtifact } from '../core/journal.mts';
import type { PointStep, Risk } from '../core/flow.mts';
import { runStep } from '../core/point-step.mts';
import { message } from './common.mts';
import type { StepLog } from './watch.mts';

// The most characters of a step's text the follow-up's brief takes, and the most bytes of failed logs a red check's input holds: room for
// its other fields within what an extension's check takes as one argument.
const MAX_CONTEXT = 4000;
const MAX_LOGS_BYTES = 100_000;

const oneLine = (text: string) => text.replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]+/gu, ' ').trim().slice(0, 300);
const why = (v: { verdict: string; text: string }) => `${v.verdict === 'void' ? 'no verdict: ' : ''}${oneLine(v.text) || 'did not pass'}`;

// What a ready.before step sees of the start: the issue, its labels and risk class, and the branch its worker would start on.
export type ReadyInput = { repo: string; issue: number; title: string; labels: string[]; risk: Risk; branch: string };

// The hold of the first step that does not pass, a crash or a time-out too, as one line; null when each passes.
export function readyHold(steps: PointStep[], input: ReadyInput): string | null {
  for (const step of steps) {
    const v = runStep('ready.before', step, { point: 'ready.before', ...input }, tmpdir());
    if (v.verdict !== 'pass') return `ready.before ${v.step}: ${why(v)}`;
  }
  return null;
}

// What a followUp.redCi step sees: the pull request, its head and base branch, the checks that failed and their failed steps' last lines,
// as many as fit MAX_LOGS_BYTES, with logsLeftOut, the count of the others.
export type RedInput = { repo: string; pr: number; head: string; base: string; failed: string[]; logs: StepLog[] };
export type RedContext = { texts: { step: string; text: string }[]; outputs: Record<string, unknown>[] };

// The steps' texts for the brief, those of the steps that passed, and every step's output; a step that does not pass is logged.
export function redCiContext(steps: PointStep[], input: RedInput, warn: (line: string) => void): RedContext {
  let bytes = 0, kept = 0;
  while (kept < input.logs.length && (bytes += Buffer.byteLength(JSON.stringify(input.logs[kept])) + 1) <= MAX_LOGS_BYTES) kept++;
  const seen = { point: 'followUp.redCi', ...input, logs: input.logs.slice(0, kept), ...(kept < input.logs.length ? { logsLeftOut: input.logs.length - kept } : {}) };
  const context: RedContext = { texts: [], outputs: [] };
  for (const [i, step] of steps.entries()) {
    const v = runStep('followUp.redCi', step, seen, tmpdir());
    context.outputs.push({ point: 'followUp.redCi', step: `${i + 1}. ${v.step}`, verdict: v.verdict, text: v.text, head: input.head });
    if (v.verdict !== 'pass') warn(`followUp.redCi ${v.step}: ${why(v)}`);
    else if (v.text.trim()) context.texts.push({ step: v.step, text: v.text.slice(0, MAX_CONTEXT) });
  }
  return context;
}

// Records each output as followUp.redCi.<n>.json, an artifact of step in the run of job; a failed write is logged, as the journal decides
// nothing.
export function recordRedCi(job: string, step: string, outputs: Record<string, unknown>[], warn: (line: string) => void) {
  if (!outputs.length) return;
  const dir = mkdtempSync(join(tmpdir(), 'cedarloom-redci-'));
  try {
    for (const [i, output] of outputs.entries()) {
      const name = `followUp.redCi.${i + 1}.json`;
      writeFileSync(join(dir, name), `${JSON.stringify(output)}\n`, { mode: 0o600 });
      recordArtifact(job, { sourcePath: join(dir, name), name, kind: 'point', step });
    }
  } catch (e) { warn(`followUp.redCi outputs not recorded: ${message(e)}`); } finally { rmSync(dir, { recursive: true, force: true }); }
}
