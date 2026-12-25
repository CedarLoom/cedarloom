// The `ready-check` command of backlog and refine: the shared ready check, and what a public issue text needs besides.
import { closeSync, constants, fstatSync, openSync, readFileSync } from 'node:fs';
import { CHECK, doneItems, goal, MAX_WORDS, ready, risk, size } from '@cedarloom/shared/issue-text';
import { publicProblems, shown, words } from '@cedarloom/shared/prose';
import { RISKS, type Risk } from '@cedarloom/shared/ranks';

export class BadInput extends Error {}

interface ReadyCheckResult {
  readonly ok: boolean;
  readonly wordCount: number;
  readonly maxWords: number;
  readonly goal: string | null;
  readonly doneCount: number;
  readonly checks: readonly string[];
  readonly size: string | null;
  readonly risk: { readonly level: Risk; readonly raw: string } | null;
  readonly problems: readonly string[];
  readonly warnings: readonly string[];
}

// Issue text reaches the terminal: JSON escapes C0 controls, this escapes DEL, C1 controls and bidi marks.
export function printable(value: unknown): string {
  return JSON.stringify(value, null, 2).replace(/[\u007f-\u009f\u061c\u200e\u200f\u202a-\u202e\u2066-\u2069]/g, (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, '0')}`);
}

const LEVELS = `${RISKS.slice(0, -1).join(', ')} or ${RISKS.at(-1)}`;

export function readyCheck(body: string): ReadyCheckResult {
  const given = { goal: goal(body), risk: risk(body) };
  const { level, raw } = given.risk ?? {};
  const done = doneItems(body);
  const problems = [
    ...(given.goal === null ? ['goal: missing Goal line (`**Goal:** ...`) or `## Goal` section'] : []),
    ...ready(body),
    ...(raw !== undefined && !level ? [`risk: ${shown(raw)}, expected ${LEVELS} (with reason)`] : []),
    ...publicProblems('body', body),
  ];
  return {
    ok: problems.length === 0,
    wordCount: words(body).length,
    maxWords: MAX_WORDS,
    goal: given.goal,
    doneCount: done.length,
    checks: done.flatMap((item) => CHECK.exec(item)?.[1] ?? []),
    size: size(body),
    risk: raw !== undefined && level ? { level, raw } : null,
    problems,
    warnings: given.risk === null ? [`risk: no Risk line (recommended: ${LEVELS} with reason)`] : [],
  };
}

export function readRegularFile(path: string): string {
  if (path === '-') return readFileSync(0, 'utf8');
  let fd: number;
  try {
    fd = openSync(path, constants.O_RDONLY | (constants.O_NONBLOCK ?? 0));
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === 'ENOENT') throw new BadInput(`file not found: ${path}`);
    throw e;
  }
  try {
    if (!fstatSync(fd).isFile()) throw new BadInput(`${path}: not a regular file`);
    return readFileSync(fd, 'utf8');
  } finally {
    closeSync(fd);
  }
}

// `ready-check <file> [--json]`: prints the result and returns the exit code. `more` adds warnings by the body's risk level.
export function readyCommand(
  file: string,
  json: boolean,
  print: (line: string) => void,
  more: (risk: Risk | null) => readonly string[] = () => [],
): number {
  const text = readyCheck(readRegularFile(file));
  const result = { ...text, warnings: [...text.warnings, ...more(text.risk?.level ?? null)] };
  if (json) {
    print(printable(result));
  } else {
    for (const line of result.problems) console.error(line);
    for (const line of result.warnings) console.error(`warning: ${line}`);
    if (result.ok) {
      print(`ready-check passed (${result.wordCount}/${result.maxWords} words, ${result.doneCount} done items, size ${result.size ?? '?'})`);
    }
  }
  return result.ok ? 0 : 1;
}
