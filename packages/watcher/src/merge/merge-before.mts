// The flow.points.merge.before steps of a pull request (packages/config/src/flow.mts POINTS, docs/watcher/follow-ups.md#merge): run after the watcher's
// built-in merge checks and before its merge, each through packages/flow/src/point-step.mts. Each verdict is a verdict.recorded event in the run
// journal of the pull request's merge checks (mergeRun), bound to the head's tree, the base's tip and the hash of the steps with the commit
// each extension is approved at and its settings, under the step's place and name: a pass or a hold is reused until one of them changes; a step with no verdict (a crash, a timeout, an
// unapproved extension) holds, is not recorded and runs again.
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { devNull, tmpdir } from 'node:os';
import type { MergeStep } from '@cedarloom/config/flow';
import { approvalOf } from '@cedarloom/extensions/verify';
import { appendEvent, readJournal, reduceRun } from '@cedarloom/flow/journal';
import { runStep, stepName } from '@cedarloom/flow/point-step';
import { childEnv } from '@cedarloom/shared/child';
import { gitProgram, hookFreeGit } from '@cedarloom/shared/git';
import { JOB_TEMPLATE } from '@cedarloom/shared/run-files';

const POINT = 'merge.before';
// The comment that names the steps holding a head where nobody is asked, once per head.
export const MERGE_HELD = 'CedarLoom merge.before held';

// What the steps see of the merge: the pull request, its head and the head's tree, the base's branch and tip, and the files the merge
// lands. Not the watcher's clone: a worker shares its git folder (docs/agents/git-and-processes.md).
type MergeInput = { repo: string; pr: number; head: string; tree: string; base: { ref: string; sha: string }; files: string[] };
export type Hold = { step: MergeStep; name: string; text: string };

// The run that holds the merge checks of repo's pull request n, one per pull request.
const mergeRun = (repo: string, n: number) => `merge-${createHash('sha256').update(`${repo.toLowerCase()}#${n}`).digest('hex').slice(0, 16)}`;

// The tree of commit head in clone, read from the commit object once its bytes hash to head: a worker that shares the clone's git folder
// can write an object file under any name. hookFreeGit's call first refuses a config that would make git run a command or fetch; the read
// then takes the object's raw bytes, which its text output would not keep.
export function verifiedTree(clone: string, head: string): string {
  const git = gitProgram();
  if (!git) throw new Error('git not found on PATH');
  hookFreeGit(clone, git)('cat-file', '-e', `${head}^{commit}`);
  const raw = execFileSync(git, ['--no-replace-objects', '-C', clone, '-c', `core.hooksPath=${devNull}`, '-c', 'core.fsmonitor=false', '-c', 'protocol.ext.allow=never', 'cat-file', 'commit', head], { env: childEnv(), stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 16 << 20, timeout: 30_000, killSignal: 'SIGKILL' });
  const hash = createHash(head.length === 64 ? 'sha256' : 'sha1').update(`commit ${raw.length}\0`).update(raw).digest('hex');
  const tree = /^tree ([0-9a-f]{40}(?:[0-9a-f]{24})?)\n/.exec(raw.toString('latin1'))?.[1];
  if (hash !== head || !tree) throw new Error(`not merged: the clone's commit object ${head.slice(0, 7)} does not hash to its name`);
  return tree;
}

// The holds of steps on input, its tree read once there are steps, each step's verdict taken from the journal where one binds the same
// tree, tip and steps, with the commit each extension is approved at, else run and recorded. A journal that cannot be read or written
// holds nothing back: each step then runs, and its verdict decides.
export function mergeHolds(steps: MergeStep[], at: Omit<MergeInput, 'tree'> & { tree: () => string }, log: (line: string) => void): Hold[] {
  if (!steps.length) return [];
  const input: MergeInput = { ...at, tree: at.tree() };
  const runId = mergeRun(input.repo, input.pr);
  const approved = new Map(steps.flatMap((s) => ('ext' in s ? [[s.ext, approvalOf(s.ext.split('/')[0] ?? '')] as const] : [])));
  const ruleHash = createHash('sha256').update(JSON.stringify([steps, [...approved]])).digest('hex');
  let known: { reviewer: string; verdict: string }[] = [];
  try {
    const { events } = readJournal(runId);
    if (!events.length) appendEvent(runId, { event: 'run.started', repo: input.repo, template: JOB_TEMPLATE, risk: 'critical', pr: input.pr });
    known = reduceRun(runId, events).verdicts.filter((v) => v.step === POINT && v.treeSha === input.tree && v.baseSha === input.base.sha && v.ruleHash === ruleHash);
  } catch (e) { log(`merge.before journal not read: ${(e as Error).message}`); }
  const holds: Hold[] = [];
  for (const [i, step] of steps.entries()) {
    const name = stepName(step);
    // The place keeps apart two steps whose names read alike, as run ['a b'] and run ['a', 'b'].
    const reviewer = `${i + 1}. ${name}`;
    if ('ext' in step && !approved.get(step.ext)) { holds.push({ step, name, text: 'no verdict: the extension is not approved' }); continue; }
    const kept = known.findLast((v) => v.reviewer === reviewer);
    if (kept) {
      if (kept.verdict === 'fail') holds.push({ step, name, text: 'its hold on this head stands' });
      continue;
    }
    const v = runStep(POINT, step, { point: POINT, ...input }, tmpdir());
    if (v.verdict !== 'void') {
      try {
        appendEvent(runId, { event: 'verdict.recorded', step: POINT, reviewer, verdict: v.verdict, treeSha: input.tree, baseSha: input.base.sha, ruleHash, durationMs: Math.max(0, v.ms) });
      } catch (e) { log(`merge.before verdict of ${name} not recorded: ${(e as Error).message}`); }
    }
    if (v.verdict !== 'pass') holds.push({ step, name, text: v.verdict === 'void' ? `no verdict: ${v.text}` : v.text });
  }
  return holds;
}

// A hold as one line: the step and its reason, without a line break.
export const holdLine = (h: Hold) => `${h.name}: ${h.text.replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]+/gu, ' ').trim().slice(0, 300) || 'held'}`;
