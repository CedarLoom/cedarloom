// cedarloom batch: the batches the watcher planned and those started by hand.
import { ENTRY } from '@cedarloom/watcher/queue';
import { exactly, issueArg, Usage } from '../arguments.mts';
import { command } from '../command.mts';
import { watcher } from '../plugin.mts';
import { printable } from '../values.mts';
import { wake } from '../wake.mts';

// The batches of the plugin's packages/watcher/src/batch.mts: what its last read of each repository planned, and the groups started by hand, which a start
// or a drop edits under the watcher's lock and wakes it.
type Planned = { issues: number[]; risk: string; flow: string; by: string; files: string[] };
function batch(c: Batch) {
  if (c.name !== 'batch') {
    const { hand } = watcher<{ hand: string[][] }>('batch', c.name.slice('batch '.length), ...('issues' in c ? c.issues : [c.issue]));
    console.log(hand.length ? hand.map((g) => `by hand: ${g.map(printable).join(', ')}`).join('\n') : 'by hand: none');
    return wake();
  }
  const out = watcher<{ planned: { repo: string; read: string; batches: Planned[] }[]; hand: string[][] }>('batch');
  if (c.json) return console.log(JSON.stringify(out, null, 2));
  const rows = out.planned.flatMap((p) => p.batches.map((b) => `${printable(p.repo)}: ${b.issues.map((n) => `#${n}`).join(', ')} (${b.risk}, ${b.flow}, ${printable(b.by)}, ${b.files.length} files)`));
  console.log(`Planned batches at the last read (${rows.length})${rows.length ? `\n${rows.join('\n')}` : ''}`);
  if (out.hand.length) console.log(`\nStarted by hand (${out.hand.length})\n${out.hand.map((g) => g.map(printable).join(', ')).join('\n')}`);
}

type Batch = { name: 'batch'; json: boolean } | { name: 'batch start'; issues: string[] } | { name: 'batch drop'; issue: string };
export default command({
  help: { order: 450, text: `  batch [--json]                   the batches the watcher planned from the ready issues at its last read, and the groups you started by hand
  batch start <issue> <issue>...   build these ready issues of one repository as one batch, one pull request closing each; needs flow.batch.enabled
  batch drop <issue>               end the group started by hand that holds the issue` },
  parse(args): Batch {
    const [verb, ...issues] = args;
    if (verb === undefined || (verb === '--json' && !issues.length)) return { name: 'batch', json: verb === '--json' };
    if (verb === 'drop' && issues.length) { exactly(args, 2, 'batch'); return { name: 'batch drop', issue: issueArg(issues[0]) }; }
    if (verb !== 'start' || issues.length < 2 || !issues.every((i) => ENTRY.test(i))) throw new Usage('batch [--json] | batch start <owner/repo#n> <owner/repo#n>... | batch drop <owner/repo#n>');
    return { name: 'batch start', issues };
  },
  run(c) { batch(c); },
  action: (c) => (c.name === 'batch' ? undefined : { command: c.name, target: c.name === 'batch start' ? c.issues[0] ?? '' : c.issue }),
});
