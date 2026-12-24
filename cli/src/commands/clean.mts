// cedarloom clean: the daily cleanup now, or what it would remove.
import { scan } from '../arguments.mts';
import { command } from '../command.mts';
import { watcherAsync } from '../plugin.mts';
import { table } from '../table.mts';
import { gib, printable } from '../values.mts';

// A row of the watcher's clean --dry-run: one job folder, or a folder of the state folder by its name, and what the daily cleanup would do with it.
type CleanRow = { job: string; repo: string | null; pr: number | null; age: number; bytes: number | null; verdict: string; reason: string };

export default command({
  help: { order: 130, text: `  clean [--dry-run] [--json]       ask the running watcher for its daily cleanup now; --dry-run lists each job folder and unused
                                   state folder with its age, size, verdict and reason, and changes nothing` },
  parse(args) {
    const flags = scan(args, { 'dry-run': {}, json: {} }, 'clean [--dry-run] [--json]');
    return { name: 'clean', dryRun: flags.has('dry-run'), json: flags.has('json') };
  },
  async run(c) {
    const out = await watcherAsync<{ rows?: CleanRow[]; watcher?: string }>('clean', ...(c.dryRun ? ['--dry-run'] : []));
    if (c.json) return console.log(JSON.stringify(out, null, 2));
    if (!out.rows) return console.log(`cleanup requested: the watcher ${out.watcher ?? 'was not woken'}`);
    if (!out.rows.length) return console.log('no job folders and no unused state folders');
    console.log(table(['FOLDER', 'REPOSITORY', 'PR', 'AGE', 'SIZE', 'VERDICT'], out.rows.map((r) => [/^[0-9a-f]{8}-/.test(r.job) ? r.job.slice(0, 8) : printable(r.job), r.repo ?? '-', r.pr === null ? '-' : `#${r.pr}`, `${r.age}d`, r.bytes === null ? '?' : gib(r.bytes), r.verdict]), 1, out.rows.map((r) => r.reason)));
  },
});
