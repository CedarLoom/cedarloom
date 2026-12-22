// The subcommand queue: edits of the owner's queue (queue.mts).
import { chmodSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { DIR, edited, mappedOf, message, QUEUE, readJson, writeJson } from '../common.mts';
import { entryOf, queued, type QueueEdit } from '../queue.mts';
import { QUEUE_USAGE } from './usage.mts';

// `queue add|move|remove <owner/repo#n | KEY-n> [<position>]`: the cedarloom command's edit of queue.json (queued), under the lock the watcher's
// removal of closed entries takes. Returns the queue after it.
export function queueCommand(rest: string[]) {
  const [verb = '', issue = '', at] = rest;
  const position = at === undefined ? undefined : Number(at);
  const parsed = entryOf(issue);
  if (!['add', 'move', 'remove'].includes(verb) || !parsed || rest.length > 3 || (verb === 'remove' && at !== undefined) || (position !== undefined && !(Number.isSafeInteger(position) && position >= 1))) throw new Error(`usage: cedarloom.mts ${QUEUE_USAGE}`);
  // A key names no repository: only providers.issueMap tells where its issues build.
  if (verb === 'add' && parsed.key && !mappedOf(parsed.tracker)) throw new Error(`${parsed.tracker} is not in providers.issueMap: map it to a watched repository first`);
  // Private repository names: the state folder is its owner's only, as the watcher's start makes it.
  mkdirSync(DIR, { recursive: true, mode: 0o700 });
  chmodSync(join(DIR, '..'), 0o700);
  return edited(QUEUE, () => {
    let list: unknown;
    try { list = readJson<unknown>(QUEUE, []); } catch (e) { throw new Error(`${QUEUE}: not read, fix or remove it first: ${message(e)}`); }
    if (!(Array.isArray(list) && list.every((e) => typeof e === 'string'))) throw new Error(`${QUEUE}: not a list of issues, fix or remove it first`);
    const next = queued(list, { verb, issue, ...(position === undefined ? {} : { position }) } as QueueEdit);
    writeJson(QUEUE, next);
    return { queue: next };
  });
}
