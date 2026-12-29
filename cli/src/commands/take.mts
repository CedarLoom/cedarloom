// cedarloom take: takes a task's running job from the watcher.
import { entryArg, scan } from '../arguments.mts';
import { command } from '../command.mts';
import { watcher } from '../plugin.mts';
import { runLine } from '../process.mts';
import { warn } from '../values.mts';
import { wake } from '../wake.mts';

// Takes a task's running job from the watcher, its worker stopped, through the watcher's run-journal claim, and wakes the watcher so
// its next poll holds the job. open: then runs the open command of the session link the job's provider reports, in this terminal, else
// names the worktree.
function take(task: string, json: boolean, open: boolean) {
  const out = watcher<{ task: string; job: string; state: string; worktree: string | null; generation: number; session: { open: string } | null }>('take', task);
  const at = out.worktree ? `its worktree is ${out.worktree}` : 'its provider names no worktree';
  if (json) console.log(JSON.stringify(out));
  else console.log(`${task}: job ${out.job} taken, its worker stopped; ${at}, yours until \`cedarloom handback ${task}\``);
  wake(json ? console.error : console.log);
  if (!open) return;
  // Under --json, stdout holds the JSON alone.
  if (!out.session?.open) return (json ? console.error : console.log)(`${task}: no session link from its session provider to open; ${at}`);
  // Under --json the open command's own output goes to stderr, beside the JSON.
  const opened = runLine(out.session.open, { stdio: json ? ['inherit', 2, 'inherit'] : 'inherit' });
  if (opened.status !== 0) warn(`${task}: the session's open command exited ${opened.status}${opened.stderr ? `: ${opened.stderr}` : ''}`);
}

export default command({
  help: { order: 80, text: `  take <owner/repo#n|KEY-n> [--json] [--open]
                                   take a task's running job from the watcher: stops its worker and hands you its worktree; until
                                   its handback the watcher holds the job's slot and does not follow up, continue or merge it;
                                   --open then opens the worker's session where its session provider links one` },
  parse([task, ...args]) {
    const flags = scan(args, { json: {}, open: {} }, 'take <owner/repo#n|KEY-n> [--json] [--open]');
    return { name: 'take', task: entryArg(task, 'a task'), json: flags.has('json'), open: flags.has('open') };
  },
  run(c) { take(c.task, c.json, c.open); },
  action: (c) => ({ command: c.name, target: c.task }),
});
