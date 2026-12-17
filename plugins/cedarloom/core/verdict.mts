// A review's verdict as the workflow's review.mts writes it, one JSON line each, to .cedarloom/verdicts.jsonl in the checkout, and the
// watcher reads it at a job's end into the job's run journal (watcher/run-journal.mts). The file is the worker's: the watcher parses
// each line here and checks its rule and commits before it records one. Those checks catch a stale or mistaken line, not a worker that
// writes a line itself: a recorded verdict is the worker's report, never proof that a review ran.
import { createHash } from 'node:crypto';
import { GATE_FIELDS, type Gate, type Risk } from './flow.mts';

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
