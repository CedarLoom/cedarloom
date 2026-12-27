// cedarloom queue: what starts next, and the owner's queue of issues.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { entryArg, exactly, Usage } from '../arguments.mts';
import { command } from '../command.mts';
import { stateFolder, watcher } from '../plugin.mts';
import { startOrder, startTable } from '../starts.mts';
import { printable, same } from '../values.mts';
import { wake } from '../wake.mts';

// The watcher's local issue queue (the plugin's packages/watcher/src/queue.mts reads it): queue.json in its state folder, a list of
// issues as owner/repo#number or KEY-number, the first to start first. An edit goes through the watcher's queue command, under the lock its own writes take,
// and prints the queue, which wakes the watcher; without one, the start order.
function queue(c: Queue) {
  if (c.name !== 'queue') {
    const { queue: entries } = watcher<{ queue: string[] }>('queue', c.name.slice('queue '.length), c.issue, ...('position' in c && c.position !== undefined ? [String(c.position)] : []));
    console.log(entries.length ? entries.map((e, i) => `${i + 1}. ${e}`).join('\n') : 'queue: empty');
    return wake();
  }
  const file = join(stateFolder(), 'queue.json');
  let list: unknown = [];
  try { list = JSON.parse(readFileSync(file, 'utf8')); } catch (e) { if ((e as NodeJS.ErrnoException).code !== 'ENOENT') throw new Error(`${file}: not read, fix or remove it first: ${(e as Error).message}`); }
  if (!(Array.isArray(list) && list.every((e) => typeof e === 'string'))) throw new Error(`${file}: not a list of issues, fix or remove it first`);
  const entries = list;
  const starts = startOrder();
  const unreached = entries.filter((e) => !starts.some((r) => r.source === 'queue' && r.issue !== null && same(r.issue, e)));
  if (c.json) return console.log(JSON.stringify({ starts, queue: entries, unreached }, null, 2));
  console.log(`Start order of the last poll (${starts.length})${starts.length ? `\n${startTable(starts)}` : ''}`);
  if (unreached.length) console.log(`\nQueued, not reached by the last poll (${unreached.length})\n${unreached.map((e, i) => `${i + 1}. ${printable(e)}`).join('\n')}`);
}

type Queue = { name: 'queue'; json: boolean } | { name: 'queue add' | 'queue move'; issue: string; position?: number } | { name: 'queue remove'; issue: string };
export default command({
  help: { order: 460, text: `  queue [--json]                   what starts next, in the watcher's order, then the queued issues its last poll did not reach
  queue add <issue> [<pos>]        add an issue (owner/repo#n, or KEY-n of a tracker providers.issueMap maps) to the queue, at position pos (1 is the top) or last
  queue move <issue> <pos>         move a queued issue to position pos
  queue remove <issue>             take an issue out of the queue` },
  parse(args): Queue {
    const [verb, entry, position] = args;
    if (verb === undefined || (verb === '--json' && args.length === 1)) return { name: 'queue', json: verb === '--json' };
    if (verb !== 'add' && verb !== 'move' && verb !== 'remove') throw new Usage('queue [--json] | queue add | move | remove <owner/repo#n | KEY-n> [<position>]');
    const issue = entryArg(entry);
    if (verb === 'remove') { exactly(args, 2, 'queue'); return { name: 'queue remove', issue }; }
    if (verb === 'move' || position !== undefined) exactly(args, 3, 'queue');
    if (position === undefined) return { name: `queue ${verb}`, issue };
    if (!/^[1-9]\d{0,5}$/.test(position)) throw new Usage(`not a position from 1: ${position}`);
    return { name: `queue ${verb}`, issue, position: Number(position) };
  },
  run(c) { queue(c); },
  action: (c) => (c.name === 'queue' ? undefined : { command: c.name, target: c.issue }),
});
