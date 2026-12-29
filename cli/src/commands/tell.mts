// cedarloom tell: gives a task's worker a note.
import { entryArg, scan, Usage } from '../arguments.mts';
import { command } from '../command.mts';
import { watcher } from '../plugin.mts';
import { wake } from '../wake.mts';

const TELL_USAGE = 'tell <owner/repo#n|KEY-n> "<note>" [--job <id>] [--json]';
type Tell = { name: 'tell'; task: string; note: string; json: boolean; job?: string };

// Stops the task's worker through the watcher, which continues it in its worktree with the note in its brief from the poll this wakes.
function tell({ task, note, job, json }: Tell) {
  const out = watcher<{ task: string; job: string; told: true }>('tell', task, `--note=${note}`, ...(job === undefined ? [] : [`--job=${job}`]));
  if (json) console.log(JSON.stringify(out));
  else console.log(`${task}: job ${out.job} stopped; the watcher continues it in its worktree with your note`);
  wake(json ? console.error : console.log);
}

export default command({
  help: { order: 95, text: `  tell <owner/repo#n|KEY-n> "<note>" [--job <id>] [--json]
                                   stop a task's running worker and continue it in its worktree with your note in its brief;
                                   refuses where its session provider cannot continue a worker; --job tells only the job of that
                                   id, as list --json names it` },
  parse(args): Tell {
    const s = scan(args, { job: { value: 'plain' }, json: {} }, TELL_USAGE, { max: 2, literal: true }), job = s.one('job');
    const [task, note] = s.positionals;
    if (!note?.trim()) throw new Usage(TELL_USAGE);
    return { name: 'tell', task: entryArg(task, 'a task'), note, json: s.has('json'), ...(job === undefined ? {} : { job }) };
  },
  run: tell,
  action: (c) => ({ command: c.name, target: c.task, note: c.note }),
});
