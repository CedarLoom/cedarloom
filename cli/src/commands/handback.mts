// cedarloom handback: hands a taken task back to the watcher.
import { entryArg, scan, Usage } from '../arguments.mts';
import { command } from '../command.mts';
import { watcher } from '../plugin.mts';
import { wake } from '../wake.mts';

// Hands a task taken back to the watcher through its run-journal claim, after the push or reset asked for, and wakes the watcher so
// its next poll goes on with the job from its status.
function handback(c: Handback) {
  const out = watcher<{ task: string; released: true; pushed?: string; reset?: string; branch?: string }>('handback', c.task, ...(c.push ? ['--push'] : []), ...(c.discard ? ['--discard'] : []), ...(c.stage === undefined ? [] : [`--stage=${c.stage}`]), ...(c.summary === undefined ? [] : [`--summary=${c.summary}`]));
  if (c.json) console.log(JSON.stringify(out));
  else console.log(`${c.task}: handed back${out.pushed ? `, ${out.pushed.slice(0, 7)} pushed to ${out.branch}` : out.reset ? `, its worktree reset to ${out.reset.slice(0, 7)} of origin's ${out.branch}` : ''}; the watcher goes on with it from its next poll${c.stage ? ` at ${c.stage}` : ''}`);
  wake(c.json ? console.error : console.log);
}

type Handback = { name: 'handback'; task: string; push: boolean; discard: boolean; json: boolean; summary?: string; stage?: string };
export default command({
  help: { order: 90, text: `  handback <owner/repo#n|KEY-n> [--push | --discard] [--stage build|review|merge] [--summary <text>] [--json]
                                   hand a task you took back to the watcher, which goes on from the job's status; --push first
                                   pushes the worktree's head to the job's branch, --discard first resets the worktree to the
                                   head origin holds; --stage build continues the worker, review starts a review follow-up on the
                                   head, merge starts no follow-up and leaves the pull request to the merge checks; --summary
                                   records what you did and gives it to the next worker in its brief` },
  parse([task, ...args]): Handback {
    const usage = 'handback <owner/repo#n|KEY-n> [--push | --discard] [--stage build|review|merge] [--summary <text>] [--json]';
    const flags = scan(args, { push: {}, discard: {}, json: {}, summary: { value: 'any' }, stage: { value: 'plain' } }, usage);
    const summary = flags.one('summary'), stage = flags.one('stage');
    if (stage !== undefined && !['build', 'review', 'merge'].includes(stage)) throw new Usage(usage);
    if (flags.has('push') && flags.has('discard')) throw new Usage(`--push and --discard exclude each other: ${usage}`);
    return { name: 'handback', task: entryArg(task, 'a task'), push: flags.has('push'), discard: flags.has('discard'), json: flags.has('json'), ...(summary === undefined ? {} : { summary }), ...(stage === undefined ? {} : { stage }) };
  },
  run: handback,
  action: (c) => ({ command: c.name, target: c.task, ...(c.summary === undefined ? {} : { note: c.summary }) }),
});
