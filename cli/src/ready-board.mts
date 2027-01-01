// The ready issues the watcher last read, from ready.json in its state folder.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { REPO_NAME } from '@cedarloom/contracts/names';
import { RISKS } from '@cedarloom/shared/ranks';
import { stateFolder } from './plugin.mts';
import { isObject } from '@cedarloom/shared/is-object';

// An entry of ready.json, which the watcher writes on each read of a repository's ready issues (pollIssues in the plugin's
// packages/watcher/src/issues.mts): priority, the cl:p label; size, the body's Size line; labels, its label names; risk, the class of its risk
// labels, null without one; assignees, the logins it is assigned to; goal, the body's Goal line; done, the first line of each Done when item; blockers, the issues that hold it back (`#12`, or
// `owner/repo#12` in another repository), null where that read read none.
type ReadyIssue = { number: number; title: string; priority: string | null; size: string | null; labels: string[]; assignees: string[]; risk: string | null; goal: string | null; done: string[]; blockers: string[] | null };
export function readyBoard(): { repo: string; read: string; issues: ReadyIssue[] }[] {
  const file = join(stateFolder(), 'ready.json');
  let board: unknown = {};
  try { board = JSON.parse(readFileSync(file, 'utf8')); } catch (e) { if ((e as NodeJS.ErrnoException).code !== 'ENOENT') throw new Error(`${file}: not read: ${(e as Error).message}`); }
  const text = (v: unknown) => typeof v === 'string';
  const textOrNull = (v: unknown) => v === null || text(v);
  const texts = (v: unknown) => Array.isArray(v) && v.every(text);
  const isIssue = (i: unknown) => isObject(i) && Number.isInteger(i['number']) && (i['number'] as number) > 0 && text(i['title']) && textOrNull(i['priority']) && textOrNull(i['size'])
    && (i['blockers'] === null || texts(i['blockers']))
    && texts(i['labels']) && texts(i['assignees']) && (i['risk'] === null || (RISKS as readonly unknown[]).includes(i['risk']))
    && textOrNull(i['goal']) && texts(i['done']);
  const entries = isObject(board) ? Object.values(board) : null;
  if (!entries?.every((e) => isObject(e) && text(e['repo']) && REPO_NAME.test(e['repo']) && text(e['read']) && Array.isArray(e['issues']) && e['issues'].every(isIssue))) {
    throw new Error(`${file}: not the ready issues by repository; the watcher writes it again on its next read`);
  }
  return entries as { repo: string; read: string; issues: ReadyIssue[] }[];
}
