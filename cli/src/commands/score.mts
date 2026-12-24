// cedarloom score: grades tasks with the rubric scorers.
import { ENTRY } from '@cedarloom/watcher/queue';
import { repoArg, scan, Usage } from '../arguments.mts';
import { command } from '../command.mts';
import { pluginScript } from '../plugin.mts';
import { run } from '../process.mts';
import { printable } from '../values.mts';

type Graded = { task: string; jobs?: { job: string | null; scorers: string[]; tokens: number }[]; unreadable?: string[]; tokens?: number; rows?: { job: string | null; scorer: string; label: string; score: number; passed: boolean; reason: string }[]; error?: string };
export default command({
  help: { order: 410, text: `  score <owner/repo#n> [--dry-run] [--json]
                                   grade one task's jobs with the rubric scorers; --dry-run: its jobs, scorers and estimated tokens, no judge call` },
  parse(args) {
    const usage = 'score <owner/repo#n>... | --unscored [--since <number>m|h|d or a date] [--repo <owner/repo>] [--dry-run] [--json]';
    const flags = scan(args, { unscored: {}, since: { value: 'text' }, repo: { value: 'text' }, 'dry-run': {}, json: {} }, usage, { max: 50 });
    const targets = flags.positionals, unscored = flags.has('unscored'), repo = flags.one('repo');
    // A list of tasks or --unscored, not both; --since and --repo narrow --unscored only.
    if (unscored === targets.length > 0 || targets.some((t) => !ENTRY.test(t)) || (!unscored && (flags.has('since') || flags.has('repo')))) throw new Usage(usage);
    if (repo !== undefined) repoArg(repo);
    return { name: 'score', targets, unscored, since: flags.one('since'), repo, dryRun: flags.has('dry-run'), json: flags.has('json') };
  },
  run(c) {
    const args = c.unscored ? ['--unscored', ...(c.since === undefined ? [] : ['--since', c.since]), ...(c.repo === undefined ? [] : ['--repo', c.repo])] : c.targets.flatMap((t) => ['--task', t]);
    const out = run(process.execPath, [pluginScript('packages/monitor/src/score.mts'), ...args, ...(c.dryRun ? ['--dry-run'] : [])], { maxBuffer: 2 ** 30 });
    if (out.status !== 0) throw new Error(out.stderr || 'the score script failed');
    // A judge call that failed is logged and skipped: its line goes on.
    process.stderr.write(out.stderr);
    if (c.json) return void process.stdout.write(out.stdout);
    const parsed = JSON.parse(out.stdout) as Graded | { tasks: Graded[]; tokens?: number };
    const tasks = 'tasks' in parsed ? parsed.tasks : [parsed];
    if (!tasks.length && !c.dryRun) console.log('no unscored task');
    for (const t of tasks) {
      const lines = [...(t.jobs ?? []).map((j) => `${j.job ?? 'session'}: ${j.scorers.join(', ')} (about ${j.tokens} tokens)`), ...(t.rows ?? []).map((r) => `${r.job ?? 'session'}: ${r.scorer} ${r.label} (${r.score}${r.passed ? ', passed' : ''}): ${r.reason}`), ...(t.unreadable ?? []).map((job) => `${job}: cannot be scored, its transcript cannot be read`)];
      const head = tasks.length > 1 ? `${t.task}: ` : '';
      if (t.error !== undefined) console.log(printable(`${head}refused: ${t.error}`));
      else if (!lines.length) { if (!c.dryRun || tasks.length > 1) console.log(printable(`${head}${c.dryRun ? 'nothing to grade' : 'nothing graded: no job of the task was due, or each judge call failed (see the lines above)'}`)); }
      else for (const l of lines) console.log(printable(`${head}${l}`));
    }
    if (c.dryRun) console.log(`${tasks.some((t) => t.jobs?.length) ? `about ${parsed.tokens ?? 0} input tokens in all` : 'nothing to grade'}: a dry run, no judge call`);
  },
});
