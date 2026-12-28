// The flow.points steps the watcher runs as it starts a worker (packages/config/src/flow.mts POINTS, docs/watcher/config.md#flowpoints), each through
// packages/flow/src/point-step.mts in a new temporary folder of its own, never in a clone: ready.before before a ready issue's worker starts, where the
// first step that does not pass holds the start; followUp.redCi before a follow-up on red checks starts, where the text of each step that
// passes goes to the follow-up's brief and every step's output, once the worker runs, to its job's run journal as an artifact.
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { recordArtifact } from '@cedarloom/flow/journal';
import type { PointName, PointStep } from '@cedarloom/config/flow';
import type { Risk } from '@cedarloom/shared/ranks';
import { runStep, type StepVerdict } from '@cedarloom/flow/point-step';
import { message } from './common.mts';
import { type CheckText, plain, type StepLog, type WorkflowRun } from './starts/failed-runs.mts';

// The most characters of a step's text the follow-up's brief takes, and the most bytes of a red check's input as JSON: room within what an
// extension's check takes as one argument (packages/flow/src/point-step.mts).
const MAX_CONTEXT = 4000;
const MAX_RED_INPUT = 100_000;

const oneLine = (text: string) => text.replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]+/gu, ' ').trim().slice(0, 300);
// A step's text for the brief: its lines, without control or format characters but tabs, trimmed, at most MAX_CONTEXT characters.
const lines = (text: string) => plain(text).trim().slice(0, MAX_CONTEXT);
const why = (v: { verdict: string; text: string }) => `${v.verdict === 'void' ? 'no verdict: ' : ''}${oneLine(v.text) || 'did not pass'}`;

// Removes a temporary folder; one a step made undeletable stays for the temporary folder's own cleanup, never changing a verdict.
const removed = (dir: string) => { try { rmSync(dir, { recursive: true, force: true }); } catch { /* left to the system's cleanup */ } };

// Runs step of point on input in a new temporary folder, removed after.
function inTemp(point: PointName, step: PointStep, input: unknown): StepVerdict {
  const cwd = mkdtempSync(join(tmpdir(), 'cedarloom-point-'));
  try { return runStep(point, step, input, cwd); } finally { removed(cwd); }
}

// What a ready.before step sees of the start: the repository it builds in, the issue (of tracker, the outside tracker that holds it,
// where one does; null for a trigger's run of no issue), its labels and risk class, and the branch its worker would start on.
export type ReadyInput = { repo: string; tracker?: string; issue: number | null; title: string; labels: string[]; risk: Risk; branch: string };

// The hold of the first step that does not pass, a crash or a time-out too, as one line; null when each passes.
export function readyHold(steps: PointStep[], input: ReadyInput): string | null {
  for (const step of steps) {
    const v = inTemp('ready.before', step, { point: 'ready.before', ...input });
    if (v.verdict !== 'pass') return `ready.before ${v.step}: ${why(v)}`;
  }
  return null;
}

// What a followUp.redCi step sees: the pull request, its head and base branch, the checks that failed, what those no CI run
// reports say (checks) and the failed steps' last lines (redInput). runs: the CI runs that failed, which a followUp.redCiFix command gets
// besides.
export type RedInput = { repo: string; pr: number; head: string; base: string; failed: string[]; checks: CheckText[]; logs: StepLog[]; runs?: Pick<WorkflowRun, 'id' | 'name'>[] };
export type RedContext = { texts: { step: string; text: string }[]; outputs: Record<string, unknown>[] };

// How many leading items fit MAX_RED_INPUT bytes on top of overhead, counting one separator byte per item.
function fitItems(items: unknown[], overhead: number): number {
  let bytes = overhead, kept = 0;
  while (kept < items.length) {
    const next = Buffer.byteLength(JSON.stringify(items[kept])) + 1;
    if (bytes + next > MAX_RED_INPUT) break;
    bytes += next;
    kept++;
  }
  return kept;
}

// The input of point as JSON of at most MAX_RED_INPUT bytes: the failed checks, then what those outside the CI runs say, then the logs, as
// many as fit, each list with the count of the others as <list>LeftOut.
export function redInput(point: PointName, input: RedInput) {
  const lists = ['failed', 'checks', 'logs'] as const;
  const seen: Record<string, unknown> = { point, ...input };
  for (const list of lists) {
    seen[list] = [];
    if (input[list].length) seen[`${list}LeftOut`] = input[list].length;
  }
  for (const list of lists) {
    const kept = fitItems(input[list], Buffer.byteLength(JSON.stringify(seen)));
    seen[list] = input[list].slice(0, kept);
    if (kept < input[list].length) seen[`${list}LeftOut`] = input[list].length - kept;
    else delete seen[`${list}LeftOut`];
  }
  return seen;
}

// The steps' texts for the brief, those of the steps that passed, and every step's output; a step that does not pass, or a runner that
// throws (no temporary folder), is logged, and the follow-up starts all the same.
export function redCiContext(steps: PointStep[], input: RedInput, warn: (line: string) => void): RedContext {
  const context: RedContext = { texts: [], outputs: [] };
  if (!steps.length) return context;
  const seen = redInput('followUp.redCi', input);
  for (const [i, step] of steps.entries()) {
    let v: Pick<StepVerdict, 'step' | 'verdict' | 'text'>;
    try { v = inTemp('followUp.redCi', step, seen); } catch (e) { v = { step: `step ${i + 1}`, verdict: 'void', text: message(e) }; }
    context.outputs.push({ point: 'followUp.redCi', step: `${i + 1}. ${v.step}`, verdict: v.verdict, text: v.text, head: input.head });
    const text = lines(v.text);
    if (v.verdict !== 'pass') warn(`followUp.redCi ${v.step}: ${why(v)}`);
    else if (text) context.texts.push({ step: v.step, text });
  }
  return context;
}

// Records each output as followUp.redCi.<n>.json, an artifact of step in the run of job; a failed write is logged, as the journal decides
// nothing and the worker runs already.
export function recordRedCi(job: string, step: string, outputs: Record<string, unknown>[], warn: (line: string) => void) {
  if (!outputs.length) return;
  let dir: string | undefined;
  try {
    dir = mkdtempSync(join(tmpdir(), 'cedarloom-redci-'));
    for (const [i, output] of outputs.entries()) {
      const name = `followUp.redCi.${i + 1}.json`;
      writeFileSync(join(dir, name), `${JSON.stringify(output)}\n`, { mode: 0o600 });
      recordArtifact(job, { sourcePath: join(dir, name), name, kind: 'point', step });
    }
  } catch (e) { warn(`followUp.redCi outputs not recorded: ${message(e)}`); } finally { if (dir) removed(dir); }
}
