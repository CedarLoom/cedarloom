// cedarloom measures: the kaizen skill's measures of the watcher's tasks.
import { mergeCosts } from '@cedarloom/monitor/merge-cost';
import { scope } from '@cedarloom/watcher/tasks';
import { printableJson } from '@cedarloom/shared/child';
import { scan, Usage } from '../arguments.mts';
import { command } from '../command.mts';
import { outputOf } from '../forward.mts';
import { pluginScript } from '../plugin.mts';
import { jobCosts } from '../task-costs.mts';
import { type Doc, printable } from '../values.mts';

// The leaves of a JSON value as dotted paths and their text, in its order; null is empty.
const leaves = (v: unknown, path = ''): [string, string][] => (v !== null && typeof v === 'object' && !Array.isArray(v)
  ? Object.entries(v).flatMap(([k, x]) => leaves(x, path ? `${path}.${k}` : k))
  : [[path, v === null ? '' : String(v)]]);
// The kaizen script's JSON as columns: a window's measures one per line, a series one column per period by its start, rows one line per
// job with a column per signal.
function printMeasures(doc: Doc | Doc[], rows: boolean) {
  if (rows && Array.isArray(doc) && !doc.length) return console.log('no jobs');
  const docs = (Array.isArray(doc) ? doc : [doc]).map((d) => new Map(leaves(d)));
  const paths = [...new Set(docs.flatMap((d) => [...d.keys()]))];
  let cells: string[][];
  if (rows) cells = [paths.map((p) => p.toUpperCase()), ...docs.map((d) => paths.map((p) => d.get(p) ?? ''))];
  else if (Array.isArray(doc)) {
    const measures = paths.filter((p) => !p.startsWith('window.'));
    cells = [['MEASURE', ...docs.map((d) => (d.get('window.since') ?? '').slice(0, 16).replace('T', ' '))], ...measures.map((p) => [p, ...docs.map((d) => d.get(p) ?? '')])];
  } else cells = [['MEASURE', 'VALUE'], ...paths.map((p) => [p, docs[0]!.get(p) ?? ''])];
  cells = cells.map((r) => r.map(printable));
  const widths = cells[0]!.map((_, i) => Math.max(...cells.map((r) => Array.from(r[i]!).length)));
  for (const r of cells) console.log(r.map((c, i) => `${c}${' '.repeat(widths[i]! - Array.from(c).length)}`).join('  ').trimEnd());
}

// What a merged pull request cost per week of the last eight (packages/monitor/src/merge-cost.mts), from the plugin's task records and history.
function costs(repos: string[], owners: string[]) {
  const inScope = scope(repos, owners), failed = 'the watcher\'s tasks failed';
  const tasks = JSON.parse(outputOf(pluginScript('packages/watcher/src/tasks.mts'), ['--json'], failed));
  const history = JSON.parse(outputOf(pluginScript('packages/watcher/src/history.mts'), ['--json', '--since', '60d'], failed));
  return mergeCosts(tasks, jobCosts(tasks, true), history, inScope, Date.now());
}

const MEASURES_USAGE = 'measures [--json] [--since <t>] [--by day|week | --rows | --cost] [--repo <owner/repo>]... [--owner <owner>]...';

// The measures' arguments for the plugin's kaizen.mts, which checks their values.
function measures(args: string[]): Measures {
  const many = { value: 'text', multiple: true } as const;
  const s = scan(args, { json: {}, cost: {}, rows: { multiple: true }, since: many, by: many, repo: many, owner: many }, MEASURES_USAGE);
  if (s.has('cost') && ['since', 'by', 'rows'].some(s.has)) throw new Usage(MEASURES_USAGE);
  return { name: 'measures', json: s.has('json'), args: s.forwarded(['json', 'cost']), ...(s.has('cost') ? { cost: { repos: s.all('repo'), owners: s.all('owner') } } : {}) };
}

type Measures = { name: 'measures'; json: boolean; args: string[]; cost?: { repos: string[]; owners: string[] } };
export default command({
  help: { order: 390, text: `  measures [--json] [--since <t>] [--by day|week | --rows | --cost] [--repo <owner/repo>]... [--owner <owner>]...
                                   the kaizen skill's measures of the watcher's tasks (--since: 7d), per day or week, or one row per job;
                                   --cost: what a merged pull request cost at list prices, per week of the last eight` },
  parse: measures,
  run(c) {
    if (c.cost) {
      const doc = costs(c.cost.repos, c.cost.owners);
      if (c.json) return console.log(printableJson(doc, 2));
      return printMeasures(doc.weeks.map(({ since, sizes }) => ({ week: since.slice(0, 10), ...sizes.all.usd })), true);
    }
    const out = outputOf(pluginScript('packages/monitor/src/kaizen.mts'), c.args, 'the kaizen script failed');
    if (c.json) process.stdout.write(out);
    else printMeasures(JSON.parse(out) as Doc | Doc[], c.args.includes('--rows'));
  },
});
