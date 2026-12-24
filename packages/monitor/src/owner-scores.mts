#!/usr/bin/env node
// The owner's own scores (docs/monitor.md#your-own-scores): of a finished task, of a bench try, and of one check a judge got wrong.
// Each is a row appended to owner-scores.jsonl in the CedarLoom state folder, the newest of a task, try or check counts; no row
// changes scores.jsonl or a task's 0 to 100 score.
// Usage: node owner-scores.mts score --task <owner/repo#n> | --try <trial> --mine good|usable|bad [--reason <reason>]... [--note <text>]
//        node owner-scores.mts wrong --job <job> --scorer <scorer>   (the judge's verdict of that check was wrong)
import { appendFileSync, mkdirSync, readFileSync, realpathSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { help } from '@cedarloom/shared/help';
import { stateFolder } from '@cedarloom/shared/state';
import type { Event } from '@cedarloom/shared/task-record';
import { read } from '@cedarloom/watcher/tasks';

type Env = Record<string, string | undefined>;
// Each verdict with its score from 0 to 1, as a judge scores a bench try.
const VERDICTS = { good: 1, usable: 0.5, bad: 0 } as const;
type Verdict = keyof typeof VERDICTS;
const REASONS = ['right-result', 'too-much-code', 'hard-to-read', 'asked-too-much', 'wrong-scope'];
const MAX_NOTE = 500;
type Given = { at: string; verdict: Verdict; reasons: string[]; note: string | null };
export type TaskScore = Given & { task: string };
type Row = TaskScore | (Given & { trial: string }) | { at: string; job: string; scorer: string; passed: boolean };

// The rows of a file of the state folder, none without it. A line a crash cut off is left out.
function rowsOf(env: Env, name: string): Record<string, unknown>[] {
  let text = '';
  try { text = readFileSync(join(stateFolder(env), name), 'utf8'); } catch (e) { if ((e as NodeJS.ErrnoException).code !== 'ENOENT') throw e; }
  return text.split('\n').flatMap((line) => { try { const row = JSON.parse(line); return row && typeof row === 'object' ? [row] : []; } catch { return []; } });
}

// The name of the task of an issue or pull request, owner/repo#n in lower case: its issue, also where an event names it only beside
// the pull request, else the pull request; null without either.
export function taskNames(events: Event[]): (repo: string, issue: number | null, pr: number | null) => string | null {
  const issueOf = new Map(events.flatMap((e) => (e.issue !== null && e.pr !== null ? [[`${e.repo.toLowerCase()}#${e.pr}`, e.issue] as const] : [])));
  return (repo, issue, pr) => {
    const n = issue ?? (pr === null ? null : issueOf.get(`${repo.toLowerCase()}#${pr}`) ?? pr);
    return n === null ? null : `${repo.toLowerCase()}#${n}`;
  };
}

// The name of the task a bare number stands for: the issue of that number, else the pull request, as some forges number the two apart.
function numberNames(events: Event[]): (repo: string, n: number) => string {
  const nameOf = taskNames(events);
  const issues = new Set(events.map((e) => `${e.repo.toLowerCase()}#${e.issue}`));
  return (repo, n) => (issues.has(`${repo.toLowerCase()}#${n}`) ? nameOf(repo, n, null)! : nameOf(repo, null, n)!);
}

export const checkKey = (job: string | null, scorer: string) => `${job}\0${scorer}`;

// The owner's newest score of each task, by its name of taskNames, and newest verdict of each check, by checkKey.
export function ownerScores(env: Env, events: Event[]): { tasks: Map<string, TaskScore>; checks: Map<string, boolean> } {
  const nameOf = numberNames(events);
  const tasks = new Map<string, TaskScore>(), checks = new Map<string, boolean>();
  for (const row of rowsOf(env, 'owner-scores.jsonl') as Row[]) {
    if ('task' in row) {
      const [repo = '', n] = row.task.split('#');
      const name = nameOf(repo, Number(n));
      tasks.set(name, { ...row, task: `${repo}#${name.split('#')[1]}` });
    } else if ('job' in row) checks.set(checkKey(row.job, row.scorer), row.passed);
  }
  return { tasks, checks };
}

// The owner's scores of the bench tries, read once: gives the one of a try, from 0 to 1, by the trial its line in bench.jsonl names,
// null where they gave none.
export function ownerTryScore(env: Env = process.env): (trial: string) => number | null {
  const scores = new Map((rowsOf(env, 'owner-scores.jsonl') as Row[]).flatMap((r) => ('trial' in r ? [[r.trial, VERDICTS[r.verdict]] as const] : [])));
  return (trial) => scores.get(trial) ?? null;
}

function append(row: Row): void {
  mkdirSync(stateFolder(), { recursive: true, mode: 0o700 });
  // Each row after a line break, as scores.jsonl: a write a crash cut off stays a line of its own.
  appendFileSync(join(stateFolder(), 'owner-scores.jsonl'), `\n${JSON.stringify(row)}`, { mode: 0o600 });
  console.log(JSON.stringify(row, null, 2));
}

// The task ref names, as its events do; throws where none of its jobs ended and no pull request of it closed.
function finished(ref: string): string {
  const [, repo, n] = /^([^#\s]+\/[^#\s]+)#([1-9]\d{0,9})$/.exec(ref) ?? [];
  if (!repo || !n) throw new Error(`not a task as owner/repo#number: ${ref}`);
  const events = read(join(stateFolder(), 'watcher', 'tasks.jsonl'));
  const nameOf = taskNames(events), name = numberNames(events)(repo, Number(n));
  const found = events.find((e) => (e.event === 'ended' || e.event === 'closed') && nameOf(e.repo, e.issue, e.pr) === name);
  if (!found) throw new Error(`${ref}: no finished task of the watcher`);
  return `${found.repo}#${name.split('#')[1]}`;
}

function main(args: string[]) {
  const usage = 'usage: owner-scores.mts score --task <owner/repo#n> | --try <trial> --mine <verdict> [--reason <reason>]... [--note <text>] | wrong --job <job> --scorer <scorer>';
  const at = new Date().toISOString();
  const [command, ...rest] = args;
  if (command === 'score') {
    const { values } = parseArgs({ args: rest, options: { task: { type: 'string' }, try: { type: 'string' }, mine: { type: 'string' }, reason: { type: 'string', multiple: true }, note: { type: 'string' } } });
    const { task, try: trial, mine: verdict = '', reason = [] } = values;
    const note = (values.note ?? '').replace(/[\p{Cc}\p{Cf}]/gu, ' ').trim();
    if ((task === undefined) === (trial === undefined)) throw new Error(usage);
    if (!Object.hasOwn(VERDICTS, verdict)) throw new Error(`--mine takes ${Object.keys(VERDICTS).join(', ')}`);
    if (!reason.every((r) => REASONS.includes(r))) throw new Error(`--reason takes ${REASONS.join(', ')}`);
    if (note.length > MAX_NOTE) throw new Error(`--note takes at most ${MAX_NOTE} characters`);
    const given: Given = { at, verdict: verdict as Verdict, reasons: [...new Set(reason)], note: note || null };
    if (task !== undefined) return append({ ...given, task: finished(task) });
    if (!rowsOf(process.env, 'bench.jsonl').some((r) => r['trial'] === trial)) throw new Error(`${trial}: no bench run kept a try of that name`);
    return append({ ...given, trial: trial! });
  }
  if (command !== 'wrong') throw new Error(usage);
  const { job, scorer } = parseArgs({ args: rest, options: { job: { type: 'string' }, scorer: { type: 'string' } } }).values;
  if (!job || !scorer) throw new Error(usage);
  const judged = rowsOf(process.env, 'scores.jsonl').findLast((r) => r['job'] === job && r['scorer'] === scorer && r['judge']);
  if (!judged) throw new Error(`${job}: no judge graded ${scorer}`);
  append({ at, job, scorer, passed: !judged['passed'] });
}

const isMain = () => { try { return realpathSync(process.argv[1] ?? '') === realpathSync(fileURLToPath(import.meta.url)); } catch { return false; } };
if (isMain() && !help(import.meta.url, process.argv.slice(2))) {
  try { main(process.argv.slice(2)); } catch (e) {
    console.error((e as Error).message);
    process.exitCode = 1;
  }
}
