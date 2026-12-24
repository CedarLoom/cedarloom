// cedarloom scores: each rubric scorer's runs per day.
import { scan } from '../arguments.mts';
import { command } from '../command.mts';
import { outputOf } from '../forward.mts';
import { pluginScript } from '../plugin.mts';
import { table } from '../table.mts';
import { printable } from '../values.mts';

// The score script's report: a table of each scorer's days, then the failed runs with the judge's reason under each.
type TokenTotals = { input: number; output: number; cacheWrite: number; unread: number };
type ScoreReport = {
  window: { since: string; until: string };
  tokens: { judge: TokenTotals; kaizen: TokenTotals };
  scorers: { scorer: string; days: { day: string; graded: number; passed: number }[] }[];
  failed: { at: string; scorer: string; label: string; reason: string; repo: string | null; issue: number | null; pr: number | null; job: string | null }[];
  judges: { judge: string; tasks: number; agreement: number | null }[];
};
function printScores(r: ScoreReport) {
  console.log(`rubric scores from ${r.window.since} to ${r.window.until}${r.scorers.length ? '' : ': none'}`);
  for (const s of r.scorers) console.log(`\n${printable(s.scorer)}\n${table(['DAY', 'GRADED', 'PASSED', 'RATE'], s.days.map((d) => [d.day, String(d.graded), String(d.passed), `${Math.round((d.passed / d.graded) * 100)}%`]), 3)}`);
  const failed = r.failed.map((f) => [f.at.slice(0, 16).replace('T', ' '), f.scorer, f.label, f.repo === null ? 'local session' : `${f.repo}${f.issue === null ? '' : `#${f.issue}`}`]);
  if (failed.length) console.log(`\nFailed (${failed.length})\n${table(['AT', 'SCORER', 'LABEL', 'WHERE'], failed, 3, r.failed.map((f) => f.reason))}`);
  if (r.judges.length) console.log(`\nHow often each judge agrees with your own scores\n${table(['JUDGE', 'TASKS', 'AGREES'], r.judges.map((j) => [j.judge, String(j.tasks), j.agreement === null ? 'too few to say' : `${Math.round(j.agreement * 100)}%`]), 3)}`);
  const line = (name: string, t: TokenTotals, unit: string) => `${name} tokens: input ${t.input}, output ${t.output}, cache write ${t.cacheWrite}${t.unread ? `, ${t.unread} ${unit} unread` : ''}`;
  console.log(`\n${line('judge', r.tokens.judge, 'rows')}\n${line('kaizen', r.tokens.kaizen, 'runs')}`);
}

const many = { value: 'text', multiple: true } as const;
export default command({
  help: { order: 400, text: `  scores [--json] [--since <t>] [--repo <owner/repo>]... [--owner <owner>]...
                                   each rubric scorer's graded and passed runs per UTC day (--since: 7d), and the failed runs with the judge's reason; how often each judge agrees with your own scores` },
  // The plugin's score.mts checks the --since, --repo and --owner values.
  parse(args) {
    const s = scan(args, { json: {}, since: many, repo: many, owner: many }, 'scores [--json] [--since <number>m|h|d or a date] [--repo <owner/repo>]... [--owner <owner>]...');
    return { name: 'scores', json: s.has('json'), args: s.forwarded(['json']) };
  },
  run(c) {
    const out = outputOf(pluginScript('packages/monitor/src/score.mts'), ['report', ...c.args], 'the score script failed');
    if (c.json) process.stdout.write(out);
    else printScores(JSON.parse(out) as ScoreReport);
  },
});
