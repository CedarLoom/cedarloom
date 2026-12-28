// cedarloom retry: has the watcher go on with a failed ticket or a stopped pull request.
import { entryArg, scan, Usage } from '../arguments.mts';
import { command } from '../command.mts';
import { watcher } from '../plugin.mts';
import { wake } from '../wake.mts';

const RETRY_USAGE = 'retry <owner/repo#n|KEY-n> [--fresh] [--note "<text>"] [--json]';
type Retry = { name: 'retry'; task: string; fresh: boolean; json: boolean; note?: string };
type Retried = { task: string; pr: number } | { task: string; run: string; from: 'commits' | 'start'; branch?: string; beside?: string[] };

function retry({ task, fresh, note, json }: Retry) {
  const out = watcher<Retried>('retry', task, ...(fresh ? ['--fresh'] : []), ...(note === undefined ? [] : [`--note=${note}`]));
  if (json) console.log(JSON.stringify(out));
  else if ('pr' in out) console.log(`${task}: pull request #${out.pr} gets one more follow-up`);
  else {
    console.log(`${task}: starts again ${out.from === 'commits' ? `from the commits of flow run ${out.run}` : 'from the start'}${out.branch === undefined ? '' : ` on ${out.branch}`}`);
    if (out.beside) console.log(`other commits of that run stay on ${out.beside.join(', ')} of the watcher's clone`);
  }
  wake(json ? console.error : console.log);
}

export default command({
  help: { order: 97, text: `  retry <owner/repo#n|KEY-n> [--fresh] [--note "<text>"] [--json]
                                   start a failed ticket again from the commits its flow run kept, or with --fresh from the
                                   start, or give a pull request whose follow-ups stopped one more; --note is a hint for its
                                   worker` },
  parse(args): Retry {
    const s = scan(args, { fresh: {}, json: {}, note: { value: 'any' } }, RETRY_USAGE, { max: 1 }), note = s.one('note');
    const [task] = s.positionals;
    if (note !== undefined && !note.trim()) throw new Usage(RETRY_USAGE);
    return { name: 'retry', task: entryArg(task, 'a task'), fresh: s.has('fresh'), json: s.has('json'), ...(note === undefined ? {} : { note }) };
  },
  run: retry,
  action: (c) => ({ command: c.name, target: c.task, ...(c.note === undefined ? {} : { note: c.note }) }),
});
