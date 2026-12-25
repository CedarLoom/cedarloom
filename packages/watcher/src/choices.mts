// The decisions an answer of actions made (docs/monitor.md#choices): the watcher appends one line per default taken and per stop for the
// owner to choices.jsonl in its state folder, as it writes tasks.jsonl, and this script lists the defaults the owner is told of, newest first.
// Usage: node choices.mts [--json] [--since <n>m|h|d | <date>]
import { realpathSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import type { Action, Taking } from '@cedarloom/config/config';
import { type Answer, ASKS_FROM, NEEDS_HUMAN, rankOf, REPO_LEVELS, RISKS, type Level, type Risk } from '@cedarloom/shared/ranks';
import { rows, since, tasksFile } from './tasks.mts';

// at: when it was taken (UTC); task: owner/repo#n; ask: the level that took it; asks: the loosest level that still asks the owner;
// url: the link of the comment that says it, null where none was read.
export type Choice = { at: string; task: string; reason: string; ask: Taking; asks: Level; choice: string; url: string | null; risk: Risk };
// What each line holds of its decision: the number where the task is a pull request, else null, and the row it was judged by: the action, the
// class it was read at and the answer. A stop for the owner (ask) holds this, at, task and reason alone.
export type Decided = { pull: number | null; row: { action: Action; risk: Risk; answer: Answer } };

// Each default the watcher takes, by kind: the loosest level that still asks, its risk class and the choice taken. The defaults of
// elevated (usage cap, retry) are medium; a safety stop at never high; outside text, sensitive paths, weakened tests
// and an issue closed in place of the owner critical. A sensitive merge is a merge taken past sensitive paths alone, an owner-path merge one past built-in owner-only paths alone, a dependency merge
// one past new dependencies alone.
const KINDS = {
  'usage cap': ['always', 'medium', 'go on by the usual rules without the needs-human label'],
  retry: ['always', 'medium', 'one more build worker'],
  'out of time': ['critical', 'high', 'go on by the usual rules without the needs-human label'],
  'safety stop': ['critical', 'high', 'one more follow-up'],
  'left open': ['critical', 'high', 'leave the pull request open without the needs-human label'],
  'issue open': ['critical', 'high', 'leave the issue open without the needs-human label'],
  'outside threads': ['critical', 'critical', 'leave the pull request open without the needs-human label'],
  'edited texts': ['critical', 'critical', 'leave the pull request open without the needs-human label'],
  merge: ['critical', 'critical', 'merge'],
  'sensitive merge': ['critical', 'critical', 'merge'],
  'owner-path merge': ['critical', 'critical', 'merge'],
  'dependency merge': ['critical', 'critical', 'merge'],
  'release merge': ['critical', 'critical', 'merge'],
  // A merge that nothing but its risk could hold; its task's risk is its class, and the loosest level that asks there (choiceOf).
  'plain merge': ['always', 'low', 'merge'],
  close: ['critical', 'critical', 'close the issue as completed'],
  'thin ticket': ['critical', 'high', 'refine the ticket before its build'],
  'large ticket': ['critical', 'high', 'make the ticket smaller before its build'],
  'plan accepted': ['elevated', 'high', 'file each item of the plan as its own issue and close the plan'],
} as const satisfies Record<string, readonly [Level, Risk, string]>;
// A worker's default counts by the most its level lets it decide: at elevated a reading of the issue's text, at critical a product
// choice too, at never anything but work the owner alone can do, a critical task among it. The loosest level that still asks is the
// one before its level (asksOf).
const LOOSEST: Taking = 'never';
// Whether the owner is asked nothing at the level ask.
export const asksNobody = (ask: Taking) => ask === LOOSEST;
const WORKER: Record<Choice['ask'], Risk> = { elevated: 'medium', critical: 'high', never: 'critical' };
const asksOf = (ask: Choice['ask']) => NEEDS_HUMAN[rankOf(ask) - 1] as Level;
export type Kind = keyof typeof KINDS | 'worker';
// The action each kind's default is taken under and the risk class its row is read at (packages/config/src/settings-actions.mts ACTIONS), as its check reads it;
// a worker's default at the class its level lets the worker decide.
const ROWS: Record<keyof typeof KINDS, readonly [Action, Risk]> = {
  'usage cap': ['cappedStop', 'medium'],
  retry: ['questions', 'medium'],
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
  'thin ticket': ['questions', 'medium'],
  'large ticket': ['questions', 'medium'],
  'plan accepted': ['plans', 'high'],
};
// The row, read at the higher of the kind's class and its task's (risk), where the task's is known.
export const rowOfTaken = (c: Pick<Taken, 'kind' | 'ask' | 'risk' | 'action'>): readonly [Action, Risk] => {
  const [row, own] = c.kind === 'worker' ? (['questions', WORKER[c.ask ?? LOOSEST]] as const) : ROWS[c.kind];
  const action = c.action ?? row;
  return [action, RISKS[Math.max(rankOf(own, RISKS), rankOf(c.risk ?? 'medium', RISKS))]!];
};
// issue: n is an issue, not a pull request. ask: the level that took it, LOOSEST where not given.
export type Taken = { repo: string; n: number; issue?: true; kind: Kind; ask?: Choice['ask']; reason: string; choice?: string; risk?: Risk; action?: Action };

// The line of a default taken: choice, a worker's default text, in place of its kind's.
export function choiceOf(c: Taken, url: string | null, at = new Date().toISOString()): Choice {
  const ask = c.ask ?? LOOSEST;
  const [asks, risk, choice] = c.kind === 'worker' ? [asksOf(ask), WORKER[ask], ''] : KINDS[c.kind];
  // Its class: the kind's, or its task's where that is higher.
  return { at, task: `${c.repo}#${c.n}`, reason: c.reason, ask, asks: c.kind === 'plain merge' ? REPO_LEVELS.findLast((l) => rankOf(ASKS_FROM[l]!, RISKS) <= rankOf(c.risk ?? risk, RISKS))! : asks, choice: c.choice ?? choice, url, risk: c.risk && rankOf(c.risk, RISKS) > rankOf(risk, RISKS) ? c.risk : risk };
}

export const choicesFile = () => join(dirname(tasksFile()), 'choices.jsonl');

// The choices of file the owner is told of; a line that is none (a write a crash cut off, a level or risk this version does not name, a stop
// for the owner or a default an allow answer took) is skipped.
// A line written before the level every was named always reads as always.
export const readChoices = (file: string): Choice[] =>
  rows<Choice & Decided>(file).filter((c) => c.row?.answer !== 'allow').map(({ pull: _pull, row: _row, ...c }) => ((c.asks as string) === 'every' ? { ...c, asks: 'always' as const } : c)).filter((c): c is Choice => typeof c.at === 'string' && !Number.isNaN(Date.parse(c.at)) && typeof c.task === 'string' && typeof c.choice === 'string'
    && Object.hasOwn(WORKER, c.ask ?? '') && (REPO_LEVELS as readonly string[]).includes(c.asks ?? '') && (RISKS as readonly string[]).includes(c.risk ?? ''));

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
  const widths = rows[0]!.map((_, i) => Math.max(...rows.map((r) => r[i]!.length)));
  for (const r of rows) console.log(r.map((c, i) => c.padEnd(widths[i]!)).join('  ').trimEnd());
}

// A text's first line, at most 60 characters, for the table.
const cut = (text: string) => {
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
