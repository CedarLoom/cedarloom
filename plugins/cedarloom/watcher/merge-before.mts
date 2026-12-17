// The flow.points.merge.before steps of a pull request (core/flow.mts POINTS, docs/watcher/follow-ups.md#merge): run after the watcher's
// built-in merge checks and before its merge, each through core/point-step.mts. Each verdict is a verdict.recorded event in the run
// journal of the pull request's merge checks (mergeRun), bound to the head's tree, the base's tip and the hash of the steps: a pass or a
// hold is reused until one of them changes; a void verdict (a crash, a timeout, an unapproved extension) holds and is run again.
import { createHash } from 'node:crypto';
import { tmpdir } from 'node:os';
import { appendEvent, readJournal, reduceRun } from '../core/journal.mts';
import type { MergeStep } from '../core/flow.mts';
import { runStep, stepName } from '../core/point-step.mts';
import { TEMPLATE } from './run-journal.mts';

export const POINT = 'merge.before';
// The comment that names the steps holding a head at ownerAsk bypass, once per head.
export const MERGE_HELD = 'CedarLoom merge.before held';

// What the steps see of the merge: the pull request, its head and the head's tree, the base's branch and tip, the files the merge lands
// and the watcher's clone, which holds the head.
export type MergeInput = { repo: string; pr: number; head: string; tree: string; base: { ref: string; sha: string }; files: string[]; clone: string };
export type Hold = { step: MergeStep; name: string; text: string };

// The run that holds the merge checks of repo's pull request n, one per pull request.
export const mergeRun = (repo: string, n: number) => `merge-${createHash('sha256').update(`${repo.toLowerCase()}#${n}`).digest('hex').slice(0, 16)}`;
// The hash a verdict is bound to beside the tree and the tip: every step, so a change to any runs them all again.
export const stepsHash = (steps: MergeStep[]) => createHash('sha256').update(JSON.stringify(steps)).digest('hex');

// The holds of steps on input, each step's verdict taken from the journal where one binds the same tree, tip and steps, else run and
// recorded. A journal that cannot be read or written holds nothing back: each step then runs, and its verdict decides.
export function mergeHolds(steps: MergeStep[], input: MergeInput, log: (line: string) => void): Hold[] {
  if (!steps.length) return [];
  const runId = mergeRun(input.repo, input.pr);
  const ruleHash = stepsHash(steps);
  let known: { reviewer: string; verdict: string }[] = [];
  try {
    const { events } = readJournal(runId);
    if (!events.length) appendEvent(runId, { event: 'run.started', repo: input.repo, template: TEMPLATE, risk: 'critical', pr: input.pr });
    known = reduceRun(runId, events).verdicts.filter((v) => v.step === POINT && v.treeSha === input.tree && v.baseSha === input.base.sha && v.ruleHash === ruleHash && v.verdict !== 'void');
  } catch (e) { log(`merge.before journal not read: ${(e as Error).message}`); }
  const holds: Hold[] = [];
  for (const step of steps) {
    const name = stepName(step);
    const kept = known.findLast((v) => v.reviewer === name);
    if (kept) {
      if (kept.verdict === 'fail') holds.push({ step, name, text: 'its hold on this head stands' });
      continue;
    }
    const v = runStep(POINT, step, { point: POINT, ...input }, tmpdir());
    try {
      appendEvent(runId, { event: 'verdict.recorded', step: POINT, reviewer: name, verdict: v.verdict, treeSha: input.tree, baseSha: input.base.sha, ruleHash });
    } catch (e) { log(`merge.before verdict of ${name} not recorded: ${(e as Error).message}`); }
    if (v.verdict !== 'pass') holds.push({ step, name, text: v.verdict === 'void' ? `no verdict: ${v.text}` : v.text });
  }
  return holds;
}

// A hold as one line: the step and its reason, without a line break.
export const holdLine = (h: Hold) => `${h.name}: ${h.text.replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]+/gu, ' ').trim().slice(0, 300) || 'held'}`;
