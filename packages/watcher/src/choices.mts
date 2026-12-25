// The decisions an answer of actions made (docs/monitor.md#choices): the watcher appends one line per default taken and per stop for the
// owner to choices.jsonl in its state folder, as it writes tasks.jsonl, and this script lists the defaults the owner is told of, newest first.
// Usage: node choices.mts [--json] [--since <n>m|h|d | <date>]
import { realpathSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import type { Action, Taking } from '@cedarloom/config/config';
import { type Answer, AUTONOMY, loosestAsking, PROJECT_LEVELS, type ProjectLevel, rankOf, RISKS, type Risk } from '@cedarloom/shared/ranks';
import { rows, since, tasksFile } from './tasks.mts';

// at: when it was taken (UTC); task: owner/repo#n; ask: the level that took it; asks: the loosest level that still asks the owner;
// url: the link of the comment that says it, null where none was read.
export type Choice = { at: string; task: string; reason: string; ask: Taking; asks: ProjectLevel; choice: string; url: string | null; risk: Risk };
// What each line holds of its decision: the number where the task is a pull request, else null, and the row it was judged by: the action, the
// class it was read at and the answer. A stop for the owner (ask) holds this, at, task and reason alone.
export type Decided = { pull: number | null; row: { action: Action; risk: Risk; answer: Answer } };

// Each default the watcher takes, by kind: its risk class, raised to its task's (riskOfTaken), and the choice taken. A sensitive merge is a
// merge taken past sensitive paths alone, an owner-path merge one past built-in owner-only paths alone, a dependency merge one past new
// dependencies alone.
const KINDS = {
  'usage cap': ['low', 'go on by the usual rules without the needs-human label'],
  retry: ['low', 'one more build worker'],
  'out of time': ['high', 'go on by the usual rules without the needs-human label'],
  'safety stop': ['high', 'one more follow-up'],
  'left open': ['high', 'leave the pull request open without the needs-human label'],
  'issue open': ['high', 'leave the issue open without the needs-human label'],
  'outside threads': ['critical', 'leave the pull request open without the needs-human label'],
  'edited texts': ['critical', 'leave the pull request open without the needs-human label'],
  merge: ['critical', 'merge'],
  'sensitive merge': ['critical', 'merge'],
  'owner-path merge': ['critical', 'merge'],
  'dependency merge': ['critical', 'merge'],
  'release merge': ['critical', 'merge'],
  // A merge that nothing but its risk could hold.
  'plain merge': ['low', 'merge'],
  close: ['critical', 'close the issue as completed'],
  'thin ticket': ['high', 'refine the ticket before its build'],
  'large ticket': ['high', 'make the ticket smaller before its build'],
  'plan accepted': ['high', 'file each item of the plan as its own issue and close the plan'],
} as const satisfies Record<string, readonly [Risk, string]>;
// A worker's default counts by the most its level lets it decide, the class the level is named after; critical at full.
const LOOSEST: Taking = 'full';
// Whether the owner is asked nothing at the level ask.
export const asksNobody = (ask: Taking) => ask === LOOSEST;
const workerRisk = (ask: Taking): Risk => RISKS[AUTONOMY.indexOf(ask) - 1]!;
export type Kind = keyof typeof KINDS | 'worker';
// The action each kind's default is taken under and the risk class its row is read at (packages/config/src/settings-actions.mts ACTIONS), as its check reads it;
// a worker's default at the class its level lets the worker decide.
const ROWS: Record<keyof typeof KINDS, readonly [Action, Risk]> = {
  'usage cap': ['cappedStop', 'low'],
  retry: ['questions', 'low'],
  'out of time': ['cappedStop', 'critical'],
  'safety stop': ['questions', 'critical'],
  'left open': ['questions', 'critical'],
  'issue open': ['questions', 'critical'],
  'outside threads': ['questions', 'critical'],
  'edited texts': ['questions', 'critical'],
  merge: ['merge', 'critical'],
  'sensitive merge': ['sensitivePaths', 'critical'],
  // Its action is the owner-only kind the merge was taken past (Taken.action); the row here stands for kinds not named.
  'owner-path merge': ['gatePaths', 'critical'],
  'dependency merge': ['dependencies', 'critical'],
  'release merge': ['release', 'critical'],
  'plain merge': ['merge', 'low'],
  close: ['closes', 'critical'],
  'thin ticket': ['questions', 'low'],
  'large ticket': ['questions', 'low'],
  'plan accepted': ['plans', 'high'],
};
// The higher of a kind's class and its task's, medium where the task's is not known.
const riskOfTaken = (own: Risk, task: Risk = 'medium') => RISKS[Math.max(rankOf(own, RISKS), rankOf(task, RISKS))]!;
// The row and the class it is read at.
export const rowOfTaken = (c: Pick<Taken, 'kind' | 'ask' | 'risk' | 'action'>): readonly [Action, Risk] => {
  const [row, own] = c.kind === 'worker' ? (['questions', workerRisk(c.ask ?? LOOSEST)] as const) : ROWS[c.kind];
  return [c.action ?? row, riskOfTaken(own, c.risk)];
};
// issue: n is an issue, not a pull request. ask: the level that took it, LOOSEST where not given.
export type Taken = { repo: string; n: number; issue?: true; kind: Kind; ask?: Choice['ask']; reason: string; choice?: string; risk?: Risk; action?: Action };

// The line of a default taken: choice, a worker's default text, in place of its kind's.
export function choiceOf(c: Taken, url: string | null, at = new Date().toISOString()): Choice {
  const ask = c.ask ?? LOOSEST;
  const [own, choice] = c.kind === 'worker' ? [workerRisk(ask), ''] : KINDS[c.kind];
  return { at, task: `${c.repo}#${c.n}`, reason: c.reason, ask, asks: loosestAsking(rowOfTaken(c)[1]), choice: c.choice ?? choice, url, risk: riskOfTaken(own, c.risk) };
}

export const choicesFile = () => join(dirname(tasksFile()), 'choices.jsonl');

// The level each name of a line written before autonomy stands for.
const OLD_LEVELS: Readonly<Record<string, string>> = { every: 'none', always: 'none', elevated: 'medium', critical: 'high', never: 'full' };
const levelName = <T,>(name: T) => (Object.hasOwn(OLD_LEVELS, String(name)) ? OLD_LEVELS[String(name)] as T : name);
// The choices of file the owner is told of; a line that is none (a write a crash cut off, a level or risk this version does not name, a stop
// for the owner or a default an allow answer took) is skipped.
export const readChoices = (file: string): Choice[] =>
  rows<Choice & Decided>(file).filter((c) => c.row?.answer !== 'allow').map(({ pull: _pull, row: _row, ...c }) => ({ ...c, ...(c.ask === undefined ? {} : { ask: levelName(c.ask), asks: levelName(c.asks) }) })).filter((c): c is Choice => typeof c.at === 'string' && !Number.isNaN(Date.parse(c.at)) && typeof c.task === 'string' && typeof c.choice === 'string'
    && rankOf(c.ask ?? '', AUTONOMY) > 0 && (PROJECT_LEVELS as readonly string[]).includes(c.asks ?? '') && (RISKS as readonly string[]).includes(c.risk ?? ''));

// The choices taken at or after --since, newest first.
function main(args: string[]) {
  const { values } = parseArgs({ args, options: { json: { type: 'boolean' }, since: { type: 'string' } } });
  const from = values.since === undefined ? '' : since(values.since);
  const list = readChoices(choicesFile()).filter((c) => new Date(c.at).toISOString() >= from).sort((a, b) => Date.parse(b.at) - Date.parse(a.at));
  if (values.json) return console.log(JSON.stringify(list, null, 2));
  if (!list.length) return console.log('no defaults taken');
  const rows = [['TIME', 'TASK', 'RISK', 'LEVEL', 'ASKS', 'CHOICE', 'REASON', 'LINK'], ...list.map((c) => [
    c.at.slice(0, 16).replace('T', ' '), c.task, c.risk, c.ask, c.asks, cut(c.choice), cut(c.reason), c.url ?? '',
  ])];
  printRows(rows);
}

// Prints rows, the head first, each column as wide as its widest cell.
export function printRows(rows: string[][]) {
  const widths = rows[0]!.map((_, i) => Math.max(...rows.map((r) => r[i]!.length)));
  for (const r of rows) console.log(r.map((c, i) => c.padEnd(widths[i]!)).join('  ').trimEnd());
}

// A text's first line, at most 60 characters, for the table.
export const cut = (text: string) => {
  const line = text.trim().split('\n')[0] ?? '';
  return line.length > 60 ? `${line.slice(0, 57)}...` : line;
};

const isMain = () => { try { return realpathSync(process.argv[1] ?? '') === realpathSync(fileURLToPath(import.meta.url)); } catch { return false; } };
if (isMain()) {
  try { main(process.argv.slice(2)); } catch (e) {
    console.error(`choices: ${(e as Error).message}`);
    process.exitCode = 1;
  }
}
