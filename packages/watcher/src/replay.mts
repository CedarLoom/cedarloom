// What another level of autonomy would have done (docs/cli/choices.md): replays the decisions of choices.jsonl under --as and lists those that
// would have gone differently, newest first. It reads the state folder and the user config, calls no host and no model and writes nothing.
// Usage: node replay.mts --as <level> [--repo <owner/repo>] [--json] [--since <n>m|h|d | <date>]
import { realpathSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { replayAs } from '@cedarloom/config/config';
import { scope } from '@cedarloom/config/scope';
import { REPO_NAME } from '@cedarloom/contracts/names';
import { links } from '@cedarloom/providers/registry';
import { escaped, watcherEnv } from '@cedarloom/shared/child';
import type { Answer } from '@cedarloom/shared/ranks';
import { type Choice, choicesFile, cut, type Decided, printRows } from './choices.mts';
import { mappedOf, namesOf } from './common.mts';
import { keptProjectConfig } from './records/page-answers.mts';
import { rows, since } from './tasks.mts';

const DAYS = '30d';
const DONE: Record<Answer, string> = { ask: 'asked', notify: 'told', allow: 'done' };

// The link of a decision's pull request or issue; for an issue of another service than the repository's, its comment's, else null.
function linkOf(home: string, n: number, pull: number | null, comment: string | null): string | null {
  if (!Number.isInteger(n)) return null;
  const names = namesOf(home);
  if (pull !== null) return links(names.repository).webUrl(home, { kind: 'pullRequest', number: pull });
  return names.issues === names.repository ? links(names.repository).webUrl(home, { kind: 'issue', number: n }) : comment;
}

function main(args: string[]) {
  const { values } = parseArgs({ args, options: { as: { type: 'string' }, repo: { type: 'string' }, json: { type: 'boolean' }, since: { type: 'string' } } });
  const { as, repo } = values;
  if (as === undefined) throw new Error('--as takes a level of autonomy');
  const from = since(values.since ?? DAYS), keep = scope(repo === undefined ? [] : [repo], []);
  const lines = rows<Choice & Decided>(choicesFile()).flatMap(({ at, task, reason, url = null, pull = null, row }) => {
    if (typeof at !== 'string' || Number.isNaN(Date.parse(at)) || new Date(at).toISOString() < from || typeof task !== 'string' || typeof reason !== 'string') return [];
    // An issue of an outside tracker was judged by the config of the repository it builds in.
    const home = task.split('#')[0]!, judged = mappedOf(home)?.repo ?? home;
    return [{ at, task, reason, pull, url, home, repo: REPO_NAME.test(judged) ? judged : null, ...(row && { row }) }];
  }).filter((line) => keep(line.repo)).sort((a, b) => Date.parse(b.at) - Date.parse(a.at));
  const { changed, same, notReplayable } = replayAs(lines, as, repo, keptProjectConfig, watcherEnv());
  const list = changed.map(({ at, task, reason, pull, url, home, action, risk, answer, would }) => ({ at, task, pull, url: linkOf(home, Number(task.split('#')[1]), pull, url), reason, action, risk, answer, would }));
  if (values.json) return console.log(JSON.stringify({ as, repo: repo ?? null, since: from, changed: list, same, notReplayable }, null, 2));
  console.log(`At ${as}${repo === undefined ? '' : ` in ${repo}`}, ${list.length} of ${list.length + same} replayed decisions since ${from.slice(0, 10)} would have gone differently.`);
  if (list.length) printRows([['TIME', 'TASK', 'ACTION', 'RISK', 'WAS', 'WOULD BE', 'REASON', 'LINK'], ...list.map((c) => [
    c.at.slice(0, 16).replace('T', ' '), escaped(c.task), c.action, c.risk, DONE[c.answer], DONE[c.would], escaped(cut(c.reason)), c.url ?? '',
  ])]);
  if (notReplayable) console.log(`${notReplayable} could not be replayed: the record names no action, or the answer depends on an allow or block list or on a cedarloom.json the watcher has not kept.`);
  console.log('Each decision is replayed alone, without what would have followed, and the guard\'s own decisions in a session are not recorded, but for the ready label.');
}

const isMain = () => { try { return realpathSync(process.argv[1] ?? '') === realpathSync(fileURLToPath(import.meta.url)); } catch { return false; } };
if (isMain()) {
  try { main(process.argv.slice(2)); } catch (e) {
    console.error(`choices: ${(e as Error).message}`);
    process.exitCode = 1;
  }
}
