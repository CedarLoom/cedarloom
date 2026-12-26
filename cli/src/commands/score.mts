// cedarloom score: grades tasks with the rubric scorers, or records the owner's own score.
import { ENTRY } from '@cedarloom/watcher/queue';
import { repoArg, scan, Usage } from '../arguments.mts';
import { command } from '../command.mts';
import { forward, outputOf } from '../forward.mts';
import { pluginScript } from '../plugin.mts';
import { run } from '../process.mts';
import { printable } from '../values.mts';

const MINE = 'score <owner/repo#n> | --try <trial> --mine good|usable|bad [--reason <reason>]... [--note <text>] [--json]';
const WRONG = 'score --wrong <scorer> --job <job> [--json]';
type Graded = { task: string; jobs?: { job: string | null; scorers: string[]; tokens: number }[]; unreadable?: string[]; tokens?: number; rows?: { job: string | null; scorer: string; label: string; score: number; passed: boolean; reason: string }[]; error?: string };
// The owner's own score or verdict, checked, with what it is of and the arguments of owner-scores.mts; undefined where the flags name none.
function ownOf(flags: ReturnType<typeof scan>) {
  const { positionals: [task, ...more] } = flags;
  const given = (...names: string[]) => names.some((n) => flags.has(n));
  if (!given('mine', 'reason', 'note', 'try', 'wrong', 'job')) return undefined;
  const wrong = flags.one('wrong'), job = flags.one('job'), trial = flags.one('try');
  if (given('unscored', 'since', 'repo', 'dry-run', 'jsonl') || more.length) throw new Usage(MINE);
  if (wrong !== undefined || job !== undefined) {
    if (wrong === undefined || job === undefined || task !== undefined || given('mine', 'reason', 'note', 'try')) throw new Usage(WRONG);
    return { kind: 'wrong' as const, target: `${job} ${wrong}`, args: ['wrong', `--job=${job}`, `--scorer=${wrong}`] };
  }
  const target = task ?? trial;
  if (!flags.has('mine') || target === undefined || (task !== undefined && (trial !== undefined || !ENTRY.test(task)))) throw new Usage(MINE);
  return { kind: 'mine' as const, target, args: ['score', ...(task === undefined ? [] : [`--task=${task}`]), ...flags.forwarded(['json'], true)] };
}

export default command({
  help: { order: 410, text: `  score <owner/repo#n>... [--dry-run] [--json | --jsonl]
                                   grade the jobs of each task named with the rubric scorers; --dry-run: its jobs, scorers and estimated tokens, no judge call; --jsonl: a JSON line per task as it ends
  score --unscored [--since <t>] [--repo <owner/repo>] [--dry-run] [--json | --jsonl]
                                   grade the finished tasks of the last 7 days not scored yet (--since: m, h, d or a date)
  score <owner/repo#n> | --try <trial> --mine good|usable|bad [--reason <reason>]... [--note <text>] [--json]
                                   your own score of a finished task or a bench try; reasons: right-result, too-much-code, hard-to-read, asked-too-much, wrong-scope
  score --wrong <scorer> --job <job> [--json]
                                   the judge's verdict of that check of a job was wrong` },
  parse(args) {
    const usage = 'score <owner/repo#n>... | --unscored [--since <number>m|h|d or a date] [--repo <owner/repo>] [--dry-run] [--json | --jsonl]';
    const flags = scan(args, { unscored: {}, since: { value: 'text' }, repo: { value: 'text' }, 'dry-run': {}, mine: { value: 'plain' }, reason: { value: 'plain', multiple: true }, note: { value: 'any' }, try: { value: 'plain' }, wrong: { value: 'text' }, job: { value: 'text' }, json: {}, jsonl: {} }, usage, { max: 50 });
    const own = ownOf(flags);
    if (own) return { name: 'score', own, json: flags.has('json') } as const;
    const targets = flags.positionals, unscored = flags.has('unscored'), repo = flags.one('repo');
    // A list of tasks or --unscored, not both; --since and --repo narrow --unscored only.
    if (unscored === targets.length > 0 || targets.some((t) => !ENTRY.test(t)) || (!unscored && (flags.has('since') || flags.has('repo'))) || (flags.has('jsonl') && (flags.has('dry-run') || flags.has('json')))) throw new Usage(usage);
    if (repo !== undefined) repoArg(repo);
    return { name: 'score', own: undefined, targets, unscored, since: flags.one('since'), repo, dryRun: flags.has('dry-run'), json: flags.has('json'), jsonl: flags.has('jsonl') } as const;
  },
  action: (c) => c.own && { command: `score --${c.own.kind}`, target: c.own.target },
  async run(c): Promise<void> {
    if (c.own) {
      const out = outputOf(pluginScript('packages/monitor/src/owner-scores.mts'), c.own.args, 'the score script failed');
      if (c.json) process.stdout.write(out);
      else console.log(printable(`${c.own.target}: ${c.own.kind === 'mine' ? 'your score is kept' : 'your verdict is kept'}`));
      return;
    }
    const args = c.unscored ? ['--unscored', ...(c.since === undefined ? [] : ['--since', c.since]), ...(c.repo === undefined ? [] : ['--repo', c.repo])] : c.targets.flatMap((t) => ['--task', t]);
    if (c.jsonl) return forward(pluginScript('packages/monitor/src/score.mts'), [...args, '--jsonl']);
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
