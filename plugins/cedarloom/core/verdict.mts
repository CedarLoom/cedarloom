// A review's verdict as the workflow's review.mts writes it, one JSON line each, to .cedarloom/verdicts.jsonl in the checkout, and the
// watcher reads it at a job's end into the job's run journal (watcher/run-journal.mts). The file is the worker's: the watcher parses
// each line here and checks its rule and commits before it records one. Those checks catch a stale or mistaken line, not a worker that
// writes a line itself: a recorded verdict is the worker's report, never proof that a review ran.
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { tmpdir } from 'node:os';
import { childEnv } from '../watcher/policy.mjs';
import { GATE_FIELDS, type Gate, type Risk } from './flow.mts';
import { gitProgram } from './git.mts';

// Its path in the checkout, with / as git's exclude files and the session providers name it.
export const VERDICTS = '.cedarloom/verdicts.jsonl';
export const VERDICT_VALUES = ['pass', 'fail', 'void'] as const;
export type Findings = { blocking: number; important: number; minor: number };
export type Verdict = {
  at: string;
  reviewer: string;
  round: number;
  verdict: (typeof VERDICT_VALUES)[number];
  headSha: string;
  treeSha: string;
  baseSha: string;
  ruleHash: string;
  findings?: Findings;
};

// A time as review.mts writes it (Date.toISOString).
const AT = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/;
const SHA = /^[0-9a-f]{40}(?:[0-9a-f]{24})?$/;
const HASH = /^[0-9a-f]{64}$/;
// A reviewer's name: one line without control or format characters, which a terminal would run.
export const REVIEWER = /^(?=.*\S)[^\p{Cc}\p{Cf}\p{Zl}\p{Zp}]{1,200}$/u;
const KEYS = new Set(['at', 'reviewer', 'round', 'verdict', 'headSha', 'treeSha', 'baseSha', 'ruleHash', 'findings']);
const count = (v: unknown): v is number => Number.isSafeInteger(v) && (v as number) >= 0;

// The hash of the rule a review ran under: its risk class and that class's gates (flow.gates), in a fixed key order.
export const ruleHashOf = (risk: Risk, gate: Gate) => createHash('sha256').update(JSON.stringify([risk, ...GATE_FIELDS.map((f) => gate[f])])).digest('hex');

// A review's verdict from its findings: void when its context compacted, else fail on any Blocking or Important finding.
export const verdictOf = (findings: Findings | null): Verdict['verdict'] => (findings === null ? 'void' : findings.blocking + findings.important > 0 ? 'fail' : 'pass');

// One line of the file as a verdict, or why it is none.
export function parseVerdict(line: string): Verdict | string {
  let raw: unknown;
  try { raw = JSON.parse(line); } catch { return 'no JSON'; }
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return 'no JSON object';
  const v = raw as Record<string, unknown>;
  const unknown = Object.keys(v).find((k) => !KEYS.has(k));
  if (unknown !== undefined) return `unknown key ${unknown.slice(0, 40)}`;
  if (typeof v['at'] !== 'string' || !AT.test(v['at']) || Number.isNaN(Date.parse(v['at']))) return 'at is no ISO time';
  if (typeof v['reviewer'] !== 'string' || !REVIEWER.test(v['reviewer'])) return 'reviewer is not 1 to 200 characters, not all blank, without control characters';
  if (!count(v['round']) || v['round'] > 99) return 'round is no whole number from 0 to 99';
  if (!(VERDICT_VALUES as readonly unknown[]).includes(v['verdict'])) return 'verdict is none of pass, fail, void';
  for (const k of ['headSha', 'treeSha', 'baseSha'] as const) if (typeof v[k] !== 'string' || !SHA.test(v[k])) return `${k} is no object id`;
  if (typeof v['ruleHash'] !== 'string' || !HASH.test(v['ruleHash'])) return 'ruleHash is no sha256';
  const f = v['findings'];
  if (f !== undefined) {
    if (typeof f !== 'object' || f === null || Array.isArray(f) || Object.keys(f).length !== 3 || !['blocking', 'important', 'minor'].every((k) => count((f as Record<string, unknown>)[k]))) return 'findings is no count of blocking, important and minor';
  }
  if (v['verdict'] !== verdictOf((f as Findings | undefined) ?? null)) return `verdict ${String(v['verdict'])} does not match its findings`;
  return v as Verdict;
}

