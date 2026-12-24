// cedarloom improvements: the kaizen skill's ranked causes.
import { scan } from '../arguments.mts';
import { command } from '../command.mts';
import { outputOf } from '../forward.mts';
import { pluginScript } from '../plugin.mts';
import { table } from '../table.mts';

// The improve script's report: the ranked causes with their issues, the rank's reason under each, then the counts.
type Improvements = {
  window: { since: string; until: string };
  causes: { repo: string | null; cause: string; score: number; reason: string; issue: { number: number; url: string; state: string } | null }[];
  counts: { open: number; closed: number };
};
function printImprovements(r: Improvements) {
  console.log(`ranked causes from ${r.window.since} to ${r.window.until}${r.causes.length ? '' : ': none'}`);
  const rows = r.causes.map((c) => [String(c.score), c.repo ?? '', c.cause, c.issue?.state ?? '', c.issue?.url ?? '']);
  if (rows.length) console.log(`\n${table(['SCORE', 'PROJECT', 'CAUSE', 'STATE', 'URL'], rows, 2, r.causes.map((c) => c.reason))}`);
  console.log(`\nissues: ${r.counts.open} open, ${r.counts.closed} closed`);
}

export default command({
  help: { order: 420, text: `  improvements [--json] [--since <t>]
                                   the kaizen skill's ranked causes (--since: 7d), each with its issue and state, and their counts` },
  // The plugin's improve.mts checks the --since value.
  parse(args) {
    const s = scan(args, { json: {}, since: { value: 'text', multiple: true } }, 'improvements [--json] [--since <number>m|h|d or a date]');
    return { name: 'improvements', json: s.has('json'), args: s.forwarded(['json']) };
  },
  run(c) {
    const out = outputOf(pluginScript('packages/monitor/src/improve.mts'), ['report', ...c.args], 'the improve script failed');
    if (c.json) process.stdout.write(out);
    else printImprovements(JSON.parse(out) as Improvements);
  },
});
