// The defaults taken in place of an owner ask (docs/monitor.md#choices): the watcher appends one line per default to choices.jsonl
// in its state folder, as it writes tasks.jsonl, and this script lists them newest first.
// Usage: node choices.mts [--json] [--since <n>m|h|d | <date>]
import { realpathSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import type { Level, OwnerAsk } from './order.mts';
import { rows, since, tasksFile } from './tasks.mts';

export type Risk = 'routine' | 'elevated' | 'critical';
// at: when it was taken (UTC); task: owner/repo#n; ask: the level that took it; asks: the loosest level that still asks the owner;
// url: the link of the comment that says it, null where none was read.
export type Choice = { at: string; task: string; reason: string; ask: Exclude<OwnerAsk, 'strict'>; asks: Level; choice: string; url: string | null; risk: Risk };

// Each default the watcher takes, by kind: the loosest level that still asks, its risk class and the choice taken. The defaults of
// balanced (usage cap, retry, threads) are routine; a safety stop at bypass elevated; outside text, sensitive paths, weakened tests, a
// red default branch's fix, which may be critical, and an issue closed in place of the owner critical.
const KINDS = {
  'usage cap': ['strict', 'routine', 'go on by the usual rules without needs-owner'],
  retry: ['strict', 'routine', 'one more build worker'],
  threads: ['strict', 'routine', 'resolve the review bot threads a follow-up answered'],
  'out of time': ['auto', 'elevated', 'go on by the usual rules without needs-owner'],
  'safety stop': ['auto', 'elevated', 'one more follow-up'],
  'left open': ['auto', 'elevated', 'leave the pull request open without needs-owner'],
  'issue open': ['auto', 'elevated', 'leave the issue open without needs-owner'],
  'outside threads': ['auto', 'critical', 'leave the pull request open without needs-owner'],
  merge: ['auto', 'critical', 'merge'],
  'red fix': ['auto', 'critical', 'merge the fix of the red default branch'],
  close: ['auto', 'critical', 'close the issue as completed'],
} as const satisfies Record<string, readonly [Level, Risk, string]>;
// A worker's default counts by the most its level lets it decide: at balanced a reading of the issue's text, at auto a product
// choice too, at bypass anything but work the owner alone can do, a critical task among it.
const WORKER: Record<Choice['ask'], readonly [Level, Risk]> = { balanced: ['strict', 'routine'], auto: ['balanced', 'elevated'], bypass: ['auto', 'critical'] };
export type Kind = keyof typeof KINDS | 'worker';
export type Taken = { repo: string; n: number; kind: Kind; ask: Choice['ask']; reason: string; choice?: string };

// The line of a default taken: choice, a worker's default text, in place of its kind's.
export function choiceOf(c: Taken, url: string | null, at = new Date().toISOString()): Choice {
  const [asks, risk, choice] = c.kind === 'worker' ? [...WORKER[c.ask], ''] : KINDS[c.kind];
  return { at, task: `${c.repo}#${c.n}`, reason: c.reason, ask: c.ask, asks, choice: c.choice ?? choice, url, risk };
}

export const choicesFile = () => join(dirname(tasksFile()), 'choices.jsonl');

// The choices of file; a line that is no choice (a write a crash cut off) is skipped.
export const readChoices = (file: string): Choice[] =>
  rows<Choice>(file).filter((c): c is Choice => typeof c.at === 'string' && !Number.isNaN(Date.parse(c.at)) && typeof c.task === 'string' && typeof c.choice === 'string');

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