// What a pull request's new head does with a verdict given on reviewed (its tree and merge base), head's base being the head's own merge
// base: carry, the pull request's own change is the same, file by file (git patch-id --stable of the diff from the merge base), so the head
// only merged the default branch without a conflict edit; recheck, of the files whose own change moved, when those moves change at most
// recheckShare of the pull request's changed lines and sensitive names none of the files; review, in any other case, also where git cannot
// read a commit or tree. git runs git in a clone that holds both (core/git.mts hookFreeGit).
export type Freshness = { result: 'carry' } | { result: 'recheck'; files: string[] } | { result: 'review'; reason: string };
export function freshness(git: (...args: string[]) => string, reviewed: Pick<Verdict, 'treeSha' | 'baseSha'>, head: Pick<Verdict, 'headSha' | 'baseSha'>, rule: { recheckShare: number; sensitive: (files: string[]) => string[] }): Freshness {
  let before: Map<string, Change>, after: Map<string, Change>;
  try {
    if (git('cat-file', '-t', reviewed.treeSha).trim() !== 'tree') return { result: 'review', reason: `${reviewed.treeSha} is no tree` };
    before = ownChange(git, reviewed.baseSha, reviewed.treeSha);
    after = ownChange(git, head.baseSha, head.headSha);
  } catch (e) {
    return { result: 'review', reason: `git cannot read the reviewed tree or the head: ${e instanceof Error ? e.message.split('\n')[0] : String(e)}` };
  }
  const files = [...new Set([...before.keys(), ...after.keys()])].filter((f) => before.get(f)?.id !== after.get(f)?.id).sort();
  if (!files.length) return { result: 'carry' };
  const sensitive = rule.sensitive(files);
  if (sensitive.length) return { result: 'review', reason: `the change moved on sensitive paths ${sensitive.join(', ')}` };
  const opaque = files.filter((f) => before.get(f)?.lines === null || after.get(f)?.lines === null);
  if (opaque.length) return { result: 'review', reason: `the change moved in files without a text diff: ${opaque.join(', ')}` };
  // The lines a move changes: those in one side's own change and not the other's, counted as a multiset.
  const moved = files.reduce((sum, f) => sum + delta(before.get(f)?.lines ?? [], after.get(f)?.lines ?? []), 0);
  const total = [...after.values()].reduce((sum, c) => sum + (c.lines?.length ?? 0), 0);
  if (moved > rule.recheckShare * total) return { result: 'review', reason: `the change moved ${moved} of ${total} changed lines, more than ${rule.recheckShare} of them` };
  return { result: 'recheck', files };
}

// One file's own change: its patch id, and its added and removed lines, null for a diff without a text hunk (a binary file, a mode change).
type Change = { id: string; lines: string[] | null };
// The diff from base to tip, file by file. Renames count as a removal and an addition; binary files carry their full patch, so a new
// binary change gets a new id.
function ownChange(git: (...args: string[]) => string, base: string, tip: string): Map<string, Change> {
  const options = ['--no-ext-diff', '--no-textconv', '--no-renames', '--no-color', '--binary', '--full-index'];
  const names = git('diff', ...options, '--name-only', '-z', base, tip, '--').split('\0').filter(Boolean);
  const chunks = git('diff', ...options, base, tip, '--').split(/^(?=diff --git )/m).filter(Boolean);
  if (chunks.length !== names.length) throw new Error(`the diff lists ${names.length} files and ${chunks.length} patches`);
  // One patch-id run for all: each file's patch under a commit line of its own index, which patch-id echoes.
  const input = chunks.map((chunk, i) => `commit ${i.toString(16).padStart(40, '0')}\n${chunk}`).join('');
  const program = gitProgram();
  if (!program) throw new Error('git is in no absolute folder of PATH');
  const ids = new Map(execFileSync(program, ['patch-id', '--stable'], { cwd: tmpdir(), input, env: { ...childEnv(), LC_ALL: 'C' }, encoding: 'utf8', maxBuffer: 64 << 20, timeout: 120_000 })
    .split('\n').filter(Boolean).map((line) => { const [id = '', at = ''] = line.split(' '); return [parseInt(at, 16), id]; }));
  return new Map(names.map((name, i) => {
    const chunk = chunks[i] ?? '';
    const hunks = chunk.indexOf('\n@@');
    const lines = hunks < 0 ? null : chunk.slice(hunks + 1).split('\n').filter((l) => l.startsWith('+') || l.startsWith('-'));
    // patch-id prints nothing for a patch without content lines, so the patch's own text stands in.
    return [name, { id: ids.get(i) ?? createHash('sha256').update(chunk).digest('hex'), lines }];
  }));
}

const delta = (a: string[], b: string[]) => {
  const count = new Map<string, number>();
  for (const l of a) count.set(l, (count.get(l) ?? 0) + 1);
  for (const l of b) count.set(l, (count.get(l) ?? 0) - 1);
  return [...count.values()].reduce((sum, n) => sum + Math.abs(n), 0);
};
